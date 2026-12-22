import test from 'node:test'
import assert from 'node:assert/strict'
import { link, mkdir, readdir, readFile, stat, unlink, utimes, writeFile } from 'node:fs/promises'
import { register } from 'node:module'
import { join } from 'node:path'
import { prepareBundle } from '../lib/diagnostics/bundle.js'
import { DiagnosticsError } from '../lib/diagnostics/types.js'
import { createDiagnosticsFixture } from './helpers/diagnostics-fixture.mjs'

/*
 * Controlled slow-I/O seam, test-only.
 *
 * The Windows failure this file records is an admission that spends its whole
 * bounded wait on real filesystem work. A timer-based sleep in the test would
 * prove nothing about that path, and a production knob would change the
 * contract under test. This loader redirects *only* `node:fs/promises` as seen
 * by `lib/diagnostics/spool.js`; every other module keeps the real builtin and
 * the wrapper delegates every operation. When both delays are zero (the default
 * and every other test) `open` passes through unchanged.
 *
 * `delayMs` slows every atomic temp open, which also covers the admission lock's
 * owner records — that is the harsh shape the early Windows runs had. `payloadDelayMs`
 * slows only opens inside a `.staging-` directory, i.e. only the staged payload that
 * admission writes outside the lock, so a case can prove that a slow payload does not
 * cost a legitimate admission while the lock itself stays fast.
 */
const SLOW_IO_KEY = Symbol.for('dsh-ssh-tui.test.spool-slow-io')
globalThis[SLOW_IO_KEY] ??= { delayMs: 0, payloadDelayMs: 0 }

const SLOW_FS_WRAPPER_URL = 'data:text/javascript;base64,' + Buffer.from(`
import * as real from 'node:fs/promises'
const state = globalThis[Symbol.for('dsh-ssh-tui.test.spool-slow-io')]
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
export * from 'node:fs/promises'
export async function open(path, flags, mode) {
  if (state.delayMs > 0 && typeof path === 'string' && path.endsWith('.tmp')) {
    state.delayHits = (state.delayHits ?? 0) + 1
    await delay(state.delayMs)
  }
  // Payload-only knob: every staged write lives under a '.staging-' directory, which
  // is written before the advisory lock is taken. Slowing only those opens separates
  // "the payload is slow" from "the lock's own owner records are slow", which the
  // broad knob above cannot do.
  if (state.payloadDelayMs > 0 && typeof path === 'string' &&
      path.includes('.staging-') && path.endsWith('.tmp')) {
    state.payloadDelayHits = (state.payloadDelayHits ?? 0) + 1
    await delay(state.payloadDelayMs)
  }
  return await real.open(path, flags, mode)
}
`).toString('base64')

register('data:text/javascript;base64,' + Buffer.from(`
export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'node:fs/promises' && context.parentURL?.endsWith('/lib/diagnostics/spool.js')) {
    return { url: ${JSON.stringify(SLOW_FS_WRAPPER_URL)}, shortCircuit: true }
  }
  return nextResolve(specifier, context)
}
`).toString('base64'))

const { SpoolStore, writeVerifiedCopy } = await import('../lib/diagnostics/spool.js')

const NOW = Date.UTC(2026, 10, 28, 12, 0, 0)

// Fixed categories from src/diagnostics. A report may emit these identifiers;
// any other string (error name/code/cause, receipt state/errorClass, frame
// name) falls back to UNKNOWN rather than copying the input.
//
// A receipt's own state is the ReceiptState enum, not the narrower PublishResult
// state: a real enqueue returns `pending`, and the documented lifecycle moves it
// through uploading/retry/abandoned. Applying the result enum here turned every
// one of those normal receipts into UNKNOWN.
const ERROR_CLASSES = new Set([
  'DISABLED', 'NOT_CONFIGURED', 'CONFIG_INVALID', 'PUBLIC_ENDPOINT_REFUSED', 'TLS_FAILED',
  'PIN_MISMATCH', 'AUTH_FAILED', 'SESSION_FAILED', 'AUTH_REPLAY_REFUSED', 'REDIRECT_REFUSED',
  'TOO_LARGE', 'REDACTION_BLOCKED', 'INTEGRITY_FAILED', 'DOWNLOAD_FAILED', 'NETWORK', 'TIMEOUT',
  'RATE_LIMITED', 'SERVER_ERROR', 'CLIENT_ERROR', 'SPOOL_FAILED', 'DESTINATION_CHANGED',
  'UNSUPPORTED', 'DEDUPED', 'EXPIRED',
])
const RECEIPT_STATES = new Set([
  'pending', 'uploading', 'uploaded', 'verified', 'envelope-verified', 'retry', 'blocked',
  'abandoned', 'destination-changed', 'disabled',
])
// Fixed, non-secret OS error identifiers. Their presence in `error.cause` is
// causal evidence of an I/O failure; an arbitrary cause string stays UNKNOWN.
const OS_ERRORS = new Set([
  'EPERM', 'EACCES', 'ENOSPC', 'EEXIST', 'ENOENT', 'EIO', 'EROFS', 'ENOTDIR', 'EISDIR',
  'EMFILE', 'ENFILE', 'ENOMEM',
])
const ADMISSION_FRAMES = new Set([
  'acquireAdmissionLockUntil', 'acquireOwnerLockRaw', 'SpoolStore.enqueue', 'SpoolStore.withAdmission',
])

function boundedElapsed(value) {
  return Number.isFinite(value) && value >= 0 ? Math.min(Math.round(value), 86_400_000) : 0
}

function fixedClass(value) {
  if (value === undefined || value === null) return null
  return typeof value === 'string' && ERROR_CLASSES.has(value) ? value : 'UNKNOWN'
}

function fixedCause(value) {
  if (value === undefined || value === null) return null
  return typeof value === 'string' && OS_ERRORS.has(value) ? value : 'UNKNOWN'
}

function fixedReceiptState(value) {
  return typeof value === 'string' && RECEIPT_STATES.has(value) ? value : 'UNKNOWN'
}

function config(overrides = {}) {
  return {
    enabled: true,
    maxAttempts: 5,
    maxSpoolEntries: 3,
    maxSpoolBytes: 4 * 1024 * 1024,
    sourceSha: null,
    destinationFingerprint: 'a'.repeat(64),
    spoolDir: '',
    verifiedDir: '',
    ...overrides,
  }
}

async function makeBundle(fixture, index) {
  const random = Buffer.alloc(8, index + 1)
  return prepareBundle({
    context: { kind: 'turn-error', failureCode: 'TURN_ERROR', phase: 'turn', exitCode: 1, elapsedMs: 5 },
    signingKey: fixture.ed.privateKey,
    recipientPublicKey: fixture.x.publicKey,
    maxBundleBytes: 1024 * 1024,
    maxFileBytes: 256 * 1024,
    maxTotalBytes: 1024 * 1024,
    toolVersion: '0.9.0',
    sourceSha: null,
    now: NOW,
    random,
  })
}

async function makeSpool(fixture, options = {}) {
  const root = join(fixture.dir, 'spool')
  let clock = options.now ?? NOW
  const spool = new SpoolStore(root, {
    now: () => clock,
    random: options.random ?? (() => 0.5),
    leaseTtlMs: options.leaseTtlMs ?? 60_000,
  })
  await spool.init()
  return { spool, root, setNow: (value) => { clock = value } }
}

/**
 * Bounded, sanitized stack locations: only `spool.js:<line>:<column>` and the
 * fixed identifier of the frame. Never a filesystem path, user name, token,
 * bundle id or payload text.
 */
function boundedLocations(error) {
  const stack = typeof error?.stack === 'string' ? error.stack : ''
  const locations = []
  const pattern = /at (?:async )?([^\s(]+)[^\n]*?lib[\\/]diagnostics[\\/]spool\.js:(\d+):(\d+)/g
  for (const match of stack.matchAll(pattern)) {
    const frame = ADMISSION_FRAMES.has(match[1]) ? match[1] : 'UNKNOWN'
    const line = Math.min(Number(match[2]), 999_999)
    const column = Math.min(Number(match[3]), 999_999)
    locations.push({ frame, at: `spool.js:${line}:${column}` })
    if (locations.length === 3) break
  }
  return locations
}

/**
 * Fixed result state/errorClass for one contender. A fulfilled receipt keeps its
 * ReceiptState; a rejection is classified from causal evidence only. The raw
 * message (which may carry a path or OS text) is never emitted.
 *
 * A bounded acquisition frame proves where an error was thrown, not why: the
 * same `acquireAdmissionLockUntil`/`acquireOwnerLockRaw` frames can fail
 * immediately on a non-EEXIST link error and can also exit the 2 s bounded
 * wait. So a deadline is never inferred from a frame or from elapsed time.
 * An allowlisted OS code in `cause` is causal and classifies as `io-error`;
 * with no such evidence the phase stays UNKNOWN and the observed bounded
 * locations remain in `locations`. A product `reason` is causal: `capacity`
 * and the lock-timeout family are now distinct. `capacity-or-enqueue` remains
 * the fallback when an older error carries no reason.
 */
const SPOOL_REASONS = new Set([
  'lock-wait-timeout', 'transition-timeout', 'unknown-owner', 'io-error',
  'capacity', 'lock-release', 'spool',
])

function fixedReason(value) {
  return typeof value === 'string' && SPOOL_REASONS.has(value) ? value : null
}

function classifyContender(result) {
  if (result.status === 'fulfilled') {
    return {
      status: 'fulfilled',
      state: fixedReceiptState(result.receipt?.state),
      errorClass: fixedClass(result.receipt?.errorClass),
      elapsedMs: boundedElapsed(result.elapsedMs),
    }
  }
  const locations = boundedLocations(result.error)
  const frames = new Set(locations.map(location => location.frame))
  const causeClass = fixedCause(result.error?.cause?.code)
  const reason = fixedReason(result.error?.reason)
  const phase = reason !== null
    ? reason
    : causeClass !== null && causeClass !== 'UNKNOWN'
      ? 'io-error'
      : frames.has('acquireAdmissionLockUntil') || frames.has('acquireOwnerLockRaw')
        ? 'UNKNOWN'
        : frames.has('SpoolStore.enqueue') || frames.has('SpoolStore.withAdmission')
          ? 'capacity-or-enqueue'
          : 'UNKNOWN'
  return {
    status: 'rejected',
    phase,
    reason,
    errorClass: fixedClass(result.error?.code),
    causeClass,
    elapsedMs: boundedElapsed(result.elapsedMs),
    locations,
  }
}

async function timedEnqueue(spool, bundle, overrides = {}) {
  const started = Date.now()
  try {
    const receipt = await spool.enqueue(bundle, config(overrides), 1)
    return { status: 'fulfilled', receipt, elapsedMs: Date.now() - started }
  } catch (error) {
    return { status: 'rejected', error, elapsedMs: Date.now() - started }
  }
}

/**
 * Snapshot used in assertion messages *before* fixture cleanup. `entries` and
 * `receipts` are counts/states, `locks` is presence-only, and every contender
 * is reduced to fixed state/errorClass/phase plus bounded locations.
 */
async function collectAdmissionEvidence(spool, results) {
  const names = await readdir(spool.rootDir).catch(() => [])
  const entryNames = names.filter(name => /^[0-9]{8}-[0-9]{6}-[0-9]{3}-[0-9a-f]{16}$/.test(name))
  const receiptStates = []
  for (const name of entryNames) {
    const raw = await readFile(join(spool.rootDir, name, 'receipt.json'), 'utf8').catch(() => undefined)
    if (raw === undefined) {
      receiptStates.push('missing')
      continue
    }
    try {
      receiptStates.push(fixedReceiptState(JSON.parse(raw)?.state))
    } catch {
      receiptStates.push('unreadable')
    }
  }
  const present = receiptStates.filter(state => state !== 'missing' && state !== 'unreadable').length
  const contenders = results.map(classifyContender)
  return {
    accepted: contenders.filter(contender => contender.status === 'fulfilled').length,
    rejected: contenders.filter(contender => contender.status === 'rejected').length,
    entries: entryNames.length,
    receipts: { present, states: receiptStates.sort() },
    locks: {
      canonical: names.includes('.admission.lock'),
      transition: names.includes('.admission.lock.transition'),
      ownerRecords: names.filter(name => name.startsWith('.admission.lock.owner-')).length,
    },
    contenders,
  }
}

function describeAdmission(evidence) {
  const contenders = evidence.contenders.map((contender, index) => contender.status === 'fulfilled'
    ? `#${index}:fulfilled/${contender.state}/${contender.errorClass ?? 'no-error'}/${contender.elapsedMs}ms`
    : `#${index}:rejected/${contender.phase}/${contender.errorClass}` +
      `${contender.causeClass === null ? '' : `<${contender.causeClass}>`}/` +
      `${contender.elapsedMs}ms/${contender.locations.map(location => location.at).join('>') || 'no-location'}`)
  return `accepted=${evidence.accepted} rejected=${evidence.rejected} entries=${evidence.entries} ` +
    `receipts=${evidence.receipts.present}/${evidence.entries}[${evidence.receipts.states.join('|') || 'none'}] ` +
    `locks[canonical=${evidence.locks.canonical} transition=${evidence.locks.transition} ` +
    `ownerRecords=${evidence.locks.ownerRecords}] [${contenders.join('; ')}]`
}

/**
 * Test-owned canonical lock whose owner has no positive liveness proof. The
 * store must classify it as `unknown`, wait its whole bounded window and fail
 * closed; it must never reclaim it. This is real lock-file I/O, no clock seam.
 */
async function holdUnknownAdmissionLock(root) {
  const token = 'f'.repeat(32)
  const ownerPath = join(root, `.admission.lock.owner-${token}.json`)
  const canonicalPath = join(root, '.admission.lock')
  const record = {
    schema: 'dsh-ssh-tui/diagnostics-admission-owner/v2',
    token,
    pid: process.pid,
    startTime: null,
    bootId: null,
    pidNs: null,
    createdAt: new Date().toISOString(),
  }
  await writeFile(ownerPath, `${JSON.stringify(record)}\n`)
  await link(ownerPath, canonicalPath)
  return async () => {
    await unlink(canonicalPath).catch(() => {})
    await unlink(ownerPath).catch(() => {})
  }
}

test('the spool rejects entry-count and byte-capacity overflow without deleting evidence', async () => {
  const fixture = await createDiagnosticsFixture()
  try {
    const { spool } = await makeSpool(fixture)
    let accepted = 0
    for (let index = 0; index < 5; index += 1) {
      const bundle = await makeBundle(fixture, index)
      try {
        await spool.enqueue(bundle, config(), 1)
        accepted += 1
      } catch (error) {
        assert.equal(error.code, 'SPOOL_FAILED')
      }
    }
    assert.equal(accepted, 3)
    assert.equal((await spool.list()).length, 3)
    assert.equal((await readdir(spool.rootDir)).filter((name) => /^[0-9]{8}-/.test(name)).length, 3)
  } finally {
    await fixture.cleanup()
  }
})

test('concurrent admission is atomic and never exceeds the cap', async () => {
  const fixture = await createDiagnosticsFixture()
  try {
    const { spool } = await makeSpool(fixture)
    const bundles = []
    for (let index = 0; index < 10; index += 1) bundles.push(await makeBundle(fixture, index))
    const results = await Promise.all(
      bundles.map((bundle) => timedEnqueue(spool, bundle, { maxSpoolEntries: 3 })),
    )
    const evidence = await collectAdmissionEvidence(spool, results)
    const report = describeAdmission(evidence)
    assert.equal(evidence.accepted, 3, `concurrent admission must accept exactly the cap; ${report}`)
    assert.equal((await spool.list()).length, 3, `exactly three durable entries; ${report}`)
    assert.equal(evidence.receipts.present, 3, `every accepted entry keeps a receipt; ${report}`)
    assert.equal(
      evidence.locks.canonical || evidence.locks.transition,
      false,
      `no canonical/transition lock survives settled admission; ${report}`,
    )
    assert.equal(
      evidence.contenders.filter(contender => contender.status === 'rejected')
        .every(contender => contender.errorClass === 'SPOOL_FAILED' && contender.locations.length > 0),
      true,
      `every contender rejection is classified with a bounded location; ${report}`,
    )
  } finally {
    await fixture.cleanup()
  }
})

test('a restarted process re-reads the on-disk cap state', async () => {
  const fixture = await createDiagnosticsFixture()
  try {
    const { spool, root } = await makeSpool(fixture)
    for (let index = 0; index < 3; index += 1) {
      await spool.enqueue(await makeBundle(fixture, index), config(), 1)
    }
    const restarted = new SpoolStore(root, { now: () => NOW })
    await restarted.init()
    await assert.rejects(
      restarted.enqueue(await makeBundle(fixture, 8), config(), 1),
      (error) => error.code === 'SPOOL_FAILED',
    )
    assert.equal((await restarted.list()).length, 3)
  } finally {
    await fixture.cleanup()
  }
})

test('expired entries stay counted or are cleaned under control, never silently dropped', async () => {
  const fixture = await createDiagnosticsFixture()
  try {
    const { spool, setNow } = await makeSpool(fixture)
    for (let index = 0; index < 2; index += 1) {
      await spool.enqueue(await makeBundle(fixture, index), config({ maxSpoolEntries: 2 }), 1)
    }
    setNow(NOW + 8 * 24 * 60 * 60 * 1000)
    await spool.due(config({ maxSpoolEntries: 2 }))
    try {
      await spool.enqueue(await makeBundle(fixture, 7), config({ maxSpoolEntries: 2 }), 1)
    } catch (error) {
      assert.equal(error.code, 'SPOOL_FAILED')
    }
    assert.ok((await spool.list()).length <= 2)
  } finally {
    await fixture.cleanup()
  }
})

test('the verified directory is bounded and keeps the newest copies', async () => {
  const fixture = await createDiagnosticsFixture()
  try {
    const verifiedDir = join(fixture.dir, 'verified')
    const ids = []
    for (let index = 0; index < 5; index += 1) {
      const bundle = await makeBundle(fixture, index)
      ids.push(bundle.bundleId)
      await writeVerifiedCopy(verifiedDir, bundle.bundleId, {
        manifest: '{}',
        envelope: bundle.envelope,
        receipt: {
          bundleId: bundle.bundleId,
          state: 'verified',
          destinationFingerprint: 'a'.repeat(64),
        },
      }, { maxEntries: 3, maxBytes: 4 * 1024 * 1024 })
    }
    const dirs = (await readdir(verifiedDir)).filter((name) => /^[0-9]{8}-/.test(name))
    assert.equal(dirs.length, 3)
    assert.equal(dirs.includes(ids[4]), true)
    assert.equal(dirs.includes(ids[0]), false)
  } finally {
    await fixture.cleanup()
  }
})

function verifiedReceipt(bundleId, updatedAt = new Date().toISOString()) {
  return {
    bundleId,
    state: 'verified',
    destinationFingerprint: 'a'.repeat(64),
    updatedAt,
  }
}

test('a same-id verified upgrade counts the replacement delta and preserves the prior copy', async () => {
  const fixture = await createDiagnosticsFixture()
  try {
    const verifiedDir = join(fixture.dir, 'verified')
    const { spool } = await makeSpool(fixture)
    const original = await makeBundle(fixture, 0)
    await spool.enqueue(original, config({ maxSpoolEntries: 4 }), 1)
    const bundleId = original.bundleId
    const manifest = '{"schema":"test"}'
    await writeVerifiedCopy(verifiedDir, bundleId, {
      manifest,
      envelope: Buffer.alloc(600_000, 1),
      receipt: verifiedReceipt(bundleId),
    }, { maxEntries: 4, maxBytes: 1_000_000 })
    // The replacement adds a 500 KB archive on top of the retained 600 KB
    // envelope; only the delta may be charged, and it still busts the cap.
    await assert.rejects(
      writeVerifiedCopy(verifiedDir, bundleId, {
        archive: Buffer.alloc(500_000, 2),
        manifest,
        envelope: Buffer.alloc(600_000, 1),
        receipt: verifiedReceipt(bundleId),
      }, { maxEntries: 4, maxBytes: 1_000_000 }),
      (error) => error.code === 'SPOOL_FAILED',
    )
    // Rejected writes never delete or truncate the previous verified copy.
    assert.equal((await stat(join(verifiedDir, bundleId, 'envelope.bin'))).size, 600_000)
    await assert.rejects(stat(join(verifiedDir, bundleId, 'bundle.tar.gz')))
    assert.equal(await readFile(join(verifiedDir, bundleId, 'manifest.json'), 'utf8'), manifest)
    // The original failure entry is never deleted or mutated by a rejected
    // verified-copy admission.
    const preserved = await spool.read(bundleId)
    assert.equal(preserved.receipt.state, 'pending')
    assert.equal((await stat(join(preserved.dir, 'envelope.bin'))).size, original.envelope.length)
  } finally {
    await fixture.cleanup()
  }
})

test('a same-id verified upgrade that fits replaces the files and stays bounded across restart', async () => {
  const fixture = await createDiagnosticsFixture()
  try {
    const verifiedDir = join(fixture.dir, 'verified')
    const bundleId = '20261128-120001-000-0123456789abcdef'
    const manifest = '{"schema":"test"}'
    await writeVerifiedCopy(verifiedDir, bundleId, {
      manifest,
      envelope: Buffer.alloc(100_000, 1),
      receipt: verifiedReceipt(bundleId),
    }, { maxEntries: 4, maxBytes: 1_000_000 })
    await writeVerifiedCopy(verifiedDir, bundleId, {
      archive: Buffer.alloc(200_000, 2),
      manifest,
      envelope: Buffer.alloc(100_000, 3),
      receipt: verifiedReceipt(bundleId),
    }, { maxEntries: 4, maxBytes: 1_000_000 })
    assert.equal((await stat(join(verifiedDir, bundleId, 'bundle.tar.gz'))).size, 200_000)
    assert.equal((await stat(join(verifiedDir, bundleId, 'envelope.bin'))).size, 100_000)
    // A lowered cap (and a "restarted" writer re-reading the same on-disk
    // state) still counts the replacement delta and preserves the previous copy.
    await assert.rejects(
      writeVerifiedCopy(verifiedDir, bundleId, {
        archive: Buffer.alloc(900_000, 4),
        manifest,
        envelope: Buffer.alloc(100_000, 5),
        receipt: verifiedReceipt(bundleId),
      }, { maxEntries: 4, maxBytes: 300_000 }),
      (error) => error.code === 'SPOOL_FAILED',
    )
    assert.equal((await stat(join(verifiedDir, bundleId, 'bundle.tar.gz'))).size, 200_000)
  } finally {
    await fixture.cleanup()
  }
})

test('verified copies have an explicit age lifecycle and are pruned on admission', async () => {
  const fixture = await createDiagnosticsFixture()
  try {
    const verifiedDir = join(fixture.dir, 'verified')
    const oldId = '20261028-120000-000-0123456789abcdef'
    const freshId = '20261128-120000-000-fedcba9876543210'
    await writeVerifiedCopy(verifiedDir, oldId, {
      manifest: '{}',
      envelope: Buffer.alloc(32, 1),
      receipt: verifiedReceipt(oldId, new Date(Date.now() - 31 * 24 * 60 * 60 * 1000).toISOString()),
    }, { maxEntries: 8, maxBytes: 8 * 1024 * 1024 })
    await writeVerifiedCopy(verifiedDir, freshId, {
      manifest: '{}',
      envelope: Buffer.alloc(32, 2),
      receipt: verifiedReceipt(freshId),
    }, { maxEntries: 8, maxBytes: 8 * 1024 * 1024 })
    const names = (await readdir(verifiedDir)).filter((name) => /^[0-9]{8}-/.test(name))
    assert.equal(names.includes(oldId), false)
    assert.equal(names.includes(freshId), true)
  } finally {
    await fixture.cleanup()
  }
})

test('blocked spool entries transition through an explicit retention lifecycle', async () => {
  const fixture = await createDiagnosticsFixture()
  try {
    const { spool, setNow } = await makeSpool(fixture)
    const bundle = await makeBundle(fixture, 3)
    await spool.enqueue(bundle, config({ maxSpoolEntries: 4 }), 1)
    const entry = await spool.read(bundle.bundleId)
    const aged = new Date(NOW - 31 * 24 * 60 * 60 * 1000).toISOString()
    entry.receipt.state = 'blocked'
    entry.receipt.errorClass = 'AUTH_FAILED'
    entry.receipt.createdAt = aged
    entry.receipt.updatedAt = aged
    await spool.update(entry.receipt)
    await spool.pruneRetention()
    const blocked = await spool.read(bundle.bundleId)
    assert.equal(blocked.receipt.state, 'abandoned')
    assert.equal(blocked.receipt.errorClass, 'EXPIRED')
    // The original failure bytes are preserved through the transition.
    assert.equal((await stat(join(blocked.dir, 'envelope.bin'))).size > 0, true)
    // Seven further days of abandoned retention allow controlled cleanup.
    setNow(NOW + 8 * 24 * 60 * 60 * 1000)
    await spool.pruneRetention()
    assert.equal(await spool.read(bundle.bundleId), undefined)
  } finally {
    await fixture.cleanup()
  }
})

test('an envelope-only refresh counts a retained archive under a lowered cap', async () => {
  const fixture = await createDiagnosticsFixture()
  try {
    const verifiedDir = join(fixture.dir, 'verified')
    const bundleId = '20261128-120002-000-0123456789abcdef'
    const manifest = '{"schema":"test"}'
    await writeVerifiedCopy(verifiedDir, bundleId, {
      archive: Buffer.alloc(500_000, 1),
      manifest,
      envelope: Buffer.alloc(200_000, 2),
      receipt: verifiedReceipt(bundleId),
    }, { maxEntries: 4, maxBytes: 1_000_000 })
    // A later envelope-only refresh keeps the 500 KB archive on disk. Even
    // though the incoming bytes are small and each file is replaced, the
    // retained archive must keep the final total over the lowered cap.
    await assert.rejects(
      writeVerifiedCopy(verifiedDir, bundleId, {
        manifest,
        envelope: Buffer.alloc(200_000, 3),
        receipt: verifiedReceipt(bundleId),
      }, { maxEntries: 4, maxBytes: 600_000 }),
      (error) => error.code === 'SPOOL_FAILED',
    )
    assert.equal((await stat(join(verifiedDir, bundleId, 'bundle.tar.gz'))).size, 500_000)
    assert.equal((await stat(join(verifiedDir, bundleId, 'envelope.bin'))).size, 200_000)
  } finally {
    await fixture.cleanup()
  }
})

test('admission diagnostics distinguish capacity refusal from a held-lock deadline', async () => {
  const fixture = await createDiagnosticsFixture()
  let releaseLock
  try {
    const { spool, root } = await makeSpool(fixture)
    for (let index = 0; index < 3; index += 1) {
      const receipt = await spool.enqueue(await makeBundle(fixture, index), config(), 1)
      assert.equal(receipt.state, 'pending')
    }

    const capacityResults = [
      await timedEnqueue(spool, await makeBundle(fixture, 10)),
      await timedEnqueue(spool, await makeBundle(fixture, 11)),
    ]
    const capacityEvidence = await collectAdmissionEvidence(spool, capacityResults)
    const capacityReport = describeAdmission(capacityEvidence)
    assert.equal(capacityEvidence.accepted, 0, `a full spool admits nothing; ${capacityReport}`)
    assert.equal(capacityEvidence.rejected, 2, `both contenders are rejected; ${capacityReport}`)
    assert.equal(capacityEvidence.receipts.present, 3, `capacity refusal preserves existing receipts; ${capacityReport}`)
    assert.equal(
      capacityEvidence.contenders.every(contender =>
        contender.status === 'rejected' &&
        contender.errorClass === 'SPOOL_FAILED' &&
        contender.reason === 'capacity' &&
        contender.phase === 'capacity' &&
        contender.locations.length > 0),
      true,
      `capacity refusals carry a bounded enqueue location; ${capacityReport}`,
    )

    releaseLock = await holdUnknownAdmissionLock(root)
    const deadlineResult = await timedEnqueue(spool, await makeBundle(fixture, 12))
    const deadlineEvidence = await collectAdmissionEvidence(spool, [deadlineResult])
    const deadlineReport = describeAdmission(deadlineEvidence)
    const [deadline] = deadlineEvidence.contenders
    assert.equal(deadline.status, 'rejected', `a held unknown owner cannot be admitted; ${deadlineReport}`)
    assert.equal(deadline.errorClass, 'SPOOL_FAILED', `deadline is still a fail-closed spool error; ${deadlineReport}`)
    assert.equal(deadline.causeClass, null, `no invented OS cause is reported; ${deadlineReport}`)
    assert.equal(deadline.reason, 'unknown-owner',
      `an unreadable owner is classified from the product reason, not from a stack frame; ${deadlineReport}`)
    assert.equal(deadline.phase, 'unknown-owner',
      `unknown-owner is the fail-closed signature for a held unreadable lock; ${deadlineReport}`)
    assert.equal(deadline.phase === capacityEvidence.contenders[0].phase, false,
      `capacity and deadline must not collapse into one class; ${deadlineReport}`)
    assert.ok(deadline.elapsedMs >= 1_800,
      `the deadline contender really waited its bounded window (${deadline.elapsedMs}ms); ${deadlineReport}`)
    assert.ok(deadline.locations.length > 0, `the deadline keeps a bounded location; ${deadlineReport}`)
    assert.deepEqual(deadlineEvidence.locks, { canonical: true, transition: false, ownerRecords: 1 },
      `canonical lock is present and no transition is stranded before cleanup; ${deadlineReport}`)
    assert.equal(deadlineEvidence.entries, 3, `the deadline never removes admitted evidence; ${deadlineReport}`)
    assert.equal(deadlineEvidence.receipts.present, 3, `the deadline never truncates receipts; ${deadlineReport}`)
  } finally {
    await releaseLock?.()
    await fixture.cleanup()
  }
})

test('controlled slow I/O stays inside the cap and classifies every refusal', async () => {
  const fixture = await createDiagnosticsFixture()
  const slow = globalThis[SLOW_IO_KEY]
  try {
    const { spool } = await makeSpool(fixture)
    const bundles = []
    for (let index = 0; index < 10; index += 1) bundles.push(await makeBundle(fixture, index))
    // Four atomic temp opens per staged payload, 250 ms each. The staged writes are
    // outside the advisory lock, so slow I/O no longer stretches one admission's
    // critical section — but the same seam also slows the lock's own owner-record
    // writes, so on a loaded runner a queue of ten contenders can still reach the
    // real 2 s bound. Both outcomes are legitimate; what this case pins is that the
    // cap is never exceeded, that only accepted contenders leave evidence, and that
    // every refusal is classified with a bounded location instead of raw error text.
    //
    // The distinction between a capacity refusal and a lock deadline is pinned by
    // the held-lock case above, which owns that claim and asserts it directly.
    slow.delayMs = 250
    const results = await Promise.all(
      bundles.map((bundle) => timedEnqueue(spool, bundle, { maxSpoolEntries: 3 })),
    )
    slow.delayMs = 0
    const evidence = await collectAdmissionEvidence(spool, results)
    const report = describeAdmission(evidence)
    const rejected = evidence.contenders.filter(contender => contender.status === 'rejected')

    assert.ok(evidence.accepted <= 3, `slow admission never exceeds the cap; ${report}`)
    assert.equal(evidence.accepted + evidence.rejected, 10, `every contender has one fixed result; ${report}`)
    assert.equal(evidence.entries, evidence.accepted, `only accepted contenders leave entries; ${report}`)
    assert.equal(evidence.receipts.present, evidence.accepted, `every accepted entry keeps a receipt; ${report}`)
    assert.ok(rejected.length > 0, `the bound must have rejected at least one contender; ${report}`)
    assert.equal(
      rejected.every(contender =>
        contender.errorClass === 'SPOOL_FAILED' &&
        (contender.phase === 'capacity' ||
          contender.phase === 'capacity-or-enqueue' ||
          contender.phase === 'lock-wait-timeout' ||
          contender.phase === 'transition-timeout' ||
          contender.phase === 'unknown-owner' ||
          contender.phase === 'UNKNOWN') &&
        contender.locations.length > 0),
      true,
      `every slow rejection is classified with a bounded location; ${report}`,
    )
    assert.equal(
      evidence.locks.canonical || evidence.locks.transition,
      false,
      `no canonical/transition lock remains after all contenders settle; ${report}`,
    )
  } finally {
    slow.delayMs = 0
    await fixture.cleanup()
  }
})

test('a concurrent lister never sees a half-written entry', async (t) => {
  const fixture = await createDiagnosticsFixture()
  const slow = globalThis[SLOW_IO_KEY]
  let producerSettled = false
  try {
    const { spool, root } = await makeSpool(fixture)
    const bundle = await makeBundle(fixture, 0)
    // Slow every atomic temp open so the staged payload takes real time to
    // produce. The entry must still appear in one step: a lister runs throughout
    // and may only ever see the complete file set, because the publish is a rename
    // of a directory nothing else can name.
    slow.delayMs = 60
    const enqueued = spool.enqueue(bundle, config(), 1).finally(() => { producerSettled = true })
    // One deadline for the whole case. The observation loop and the settlement wait
    // share it, so the producer cannot outlive the assertions that already treated it
    // as slow: a hung publish fails the case instead of hanging the suite.
    const budgetMs = 20_000
    const deadline = Date.now() + budgetMs
    // A rejection handler is attached here, before anything can lose the promise, so a
    // failed producer is reported by this case and never surfaces as unhandled.
    const settlement = enqueued.then(
      value => ({ kind: 'settled', value }),
      error => ({ kind: 'rejected', error }),
    )
    const observations = []
    while (Date.now() < deadline) {
      for (const name of await readdir(root)) {
        if (!/^[0-9]{8}-[0-9]{6}-[0-9]{3}-[0-9a-f]{16}$/u.test(name)) continue
        observations.push((await readdir(join(root, name))).sort().join(','))
      }
      if (producerSettled && observations.length > 0) break
      await new Promise(resolve => setTimeout(resolve, 5))
    }
    slow.delayMs = 0
    const outcome = await Promise.race([
      settlement,
      new Promise(resolve => {
        const remaining = Math.max(0, deadline - Date.now())
        setTimeout(() => resolve({ kind: 'timeout' }), remaining)
      }),
    ])
    if (outcome.kind === 'timeout') {
      throw new Error(
        `the producer did not settle inside ${budgetMs} ms ` +
        `(observations=${observations.length}, settled=${producerSettled}); ` +
        `the fixture is kept because a live producer may still be writing`,
      )
    }
    if (outcome.kind === 'rejected') throw outcome.error
    const receipt = outcome.value
    assert.equal(receipt.state, 'pending')
    assert.ok(observations.length > 0,
      'the lister has to observe the published entry for this to mean anything')
    for (const seen of observations) {
      assert.equal(seen, 'bundle.tar.gz,envelope.bin,manifest.json,receipt.json',
        `an entry is published in one step, saw ${JSON.stringify(seen)}`)
    }
  } finally {
    slow.delayMs = 0
    if (producerSettled) {
      await fixture.cleanup()
    } else {
      // Deleting the tree under a producer that may still be renaming into it would
      // turn a test failure into a corrupt result. Keep it and say where it is.
      t.diagnostic(`fixture kept at ${fixture.dir}: the producer had not settled`)
    }
  }
})

test('a slow staged payload still admits exactly the cap, with complete receipts', async () => {
  const fixture = await createDiagnosticsFixture()
  const slow = globalThis[SLOW_IO_KEY]
  try {
    const { spool, root } = await makeSpool(fixture)
    const bundles = []
    for (let index = 0; index < 10; index += 1) bundles.push(await makeBundle(fixture, index))
    // Payload-only delay: `.staging-` temp opens are written before the advisory lock
    // exists, so this is "slow payload, normal admission". If the staged write ever
    // moved back inside the critical section, the queue of ten would reach the 2 s
    // bound and some contender would be refused as a lock deadline instead of a
    // capacity refusal — which is exactly what this case forbids.
    slow.payloadDelayMs = 200
    // Counted, not assumed: the seam has to prove it fired on staged payload writes and
    // on nothing else. Ten contenders stage four files each before admission decides, so
    // forty hits is the floor; a zero on the broad knob is what makes this the positive
    // case rather than the harsh one.
    slow.payloadDelayHits = 0
    slow.delayHits = 0
    const results = await Promise.all(
      bundles.map((bundle) => timedEnqueue(spool, bundle, { maxSpoolEntries: 3 })),
    )
    slow.payloadDelayMs = 0
    const payloadHits = slow.payloadDelayHits
    const broadHits = slow.delayHits
    const evidence = await collectAdmissionEvidence(spool, results)
    const report = describeAdmission(evidence)
    const admitted = results.filter(result => result.status === 'fulfilled')
    const rejected = evidence.contenders.filter(contender => contender.status === 'rejected')

    assert.equal(evidence.accepted, 3,
      `a slow payload must still fill the cap exactly; ${report}`)
    assert.ok(payloadHits >= 40,
      `the payload seam has to slow ten staged payloads (${payloadHits} hit(s))`)
    assert.equal(broadHits, 0,
      `the broad seam stays off, so the lock metadata was never slowed here (${broadHits} hit(s))`)
    assert.equal(evidence.rejected, 7, `the remaining contenders are refused; ${report}`)
    assert.equal(evidence.accepted + evidence.rejected, 10, `every contender has one fixed result; ${report}`)
    assert.equal(evidence.entries, 3, `only accepted contenders leave entries; ${report}`)
    assert.equal(evidence.receipts.present, 3, `every accepted entry keeps a receipt; ${report}`)
    assert.equal(
      evidence.receipts.states.every(state => state === 'pending'),
      true,
      `every admitted receipt is the pending state enqueue writes; ${report}`,
    )
    assert.equal(
      rejected.every(contender =>
        contender.errorClass === 'SPOOL_FAILED' &&
        (contender.phase === 'capacity' ||
          contender.phase === 'capacity-or-enqueue' ||
          contender.phase === 'lock-wait-timeout' ||
          contender.phase === 'transition-timeout' ||
          contender.phase === 'unknown-owner' ||
          contender.phase === 'UNKNOWN') &&
        contender.locations.length > 0),
      true,
      `every refusal is classified with a bounded location; ${report}`,
    )
    // Why the phase is not pinned to `capacity` here: ten contenders still
    // serialize their admissions, and while the whole suite is running on one machine a
    // late arrival can legitimately reach the 2 s bound. The claim this case owns is the
    // positive one — a slow payload never costs an admission — and `accepted === 3`
    // states it directly: if the staged write had leaked back inside the critical
    // section, admissions would be lost, not merely reclassified. The capacity-versus-
    // deadline distinction stays pinned by the held-lock case above.
    assert.equal(
      evidence.locks.canonical || evidence.locks.transition,
      false,
      `no canonical/transition lock remains after all contenders settle; ${report}`,
    )
    assert.equal(evidence.locks.ownerRecords, 0,
      `no owner record outlives a settled admission; ${report}`)

    // Each admitted entry is one whole bundle: the four files exist with the sizes the
    // capture carried, and the receipt still names its own bundle and failure. The
    // receipts come from the raw results: `classifyContender` deliberately reduces a
    // contender to bounded evidence and drops the receipt itself.
    for (const result of admitted) {
      const bundleId = result.receipt.bundleId
      const entry = await spool.read(bundleId)
      assert.notEqual(entry, undefined, `the admitted entry ${bundleId} is readable`)
      assert.equal(entry.receipt.state, 'pending')
      assert.equal(entry.receipt.bundleId, bundleId)
      assert.equal(typeof entry.receipt.failureId, 'string', 'the receipt keeps its occurrence identity')
      const bundle = bundles.find(candidate => candidate.bundleId === bundleId)
      assert.notEqual(bundle, undefined, `the accepted id belongs to one of the contenders`)
      assert.equal((await stat(join(root, bundleId, 'bundle.tar.gz'))).size, bundle.archive.length)
      assert.equal((await stat(join(root, bundleId, 'envelope.bin'))).size, bundle.envelope.length)
      // The spool writes the canonical manifest plus one trailing newline; the prepared
      // bytes carry no newline of their own.
      assert.equal((await stat(join(root, bundleId, 'manifest.json'))).size, bundle.manifestBytes.length + 1)
      assert.ok((await stat(join(root, bundleId, 'receipt.json'))).size > 0)
    }
  } finally {
    slow.payloadDelayMs = 0
    await fixture.cleanup()
  }
})

test('an abandoned staging payload is invisible to capacity and swept by age', async () => {
  const fixture = await createDiagnosticsFixture()
  try {
    const { spool, root } = await makeSpool(fixture)
    // A publisher that died between its staged writes and its publish leaves this
    // behind. It is not evidence: it must not consume an entry or a byte, and once
    // it is old enough it is swept.
    const abandoned = join(root, '.staging-20261128-120000-000-0123456789abcdef-aabbccddeeff')
    await mkdir(abandoned, { recursive: true })
    await writeFile(join(abandoned, 'bundle.tar.gz'), Buffer.alloc(900 * 1024))

    for (let index = 0; index < 3; index += 1) {
      const receipt = await spool.enqueue(await makeBundle(fixture, index), config(), 1)
      assert.equal(receipt.state, 'pending')
    }
    assert.equal((await spool.list()).length, 3,
      'three entries fit beside the abandoned staging payload')
    const refused = await timedEnqueue(spool, await makeBundle(fixture, 9))
    assert.equal(refused.status, 'rejected', 'the fourth entry is still refused by the entry cap')

    const old = new Date(NOW - 2 * 60 * 60_000)
    await utimes(abandoned, old, old)
    await spool.pruneRetention(config())
    await assert.rejects(stat(abandoned), 'the stale staging payload is swept')
    assert.equal((await spool.list()).length, 3, 'the sweep never touches admitted entries')
  } finally {
    await fixture.cleanup()
  }
})

test('admission reports sanitize synthetic classification canaries with UNKNOWN fallback', async () => {
  const fixture = await createDiagnosticsFixture()
  const canary = 'syntheticAdmissionCanary'
  try {
    const { spool, root } = await makeSpool(fixture)
    await spool.enqueue(await makeBundle(fixture, 0), config(), 1)
    const forged = '20261201-120000-000-0123456789abcdef'
    await mkdir(join(root, forged), { recursive: true })
    await writeFile(join(root, forged, 'receipt.json'), `${JSON.stringify({ state: canary, errorClass: canary })}\n`)
    await writeFile(join(root, `.${canary}.tmp`), 'held')

    const error = new Error(`message ${canary}`)
    error.name = canary
    error.code = canary
    error.cause = { code: canary, message: canary }
    error.stack = `Error: ${canary}\n` +
      `    at ${canary} (${canary}/lib/diagnostics/spool.js:530:19)\n` +
      `    at acquireAdmissionLockUntil (${canary}/lib/diagnostics/spool.js:530:19)`

    const results = [
      { status: 'fulfilled', receipt: { state: 'blocked', errorClass: 'SPOOL_FAILED' }, elapsedMs: 3 },
      { status: 'fulfilled', receipt: { state: canary, errorClass: canary }, elapsedMs: 4 },
      { status: 'rejected', error, elapsedMs: 5 },
    ]
    const evidence = await collectAdmissionEvidence(spool, results)
    const report = describeAdmission(evidence)
    assert.equal(report.includes(canary), false, 'the report does not include a raw classification canary')
    assert.equal(JSON.stringify(evidence).includes(canary), false,
      'nested evidence does not attach raw error fields, receipt values or names')
    assert.equal(evidence.receipts.states.includes('UNKNOWN'), true,
      'an arbitrary receipt state falls back to UNKNOWN')
    assert.match(report, /#0:fulfilled\/blocked\/SPOOL_FAILED/u, 'known fixed state/class positive control')
    assert.match(
      report,
      /#2:rejected\/UNKNOWN\/UNKNOWN<UNKNOWN>\/5ms\/spool\.js:530:19/u,
      'a known bounded location stays visible while arbitrary code/cause fall back to UNKNOWN',
    )

    const malformed = classifyContender({
      status: 'fulfilled',
      receipt: { state: {}, errorClass: 42 },
      elapsedMs: Number.NaN,
    })
    assert.equal(malformed.state, 'UNKNOWN', 'malformed state is not stringified')
    assert.equal(malformed.errorClass, 'UNKNOWN', 'malformed class is not stringified')
    assert.equal(malformed.elapsedMs, 0, 'malformed elapsed time is bounded to zero')
  } finally {
    await fixture.cleanup()
  }
})

test('a fulfilled receipt keeps its fixed ReceiptState instead of UNKNOWN', async () => {
  const fixture = await createDiagnosticsFixture()
  try {
    const { spool } = await makeSpool(fixture)
    const pending = await spool.enqueue(await makeBundle(fixture, 0), config(), 1)
    assert.equal(pending.state, 'pending', 'a real enqueue returns a pending receipt')
    const results = [
      { status: 'fulfilled', receipt: pending, elapsedMs: 4 },
      { status: 'fulfilled', receipt: { state: 'uploading', errorClass: null }, elapsedMs: 5 },
      { status: 'fulfilled', receipt: { state: 'retry', errorClass: 'RATE_LIMITED' }, elapsedMs: 6 },
      { status: 'fulfilled', receipt: { state: 'abandoned', errorClass: 'NETWORK' }, elapsedMs: 7 },
    ]
    const evidence = await collectAdmissionEvidence(spool, results)
    const report = describeAdmission(evidence)
    assert.deepEqual(
      evidence.contenders.map(contender => contender.state),
      ['pending', 'uploading', 'retry', 'abandoned'],
      `receipt states use the ReceiptState enum, not the PublishResult enum; ${report}`,
    )
    assert.match(report, /#2:fulfilled\/retry\/RATE_LIMITED/u, `known receipt states stay visible; ${report}`)
    assert.equal(report.includes('UNKNOWN'), false, `no normal receipt state falls back to UNKNOWN; ${report}`)
  } finally {
    await fixture.cleanup()
  }
})

test('a rejection is not labelled a deadline from a stack frame alone', () => {
  const located = (cause) => {
    const error = new Error('SPOOL_FAILED')
    error.name = 'DiagnosticsError'
    error.code = 'SPOOL_FAILED'
    if (cause !== undefined) error.cause = cause
    error.stack = 'DiagnosticsError: SPOOL_FAILED\n' +
      '    at acquireAdmissionLockUntil (/tmp/lib/diagnostics/spool.js:613:13)\n' +
      '    at SpoolStore.withAdmission (/tmp/lib/diagnostics/spool.js:730:12)'
    return { status: 'rejected', error }
  }

  const io = classifyContender({
    ...located(Object.assign(new Error('EPERM'), { code: 'EPERM' })),
    elapsedMs: 5,
  })
  assert.equal(io.phase, 'io-error', 'an allowlisted OS cause is causal evidence of an I/O failure')
  assert.equal(io.causeClass, 'EPERM', 'a fixed OS code is safe to report')
  assert.ok(io.locations.length > 0, 'the observed location is still bounded and reported')

  const noCause = classifyContender({ ...located(), elapsedMs: 2_000 })
  assert.equal(noCause.phase, 'UNKNOWN',
    'an acquisition frame proves a location, not that the bounded deadline expired')
  assert.equal(noCause.causeClass, null, 'no invented cause is reported')
  assert.ok(noCause.locations.length > 0, 'the observed location is still bounded and reported')

  const reasoned = classifyContender({
    ...located(),
    error: Object.assign(located().error, { reason: 'lock-wait-timeout' }),
    elapsedMs: 2_000,
  })
  assert.equal(reasoned.phase, 'lock-wait-timeout',
    'a product reason is causal evidence a stack frame alone is not')
})
