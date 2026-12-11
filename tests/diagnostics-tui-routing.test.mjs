/**
 * G6/M6 — live/replay and causal pairing through the real TUI routing.
 *
 * These tests drive `SshTui.handleSessionEvent`, `SshTui.handleError` (the
 * `agent/error` listener) and `replayHistory`, then wait for the real spool
 * publish path to finish. They are not a reproduction of the upstream Host's
 * ordering; they pin the application boundary the Host calls.
 *
 * Completion is the producer's own settlement, not a directory count: the TUI
 * handler is fire-and-forget and `SpoolStore.enqueue` creates the entry
 * directory before it writes the payload, manifest, envelope and receipt. A
 * producer can also be started but have written nothing yet, which no
 * filesystem probe can see. `waitForSettledCaptures` therefore waits for the
 * actual `publishDiagnosticFailure` promises and only then validates every
 * durable payload/identity; `withDiagnostics` releases test-owned gates, drains
 * those promises, restores the environment and removes the fixture — in that
 * order, including on the failure path. `pending`/`uploading` receipts are
 * accepted when their producer settled that way (for example, queued behind an
 * active upload lease); an open lease with no unsettled producer is a drain
 * failure, never a success.
 *
 * A stored rejection is a *result-validity* failure, not a settlement-safety
 * decision: it is reported only after every recorded producer has settled. A
 * live producer at teardown time (a settlement timeout, or any record whose
 * settlement is unknown) is the unsafe case: the fixture and environment are
 * retained and the rest of this process is poisoned, whatever error the drain
 * would otherwise report. Later fixture attempts fail before they can reset the
 * observer or rebind `process.env`; only a fresh test process starts clean.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { register } from 'node:module'
import { join } from 'node:path'

import { resetDiagnosticsStateForTests } from '../lib/diagnostics/index.js'
import { createDiagnosticsFixture, envFor } from './helpers/diagnostics-fixture.mjs'
import { DiagnosticsMockServer } from './helpers/diagnostics-server.mjs'

/*
 * F1O test-only publish observer.
 *
 * The TUI starts a capture with `void publishDiagnosticFailure(...)`, so the
 * test has no handle on the real promise. A filesystem-only oracle can miss a
 * producer that has been started but has not written its first byte yet. This
 * module hook redirects *only* the `./diagnostics/index.js` import made by
 * `lib/tui.js`: the wrapper delegates to the real implementation, records the
 * original promise (fulfilment and rejection with an explicit discriminator),
 * and can hold the call in a test-owned gate *before* the real function's first
 * await. Nothing in production is replaced or mocked. Both TUI publish call
 * sites (`handleError` and the turn/end branch of `handleSessionEvent`) use this
 * same import.
 */
const OBSERVER_KEY = Symbol.for('dsh-ssh-tui.test.diagnostics-publish-observer')
const REAL_DIAGNOSTICS_URL = new URL('../lib/diagnostics/index.js', import.meta.url).href

/*
 * F1P suite-isolation guard.
 *
 * A settlement timeout means a real publish promise is still outstanding. The
 * old teardown only threw from that one test, so node:test continued with the
 * next top-level test, which called `observer.reset()`, created another
 * fixture and rebound `process.env` while the first producer was still live.
 * The live record was erased and its eventual write went to the next fixture's
 * environment.
 *
 * Once teardown observes any live producer inside a fixture, this process is
 * poisoned for the rest of the test file: every reset, environment bind and new
 * fixture is refused even after that producer settles, because the retained
 * fixture/environment evidence may no longer be at the path a later fixture
 * would reuse. Only a fresh process starts clean.
 */
const suiteState = { poisoned: undefined, activeFixture: undefined }

function suitePoisonedError() {
  const error = new Error(
    `diagnostics suite is poisoned by an unsafe settlement timeout at ${suiteState.poisoned.at}` +
    ` (retained fixture path withheld, ${suiteState.poisoned.liveRecords} live publish promise(s)); ` +
    'refusing to reset the observer, rebind the environment or create another fixture',
  )
  error.code = 'F1P_SUITE_POISONED'
  error.fixtureRetained = true
  error.poisoned = suiteState.poisoned
  return error
}

function assertSuiteAvailable() {
  if (suiteState.poisoned !== undefined) throw suitePoisonedError()
}

function poisonSuite(error, records) {
  if (suiteState.poisoned !== undefined) return
  suiteState.poisoned = {
    at: new Date().toISOString(),
    code: typeof error.code === 'string' && /^F1[OP]_[A-Z_]+$/u.test(error.code) ? error.code : 'UNKNOWN',
    liveRecords: records.filter(record => record.settled !== true).length,
    fixtureRetained: suiteState.activeFixture !== undefined,
  }
}

const observer = (() => {
  const existing = globalThis[OBSERVER_KEY]
  if (existing !== undefined) return existing
  const state = {
    records: [],
    gates: [],
    nextGate: undefined,
    holdNext(options = {}) {
      const gate = {
        record: undefined,
        released: false,
        started: deferred(),
        // Explicit discriminator: a rejection reason can be `undefined`, so the
        // seam must say whether this producer rejects, not infer it from the
        // value that eventually arrives.
        reject: Object.prototype.hasOwnProperty.call(options, 'rejectWith'),
        rejectWith: options.rejectWith,
      }
      gate.promise = new Promise(resolve => { gate.open = resolve })
      gate.release = () => {
        if (gate.released) return
        gate.released = true
        gate.open()
      }
      state.gates.push(gate)
      state.nextGate = gate
      return gate
    },
    releaseGates() {
      for (const gate of state.gates) gate.release()
      state.gates.length = 0
      state.nextGate = undefined
    },
    reset() {
      assertSuiteAvailable()
      state.records.length = 0
      state.gates.length = 0
      state.nextGate = undefined
    },
  }
  globalThis[OBSERVER_KEY] = state
  return state
})()

const OBSERVER_WRAPPER_URL = 'data:text/javascript;base64,' + Buffer.from(`
import * as real from ${JSON.stringify(REAL_DIAGNOSTICS_URL)}
export * from ${JSON.stringify(REAL_DIAGNOSTICS_URL)}
const state = globalThis[Symbol.for('dsh-ssh-tui.test.diagnostics-publish-observer')]
export function publishDiagnosticFailure(context, options) {
  const record = {
    context,
    startedAt: Date.now(),
    settled: false,
    rejected: false,
    promise: undefined,
  }
  state.records.push(record)
  const gate = state.nextGate
  state.nextGate = undefined
  let promise
  if (gate !== undefined && !gate.released) {
    gate.record = record
    gate.started.resolve(record)
    promise = gate.promise.then(() => {
      if (gate.reject) return Promise.reject(gate.rejectWith)
      return real.publishDiagnosticFailure(context, options)
    })
  } else {
    promise = real.publishDiagnosticFailure(context, options)
  }
  record.promise = promise
  promise.then(
    value => { record.settled = true; record.settledAt = Date.now(); record.value = value },
    error => { record.settled = true; record.settledAt = Date.now(); record.rejected = true; record.error = error },
  )
  return promise
}
`).toString('base64')

register('data:text/javascript;base64,' + Buffer.from(`
export async function resolve(specifier, context, nextResolve) {
  if (specifier === './diagnostics/index.js' && context.parentURL?.endsWith('/lib/tui.js')) {
    return { url: ${JSON.stringify(OBSERVER_WRAPPER_URL)}, shortCircuit: true }
  }
  return nextResolve(specifier, context)
}
`).toString('base64'))

const { SshTui } = await import('../lib/tui.js')

const RECEIPT_SCHEMA = 'dsh-ssh-tui/diagnostics-receipt/v1'
const MANIFEST_SCHEMA = 'dsh-ssh-tui/diagnostics-manifest/v1'
const ENTRY_NAME = /^[0-9]{8}-[0-9]{6}-[0-9]{3}-[0-9a-f]{16}$/
const FAILURE_ID = /^[0-9a-f]{64}$/
const REQUIRED_PAYLOAD = ['bundle.tar.gz', 'manifest.json', 'envelope.bin', 'receipt.json']
// A producer that settled with a queued/pending receipt is durable for the next
// start; only the producer's promise, not this string, says whether it is done.
const RECEIPT_STATES = new Set([
  'pending', 'uploading', 'retry', 'abandoned', 'blocked', 'disabled',
  'verified', 'uploaded', 'envelope-verified', 'destination-changed',
])
// Fixed categories emitted by src/diagnostics/index.ts. Anything else is
// reduced to UNKNOWN; a raw state/class string is never copied into a report.
const RESULT_STATES = new Set(['disabled', 'blocked', 'queued', 'uploaded', 'verified', 'failed'])
const RESULT_ERROR_CLASSES = new Set([
  'DISABLED', 'NOT_CONFIGURED', 'CONFIG_INVALID', 'PUBLIC_ENDPOINT_REFUSED', 'TLS_FAILED',
  'PIN_MISMATCH', 'AUTH_FAILED', 'SESSION_FAILED', 'AUTH_REPLAY_REFUSED', 'REDIRECT_REFUSED',
  'TOO_LARGE', 'REDACTION_BLOCKED', 'INTEGRITY_FAILED', 'DOWNLOAD_FAILED', 'NETWORK', 'TIMEOUT',
  'RATE_LIMITED', 'SERVER_ERROR', 'CLIENT_ERROR', 'SPOOL_FAILED', 'DESTINATION_CHANGED',
  'UNSUPPORTED', 'DEDUPED', 'EXPIRED',
])
const BUNDLE_KINDS = new Set(['turn-error', 'boot-error', 'probe-failure'])
const REJECTION_NAMES = new Set([
  'Error', 'TypeError', 'RangeError', 'SyntaxError', 'ReferenceError', 'EvalError',
  'URIError', 'AggregateError', 'DiagnosticsError',
])

function deferred() {
  let resolve
  const promise = new Promise(done => { resolve = done })
  return { promise, resolve }
}

/** Bound a test barrier so a receiver that never sees the request fails loudly. */
function withTimeout(promise, ms, label) {
  let timer
  const timeout = new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms waiting for ${label}`)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

/**
 * Real mTLS receiver whose first request is held at a test-controlled barrier.
 * The producer has already enqueued the capture when that request arrives, so
 * `received` marks "directory and receipt visible, publish still running".
 */
class GatedDiagnosticsServer extends DiagnosticsMockServer {
  constructor(options) {
    super(options)
    this.received = deferred()
    this.gate = deferred()
    this.heldRequest = false
  }

  release() {
    this.gate.resolve()
  }

  async handle(req, res) {
    if (!this.heldRequest) {
      this.heldRequest = true
      this.received.resolve()
      await this.gate.promise
    }
    return await super.handle(req, res)
  }
}

/**
 * Receiver whose first request is held for a fixed, test-controlled interval
 * instead of a release gate. Teardown releases test-owned gates itself; this
 * receiver keeps one real producer visibly mid-publish for whichever side of
 * the settlement bound the test is measuring.
 */
class SlowFirstRequestServer extends DiagnosticsMockServer {
  constructor(options) {
    super(options)
    this.received = deferred()
    this.holdMs = 0
    this.heldRequest = false
  }

  async handle(req, res) {
    if (!this.heldRequest) {
      this.heldRequest = true
      this.received.resolve()
      if (this.holdMs > 0) await new Promise(resolve => setTimeout(resolve, this.holdMs))
    }
    return await super.handle(req, res)
  }
}

function serverFor(fixture, ServerClass) {
  return new ServerClass({
    caPem: fixture.caPem,
    serverCertPem: fixture.serverCertPem,
    serverKeyPem: fixture.serverKeyPem,
    clientSpki: fixture.clientSpki,
    clientEd25519PublicKey: fixture.ed.publicKey,
    serverEd25519PrivateKey: fixture.serverEd.privateKey,
    recipientPrivateKey: fixture.x.privateKey,
  })
}

async function readJson(path) {
  let raw
  try {
    raw = await readFile(path, 'utf8')
  } catch {
    return undefined
  }
  try {
    return JSON.parse(raw)
  } catch {
    return undefined
  }
}

function validDurableReceipt(receipt, name) {
  return receipt !== undefined &&
    receipt !== null &&
    receipt.schema === RECEIPT_SCHEMA &&
    receipt.bundleId === name &&
    typeof receipt.failureId === 'string' && FAILURE_ID.test(receipt.failureId) &&
    typeof receipt.createdAt === 'string' &&
    typeof receipt.updatedAt === 'string' &&
    Number.isSafeInteger(receipt.attempts) &&
    RECEIPT_STATES.has(receipt.state)
}

/**
 * Read one spool entry without assuming the directory is quiescent. Missing
 * files and a receipt caught in the Windows remove+rename window are reported
 * as "not durable", never as a test failure. A `pending` receipt is durable:
 * the producer may have settled queued behind another upload's lease.
 */
async function inspectEntry(env, name) {
  const dir = join(env.DSH_DIAGNOSTICS_SPOOL_DIR, name)
  const names = await readdir(dir).catch(() => undefined)
  if (names === undefined) return { name, dir, complete: false, reason: 'entry-vanished' }
  if (names.some(file => file.endsWith('.tmp'))) {
    return { name, dir, complete: false, reason: 'atomic-write-in-progress' }
  }
  const missing = REQUIRED_PAYLOAD.filter(file => !names.includes(file))
  if (missing.length > 0) return { name, dir, complete: false, reason: `payload-missing:${missing.join(',')}` }
  const receipt = await readJson(join(dir, 'receipt.json'))
  if (receipt === undefined) return { name, dir, complete: false, reason: 'receipt-unreadable' }
  if (!validDurableReceipt(receipt, name)) {
    return { name, dir, complete: false, receipt, reason: `receipt-${receipt?.state ?? 'invalid'}` }
  }
  return { name, dir, complete: true, receipt }
}

async function inspectSpool(env) {
  const root = env.DSH_DIAGNOSTICS_SPOOL_DIR
  const names = await readdir(root).catch(() => undefined)
  if (names === undefined) {
    return {
      rootExists: false, entries: [], lease: false, admission: false,
      transition: false, ownerRecords: 0, tmp: [],
    }
  }
  const entries = []
  for (const name of names.filter(candidate => ENTRY_NAME.test(candidate)).sort()) {
    entries.push(await inspectEntry(env, name))
  }
  return {
    rootExists: true,
    entries,
    lease: names.includes('.lease.json'),
    admission: names.includes('.admission.lock'),
    transition: names.includes('.admission.lock.transition'),
    ownerRecords: names.filter(name => name.startsWith('.admission.lock.owner-')).length,
    tmp: names.filter(name => name.endsWith('.tmp')),
  }
}

// Only these fixed values may appear in a failure report. Arbitrary strings
// (an error name/code, a receipt state/errorClass, a context kind, a path or a
// frame name) are reduced to UNKNOWN instead of being copied.
function fixedValue(value, allowed) {
  return typeof value === 'string' && allowed.has(value) ? value : 'UNKNOWN'
}

function fixedErrorClass(value) {
  if (value === undefined || value === null) return 'none'
  return fixedValue(value, RESULT_ERROR_CLASSES)
}

function fixedReceiptState(receipt) {
  return receipt === undefined ? 'absent' : fixedValue(receipt?.state, RECEIPT_STATES)
}

function boundedElapsed(record) {
  const end = Number.isFinite(record.settledAt) ? record.settledAt : Date.now()
  const start = Number.isFinite(record.startedAt) ? record.startedAt : end
  const elapsed = end - start
  return Number.isFinite(elapsed) && elapsed >= 0 ? Math.min(Math.round(elapsed), 86_400_000) : 0
}

function recordStatus(record) {
  if (record.rejected === true) return 'rejected'
  return record.settled === true ? 'fulfilled' : 'unsettled'
}

function describeResult(record) {
  if (record.rejected === true) return `class=${rejectionClass(record.error)}`
  if (record.settled !== true) return 'pending'
  const value = record.value
  if (value === undefined) return 'no-result'
  const result = value !== null && typeof value === 'object' ? value : undefined
  return `state=${fixedValue(result?.state, RESULT_STATES)} ` +
    `errorClass=${fixedErrorClass(result?.errorClass)} ` +
    `receipt=${result?.receipt === undefined ? 'absent' : `present[${fixedReceiptState(result.receipt)}]`}`
}

/** One producer, reduced to fixed classification, presence and elapsed time. */
function describeRecord(record) {
  return `kind=${fixedValue(record.context?.kind, BUNDLE_KINDS)}:status=${recordStatus(record)}:` +
    `${describeResult(record)}:elapsed=${boundedElapsed(record)}ms`
}

function describeRecords(records) {
  return records.map(describeRecord).join('; ')
}

function boundedEntryReason(entry) {
  if (entry.reason === 'entry-vanished' ||
    entry.reason === 'atomic-write-in-progress' ||
    entry.reason === 'receipt-unreadable') {
    return entry.reason
  }
  if (typeof entry.reason === 'string' && entry.reason.startsWith('payload-missing')) return 'payload-missing'
  if (typeof entry.reason === 'string' && entry.reason.startsWith('receipt-')) {
    return `receipt-state:${fixedValue(entry.receipt?.state, RECEIPT_STATES)}`
  }
  return 'unreadable'
}

function describeSpool(snapshot) {
  if (snapshot === undefined) return 'spool unreadable'
  if (!snapshot.rootExists) return 'spool root absent'
  const entries = snapshot.entries
    .map((entry, index) => `#${index}[${entry.complete
      ? `durable:${fixedReceiptState(entry.receipt)}`
      : boundedEntryReason(entry)}]`)
    .join(', ')
  return `lease=${snapshot.lease === true} admission=${snapshot.admission === true} ` +
    `transition=${snapshot.transition === true} ownerRecords=${snapshot.ownerRecords ?? 0} ` +
    `tmp=${snapshot.tmp.length} entries=[${entries}]`
}

/** Bounded, sanitized class of a rejection reason (never the raw value). */
function rejectionClass(reason) {
  if (reason === undefined) return 'undefined'
  if (reason === null) return 'null'
  if (typeof reason !== 'object') return typeof reason
  const rawName = reason.name === undefined ? 'Error' : reason.name
  const name = typeof rawName === 'string' && REJECTION_NAMES.has(rawName) ? rawName : 'UNKNOWN'
  if (name === 'UNKNOWN') return 'UNKNOWN'
  const code = typeof reason.code === 'string' && RESULT_ERROR_CLASSES.has(reason.code)
    ? reason.code
    : undefined
  return code === undefined ? name : `${name}/${code}`
}

function rejectedRecords(records) {
  return records.filter(record => record.rejected === true)
}

/**
 * Register a producer that has really rejected (including `undefined`) without
 * routing a synthetic failure through the TUI. The real producer in each mixed
 * case is still the TUI's own publish promise; this record only supplies the
 * result-validity half the old helper short-circuited on.
 */
function injectRejectedRecord(reason) {
  const promise = Promise.reject(reason)
  promise.catch(() => {})
  const record = {
    context: { kind: 'turn-error' },
    startedAt: Date.now(),
    settled: true,
    rejected: true,
    error: reason,
    promise,
  }
  observer.records.push(record)
  return record
}

/**
 * A stored rejection is not a legitimate queued/blocked result: those fulfil
 * with a `state`. An unexpected rejection means the producer did not complete
 * its durable handoff, so an empty spool must never turn it into expected-zero
 * success. This is the *result validity* check, not the settlement-safety one:
 * callers must run it only after every recorded producer has settled.
 */
function assertNoRejectedPublishes(records) {
  const rejected = rejectedRecords(records)
  if (rejected.length === 0) return
  const classes = rejected.map(record => rejectionClass(record.error))
  const error = new Error(
    `diagnostics publish rejected unexpectedly: ${rejected.length}/${records.length} ` +
    `classes=[${classes.join(', ')}] producers=[${describeRecords(records)}]`,
  )
  error.code = 'F1P_PUBLISH_REJECTED'
  error.rejectedCount = rejected.length
  error.rejectionClasses = classes
  error.producerResults = records.map(describeRecord)
  throw error
}

function settlementTimeout(records, timeoutMs) {
  const pending = records.filter(record => !record.settled)
  const rejected = rejectedRecords(records)
  const classes = rejected.map(record => rejectionClass(record.error))
  const error = new Error(
    `diagnostics publish settlement timed out after ${timeoutMs}ms: ` +
    `${pending.length}/${records.length} unsettled [${describeRecords(pending)}]` +
    `; ${rejected.length} already rejected classes=[${classes.join(', ') || 'none'}]`,
  )
  error.code = 'F1O_PUBLISH_SETTLEMENT_TIMEOUT'
  error.rejectedCount = rejected.length
  error.rejectionClasses = classes
  error.producerResults = records.map(describeRecord)
  error.liveRecords = pending.length
  if (suiteState.activeFixture !== undefined) poisonSuite(error, records)
  return error
}

/**
 * Wait for the actual publish promises recorded by the test-only observer.
 * A record is pushed synchronously before the real implementation's first
 * await, so a producer that has not written anything yet is still counted.
 *
 * Settlement safety and result validity are separate: a stored rejection is
 * reported only after every recorded producer has settled. Reporting it while
 * another producer is still live would let teardown restore the environment and
 * remove the fixture under that producer (the F1P defect this replaces).
 */
async function waitForPublishSettlement(timeoutMs) {
  const deadline = Date.now() + timeoutMs
  let seen = -1
  for (;;) {
    const records = observer.records
    const pending = records.filter(record => !record.settled)
    if (pending.length === 0 && records.length === seen) {
      // Drain is complete: only now is the result allowed to fail the test.
      assertNoRejectedPublishes(records)
      return records
    }
    seen = records.length
    if (pending.length > 0) {
      const remaining = deadline - Date.now()
      if (remaining <= 0) throw settlementTimeout(records, timeoutMs)
      try {
        await withTimeout(
          Promise.all(pending.map(record => record.promise.catch(() => {}))),
          remaining,
          `${pending.length} diagnostics publish promise(s)`,
        )
      } catch {
        throw settlementTimeout(records, timeoutMs)
      }
      continue
    }
    // One turn of the event loop catches a record pushed by a microtask after
    // the last promise settled; it is not a readiness poll.
    await new Promise(resolve => setImmediate(resolve))
  }
}

/**
 * Verify the committed receipt against the payload it names, and the verified
 * local copy when the receiver accepted it. This is identity/data validation,
 * not a readiness probe.
 */
async function verifyCommittedCapture(env, entry) {
  const { dir, name, receipt } = entry
  const manifest = await readJson(join(dir, 'manifest.json'))
  assert.equal(manifest?.schema, MANIFEST_SCHEMA, 'manifest schema')
  assert.equal(manifest?.bundleId, name, 'manifest belongs to this entry')
  assert.equal(receipt.bundleId, name, 'receipt belongs to this entry')
  assert.match(receipt.failureId, FAILURE_ID, 'receipt keeps a stable failure identity')
  const archive = await readFile(join(dir, 'bundle.tar.gz'))
  assert.equal(manifest.archive.bytes, archive.length, 'manifest archive size matches payload')
  assert.equal(
    manifest.archive.sha256,
    createHash('sha256').update(archive).digest('hex'),
    'manifest archive digest matches payload',
  )
  const envelope = await readFile(join(dir, 'envelope.bin'))
  assert.ok(envelope.length > 0, 'envelope payload is present')
  if (receipt.state === 'verified') {
    assert.equal(receipt.remote?.bundleId, name, 'remote locator names the same bundle')
    const verifiedDir = join(env.DSH_DIAGNOSTICS_VERIFIED_DIR, name)
    const verifiedReceipt = await readJson(join(verifiedDir, 'receipt.json'))
    assert.equal(verifiedReceipt?.state, 'verified', 'verified copy keeps a verified receipt')
    assert.equal(verifiedReceipt?.bundleId, name, 'verified copy belongs to this entry')
    assert.ok((await readdir(verifiedDir)).includes('bundle.tar.gz'), 'verified copy keeps the archive')
  }
  return { receipt, manifest }
}

/**
 * Inspect the spool after every producer has settled. There is no writer left,
 * so the snapshot is stable; exact count, payload completeness, receipt
 * identity and the absence of an admission lock or in-flight temp file are all
 * assertions. A lease left behind without an unsettled producer is reported,
 * never accepted as success.
 */
async function assertSettledSpool(env, expected, records = []) {
  const snapshot = await inspectSpool(env)
  const problems = []
  if (snapshot.lease) problems.push('lease=true')
  if (snapshot.admission) problems.push('admission=true')
  if (snapshot.transition) problems.push('transition=true')
  if (snapshot.tmp.length > 0) problems.push(`tmp=${snapshot.tmp.length}`)
  for (const [index, entry] of snapshot.entries.entries()) {
    if (!entry.complete) problems.push(`entry#${index}:${boundedEntryReason(entry)}`)
  }
  if (snapshot.entries.length !== expected) {
    problems.push(`expected ${expected} capture(s), got ${snapshot.entries.length}`)
  }
  if (problems.length > 0) {
    const error = new Error(
      `diagnostics drain failed: ${problems.join('; ')} (${describeSpool(snapshot)}; ` +
      `producers=[${describeRecords(records)}])`,
    )
    error.code = 'F1O_DRAIN_INCOMPLETE'
    error.expectedCaptures = expected
    error.actualCaptures = snapshot.entries.length
    error.producerResults = records.map(describeRecord)
    throw error
  }
  for (const entry of snapshot.entries) await verifyCommittedCapture(env, entry)
  return snapshot
}

async function drainDiagnostics(env, expected, timeoutMs) {
  const records = await waitForPublishSettlement(timeoutMs)
  return await assertSettledSpool(env, expected, records)
}

/** Bounded wait for exactly `want` durable captures, all producers settled. */
async function waitForSettledCaptures(env, want, timeoutMs = 10_000) {
  const records = await waitForPublishSettlement(timeoutMs)
  const snapshot = await assertSettledSpool(env, want, records)
  return snapshot.entries
}

/** Create a fixture only while no earlier unsafe timeout is still live. */
async function createGuardedFixture() {
  assertSuiteAvailable()
  return await createDiagnosticsFixture()
}

/** Rebind process.env for a fixture only while the suite is safe. */
function bindEnvironment(env) {
  assertSuiteAvailable()
  const saved = new Map()
  for (const [key, value] of Object.entries(env)) {
    saved.set(key, process.env[key])
    process.env[key] = value
  }
  return saved
}

/**
 * `options.captures` is the exact number of real captures the body may start;
 * it is asserted after every recorded publish promise settles. `options.server`
 * starts a receiver whose port is injected into the fixture environment. An
 * unsafe settlement timeout poisons the process instead of pretending teardown
 * is complete (see `suiteState`).
 */
async function withDiagnostics(fn, options = {}) {
  assertSuiteAvailable()
  observer.reset()
  const fixture = await createGuardedFixture()
  let server
  // One transport attempt: this suite measures routing/pairing and producer
  // completion, not the unrelated network retry/backoff loop. The real publish
  // path (enqueue -> rate limit -> lease -> transport -> receipt -> release)
  // still runs, and a reachable gated receiver still completes on attempt one.
  let env = envFor(fixture, { DSH_DIAGNOSTICS_MAX_ATTEMPTS: '1', ...options.env })
  if (options.server !== undefined) {
    server = serverFor(fixture, options.server)
    const { port } = await server.start()
    env = envFor(fixture, {
      DSH_DIAGNOSTICS_MAX_ATTEMPTS: '1',
      ...options.env,
      DSH_DIAGNOSTICS_PORT: String(port),
    })
  }
  const saved = bindEnvironment(env)
  suiteState.activeFixture = { fixture, env }
  let failure
  try {
    await fn(fixture, env, server)
  } catch (error) {
    failure = error
  }
  // Release every test-owned gate (a held publish, a parked receiver request)
  // before waiting: a producer blocked by the test is not an unfinished
  // production task yet.
  observer.releaseGates()
  server?.release?.()
  let drainFailure
  try {
    await drainDiagnostics(
      env,
      options.captures ?? 0,
      options.timeoutMs ?? (failure === undefined ? 10_000 : 20_000),
    )
  } catch (error) {
    drainFailure = error
  }
  // Settlement safety is "is any real recorded producer still live?", not
  // "which primary error did drain throw?". A stored rejection is a valid
  // primary failure only after every producer settled; if one is still live
  // (a timeout, or an unknown settled state) teardown must retain everything
  // and poison the suite regardless of the error code.
  const liveRecords = observer.records.filter(record => record.settled !== true)
  const unsafe = liveRecords.length > 0 || drainFailure?.code === 'F1O_PUBLISH_SETTLEMENT_TIMEOUT'
  if (unsafe) {
    const error = drainFailure ?? new Error(
      `diagnostics teardown left ${liveRecords.length} live publish promise(s) without a drain error`,
    )
    if (error !== drainFailure) error.code = 'F1P_TEARDOWN_LIVE_PRODUCER'
    const snapshot = await inspectSpool(env).catch(() => undefined)
    error.message += '; fixture retained (path withheld); ' +
      `live=${liveRecords.length}/${observer.records.length} ` +
      `[${describeRecords(liveRecords)}]; ${describeSpool(snapshot)}`
    // A producer is still live. Do not restore the environment or remove the
    // fixture under it; leave the evidence in place, poison every later fixture
    // attempt and fail closed.
    poisonSuite(error, observer.records)
    if (failure === undefined) failure = error
    else failure.drainError = error
    failure.fixtureRetained = true
    failure.liveRecords = liveRecords.length
    throw failure
  }
  if (drainFailure !== undefined) {
    if (failure === undefined) failure = drainFailure
    else failure.drainError = drainFailure
  }
  for (const [key, value] of saved) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  try {
    await fixture.cleanup()
  } catch (error) {
    if (failure === undefined) failure = error
    else failure.cleanupError = error
  }
  if (server !== undefined) {
    try {
      await server.stop()
    } catch (error) {
      if (failure === undefined) failure = error
      else failure.serverStopError = error
    }
  }
  suiteState.activeFixture = undefined
  if (failure !== undefined) throw failure
}

function createTui(events = []) {
  const ctx = { get: () => undefined, on() { return () => {} } }
  const agent = {
    id: 'main-session',
    options: {},
    status: 'idle',
    session: { id: 'main-session', seq: events.length, eventAt: index => events[index] },
    cancel() {},
  }
  const tui = new SshTui(ctx, agent, { sessionId: 'main-session', color: false, headlessDisplay: true })
  tui.write = () => {}
  tui.displayHost = {
    attached: true,
    pendingBytes: () => 0,
    sendStdout() {},
    sendGoodbye() {},
    close: async () => {},
  }
  return { tui, agent }
}

async function spoolIds(env) {
  const dir = env.DSH_DIAGNOSTICS_SPOOL_DIR
  return (await readdir(dir).catch(() => [])).filter(name => ENTRY_NAME.test(name))
}

const OBSERVED_ENTRY = '20261201-120000-000-0123456789abcdef'

/**
 * Seed one durable receipt without a producer. The count-failure report under
 * test is about the producer result the observer saw, so an identical on-disk
 * snapshot must not be the thing that distinguishes two outcomes.
 */
async function seedDurableReceipt(env, state = 'pending') {
  const dir = join(env.DSH_DIAGNOSTICS_SPOOL_DIR, OBSERVED_ENTRY)
  await mkdir(dir, { recursive: true })
  for (const file of REQUIRED_PAYLOAD) await writeFile(join(dir, file), file)
  await writeFile(join(dir, 'receipt.json'), `${JSON.stringify({
    schema: RECEIPT_SCHEMA,
    bundleId: OBSERVED_ENTRY,
    failureId: 'a'.repeat(64),
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
    attempts: 0,
    state,
  })}\n`)
  return OBSERVED_ENTRY
}

function settledValueRecord(value, kind = 'turn-error') {
  return {
    context: { kind },
    startedAt: Date.now() - 7,
    settled: true,
    settledAt: Date.now(),
    rejected: false,
    value,
    promise: Promise.resolve(value),
  }
}

/** Every string reachable from an emitted error/report, including nested causes. */
function diagnosticStrings(value, seen = new Set()) {
  const strings = []
  const walk = (current) => {
    if (typeof current === 'string') {
      strings.push(current)
      return
    }
    if (current === null || typeof current !== 'object' || seen.has(current)) return
    seen.add(current)
    if (current instanceof Error) {
      strings.push(current.message)
      if (typeof current.stack === 'string') strings.push(current.stack)
      if (current.cause !== undefined) walk(current.cause)
    }
    for (const key of Object.keys(current)) {
      strings.push(key)
      walk(current[key])
    }
  }
  walk(value)
  return strings
}

function assertNoCanary(value, canary) {
  assert.equal(
    diagnosticStrings(value).some(text => text.includes(canary)),
    false,
    'the emitted diagnostic leaked a synthetic canary value',
  )
}

const event = (type, data, seq) => ({ type, seq, time: Date.now(), data })
const turnStart = turn => event('turn/start', { turn }, turn * 10)
const turnEndError = turn => event('turn/end', {
  turn,
  reason: { kind: 'error', error: { message: `failure-${turn}` } },
}, turn * 10 + 1)

test('replaying one durable failure twice creates no capture and does not seed live pairing', async () => {
  await withDiagnostics(async (_fixture, env) => {
    const events = [turnStart(1), turnEndError(1)]
    const { tui, agent } = createTui(events)

    // The real resume entry point.
    await tui.replayHistory()
    assert.deepEqual(await waitForSettledCaptures(env, 0), [], 'a historical turn/end error is not a live capture')

    // Reattach/replay again: still history, not a second occurrence.
    await tui.replayHistory()
    assert.deepEqual(await waitForSettledCaptures(env, 0), [], 'replaying the same durable error twice is still zero captures')

    // A live failure after replay is exactly one capture; live pairing was not
    // poisoned or reset by the historical events.
    tui.handleError({ agent, error: new Error('live failure'), turn: 2 })
    await waitForSettledCaptures(env, 1)
    await tui.replayHistory()
    await waitForSettledCaptures(env, 1)
  }, { captures: 1 })
})

test('replay does not clear the live pairing token of an agent error', async () => {
  await withDiagnostics(async (_fixture, env) => {
    const history = [turnStart(1), turnEndError(1)]
    const { tui, agent } = createTui(history)

    // Live agent/error for turn 7: occurrence A, published now and waiting for
    // its paired turn/end.
    tui.handleError({ agent, error: new Error('turn 7 failure'), turn: 7 })
    await waitForSettledCaptures(env, 1)

    // A resume in the middle must not publish history or reset A's token.
    await tui.replayHistory()
    await waitForSettledCaptures(env, 1)

    // The real paired turn/end is the same occurrence: no second capture.
    tui.handleSessionEvent({ id: agent.id }, turnEndError(7))
    await waitForSettledCaptures(env, 1)
  }, { captures: 1 })
})

test('turn/end first then its agent error is exactly one capture', async () => {
  await withDiagnostics(async (_fixture, env) => {
    const { tui, agent } = createTui()
    tui.handleSessionEvent({ id: agent.id }, turnEndError(5))
    tui.handleError({ agent, error: new Error('paired agent error'), turn: 5 })
    await waitForSettledCaptures(env, 1)
  }, { captures: 1 })
})

test('agent error first then its turn/end is exactly one capture', async () => {
  await withDiagnostics(async (_fixture, env) => {
    const { tui, agent } = createTui()
    tui.handleError({ agent, error: new Error('paired agent error'), turn: 5 })
    tui.handleSessionEvent({ id: agent.id }, turnEndError(5))
    await waitForSettledCaptures(env, 1)
  }, { captures: 1 })
})

test('two independently numbered failures in adjacent turns are two captures', async () => {
  await withDiagnostics(async (_fixture, env) => {
    const { tui, agent } = createTui()
    // Start both before either settles: independent failures must not need the
    // first producer to finish before the second is even visible.
    tui.handleError({ agent, error: new Error('same signature'), turn: 7 })
    tui.handleError({ agent, error: new Error('same signature'), turn: 8 })
    const entries = await waitForSettledCaptures(env, 2)
    assert.equal(entries.length, 2, 'no cross-turn time-window collapse')
    assert.equal(new Set(entries.map(entry => entry.receipt.failureId)).size, 2, 'each turn has its own failure identity')
  }, { captures: 2 })
})

test('two unnumbered same-signature failures inside the old 10s window are two captures', async () => {
  await withDiagnostics(async (_fixture, env) => {
    const { tui, agent } = createTui()
    // Both are started inside the old window and overlap in time.
    tui.handleError({ agent, error: new Error('same signature') })
    tui.handleError({ agent, error: new Error('same signature') })
    const entries = await waitForSettledCaptures(env, 2)
    assert.equal(entries.length, 2, 'an unnumbered error has no safe pair and stays independent')
    assert.equal(new Set(entries.map(entry => entry.receipt.failureId)).size, 2, 'each occurrence has its own failure identity')
  }, { captures: 2 })
})

test('two failures in the same turn at different steps are two captures', async () => {
  await withDiagnostics(async (_fixture, env) => {
    const { tui, agent } = createTui()
    tui.handleError({ agent, error: new Error('step 1'), turn: 9, step: 1 })
    tui.handleError({ agent, error: new Error('step 2'), turn: 9, step: 2 })
    const entries = await waitForSettledCaptures(env, 2)
    assert.equal(entries.length, 2)
    assert.equal(new Set(entries.map(entry => entry.receipt.failureId)).size, 2)
  }, { captures: 2 })
})

test('a visible spool directory is not completion while the producer is gated', async () => {
  let server
  await withDiagnostics(async (_fixture, env, gated) => {
    server = gated
    const { tui, agent } = createTui()
    tui.handleError({ agent, error: new Error('gated failure'), turn: 11 })
    await withTimeout(gated.received.promise, 10_000, 'the gated receiver request')

    // The producer has enqueued and is blocked inside the real upload. The
    // directory and a pending receipt are visible, but the capture is not done:
    // a directory-count oracle would report success at exactly this point.
    const snapshot = await inspectSpool(env)
    assert.equal(snapshot.entries.length, 1, 'the entry directory is already visible')
    assert.equal(snapshot.entries[0].complete, true, 'every payload file is already durable')
    assert.equal(snapshot.entries[0].receipt?.state, 'pending', 'the receipt is still mid-publish')
    assert.equal(snapshot.lease, true, 'the producer still owns the publish lease')
    assert.equal(observer.records[0]?.settled, false, 'the real publish promise is still outstanding')

    gated.release()
    const [entry] = await waitForSettledCaptures(env, 1)
    const { receipt } = await verifyCommittedCapture(env, entry)
    assert.equal(receipt.state, 'verified', 'the receiver accepted the committed capture')
  }, { captures: 1, server: GatedDiagnosticsServer })
  assert.ok(server.requestCount >= 4, 'the real session/head/put/finalize path ran')
})

test('a producer held before its first visible write is tracked and settled before teardown', async () => {
  let server
  let record
  let error
  try {
    await withDiagnostics(async (_fixture, env, gated) => {
      server = gated
      const gate = observer.holdNext()
      const { tui, agent } = createTui()
      tui.handleError({ agent, error: new Error('held before first write'), turn: 21 })
      record = gate.record
      // The observer runs synchronously before the real implementation's first
      // await: the producer is already tracked while the spool is still empty.
      assert.equal(observer.records.length, 1, 'the publish call is observed before its first await')
      assert.equal(record?.settled, false, 'the real publish promise is still outstanding')
      assert.deepEqual(await spoolIds(env), [], 'no visible write while the gate is held')
      throw new Error('F1O sentinel: held before first write')
    }, { captures: 1, server: GatedDiagnosticsServer })
  } catch (caught) {
    error = caught
  }
  assert.match(error?.message ?? '', /F1O sentinel/)
  assert.equal(error?.drainError, undefined, 'teardown waited for the actual publish promise')
  assert.equal(error?.cleanupError, undefined, 'fixture cleanup did not race the producer')
  assert.equal(error?.serverStopError, undefined, 'receiver shut down cleanly')
  assert.equal(record?.value?.state, 'verified', 'the producer ran against a live fixture')
  assert.equal(server.bundles.size, 1, 'the real producer committed its upload before cleanup')
})

test('expected zero is exact even when the only producer was invisible at first', async () => {
  let error
  try {
    await withDiagnostics(async (_fixture, _env) => {
      observer.holdNext()
      const { tui, agent } = createTui()
      tui.handleError({ agent, error: new Error('unexpected producer'), turn: 22 })
      assert.equal(observer.records.length, 1, 'the producer is tracked before it writes')
      throw new Error('F1O sentinel: unexpected producer')
    }, { captures: 0 })
  } catch (caught) {
    error = caught
  }
  assert.match(error?.message ?? '', /F1O sentinel/)
  assert.match(error?.drainError?.message ?? '', /expected 0 capture\(s\), got 1/u)
  assert.equal(error?.cleanupError, undefined, 'cleanup is safe after the producer settled')
  assert.equal(observer.records[0]?.settled, true, 'the unexpected producer still settled before cleanup')
})

test('an empty spool with an active lease is not a successful drain', async () => {
  observer.reset()
  const fixture = await createGuardedFixture()
  try {
    const env = envFor(fixture)
    await mkdir(env.DSH_DIAGNOSTICS_SPOOL_DIR, { recursive: true })
    await writeFile(join(env.DSH_DIAGNOSTICS_SPOOL_DIR, '.lease.json'), `${JSON.stringify({
      owner: 'foreign-writer',
      expiresAt: Date.now() + 60_000,
    })}\n`)
    await assert.rejects(drainDiagnostics(env, 0, 50), /lease=true/u)
  } finally {
    await fixture.cleanup()
  }
})

test('an unsettled publish promise fails closed instead of passing an empty spool', async () => {
  observer.reset()
  observer.records.push({
    context: { kind: 'turn-error' },
    startedAt: Date.now(),
    settled: false,
    promise: new Promise(() => {}),
  })
  try {
    await assert.rejects(waitForPublishSettlement(30), error => {
      assert.equal(error.code, 'F1O_PUBLISH_SETTLEMENT_TIMEOUT')
      assert.match(error.message, /1\/1 unsettled/u)
      return true
    })
  } finally {
    observer.reset()
  }
})

test('an observed rejected publish promise cannot pass expected zero', async () => {
  observer.reset()
  const fixture = await createGuardedFixture()
  try {
    const env = envFor(fixture)
    await mkdir(env.DSH_DIAGNOSTICS_SPOOL_DIR, { recursive: true })
    // A rejection is stored on the record by the observer wrapper. It is not a
    // legitimate queued/blocked result (those fulfil with a state), so an
    // expected-zero drain must not accept the empty spool as success.
    observer.records.push({
      context: { kind: 'turn-error' },
      startedAt: Date.now(),
      settled: true,
      rejected: true,
      error: new Error('unexpected producer rejection'),
      promise: Promise.resolve(),
    })
    await assert.rejects(drainDiagnostics(env, 0, 100), error => {
      assert.equal(error.code, 'F1P_PUBLISH_REJECTED')
      assert.deepEqual(error.rejectionClasses, ['Error'])
      assert.equal(error.message.includes('unexpected producer rejection'), false,
        'the raw rejection message is not emitted')
      return true
    })
  } finally {
    observer.reset()
    await fixture.cleanup()
  }
})

test('a second failure behind the upload lease settles as a durable pending capture', async () => {
  let server
  await withDiagnostics(async (_fixture, env, gated) => {
    server = gated
    const { tui, agent } = createTui()
    tui.handleError({ agent, error: new Error('first held inside upload'), turn: 31 })
    await withTimeout(gated.received.promise, 10_000, 'the first gated receiver request')
    const first = await inspectSpool(env)
    assert.equal(first.entries[0].receipt?.state, 'pending')
    assert.equal(first.lease, true)

    // Give the second occurrence its own rate-limit slot so it reaches the real
    // lease path while the first upload is still held.
    resetDiagnosticsStateForTests({ instanceId: 'f1o-overlap-second' })
    tui.handleError({ agent, error: new Error('second while the first uploads'), turn: 32 })
    const secondRecord = observer.records[1]
    // Generous on purpose: this producer still runs its own capture — four
    // fsync-backed spool writes — before it can reach the queue. Five seconds was
    // measured short on a fully loaded Windows runner; the claim is the queued
    // state, not the latency.
    await withTimeout(secondRecord.promise, 60_000, 'the queued second publish')
    assert.equal(secondRecord.value?.state, 'queued', 'an active lease queues the second producer instead of waiting')
    const second = await inspectSpool(env)
    assert.equal(second.entries.length, 2, 'the queued capture is already durable')
    const pendingEntry = second.entries.find(entry => entry.receipt.state === 'pending')
    assert.ok(pendingEntry !== undefined, 'the second receipt stays pending for the next start')

    gated.release()
    const entries = await waitForSettledCaptures(env, 2)
    const states = entries.map(entry => entry.receipt.state).sort()
    assert.deepEqual(states, ['pending', 'verified'], 'one upload completed, one settled queued')
    assert.equal(new Set(entries.map(entry => entry.receipt.failureId)).size, 2, 'independent occurrences keep distinct identities')
  }, { captures: 2, server: GatedDiagnosticsServer })
  assert.equal(server.bundles.size, 1, 'the held upload was the only one the receiver saw')
})

test('the oracle requires the exact expected count after every producer settles', async () => {
  await withDiagnostics(async (_fixture, env) => {
    const gate = observer.holdNext()
    const { tui, agent } = createTui()
    tui.handleError({ agent, error: new Error('held first'), turn: 41 })
    tui.handleError({ agent, error: new Error('visible second'), turn: 42 })
    assert.equal(observer.records.length, 2, 'both producers are tracked before either is awaited')
    gate.release()
    await assert.rejects(
      waitForSettledCaptures(env, 1),
      /expected 1 capture\(s\), got 2/u,
      'a >= oracle would have accepted the first completed capture',
    )
    const entries = await waitForSettledCaptures(env, 2)
    assert.equal(new Set(entries.map(entry => entry.receipt.failureId)).size, 2)
  }, { captures: 2 })
})

test('teardown drains an in-flight producer before env restore and cleanup, even when the body fails', async () => {
  let server
  let error
  try {
    await withDiagnostics(async (_fixture, _env, gated) => {
      server = gated
      const { tui, agent } = createTui()
      tui.handleError({ agent, error: new Error('teardown race failure'), turn: 12 })
      await withTimeout(gated.received.promise, 10_000, 'the gated receiver request')
      // Leave both the publisher and the receiver gated: teardown owns releasing
      // test barriers before it waits on the real producer.
      throw new Error('F1N sentinel: body failed while the producer was in flight')
    }, { captures: 1, server: GatedDiagnosticsServer })
  } catch (caught) {
    error = caught
  }
  assert.match(error?.message ?? '', /F1N sentinel/)
  assert.equal(error?.drainError, undefined, 'teardown drained the in-flight capture')
  assert.equal(error?.cleanupError, undefined, 'fixture cleanup did not race the producer')
  assert.equal(error?.serverStopError, undefined, 'receiver shut down cleanly')
  assert.equal(server.bundles.size, 1, 'the real producer committed its upload before cleanup')
})

test('a rejection with an undefined reason is a rejection, not a settled success', async () => {
  observer.reset()
  const fixture = await createGuardedFixture()
  try {
    const env = envFor(fixture)
    await mkdir(env.DSH_DIAGNOSTICS_SPOOL_DIR, { recursive: true })
    // `error !== undefined` is not a rejection discriminator: the wrapper sees
    // a real rejection with `undefined` as its reason. Only the explicit
    // `rejected` flag says what happened, and an empty spool must not turn it
    // into expected-zero success.
    const gate = observer.holdNext({ rejectWith: undefined })
    const { tui, agent } = createTui()
    tui.handleError({ agent, error: new Error('normalized failure'), turn: 53 })
    const record = gate.record
    assert.equal(record?.settled, false, 'the rejection is recorded before release')
    gate.release()
    await withTimeout(record.promise.catch(() => {}), 60_000, 'the controlled rejection')
    assert.equal(record.settled, true)
    assert.equal(record.rejected, true, 'rejection is explicit even with an undefined reason')
    assert.equal(record.error, undefined)
    await assert.rejects(drainDiagnostics(env, 0, 100), error => {
      assert.equal(error.code, 'F1P_PUBLISH_REJECTED')
      assert.equal(error.rejectedCount, 1)
      assert.equal('rejections' in error, false, 'raw rejected values are not attached')
      assert.deepEqual(error.rejectionClasses, ['undefined'])
      return true
    })
  } finally {
    observer.reset()
    await fixture.cleanup()
  }
})

test('an identical one-receipt count failure distinguishes blocked admission from deduped pairing', async () => {
  observer.reset()
  const fixture = await createGuardedFixture()
  try {
    const env = envFor(fixture)
    const entryName = await seedDurableReceipt(env)
    const tmpCanary = 'syntheticRoutingTmpCanary'
    await writeFile(join(env.DSH_DIAGNOSTICS_SPOOL_DIR, `.${tmpCanary}.tmp`), 'held')

    observer.records.push(settledValueRecord({
      state: 'blocked',
      errorClass: 'SPOOL_FAILED',
      receipt: { state: 'blocked', errorClass: 'SPOOL_FAILED' },
    }))
    let blockedError
    try {
      await waitForSettledCaptures(env, 2)
    } catch (error) {
      blockedError = error
    }

    observer.records.length = 0
    observer.records.push(settledValueRecord({
      state: 'queued',
      errorClass: 'DEDUPED',
      receipt: { state: 'pending', errorClass: null },
    }))
    let dedupedError
    try {
      await waitForSettledCaptures(env, 2)
    } catch (error) {
      dedupedError = error
    }

    assert.ok(blockedError !== undefined, 'the blocked scenario reaches the actual count assertion')
    assert.ok(dedupedError !== undefined, 'the deduped scenario reaches the actual count assertion')
    assert.notEqual(
      blockedError.message,
      dedupedError.message,
      'a fulfilled blocked/SPOOL_FAILED result and a fulfilled queued/DEDUPED result must not be byte-identical',
    )
    assert.match(blockedError.message, /state=blocked/u, 'the blocked result state is reported')
    assert.match(blockedError.message, /SPOOL_FAILED/u, 'the blocked result class is reported')
    assert.match(dedupedError.message, /state=queued/u, 'the queued result state is reported')
    assert.match(dedupedError.message, /DEDUPED/u, 'the deduped result class is reported')
    for (const error of [blockedError, dedupedError]) {
      assert.match(error.message, /producers=/u, 'the routing report keeps per-producer results')
      assert.equal(error.message.includes(entryName), false, 'the raw entry id is not emitted')
      assert.equal(error.message.includes(tmpCanary), false, 'the raw tmp name is not emitted')
    }

    observer.records.length = 0
    const receiptCanary = 'syntheticReceiptCanary'
    observer.records.push(settledValueRecord({
      state: receiptCanary,
      errorClass: receiptCanary,
      receipt: { state: receiptCanary, errorClass: receiptCanary },
    }))
    let receiptError
    try {
      await waitForSettledCaptures(env, 2)
    } catch (error) {
      receiptError = error
    }
    assert.ok(receiptError !== undefined, 'the arbitrary receipt scenario reaches the actual count assertion')
    assert.equal(receiptError.message.includes(receiptCanary), false,
      'an arbitrary receipt state/errorClass is not copied into the count report')
    assert.match(receiptError.message, /state=UNKNOWN/u, 'an arbitrary result state falls back to UNKNOWN')
    assert.match(receiptError.message, /receipt=present\[UNKNOWN\]/u,
      'an arbitrary receipt state falls back to UNKNOWN')
  } finally {
    observer.reset()
    await fixture.cleanup()
  }
})

test('routing rejection diagnostics sanitize synthetic error fields with an UNKNOWN fallback', () => {
  const canary = 'syntheticRejectionCanary'
  const nestedCause = Object.assign(new Error(`cause ${canary}`), { name: canary, code: canary })
  const error = Object.assign(new Error(`message ${canary}`), {
    name: canary,
    code: canary,
    cause: nestedCause,
  })
  const record = {
    context: { kind: 'turn-error' },
    startedAt: Date.now(),
    settled: true,
    settledAt: Date.now(),
    rejected: true,
    error,
    promise: Promise.reject(error),
  }
  record.promise.catch(() => {})

  assert.throws(() => assertNoRejectedPublishes([record]), (caught) => {
    assert.equal(caught.code, 'F1P_PUBLISH_REJECTED')
    assert.deepEqual(caught.rejectionClasses, ['UNKNOWN'], 'an arbitrary rejection class falls back to UNKNOWN')
    assert.equal('rejections' in caught, false, 'raw rejected values are not attached to the emitted error')
    assertNoCanary(caught, canary)
    return true
  })

  const known = Object.assign(new Error('fixed classification'), { code: 'SPOOL_FAILED' })
  const knownRecord = {
    context: { kind: 'turn-error' },
    startedAt: Date.now(),
    settled: true,
    settledAt: Date.now(),
    rejected: true,
    error: known,
    promise: Promise.resolve(),
  }
  assert.throws(() => assertNoRejectedPublishes([knownRecord]), (caught) => {
    assert.deepEqual(caught.rejectionClasses, ['Error/SPOOL_FAILED'], 'a known fixed class stays visible')
    assert.match(caught.message, /Error\/SPOOL_FAILED/u, 'the positive control survives sanitization')
    return true
  })

  assert.equal(rejectionClass({ name: {}, code: [] }), 'UNKNOWN', 'malformed object fields do not stringify')
  assert.equal(rejectionClass(undefined), 'undefined')
  assert.equal(rejectionClass(null), 'null')
})

test('routing settlement timeout withholds raw context and bounds elapsed time', async () => {
  observer.reset()
  const canary = 'syntheticContextCanary'
  observer.records.push({
    context: { kind: canary, failureCode: canary, incidentId: canary },
    startedAt: Date.now() - 5,
    settled: false,
    promise: new Promise(() => {}),
  })
  try {
    await assert.rejects(waitForPublishSettlement(20), (error) => {
      assert.equal(error.code, 'F1O_PUBLISH_SETTLEMENT_TIMEOUT')
      assert.match(error.message, /kind=UNKNOWN/u, 'an arbitrary context kind falls back to UNKNOWN')
      assert.equal(error.message.includes(canary), false, 'raw context is not emitted')
      assert.equal('rejections' in error, false, 'raw rejected values are not attached to the timeout error')
      assertNoCanary(error, canary)
      return true
    })
  } finally {
    observer.reset()
  }
})

test('a stored rejection is reported only after a gated real producer settles', async () => {
  let server
  let realRecord
  let rejectedRecord
  let teardownError
  try {
    await withDiagnostics(async (_fixture, env, gated) => {
      server = gated
      const realGate = observer.holdNext()
      const { tui, agent } = createTui()
      tui.handleError({ agent, error: new Error('gated real failure'), turn: 61 })
      realRecord = realGate.record
      rejectedRecord = injectRejectedRecord(new Error('controlled mixed rejection'))
      assert.equal(observer.records.length, 2, 'both producers are recorded before either is awaited')
      assert.equal(rejectedRecord.settled, true)
      assert.equal(realRecord.settled, false, 'the real producer is still live behind the gate')

      // The old helper threw F1P_PUBLISH_REJECTED synchronously here, before
      // the pending producer was awaited. The repaired helper must stay
      // pending until the gate is released: result validity never outranks
      // settlement safety.
      //
      // The budget is generous on purpose. Once the gate opens, the real producer
      // has to run its whole capture: four fsync-backed spool writes and then the
      // session/head/put/finalize path against the mock server. A shared Windows
      // runner under full parallel load has been measured above 5 s for exactly
      // that, which surfaced as F1O_PUBLISH_SETTLEMENT_TIMEOUT instead of the
      // rejection this case is about. The claim here is the order, not the latency;
      // a producer that never settles still fails, only later.
      const drain = drainDiagnostics(env, 1, 60_000)
      const early = await Promise.race([
        drain.then(() => 'drain-finished', () => 'drain-rejected'),
        new Promise(resolve => setTimeout(() => resolve('still-waiting'), 100)),
      ])
      assert.equal(early, 'still-waiting', 'the live producer is drained before the rejection is reported')
      assert.equal(realRecord.settled, false)

      realGate.release()
      await assert.rejects(drain, error => {
        assert.equal(error.code, 'F1P_PUBLISH_REJECTED')
        assert.equal(error.rejectedCount, 1)
        assert.equal('rejections' in error, false, 'raw rejected values are not attached')
        assert.equal(realRecord.settled, true, 'the real producer settled before the rejection was reported')
        return true
      })
    }, { captures: 1, server: DiagnosticsMockServer })
  } catch (error) {
    teardownError = error
  }
  assert.equal(teardownError?.code, 'F1P_PUBLISH_REJECTED',
    `unexpected teardown failure: ${teardownError?.message ?? 'none'}`)
  assert.equal(teardownError?.cleanupError, undefined, 'cleanup is safe after both producers settled')
  assert.equal(realRecord?.settled, true)
  assert.equal(realRecord?.value?.state, 'verified', 'the gated producer ran the real publish path')
  assert.equal(rejectedRecord?.rejected, true)
  assert.ok(server.requestCount >= 4, 'the real session/head/put/finalize path ran')
})

test('teardown does not report a mixed rejection before the live real producer settles', async () => {
  let server
  let realRecord
  let rejectedRecord
  let settledAtError
  let error
  try {
    await withDiagnostics(async (_fixture, _env, gated) => {
      server = gated
      // Slow first request: a real producer is mid-upload when the body
      // returns, so only a teardown that drains before reporting the stored
      // rejection can keep the fixture valid.
      gated.holdMs = 150
      const { tui, agent } = createTui()
      tui.handleError({ agent, error: new Error('real teardown failure'), turn: 71 })
      realRecord = observer.records[0]
      rejectedRecord = injectRejectedRecord(new Error('controlled teardown rejection'))
      // Same reason as the gated drain below: this waits for a real producer's
      // capture to reach the mock server at all, and five seconds was measured short
      // under full runner load.
      await withTimeout(server.received.promise, 60_000, 'the held real upload')
      assert.equal(rejectedRecord.rejected, true)
      assert.equal(realRecord.settled, false, 'the real producer is inside the held receiver')
    }, { captures: 1, server: SlowFirstRequestServer, timeoutMs: 60_000 })
  } catch (caught) {
    error = caught
    settledAtError = realRecord?.settled
  }
  assert.equal(error?.code, 'F1P_PUBLISH_REJECTED')
  assert.equal(settledAtError, true, 'the rejection was reported only after the real producer settled')
  assert.equal(error?.cleanupError, undefined, 'fixture cleanup followed safe completion')
  assert.equal(realRecord?.value?.state, 'verified')
  assert.equal(rejectedRecord?.rejected, true)
  await realRecord.promise.catch(() => {})
})

test('an unsafe settlement timeout poisons the suite before a following fixture can reset the live producer', async () => {
  let gate
  let record
  let rejectedRecord
  let fixtureDir
  let teardownError
  try {
    await withDiagnostics(async (_fixture, env) => {
      fixtureDir = _fixture.dir
      // A controlled barrier *before* the producer's first visible write. It is
      // released only after the assertions at the end of the body: until then the
      // real publish promise is live and the spool is empty.
      gate = observer.holdNext()
      const { tui, agent } = createTui()
      tui.handleError({ agent, error: new Error('held across settlement timeout'), turn: 51 })
      record = gate.record
      rejectedRecord = injectRejectedRecord(undefined)
      assert.equal(rejectedRecord.rejected, true, 'a rejection with undefined is still recorded')
      assert.equal(record?.settled, false, 'the producer is tracked before its first write')
      assert.deepEqual(await spoolIds(env), [], 'no visible write while the barrier is held')

      // The barrier is intentionally still held here, so this is a real
      // settlement timeout with one live producer, not a synthetic unresolved
      // promise and not a sleep. The stored rejection is evidence to preserve,
      // never permission to stop waiting for the live producer.
      await assert.rejects(
        drainDiagnostics(env, 1, 40),
        error => {
          assert.equal(error.code, 'F1O_PUBLISH_SETTLEMENT_TIMEOUT')
          assert.match(error.message, /1\/2 unsettled/u)
          assert.match(error.message, /1 already rejected classes=\[undefined\]/u)
          assert.equal(error.rejectedCount, 1)
          assert.equal('rejections' in error, false, 'raw rejected values are not attached')
          assert.deepEqual(error.rejectionClasses, ['undefined'])
          return true
        },
        'a held producer cannot settle',
      )

      // The unsafe timeout must not erase or rebind anything while the record is
      // live: the next fixture would otherwise reset the observer and move the
      // environment out from under this producer.
      assert.equal(observer.records.includes(record), true, 'the live record was not reset')
      assert.equal(record.settled, false, 'the producer is still live')
      assert.equal(
        process.env.DSH_DIAGNOSTICS_SPOOL_DIR,
        env.DSH_DIAGNOSTICS_SPOOL_DIR,
        'the environment still points at the live fixture',
      )
      assert.ok((await stat(fixtureDir)).isDirectory(), 'the fixture is retained while the producer is live')

      let nested
      try {
        await withDiagnostics(async () => {}, { captures: 0 })
      } catch (error) {
        nested = error
      }
      assert.equal(nested?.code, 'F1P_SUITE_POISONED', 'a nested fixture is refused before reset/env mutation')
      assert.equal(nested?.message.includes(fixtureDir), false,
        'the poison error withholds the retained fixture path')
      assert.equal(
        diagnosticStrings(nested?.poisoned).some(text => text.includes(fixtureDir)),
        false,
        'the nested poison evidence does not attach the retained fixture path',
      )
      assert.equal(nested?.fixtureRetained, true, 'the emitted poison error records retention without the path')
      assert.equal(observer.records.includes(record), true, 'the nested fixture did not reset the live record')
      assert.equal(
        process.env.DSH_DIAGNOSTICS_SPOOL_DIR,
        env.DSH_DIAGNOSTICS_SPOOL_DIR,
        'the nested fixture did not rebind the environment',
      )

      // Only now is it safe for teardown to release the test-owned barrier.
      gate.release()
    }, { captures: 1 })
  } catch (error) {
    teardownError = error
  }

  assert.equal(record?.settled, true, 'teardown settled the live producer after the barrier was released')
  assert.equal(record?.rejected, false, 'the held producer completed through the real publish path')
  // Now that every producer has settled, the stored rejection is a safe
  // teardown result: cleanup runs, and the suite stays poisoned for this
  // process.
  assert.equal(teardownError?.code, 'F1P_PUBLISH_REJECTED',
    `unexpected teardown failure: ${teardownError?.message ?? 'none'}`)
  assert.equal(teardownError?.cleanupError, undefined, 'cleanup is safe after the live producer settled')
  assert.equal(rejectedRecord?.rejected, true)

  // The suite stays poisoned after safe completion: a later test in this same
  // process may not start a new fixture even though the old producer settled.
  let following
  try {
    await withDiagnostics(async () => {}, { captures: 0 })
  } catch (error) {
    following = error
  }
  assert.equal(following?.code, 'F1P_SUITE_POISONED', 'a following fixture is refused before reset/env mutation')
  assert.equal(observer.records.includes(record), true, 'the following fixture did not reset settled evidence')
})
