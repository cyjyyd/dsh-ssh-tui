/**
 * G6/M3 — bounded lifecycle for successfully verified original spool entries.
 *
 * The original four-file capture is evidence and must never be deleted before a
 * durable, independently re-verified copy exists. Once that copy is old enough,
 * the original payload may retire into a compact receipt/tombstone; the
 * tombstone keeps the retry identity and remote locator for a bounded window.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { access, link, lstat, mkdir, open, readFile, readdir, readlink, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { prepareBundle } from '../lib/diagnostics/bundle.js'
import { canonicalJson, sha256Hex } from '../lib/diagnostics/crypto.js'
import { publishDiagnosticFailure } from '../lib/diagnostics/index.js'
import { SpoolStore, setAdmissionLockProbeForTest, writeVerifiedCopy } from '../lib/diagnostics/spool.js'
import { configFor, createDiagnosticsFixture, dumpAdmissionLockArtifacts } from './helpers/diagnostics-fixture.mjs'

const NOW = Date.now()
const RETENTION = 1_000
const DEDUPE_WINDOW = 60_000

function config(overrides = {}) {
  return {
    enabled: true,
    maxAttempts: 5,
    maxSpoolEntries: 2,
    maxSpoolBytes: 8 * 1024 * 1024,
    sourceSha: null,
    destinationFingerprint: 'a'.repeat(64),
    spoolDir: '',
    verifiedDir: '',
    port: 18443,
    endpointId: 'endpoint-test',
    ...overrides,
  }
}

async function makeBundle(fixture, index) {
  return prepareBundle({
    context: {
      kind: 'turn-error',
      failureCode: 'TURN_ERROR',
      phase: 'turn',
      exitCode: 1,
      elapsedMs: 5,
      observedAt: NOW,
    },
    signingKey: fixture.ed.privateKey,
    recipientPublicKey: fixture.x.publicKey,
    maxBundleBytes: 1024 * 1024,
    maxFileBytes: 256 * 1024,
    maxTotalBytes: 1024 * 1024,
    toolVersion: '0.9.0',
    sourceSha: null,
    now: NOW,
    random: Buffer.alloc(8, index + 1),
  })
}

function remoteFor(bundle, cfg) {
  return {
    endpointId: cfg.endpointId,
    port: cfg.port,
    bundleId: bundle.bundleId,
    manifestSha256: bundle.manifestSha256,
    envelopeSha256: bundle.envelopeSha256,
    archiveSha256: bundle.archiveSha256,
    archiveBytes: bundle.archive.length,
  }
}

function remoteForPrepared(prepared, cfg) {
  return {
    endpointId: cfg.endpointId,
    port: cfg.port,
    bundleId: prepared.bundleId,
    manifestSha256: prepared.manifestSha256,
    envelopeSha256: prepared.envelopeSha256,
    archiveSha256: prepared.archiveSha256,
    archiveBytes: prepared.archive.length,
  }
}

async function makeSpool(cfg, options = {}) {
  let clock = options.now ?? NOW
  const spool = new SpoolStore(cfg.spoolDir, {
    now: () => clock,
    random: () => 0.5,
    verifiedOriginalRetentionMs: RETENTION,
    retiredMaxAgeMs: DEDUPE_WINDOW,
    retiredMaxEntries: 8,
    retiredMaxBytes: 64 * 1024,
    ...options,
  })
  await spool.init()
  return { spool, setNow: value => { clock = value }, getNow: () => clock }
}

async function writeCopy(spool, bundle, cfg, remote) {
  const entry = await spool.read(bundle.bundleId)
  const candidate = spool.verifiedReceipt(entry.receipt, remote)
  await writeVerifiedCopy(cfg.verifiedDir, bundle.bundleId, {
    archive: bundle.archive,
    manifest: canonicalJson(bundle.manifest),
    envelope: bundle.envelope,
    receipt: candidate,
  }, { maxEntries: cfg.maxSpoolEntries, maxBytes: cfg.maxSpoolBytes })
  await spool.markVerified(entry.receipt, remote)
  return entry.receipt
}

async function succeed(spool, bundle, cfg) {
  await spool.enqueue(bundle, cfg, 1)
  const remote = remoteFor(bundle, cfg)
  await writeCopy(spool, bundle, cfg, remote)
  return remote
}

const spoolIds = async root =>
  (await readdir(root).catch(() => [])).filter(name => /^[0-9]{8}-[0-9]{6}-[0-9]{3}-[0-9a-f]{16}$/.test(name))

const retiredIds = async (cfg, spool) =>
  (await readdir(join(cfg.spoolDir, '.retired')).catch(() => []))
    .filter(name => name.endsWith('.json'))
    .map(name => name.slice(0, -5))

test('real publish cycles beyond the entry cap retire aged originals and keep retry identity', async () => {
  const fixture = await createDiagnosticsFixture()
  try {
    const baseConfig = await configFor(fixture, {
      DSH_DIAGNOSTICS_SPOOL_DIR: join(fixture.dir, 'spool'),
      DSH_DIAGNOSTICS_VERIFIED_DIR: join(fixture.dir, 'verified'),
    })
    const cfg = { ...baseConfig, maxSpoolEntries: 2, maxSpoolBytes: 8 * 1024 * 1024 }
    const { spool, setNow, getNow } = await makeSpool(cfg)
    const uploads = []
    const transport = {
      async upload(prepared) {
        uploads.push(prepared.bundleId)
        return { remote: remoteForPrepared(prepared, cfg) }
      },
    }
    const failureIds = []
    for (let cycle = 0; cycle < 4; cycle += 1) {
      const result = await publishDiagnosticFailure({
        kind: 'turn-error',
        failureCode: 'TURN_ERROR',
        phase: 'turn',
        exitCode: 1,
        problemClasses: ['UNKNOWN'],
        observedAt: NOW,
        incidentId: `lifecycle-cycle-${cycle}`,
      }, {
        config: cfg,
        spool,
        transport,
        skipRateLimit: true,
        now: getNow(),
      })
      assert.equal(result.state, 'verified', `cycle ${cycle} verified, got ${result.state}/${result.errorClass}`)
      failureIds.push(result.receipt.failureId)
      assert.ok((await spoolIds(cfg.spoolDir)).length <= 2, `active entries stay beneath the cap at cycle ${cycle}`)
      setNow(getNow() + RETENTION + 1)
    }
    assert.equal(uploads.length, 4, 'four real uploads happened')
    assert.equal((await spoolIds(cfg.spoolDir)).length, 1, 'only the newest original is still active')
    assert.equal((await retiredIds(cfg, spool)).length, 3, 'three successful originals retired into compact receipts')
    for (const failureId of failureIds.slice(0, 3)) {
      const found = await spool.findByFailureId(failureId, cfg)
      assert.notEqual(found, undefined, 'the retired retry identity is still discoverable')
      assert.equal(found.receipt.state, 'verified')
      assert.notEqual(found.receipt.remote, null)
      assert.equal(found.receipt.remote.archiveSha256.length, 64)
    }

    // A restart re-reads the tombstone ledger; the same occurrence dedupes
    // without a fifth upload and without creating a new original.
    const restarted = new SpoolStore(cfg.spoolDir, {
      now: () => getNow(),
      verifiedOriginalRetentionMs: RETENTION,
      retiredMaxAgeMs: DEDUPE_WINDOW,
      retiredMaxEntries: 8,
      retiredMaxBytes: 64 * 1024,
    })
    const replay = await publishDiagnosticFailure({
      kind: 'turn-error',
      failureCode: 'TURN_ERROR',
      phase: 'turn',
      exitCode: 1,
      problemClasses: ['UNKNOWN'],
      observedAt: NOW,
      incidentId: 'lifecycle-cycle-0',
    }, {
      config: cfg,
      spool: restarted,
      transport,
      skipRateLimit: true,
      now: getNow() + 1,
    })
    assert.equal(replay.state, 'verified')
    assert.equal(replay.errorClass, 'DEDUPED')
    assert.equal(uploads.length, 4, 'a retired occurrence is not re-uploaded inside the dedupe window')
    assert.equal((await spoolIds(cfg.spoolDir)).length, 1)
  } finally {
    await fixture.cleanup()
  }
})

test('several success cycles with a clock advance retire one-for-one and stay bounded', async () => {
  const fixture = await createDiagnosticsFixture()
  try {
    const cfg = config({
      spoolDir: join(fixture.dir, 'spool'),
      verifiedDir: join(fixture.dir, 'verified'),
    })
    const { spool, setNow, getNow } = await makeSpool(cfg)
    for (let cycle = 0; cycle < 5; cycle += 1) {
      await succeed(spool, await makeBundle(fixture, cycle), cfg)
      assert.ok((await spoolIds(cfg.spoolDir)).length <= 2)
      setNow(getNow() + RETENTION + 1)
      await spool.pruneRetention(cfg)
    }
    assert.equal((await spoolIds(cfg.spoolDir)).length, 0, 'all aged successes retired')
    assert.equal((await retiredIds(cfg, spool)).length, 5)
  } finally {
    await fixture.cleanup()
  }
})

test('missing, corrupt or mismatched verified copies block retirement and preserve the original', async () => {
  const cases = [
    ['missing copy', async cfg => rm(join(cfg.verifiedDir, (await readdir(cfg.verifiedDir)).find(name => /^[0-9]{8}-/.test(name))), { recursive: true, force: true })],
    ['missing receipt', async cfg => {
      const id = (await readdir(cfg.verifiedDir)).find(name => /^[0-9]{8}-/.test(name))
      await rm(join(cfg.verifiedDir, id, 'receipt.json'))
    }],
    ['corrupt receipt', async cfg => {
      const id = (await readdir(cfg.verifiedDir)).find(name => /^[0-9]{8}-/.test(name))
      await writeFile(join(cfg.verifiedDir, id, 'receipt.json'), '{not json')
    }],
    ['corrupt archive', async cfg => {
      const id = (await readdir(cfg.verifiedDir)).find(name => /^[0-9]{8}-/.test(name))
      await writeFile(join(cfg.verifiedDir, id, 'bundle.tar.gz'), 'corrupt')
    }],
    ['mismatched receipt', async cfg => {
      const id = (await readdir(cfg.verifiedDir)).find(name => /^[0-9]{8}-/.test(name))
      const path = join(cfg.verifiedDir, id, 'receipt.json')
      const receipt = JSON.parse(await readFile(path, 'utf8'))
      receipt.remote.archiveSha256 = '0'.repeat(64)
      await writeFile(path, JSON.stringify(receipt))
    }],
  ]
  for (const [label, damage] of cases) {
    const fixture = await createDiagnosticsFixture()
    try {
      const cfg = config({
        spoolDir: join(fixture.dir, 'spool'),
        verifiedDir: join(fixture.dir, 'verified'),
      })
      const { spool, setNow } = await makeSpool(cfg)
      const bundle = await makeBundle(fixture, 1)
      await succeed(spool, bundle, cfg)
      setNow(NOW + RETENTION + 1)
      await damage(cfg)
      await spool.pruneRetention(cfg)
      assert.notEqual(await spool.read(bundle.bundleId), undefined, `${label}: original evidence is preserved`)
      assert.equal((await spoolIds(cfg.spoolDir)).includes(bundle.bundleId), true)
      assert.deepEqual(await retiredIds(cfg, spool), [], `${label}: no tombstone is written`)
      await assert.rejects(
        spool.retireVerified(bundle.bundleId, cfg),
        error => error.code === 'INTEGRITY_FAILED',
        `${label}: explicit retirement also refuses`,
      )
    } finally {
      await fixture.cleanup()
    }
  }
})

test('restoring a valid verified copy lets the preserved original retire', async () => {
  const fixture = await createDiagnosticsFixture()
  try {
    const cfg = config({
      spoolDir: join(fixture.dir, 'spool'),
      verifiedDir: join(fixture.dir, 'verified'),
    })
    const { spool, setNow } = await makeSpool(cfg)
    const bundle = await makeBundle(fixture, 2)
    await succeed(spool, bundle, cfg)
    setNow(NOW + RETENTION + 1)
    const copyId = (await readdir(cfg.verifiedDir)).find(name => /^[0-9]{8}-/.test(name))
    const envelope = await readFile(join(cfg.verifiedDir, copyId, 'envelope.bin'))
    await rm(join(cfg.verifiedDir, copyId, 'envelope.bin'))
    await spool.pruneRetention(cfg)
    assert.notEqual(await spool.read(bundle.bundleId), undefined)
    await writeFile(join(cfg.verifiedDir, copyId, 'envelope.bin'), envelope)
    try {
      await spool.pruneRetention(cfg)
    } catch (error) {
      await dumpAdmissionLockArtifacts([cfg.spoolDir, cfg.verifiedDir], 'restore-verified')
      if (error !== null && typeof error === 'object') {
        console.error(`restore-verified: code=${error.code ?? 'none'} reason=${error.reason ?? 'none'} inspect=${error.inspectKind ?? 'none'} elapsedMs=${error.elapsedMs ?? 'none'} lock=${error.lockName ?? 'none'}`)
      }
      throw error
    }
    assert.equal(await spool.read(bundle.bundleId), undefined)
    assert.equal((await retiredIds(cfg, spool)).includes(bundle.bundleId), true)
  } finally {
    await fixture.cleanup()
  }
})

test('a crash after the tombstone but before unlink is recovered without a second tombstone', async () => {
  const fixture = await createDiagnosticsFixture()
  try {
    const cfg = config({
      spoolDir: join(fixture.dir, 'spool'),
      verifiedDir: join(fixture.dir, 'verified'),
      maxSpoolEntries: 4,
    })
    const { spool, setNow } = await makeSpool(cfg)
    const first = await makeBundle(fixture, 30)
    const second = await makeBundle(fixture, 31)
    await succeed(spool, first, cfg)
    await succeed(spool, second, cfg)
    setNow(NOW + RETENTION + 1)

    // Retire the first normally, then use its tombstone as the on-disk shape
    // for the interrupted second retirement: tombstone durable, original still
    // present (the crash happened just before the final unlink).
    assert.equal(await spool.retireVerified(first.bundleId, cfg), true)
    const retiredPath = join(cfg.spoolDir, '.retired', `${second.bundleId}.json`)
    const secondEntry = await spool.read(second.bundleId)
    const copyReceiptRaw = await readFile(join(cfg.verifiedDir, second.bundleId, 'receipt.json'), 'utf8')
    const copyReceipt = JSON.parse(copyReceiptRaw)
    const tombstone = {
      schema: 'dsh-ssh-tui/diagnostics-retired-receipt/v1',
      retiredAt: new Date(NOW + RETENTION + 1).toISOString(),
      receipt: secondEntry.receipt,
      receiptSha256: sha256Hex(canonicalJson(secondEntry.receipt)),
      verifiedReceiptSha256: sha256Hex(canonicalJson(copyReceipt)),
    }
    await writeFile(retiredPath, `${canonicalJson(tombstone)}\n`)
    assert.notEqual(await spool.read(second.bundleId), undefined, 'the interrupted original is still there')

    await spool.pruneRetention(cfg)
    assert.equal(await spool.read(second.bundleId), undefined, 'the next sweep completes the unlink')
    assert.equal((await retiredIds(cfg, spool)).filter(id => id === second.bundleId).length, 1, 'the tombstone is reused, not duplicated')
    const found = await spool.findByFailureId(secondEntry.receipt.failureId, cfg)
    assert.equal(found?.receipt.bundleId, second.bundleId)
  } finally {
    await fixture.cleanup()
  }
})

test('pending, retry, uploading and unverified originals are never retired', async () => {
  const fixture = await createDiagnosticsFixture()
  try {
    const cfg = config({
      spoolDir: join(fixture.dir, 'spool'),
      verifiedDir: join(fixture.dir, 'verified'),
      maxSpoolEntries: 4,
    })
    const { spool, setNow } = await makeSpool(cfg)
    const ids = []
    for (let index = 0; index < 3; index += 1) {
      const bundle = await makeBundle(fixture, index + 3)
      ids.push(bundle.bundleId)
      await spool.enqueue(bundle, cfg, 1)
    }
    const states = ['pending', 'retry', 'uploading']
    for (let index = 0; index < 3; index += 1) {
      const entry = await spool.read(ids[index])
      entry.receipt.state = states[index]
      entry.receipt.updatedAt = new Date(NOW).toISOString()
      await spool.update(entry.receipt)
    }
    setNow(NOW + 40 * 24 * 60 * 60 * 1000)
    await spool.pruneRetention(cfg)
    for (const id of ids) {
      const entry = await spool.read(id)
      assert.notEqual(entry, undefined, `state ${entry?.receipt.state} is preserved`)
      assert.ok((await stat(join(entry.dir, 'envelope.bin'))).size > 0)
    }
    assert.deepEqual(await retiredIds(cfg, spool), [])
  } finally {
    await fixture.cleanup()
  }
})

test('cap pressure and destination drift fail closed instead of retiring early', async () => {
  const fixture = await createDiagnosticsFixture()
  try {
    const cfg = config({
      spoolDir: join(fixture.dir, 'spool'),
      verifiedDir: join(fixture.dir, 'verified'),
      maxSpoolEntries: 1,
    })
    const { spool, setNow } = await makeSpool(cfg)
    const first = await makeBundle(fixture, 10)
    await succeed(spool, first, cfg)
    const second = await makeBundle(fixture, 11)

    // Fresh verified original: still inside the grace period, so admission is
    // fail-closed rather than deleting the only original early.
    await assert.rejects(spool.enqueue(second, cfg, 1), error => error.code === 'SPOOL_FAILED')
    assert.notEqual(await spool.read(first.bundleId), undefined)

    // Destination drift: the old copy is bound to another fingerprint and may
    // not authorize retirement into this destination, even when aged.
    setNow(NOW + RETENTION + 1)
    const drifted = config({
      spoolDir: cfg.spoolDir,
      verifiedDir: cfg.verifiedDir,
      maxSpoolEntries: 1,
      destinationFingerprint: 'b'.repeat(64),
    })
    await assert.rejects(spool.enqueue(second, drifted, 1), error => error.code === 'SPOOL_FAILED')
    assert.notEqual(await spool.read(first.bundleId), undefined, 'the drifted original is preserved')
    assert.deepEqual(await retiredIds(cfg, spool), [])

    // Back on the original destination the aged, verified original retires and
    // the new capture is admitted.
    await spool.enqueue(second, cfg, 1)
    assert.equal(await spool.read(first.bundleId), undefined)
    assert.notEqual(await spool.read(second.bundleId), undefined)
  } finally {
    await fixture.cleanup()
  }
})

test('the compact retired ledger is count and byte bounded', async () => {
  const fixture = await createDiagnosticsFixture()
  try {
    const cfg = config({
      spoolDir: join(fixture.dir, 'spool'),
      verifiedDir: join(fixture.dir, 'verified'),
      maxSpoolEntries: 4,
    })
    const { spool, setNow, getNow } = await makeSpool(cfg, {
      retiredMaxEntries: 2,
      retiredMaxBytes: 64 * 1024,
    })
    for (let cycle = 0; cycle < 4; cycle += 1) {
      await succeed(spool, await makeBundle(fixture, cycle + 20), cfg)
      setNow(getNow() + RETENTION + 1)
      await spool.pruneRetention(cfg)
    }
    assert.ok((await retiredIds(cfg, spool)).length <= 2, 'old tombstones are evicted within the explicit bound')
    let bytes = 0
    for (const name of await readdir(join(cfg.spoolDir, '.retired'))) {
      bytes += (await stat(join(cfg.spoolDir, '.retired', name))).size
    }
    assert.ok(bytes <= 64 * 1024, 'retired bytes stay under their own cap')
  } finally {
    await fixture.cleanup()
  }
})

test('retired receipt bytes are charged to the spool byte budget', async () => {
  const fixture = await createDiagnosticsFixture()
  try {
    const cfg = config({
      spoolDir: join(fixture.dir, 'spool'),
      verifiedDir: join(fixture.dir, 'verified'),
      maxSpoolEntries: 4,
    })
    const { spool, setNow } = await makeSpool(cfg)
    await succeed(spool, await makeBundle(fixture, 40), cfg)
    setNow(NOW + RETENTION + 1)
    await spool.pruneRetention(cfg)
    assert.deepEqual(await spoolIds(cfg.spoolDir), [])
    const [tombstone] = await readdir(join(cfg.spoolDir, '.retired'))
    const tombstoneBytes = (await stat(join(cfg.spoolDir, '.retired', tombstone))).size
    const next = await makeBundle(fixture, 41)
    const incoming = next.archive.length + next.manifestBytes.length + next.envelope.length + 4 * 1024
    const tight = { ...cfg, maxSpoolBytes: tombstoneBytes + incoming - 1 }

    // Without charging the tombstone this would fit; with it, admission must
    // fail closed and keep the compact receipt.
    await assert.rejects(spool.enqueue(next, tight, 1), error => error.code === 'SPOOL_FAILED')
    assert.equal((await readdir(join(cfg.spoolDir, '.retired'))).includes(tombstone), true)

    // Removing the compact receipt releases exactly those bytes.
    await rm(join(cfg.spoolDir, '.retired', tombstone))
    await spool.enqueue(next, tight, 1)
    assert.notEqual(await spool.read(next.bundleId), undefined)
  } finally {
    await fixture.cleanup()
  }
})

test('a retirement delayed past the verified window keeps a tombstone anchored at retiredAt', async () => {
  const fixture = await createDiagnosticsFixture()
  try {
    const cfg = config({
      spoolDir: join(fixture.dir, 'spool'),
      verifiedDir: join(fixture.dir, 'verified'),
      maxSpoolEntries: 4,
    })
    const day = 24 * 60 * 60 * 1000
    const { spool, setNow } = await makeSpool(cfg, {
      verifiedOriginalRetentionMs: 7 * day,
      retiredMaxAgeMs: 30 * day,
    })
    const bundle = await makeBundle(fixture, 50)
    await succeed(spool, bundle, cfg)
    const failureId = (await spool.read(bundle.bundleId)).receipt.failureId

    // Long-running idle process: the 7-day retirement is delayed until day 40.
    // The tombstone window starts when the original actually retires, not when
    // the verified copy was produced, otherwise it is born already expired.
    setNow(NOW + 40 * day)
    await spool.pruneRetention(cfg)

    assert.equal(await spool.read(bundle.bundleId), undefined, 'the aged verified original retired')
    assert.ok((await retiredIds(cfg, spool)).includes(bundle.bundleId), 'the delayed retirement wrote a tombstone')
    const found = await spool.findByFailureId(failureId, cfg)
    assert.notEqual(found, undefined, 'the retry identity survives delayed retirement')
    assert.equal(found.receipt.bundleId, bundle.bundleId)
    assert.equal(found.receipt.state, 'verified')

    // The bounded window is still real: 30 days after retirement it expires.
    setNow(NOW + 71 * day)
    await spool.pruneRetention(cfg)
    assert.deepEqual(await retiredIds(cfg, spool), [], 'the tombstone expires at the end of its own window')
    assert.equal(await spool.findByFailureId(failureId, cfg), undefined)
  } finally {
    await fixture.cleanup()
  }
})

test('an existing tombstone that is already outside its window cannot authorize deleting the original', async () => {
  const fixture = await createDiagnosticsFixture()
  try {
    const cfg = config({
      spoolDir: join(fixture.dir, 'spool'),
      verifiedDir: join(fixture.dir, 'verified'),
      maxSpoolEntries: 4,
    })
    const day = 24 * 60 * 60 * 1000
    const { spool, setNow } = await makeSpool(cfg, {
      verifiedOriginalRetentionMs: 7 * day,
      retiredMaxAgeMs: 30 * day,
    })
    const bundle = await makeBundle(fixture, 51)
    await succeed(spool, bundle, cfg)
    const entry = await spool.read(bundle.bundleId)
    const copyReceipt = JSON.parse(await readFile(join(cfg.verifiedDir, bundle.bundleId, 'receipt.json'), 'utf8'))
    const tombstone = {
      schema: 'dsh-ssh-tui/diagnostics-retired-receipt/v1',
      retiredAt: 'not-an-iso-timestamp',
      receipt: entry.receipt,
      receiptSha256: sha256Hex(canonicalJson(entry.receipt)),
      verifiedReceiptSha256: sha256Hex(canonicalJson(copyReceipt)),
    }
    await mkdir(join(cfg.spoolDir, '.retired'), { recursive: true })
    await writeFile(join(cfg.spoolDir, '.retired', `${bundle.bundleId}.json`), `${canonicalJson(tombstone)}\n`)

    setNow(NOW + 40 * day)
    await assert.rejects(
      spool.retireVerified(bundle.bundleId, cfg),
      error => error.code === 'SPOOL_FAILED',
      'retirement fails closed instead of reusing an expired tombstone',
    )
    assert.notEqual(await spool.read(bundle.bundleId), undefined, 'the original evidence is preserved')
    assert.ok((await retiredIds(cfg, spool)).includes(bundle.bundleId), 'the existing tombstone is left for inspection')
  } finally {
    await fixture.cleanup()
  }
})

test('a corrupt existing tombstone cannot authorize interrupted recovery', async () => {
  const fixture = await createDiagnosticsFixture()
  try {
    const cfg = config({
      spoolDir: join(fixture.dir, 'spool'),
      verifiedDir: join(fixture.dir, 'verified'),
      maxSpoolEntries: 4,
    })
    const { spool, setNow } = await makeSpool(cfg)
    const bundle = await makeBundle(fixture, 60)
    await succeed(spool, bundle, cfg)
    const entry = await spool.read(bundle.bundleId)
    const copyReceipt = JSON.parse(await readFile(join(cfg.verifiedDir, bundle.bundleId, 'receipt.json'), 'utf8'))
    const tombstone = {
      schema: 'dsh-ssh-tui/diagnostics-retired-receipt/v1',
      retiredAt: new Date(NOW + RETENTION + 1).toISOString(),
      receipt: entry.receipt,
      receiptSha256: sha256Hex(canonicalJson(entry.receipt)),
      verifiedReceiptSha256: sha256Hex(canonicalJson(copyReceipt)),
    }
    await mkdir(join(cfg.spoolDir, '.retired'), { recursive: true })
    const tombstonePath = join(cfg.spoolDir, '.retired', `${bundle.bundleId}.json`)

    // Interrupted retirement: tombstone durable, original still present. Each
    // tampering keeps the stored digest strings well-formed, so storage alone
    // cannot be trusted: the payload digest, the record schema and the expected
    // verified-copy digest are all revalidated before the unlink.
    setNow(NOW + RETENTION + 1)
    const tampers = [
      ['payload digest', record => { record.receipt.failureId = 'e'.repeat(64) }],
      ['expected copy digest', record => { record.verifiedReceiptSha256 = 'd'.repeat(64) }],
      ['record schema', record => { record.schema = 'dsh-ssh-tui/diagnostics-retired-receipt/v0' }],
    ]
    for (const [label, mutate] of tampers) {
      const tampered = JSON.parse(JSON.stringify(tombstone))
      mutate(tampered)
      await writeFile(tombstonePath, `${canonicalJson(tampered)}\n`)
      await assert.rejects(
        spool.retireVerified(bundle.bundleId, cfg),
        error => error.code === 'SPOOL_FAILED',
        `${label}: a corrupt existing tombstone must fail closed`,
      )
      assert.notEqual(await spool.read(bundle.bundleId), undefined, `${label}: the original evidence is preserved`)
      assert.deepEqual(await retiredIds(cfg, spool), [bundle.bundleId], `${label}: the tombstone is left for inspection`)
    }
    const tampered = JSON.parse(JSON.stringify(tombstone))
    tampered.receipt.failureId = 'e'.repeat(64)
    assert.equal(await spool.findByFailureId(tampered.receipt.failureId, cfg), undefined, 'the tampered identity is not trusted')

    // Restoring the authentic payload completes the interrupted recovery and
    // keeps dedupe across a fresh SpoolStore (restart).
    await writeFile(tombstonePath, `${canonicalJson(tombstone)}\n`)
    const restarted = new SpoolStore(cfg.spoolDir, {
      now: () => NOW + RETENTION + 1,
      verifiedOriginalRetentionMs: RETENTION,
      retiredMaxAgeMs: DEDUPE_WINDOW,
      retiredMaxEntries: 8,
      retiredMaxBytes: 64 * 1024,
    })
    assert.equal(await restarted.retireVerified(bundle.bundleId, cfg), true)
    assert.equal(await restarted.read(bundle.bundleId), undefined, 'the recovered original is unlinked')
    const found = await restarted.findByFailureId(entry.receipt.failureId, cfg)
    assert.equal(found?.receipt.bundleId, bundle.bundleId)
    const replay = await restarted.enqueue(bundle, cfg, 1, entry.receipt.failureId)
    assert.equal(replay.failureId, entry.receipt.failureId)
    assert.equal(replay.state, 'verified', 'a restart still dedupes through the compact tombstone')
    assert.deepEqual(await spoolIds(cfg.spoolDir), [], 'dedupe does not recreate an active entry')
  } finally {
    await fixture.cleanup()
  }
})

test('a competing verified-copy write cannot evict the copy during retirement', async () => {
  const fixture = await createDiagnosticsFixture()
  try {
    const cfg = config({
      spoolDir: join(fixture.dir, 'spool'),
      verifiedDir: join(fixture.dir, 'verified'),
      maxSpoolEntries: 4,
    })
    const { spool, setNow } = await makeSpool(cfg)
    const victim = await makeBundle(fixture, 61)
    const rival = await makeBundle(fixture, 62)
    await succeed(spool, victim, cfg)
    await succeed(spool, rival, cfg)
    setNow(NOW + RETENTION + 1)

    const originalMakeRoom = spool.makeRetiredRoom.bind(spool)
    let competitorOutcome
    spool.makeRetiredRoom = async bytes => {
      // This hook runs after verification completes and before the tombstone
      // and unlink. With the handoff lock held, the competing writer must time
      // out instead of evicting the just-verified copy.
      competitorOutcome = await writeVerifiedCopy(cfg.verifiedDir, rival.bundleId, {
        archive: rival.archive,
        manifest: canonicalJson(rival.manifest),
        envelope: rival.envelope,
        receipt: JSON.parse(await readFile(join(cfg.verifiedDir, rival.bundleId, 'receipt.json'), 'utf8')),
      }, { maxEntries: 1, maxBytes: cfg.maxSpoolBytes }).then(() => 'evicted', error => error.code)
      return originalMakeRoom(bytes)
    }

    assert.equal(await spool.retireVerified(victim.bundleId, cfg), true)
    assert.equal(competitorOutcome, 'SPOOL_FAILED', 'the competing writer may not acquire the verified lock mid-handoff')
    assert.notEqual(
      await stat(join(cfg.verifiedDir, victim.bundleId, 'receipt.json')).catch(() => undefined),
      undefined,
      'the verified copy is still present when the original is removed',
    )
    assert.equal(await spool.read(victim.bundleId), undefined)
    assert.ok((await retiredIds(cfg, spool)).includes(victim.bundleId))
  } finally {
    await fixture.cleanup()
  }
})

test('retirement refuses to unlink when the verified copy disappears at commit', async () => {
  const fixture = await createDiagnosticsFixture()
  try {
    const cfg = config({
      spoolDir: join(fixture.dir, 'spool'),
      verifiedDir: join(fixture.dir, 'verified'),
      maxSpoolEntries: 4,
    })
    const { spool, setNow } = await makeSpool(cfg)
    const victim = await makeBundle(fixture, 63)
    await succeed(spool, victim, cfg)
    setNow(NOW + RETENTION + 1)

    const originalMakeRoom = spool.makeRetiredRoom.bind(spool)
    spool.makeRetiredRoom = async bytes => {
      await rm(join(cfg.verifiedDir, victim.bundleId), { recursive: true, force: true })
      return originalMakeRoom(bytes)
    }

    await assert.rejects(
      spool.retireVerified(victim.bundleId, cfg),
      error => error.code === 'INTEGRITY_FAILED',
      'a vanished copy must not become a silent deletion',
    )
    assert.notEqual(await spool.read(victim.bundleId), undefined, 'the original evidence is preserved')
    assert.deepEqual(await retiredIds(cfg, spool), [], 'no tombstone is committed without the copy')
  } finally {
    await fixture.cleanup()
  }
})

test('retirement respects the bounded verified-lock timeout and preserves the original', async () => {
  const fixture = await createDiagnosticsFixture()
  try {
    const cfg = config({
      spoolDir: join(fixture.dir, 'spool'),
      verifiedDir: join(fixture.dir, 'verified'),
      maxSpoolEntries: 4,
    })
    const { spool, setNow } = await makeSpool(cfg)
    const bundle = await makeBundle(fixture, 64)
    await succeed(spool, bundle, cfg)
    setNow(NOW + RETENTION + 1)

    const lockPath = join(cfg.verifiedDir, '.admission.lock')
    const handle = await open(lockPath, 'wx', 0o600)
    try {
      await assert.rejects(
        spool.retireVerified(bundle.bundleId, cfg),
        error => error.code === 'SPOOL_FAILED',
        'a held verified lock makes retirement fail closed within the bounded wait',
      )
      assert.notEqual(await spool.read(bundle.bundleId), undefined)
      assert.deepEqual(await retiredIds(cfg, spool), [])
    } finally {
      await handle.close()
      await rm(lockPath, { force: true })
    }

    assert.equal(await spool.retireVerified(bundle.bundleId, cfg), true)
    assert.equal(await spool.read(bundle.bundleId), undefined)
  } finally {
    await fixture.cleanup()
  }
})

// The release path this pins. Releasing an admission lock has to take the
// transition mutex first, and on a loaded Windows runner either that acquisition
// or the rename inside the detach fails transiently. Before this case existed, such
// a failure left the canonical link naming this process's own live record, so the
// *next* acquisition inspected a "live" owner, waited out the whole two second
// budget and failed closed — run 49119525394, job `test-windows (0.2.2-rc.5)`.
test('a transient release failure is retried instead of poisoning the next acquisition', async () => {
  const fixture = await createDiagnosticsFixture()
  const lockWaitMs = 2_000
  let injected = 0
  setAdmissionLockProbeForTest(async point => {
    if (point !== 'release:owner-checked') return
    if (injected > 0) return
    injected += 1
    throw new Error('injected transient release failure')
  })
  try {
    const cfg = config({
      spoolDir: join(fixture.dir, 'spool'),
      verifiedDir: join(fixture.dir, 'verified'),
      maxSpoolEntries: 4,
    })
    const { spool } = await makeSpool(cfg)
    const first = await spool.enqueue(await makeBundle(fixture, 80), cfg, 1)
    assert.equal(first.state, 'pending', 'the admission whose release failed still succeeds')
    assert.equal(injected, 1, 'the injected failure happened on exactly one release attempt')
    assert.deepEqual(
      (await readdir(cfg.spoolDir)).filter(name => name.startsWith('.admission.lock')),
      [],
      'no lock or owner record is left behind after the retry',
    )

    const started = Date.now()
    const second = await spool.enqueue(await makeBundle(fixture, 81), cfg, 1)
    const elapsed = Date.now() - started
    assert.equal(second.state, 'pending')
    assert.ok(elapsed < lockWaitMs,
      `the next acquisition must not wait out the admission budget (${elapsed} ms)`)
  } finally {
    setAdmissionLockProbeForTest(undefined)
    await fixture.cleanup()
  }
})
// --- Cross-process admission-lock ownership / release regressions ----------

const SPOOL_LIB = new URL('../lib/diagnostics/spool.js', import.meta.url).href
const LOCK_OLD = () => new Date(Date.now() - 31_000)
const lockBundleId = n =>
  `20261130-000000-${String(n).padStart(3, '0')}-${String(n).padStart(2, '0').repeat(8)}`

async function pathExists(path) {
  return await access(path).then(() => true, () => false)
}

async function waitForFile(path, timeout = 8_000) {
  const deadline = Date.now() + timeout
  for (;;) {
    if (await pathExists(path)) return
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${path}`)
    await new Promise(resolve => setTimeout(resolve, 10))
  }
}

/**
 * RC2.SPOOL-LOCK-DIAG.R1 — wait for a lock-holder's ready marker while watching
 * the child itself.
 *
 * `waitForFile(holder.ready)` reported every failure as "timed out waiting for
 * <path>" after the full window, whether the child had crashed on spawn, exited
 * early, or been refused by the admission lock. The five outcomes are now
 * distinguishable, and the child's stderr plus any `.lock-error-*` record it
 * left behind travel with the failure.
 * @param holder - the object `spawnEnqueueHolder` returned.
 * @param options - spool directory to scan and the bounded wait window.
 * @returns nothing once the marker exists.
 */
async function waitForHolderReady(holder, { spoolDir, timeout = 8_000 } = {}) {
  const name = holder.name
  let spawnError
  const onError = error => { spawnError = error }
  holder.child.once('error', onError)
  const lockErrors = async () => {
    const names = (await readdir(spoolDir).catch(() => [])).filter(file => file.startsWith('.lock-error-'))
    const described = []
    for (const file of names) {
      const body = await readFile(join(spoolDir, file), 'utf8').catch(() => 'unreadable')
      described.push(`${file}=${body.trim().slice(0, 60)}`)
    }
    return described
  }
  const detail = async (cause) => {
    const errors = await lockErrors()
    const stderr = holder.stderr().trim().slice(0, 600)
    return `lock-holder ${name}: ${cause}; exit=${holder.child.exitCode} signal=${holder.child.signalCode}; ` +
      `lock-errors=[${errors.join(',') || 'none'}]; stderr=${stderr === '' ? '(empty)' : stderr}`
  }
  const deadline = Date.now() + timeout
  try {
    for (;;) {
      if (await pathExists(holder.ready)) return
      if (spawnError !== undefined) {
        throw new Error(await detail(`spawn failed (${spawnError.code ?? spawnError.message})`))
      }
      if (holder.child.exitCode !== null || holder.child.signalCode !== null) {
        throw new Error(await detail('child exited before the ready marker'))
      }
      if (Date.now() > deadline) {
        const errors = await lockErrors()
        throw new Error(await detail(errors.length === 0
          ? `ready marker not produced within ${timeout} ms (no lock refusal recorded)`
          : `ready marker not produced; the admission lock refused the child (${errors.join(',')})`))
      }
      await new Promise(resolve => setTimeout(resolve, 10))
    }
  } finally {
    holder.child.removeListener('error', onError)
  }
}

async function waitForExit(child, timeout = 10_000) {
  if (child.exitCode !== null) return { code: child.exitCode, signal: child.signalCode }
  let timer
  return await Promise.race([
    new Promise(resolve => child.once('exit', (code, signal) => resolve({ code, signal }))),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`timed out waiting for child ${child.pid}`)), timeout)
    }),
  ]).finally(() => clearTimeout(timer))
}

function childProcess(script, args, env = {}) {
  const child = spawn(process.execPath, [script, ...args], {
    cwd: process.cwd(),
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let stderr = ''
  child.stderr.on('data', chunk => { stderr += chunk })
  return { child, stderr: () => stderr }
}

async function spawnEnqueueHolder(fixture, cfg, { name, bundleId, mode = 'hold', maxEntries = 8, env = {} }) {
  const script = join(fixture.dir, `lock-holder-${name}.mjs`)
  await writeFile(script, `
import { access, appendFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import * as spoolModule from ${JSON.stringify(SPOOL_LIB)}
const { SpoolStore } = spoolModule

const [spoolDir, verifiedDir, ready, go, bundleId, mode, maxEntries, name] = process.argv.slice(2)
const tracePath = process.env.DSH_LOCK_TRACE
const trace = async (event, extra = {}) => {
  if (tracePath === undefined || tracePath === '') return
  await appendFile(tracePath, JSON.stringify({ at: Date.now(), name, pid: process.pid, event, ...extra }) + '\\n').catch(() => {})
}
const probeReady = process.env.DSH_LOCK_PROBE_READY
if (probeReady || tracePath !== undefined) {
  if (typeof spoolModule.setAdmissionLockProbeForTest === 'function') {
    spoolModule.setAdmissionLockProbeForTest(async point => {
      await trace(point)
      if (probeReady && point === process.env.DSH_LOCK_PROBE_POINT) {
        await writeFile(probeReady, '')
        for (;;) {
          try { await access(process.env.DSH_LOCK_PROBE_GO); break } catch { await new Promise(resolve => setTimeout(resolve, 10)) }
        }
      }
    })
  } else if (probeReady) {
    await writeFile(probeReady + '.missing', '')
  }
}

const cfg = {
  enabled: true, maxAttempts: 5, maxSpoolEntries: Number(maxEntries),
  maxSpoolBytes: 8 * 1024 * 1024, sourceSha: null,
  destinationFingerprint: 'a'.repeat(64), spoolDir, verifiedDir,
  port: 18443, endpointId: 'endpoint-test',
}
const spool = new SpoolStore(spoolDir, { now: Date.now })
spool.findByFailureId = async () => {
  await trace('entered')
  await writeFile(ready, String(process.pid))
  if (mode === 'crash') process.exit(0)
  for (;;) {
    try { await access(go); break } catch { await new Promise(resolve => setTimeout(resolve, 10)) }
  }
  await trace('go-seen')
  return undefined
}
const bundle = {
  bundleId,
  archive: Buffer.from('archive-' + bundleId),
  manifestBytes: Buffer.from('{"lock-probe":true}'),
  envelope: Buffer.from('envelope-' + bundleId),
  manifest: { redaction: { policy: 'p', ruleset: 'r', withheld: [], blocked: [] } },
}
if (process.env.DSH_LOCK_CONTEND_READY) await writeFile(process.env.DSH_LOCK_CONTEND_READY, String(process.pid))
await trace('contend-start')
try {
  await spool.enqueue(bundle, cfg, 1)
  await trace('exited', { code: 0 })
  process.exit(0)
} catch (error) {
  const code = String(error && error.code || error)
  await writeFile(join(spoolDir, '.lock-error-' + name), code)
  await trace('exited', { code: 2, errorCode: code })
  process.exit(2)
}
`)
  const ready = join(fixture.dir, `lock-ready-${name}`)
  const go = join(fixture.dir, `lock-go-${name}`)
  const trace = join(fixture.dir, `lock-trace-${name}.jsonl`)
  const proc = childProcess(
    script,
    [cfg.spoolDir, cfg.verifiedDir, ready, go, bundleId, mode, String(maxEntries), name],
    { DSH_LOCK_TRACE: trace, ...env },
  )
  return { ...proc, name, ready, go, trace }
}

async function spawnRetireHolder(fixture, cfg, { name, bundleId, fakeNow }) {
  const script = join(fixture.dir, `lock-retire-${name}.mjs`)
  await writeFile(script, `
import { access, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { SpoolStore } from ${JSON.stringify(SPOOL_LIB)}

const [spoolDir, verifiedDir, ready, go, bundleId, fakeNow, name] = process.argv.slice(2)
const cfg = {
  enabled: true, maxAttempts: 5, maxSpoolEntries: 4,
  maxSpoolBytes: 8 * 1024 * 1024, sourceSha: null,
  destinationFingerprint: 'a'.repeat(64), spoolDir, verifiedDir,
  port: 18443, endpointId: 'endpoint-test',
}
const spool = new SpoolStore(spoolDir, {
  now: () => Number(fakeNow),
  verifiedOriginalRetentionMs: 1000,
  retiredMaxAgeMs: 60_000,
  retiredMaxEntries: 8,
  retiredMaxBytes: 64 * 1024,
})
const original = spool.makeRetiredRoom.bind(spool)
spool.makeRetiredRoom = async (bytes) => {
  await writeFile(ready, String(process.pid))
  for (;;) {
    try { await access(go); break } catch { await new Promise(resolve => setTimeout(resolve, 10)) }
  }
  return await original(bytes)
}
try {
  const retired = await spool.retireVerified(bundleId, cfg)
  process.exit(retired ? 0 : 3)
} catch (error) {
  await writeFile(join(spoolDir, '.lock-error-' + name), String(error && error.code || error))
  process.exit(2)
}
`)
  const ready = join(fixture.dir, `lock-ready-${name}`)
  const go = join(fixture.dir, `lock-go-${name}`)
  const proc = childProcess(script, [cfg.spoolDir, cfg.verifiedDir, ready, go, bundleId, String(fakeNow), name])
  return { ...proc, name, ready, go }
}

async function stopChild(holder) {
  if (holder === undefined) return
  await writeFile(holder.go, '').catch(() => {})
  if (holder.child.exitCode === null) holder.child.kill('SIGKILL')
  await waitForExit(holder.child, 2_000).catch(() => {})
}

test('an aged live owner keeps the admission lock under concurrent cap pressure', async () => {
  const fixture = await createDiagnosticsFixture()
  const cfg = config({
    spoolDir: join(fixture.dir, 'spool'),
    verifiedDir: join(fixture.dir, 'verified'),
    maxSpoolEntries: 1,
  })
  const { spool } = await makeSpool(cfg)
  const holderBundle = lockBundleId(70)
  const holder = await spawnEnqueueHolder(fixture, cfg, { name: 'aged', bundleId: holderBundle, maxEntries: 1 })
  try {
    await waitForFile(holder.ready)
    const lockPath = join(cfg.spoolDir, '.admission.lock')
    await utimes(lockPath, LOCK_OLD(), LOCK_OLD())
    const contender = await makeBundle(fixture, 71)
    await assert.rejects(
      spool.enqueue(contender, cfg, 1),
      error => error.code === 'SPOOL_FAILED',
      'a live aged owner must not be displaced by mtime',
    )
    assert.equal(await pathExists(lockPath), true, 'the live owner still holds the lock')
    assert.equal(holder.child.exitCode, null, 'the owner is still running while the contender fails')
    await writeFile(holder.go, '')
    const exit = await waitForExit(holder.child)
    assert.equal(exit.code, 0, `the live owner completes after the contender times out: ${holder.stderr()}`)
    assert.equal(await pathExists(lockPath), false, 'release removes only its own lock')
    assert.equal((await spool.read(contender.bundleId)), undefined, 'the contender wrote no evidence')
    assert.equal((await spool.read(holderBundle))?.receipt.state, 'pending', 'the owner wrote its evidence')
  } finally {
    await stopChild(holder)
    await fixture.cleanup()
  }
})

test('a suspended live owner keeps the admission lock', { skip: process.platform !== 'linux' }, async () => {
  const fixture = await createDiagnosticsFixture()
  const cfg = config({
    spoolDir: join(fixture.dir, 'spool'),
    verifiedDir: join(fixture.dir, 'verified'),
    maxSpoolEntries: 1,
  })
  const { spool } = await makeSpool(cfg)
  const holder = await spawnEnqueueHolder(fixture, cfg, { name: 'suspended', bundleId: lockBundleId(72), maxEntries: 1 })
  let stopped = false
  try {
    await waitForFile(holder.ready)
    process.kill(holder.child.pid, 'SIGSTOP')
    stopped = true
    await new Promise(resolve => setTimeout(resolve, 50))
    const lockPath = join(cfg.spoolDir, '.admission.lock')
    await utimes(lockPath, LOCK_OLD(), LOCK_OLD())
    const contender = await makeBundle(fixture, 73)
    await assert.rejects(
      spool.enqueue(contender, cfg, 1),
      error => error.code === 'SPOOL_FAILED',
      'a suspended but live process still owns the lock',
    )
    assert.equal(await pathExists(lockPath), true)
    process.kill(holder.child.pid, 'SIGCONT')
    stopped = false
    await writeFile(holder.go, '')
    const exit = await waitForExit(holder.child)
    assert.equal(exit.code, 0, `the resumed owner completes: ${holder.stderr()}`)
    assert.equal(await pathExists(lockPath), false)
  } finally {
    if (stopped) {
      try { process.kill(holder.child.pid, 'SIGCONT') } catch {}
    }
    await stopChild(holder)
    await fixture.cleanup()
  }
})

test('a late release after a stolen lock cannot delete the successor', async () => {
  const fixture = await createDiagnosticsFixture()
  const cfg = config({
    spoolDir: join(fixture.dir, 'spool'),
    verifiedDir: join(fixture.dir, 'verified'),
    maxSpoolEntries: 8,
  })
  const first = await spawnEnqueueHolder(fixture, cfg, { name: 'first', bundleId: lockBundleId(74) })
  let second
  try {
    await waitForFile(first.ready)
    const lockPath = join(cfg.spoolDir, '.admission.lock')
    // Simulate an unsafe external reclaim: A still runs, but its canonical
    // link is removed and a successor acquires it.
    await rm(lockPath, { force: true })
    second = await spawnEnqueueHolder(fixture, cfg, { name: 'second', bundleId: lockBundleId(75) })
    await waitForFile(second.ready)
    assert.equal(await pathExists(lockPath), true)
    await writeFile(first.go, '')
    const firstExit = await waitForExit(first.child)
    assert.equal(firstExit.code, 0, `the displaced owner still exits cleanly: ${first.stderr()}`)
    assert.equal(await pathExists(lockPath), true, 'the displaced release must not unlink the successor')
    assert.equal(second.child.exitCode, null, 'the successor is still running and owns the lock')
    await writeFile(second.go, '')
    const secondExit = await waitForExit(second.child)
    assert.equal(secondExit.code, 0, `the successor completes: ${second.stderr()}`)
    assert.equal(await pathExists(lockPath), false, 'the successor release removes its own lock')
  } finally {
    await stopChild(first)
    await stopChild(second)
    await fixture.cleanup()
  }
})

test('concurrent reclaim contenders cannot both enter after a genuine exit', async t => {
  const fixture = await createDiagnosticsFixture()
  const cfg = config({
    spoolDir: join(fixture.dir, 'spool'),
    verifiedDir: join(fixture.dir, 'verified'),
    maxSpoolEntries: 8,
  })
  const { spool } = await makeSpool(cfg)
  const lockPath = join(cfg.spoolDir, '.admission.lock')
  const crashed = await spawnEnqueueHolder(fixture, cfg, { name: 'crashed', bundleId: lockBundleId(76), mode: 'crash' })
  const contenders = []
  try {
    await waitForFile(crashed.ready)
    const crashedExit = await waitForExit(crashed.child)
    assert.equal(crashedExit.code, 0)
    assert.equal(await pathExists(lockPath), true, 'a crash leaves a durable owner record')
    await utimes(lockPath, LOCK_OLD(), LOCK_OLD())
    for (let index = 0; index < 4; index += 1) {
      const name = `contender-${index}`
      contenders.push(await spawnEnqueueHolder(fixture, cfg, {
        name,
        bundleId: lockBundleId(80 + index),
        env: { DSH_LOCK_CONTEND_READY: join(fixture.dir, `lock-contending-${name}`) },
      }))
    }
    // Barrier 1: every contender process has started and reached the admission
    // call. A fixed sleep raced slow child startup under CI load: a contender
    // that had not reached the lock yet could acquire it after the winner
    // released and look like a second entrant (the run 51046793940 oracle bug).
    const barrierDeadline = Date.now() + 15_000
    for (;;) {
      let started = 0
      for (const contender of contenders) {
        if (await pathExists(join(fixture.dir, `lock-contending-${contender.name}`))) started += 1
      }
      if (started === contenders.length) break
      if (Date.now() >= barrierDeadline) {
        assert.fail(`only ${started}/${contenders.length} contenders reached the admission call`)
      }
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    // Barrier 2: while the winner is held at the `go` gate inside the critical
    // section, every contender has settled to either "entered" (ready marker)
    // or "refused" (durable lock-error record). The winner holds the lock, so a
    // refusal here is the fail-closed admission timeout, never a second entrant.
    const settledDeadline = Date.now() + 15_000
    for (;;) {
      let settled = 0
      for (const contender of contenders) {
        if (await pathExists(contender.ready)
          || await pathExists(join(cfg.spoolDir, `.lock-error-${contender.name}`))
          || contender.child.exitCode !== null) settled += 1
      }
      if (settled === contenders.length) break
      if (Date.now() >= settledDeadline) assert.fail('contenders did not reach a settled admission state')
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    const ready = []
    for (const contender of contenders) if (await pathExists(contender.ready)) ready.push(contender)
    for (const contender of contenders) {
      if (ready.includes(contender)) continue
      assert.equal(
        await pathExists(join(cfg.spoolDir, `.lock-error-${contender.name}`)),
        true,
        `${contender.name} must have recorded a durable refusal before go`,
      )
    }
    if (process.platform === 'linux') {
      assert.equal(ready.length, 1, 'exactly one contender reclaims the exited owner while holding the lock')
      const readyPid = Number((await readFile(ready[0].ready, 'utf8')).trim())
      assert.equal(readyPid, ready[0].child.pid, 'the ready marker belongs to the contender inside the critical section')
      const owner = JSON.parse(await readFile(lockPath, 'utf8'))
      assert.equal(owner.pid, readyPid, 'the canonical lock owner is the contender inside the critical section')
    }
    const goAt = Date.now()
    for (const contender of contenders) await writeFile(contender.go, '').catch(() => {})
    const exits = await Promise.all(contenders.map(contender => waitForExit(contender.child)))
    const successes = exits.filter(exit => exit.code === 0).length
    if (process.platform === 'linux') {
      assert.equal(ready.length, 1, 'exactly one contender reclaims the exited owner')
      assert.equal(successes, 1, 'exactly one contender enters the critical section')
      assert.equal(await pathExists(lockPath), false, 'the winner releases its own lock')
      for (let index = 0; index < contenders.length; index += 1) {
        if (contenders[index] === ready[0]) {
          assert.equal(exits[index].code, 0, `the winner exits cleanly: ${contenders[index].stderr()}`)
        } else {
          assert.equal(exits[index].code, 2, `${contenders[index].name} refused admission`)
          assert.equal(
            (await readFile(join(cfg.spoolDir, `.lock-error-${contenders[index].name}`), 'utf8')).trim(),
            'SPOOL_FAILED',
          )
        }
      }
      // Timing evidence: the probe hook records each actual acquire/release
      // interval under the real lock. It must show one entry, begun before go
      // was written, and no overlapping ownership window.
      const traces = []
      for (const contender of contenders) {
        const lines = (await readFile(contender.trace, 'utf8')).trim().split('\n').filter(Boolean)
        traces.push({ contender, events: lines.map(line => JSON.parse(line)) })
      }
      const allEvents = traces.flatMap(entry => entry.events.map(event => ({ ...event, contender: entry.contender.name })))
      const acquired = allEvents.filter(event => event.event === 'acquire:linked')
      const released = allEvents.filter(event => event.event === 'release:owner-checked')
      const entered = allEvents.filter(event => event.event === 'entered')
      for (const entry of traces) {
        const start = entry.events.find(event => event.event === 'contend-start')
        assert.ok(start !== undefined, `${entry.contender.name} recorded its contention start`)
        assert.ok(start.at <= goAt, `${entry.contender.name} began contending before go`)
      }
      assert.equal(acquired.length, 1, 'exactly one acquire:linked event')
      assert.equal(released.length, 1, 'exactly one release:owner-checked event')
      assert.equal(entered.length, 1, 'exactly one contender entered findByFailureId')
      assert.equal(acquired[0].pid, ready[0].child.pid, 'the recorded owner is the ready contender')
      assert.equal(released[0].pid, ready[0].child.pid, 'the ready contender releases the lock')
      assert.ok(acquired[0].at < goAt, 'the critical section started before go')
      assert.ok(released[0].at >= goAt, 'the critical section was held until go')
      const windows = traces
        .map(({ contender, events }) => {
          const acquire = events.find(event => event.event === 'acquire:linked')
          const release = events.find(event => event.event === 'release:owner-checked')
          return acquire === undefined || release === undefined ? undefined : { contender: contender.name, acquire: acquire.at, release: release.at }
        })
        .filter(window => window !== undefined)
      for (let left = 0; left < windows.length; left += 1) {
        for (let right = left + 1; right < windows.length; right += 1) {
          const a = windows[left]
          const b = windows[right]
          assert.equal(
            a.acquire < b.release && b.acquire < a.release,
            false,
            `critical sections overlap: ${a.contender} [${a.acquire}, ${a.release}] vs ${b.contender} [${b.acquire}, ${b.release}]`,
          )
        }
      }
      const base = Math.min(...allEvents.filter(event => event.event === 'contend-start').map(event => event.at))
      const timeline = {
        base,
        goAt: goAt - base,
        contenders: traces.map(({ contender, events }) => ({
          name: contender.name,
          events: events.map(event => ({ event: event.event, at: event.at - base })),
        })),
      }
      t.diagnostic(`spool timing ${JSON.stringify(timeline)}`)
    } else {
      // No supported liveness proof: recovery is intentionally fail-closed and
      // manual. All contenders must time out rather than steal a possibly-live
      // owner, and an operator can recover after proving no process is using it.
      assert.equal(ready.length, 0, 'unsupported liveness proof refuses automatic reclaim')
      assert.equal(successes, 0, 'no contender enters while ownership cannot be proven')
      assert.equal(exits.every(exit => exit.code === 2), true, 'each contender fails closed')
      assert.equal(await pathExists(lockPath), true)
      await rm(lockPath, { force: true })
      for (const name of await readdir(cfg.spoolDir)) {
        if (name.startsWith('.admission.lock.owner-')) await rm(join(cfg.spoolDir, name), { force: true })
      }
      const bundle = await makeBundle(fixture, 90)
      assert.equal((await spool.enqueue(bundle, cfg, 1)).state, 'pending', 'manual recovery restores admission')
    }
  } finally {
    for (const contender of contenders) await stopChild(contender)
    await stopChild(crashed)
    await fixture.cleanup()
  }
})

test('malformed or incomplete canonical locks fail closed and preserve evidence', async () => {
  const fixture = await createDiagnosticsFixture()
  const cfg = config({
    spoolDir: join(fixture.dir, 'spool'),
    verifiedDir: join(fixture.dir, 'verified'),
    maxSpoolEntries: 2,
  })
  const { spool } = await makeSpool(cfg)
  const lockPath = join(cfg.spoolDir, '.admission.lock')
  const bundle = await makeBundle(fixture, 91)
  try {
    for (const body of ['', '{"schema":"dsh-ssh-tui/not-an-admission-owner"}']) {
      await writeFile(lockPath, body)
      await utimes(lockPath, LOCK_OLD(), LOCK_OLD())
      await assert.rejects(
        spool.enqueue(bundle, cfg, 1),
        error => error.code === 'SPOOL_FAILED',
        'an unreadable owner must never be reclaimed by age',
      )
      assert.equal(await pathExists(lockPath), true, 'the unknown owner record is preserved for inspection')
      assert.equal(await spool.read(bundle.bundleId), undefined)
    }
    await rm(lockPath, { force: true })
    // An acquisition that died after writing its owner record but before the
    // canonical link is an orphan, not a lock: canonical absence still admits.
    await writeFile(join(cfg.spoolDir, `.admission.lock.owner-${'aa'.repeat(16)}.json`), '{"partial":')
    assert.equal((await spool.enqueue(bundle, cfg, 1)).state, 'pending')
  } finally {
    await fixture.cleanup()
  }
})

test('PID reuse is treated as abandonment while a matching PID stays live', { skip: process.platform !== 'linux' }, async () => {
  const fixture = await createDiagnosticsFixture()
  const cfg = config({
    spoolDir: join(fixture.dir, 'spool'),
    verifiedDir: join(fixture.dir, 'verified'),
    maxSpoolEntries: 2,
  })
  const { spool } = await makeSpool(cfg)
  const lockPath = join(cfg.spoolDir, '.admission.lock')
  const token = 'cd'.repeat(16)
  const ownerPath = join(cfg.spoolDir, `.admission.lock.owner-${token}.json`)
  const bootId = (await readFile('/proc/sys/kernel/random/boot_id', 'utf8')).trim()
  const pidNs = await readlink('/proc/self/ns/pid')
  const owner = {
    schema: 'dsh-ssh-tui/diagnostics-admission-owner/v2',
    token,
    pid: process.pid,
    // Same PID, different start time: the original process is gone and the
    // number was reused. A matching PID alone must not keep the lock.
    startTime: '0',
    bootId,
    pidNs,
    createdAt: new Date().toISOString(),
  }
  try {
    await writeFile(ownerPath, `${JSON.stringify(owner)}\n`)
    await link(ownerPath, lockPath)
    const bundle = await makeBundle(fixture, 92)
    const receipt = await spool.enqueue(bundle, cfg, 1)
    assert.equal(receipt.state, 'pending')
    assert.equal(await pathExists(lockPath), false, 'the reclaimed lock is released after admission')
  } finally {
    await rm(lockPath, { force: true })
    await rm(ownerPath, { force: true })
    await fixture.cleanup()
  }
})

test('a replaced verified lock aborts the destructive handoff before tombstone/unlink', async () => {
  const fixture = await createDiagnosticsFixture()
  const cfg = config({
    spoolDir: join(fixture.dir, 'spool'),
    verifiedDir: join(fixture.dir, 'verified'),
    maxSpoolEntries: 4,
  })
  const { spool, setNow } = await makeSpool(cfg)
  const bundle = await makeBundle(fixture, 93)
  await succeed(spool, bundle, cfg)
  setNow(NOW + RETENTION + 1)
  const lockPath = join(cfg.verifiedDir, '.admission.lock')
  const token = 'ef'.repeat(16)
  const ownerPath = join(cfg.verifiedDir, `.admission.lock.owner-${token}.json`)
  const originalMakeRoom = spool.makeRetiredRoom.bind(spool)
  spool.makeRetiredRoom = async bytes => {
    await rm(lockPath, { force: true })
    const owner = {
      schema: 'dsh-ssh-tui/diagnostics-admission-owner/v1',
      token,
      pid: process.pid,
      startTime: null,
      bootId: null,
      createdAt: new Date().toISOString(),
    }
    await writeFile(ownerPath, `${JSON.stringify(owner)}\n`)
    await link(ownerPath, lockPath)
    return await originalMakeRoom(bytes)
  }
  try {
    await assert.rejects(
      spool.retireVerified(bundle.bundleId, cfg),
      error => error.code === 'SPOOL_FAILED',
      'the handoff must not continue after losing the canonical lock',
    )
    assert.notEqual(await spool.read(bundle.bundleId), undefined, 'the original evidence is preserved')
    assert.deepEqual(await retiredIds(cfg, spool), [], 'no tombstone is committed without ownership')
    assert.equal(await pathExists(lockPath), true, 'the successor lock is left intact')
    await rm(lockPath, { force: true })
    await rm(ownerPath, { force: true })
    spool.makeRetiredRoom = originalMakeRoom
    assert.equal(await spool.retireVerified(bundle.bundleId, cfg), true, 'a clean retry completes retirement')
  } finally {
    await rm(lockPath, { force: true })
    await rm(ownerPath, { force: true })
    await fixture.cleanup()
  }
})

test('an aged live verified-copy owner cannot be displaced during retirement', async () => {
  const fixture = await createDiagnosticsFixture()
  const cfg = config({
    spoolDir: join(fixture.dir, 'spool'),
    verifiedDir: join(fixture.dir, 'verified'),
    maxSpoolEntries: 4,
  })
  const { spool, setNow } = await makeSpool(cfg)
  const victim = await makeBundle(fixture, 94)
  const rival = await makeBundle(fixture, 95)
  await succeed(spool, victim, cfg)
  await succeed(spool, rival, cfg)
  setNow(NOW + RETENTION + 1)
  const holder = await spawnRetireHolder(fixture, cfg, {
    name: 'verified',
    bundleId: victim.bundleId,
    fakeNow: NOW + RETENTION + 1,
  })
  try {
    await waitForFile(holder.ready)
    const lockPath = join(cfg.verifiedDir, '.admission.lock')
    await utimes(lockPath, LOCK_OLD(), LOCK_OLD())
    const rivalReceipt = JSON.parse(await readFile(join(cfg.verifiedDir, rival.bundleId, 'receipt.json'), 'utf8'))
    await assert.rejects(
      writeVerifiedCopy(cfg.verifiedDir, rival.bundleId, {
        archive: rival.archive,
        manifest: canonicalJson(rival.manifest),
        envelope: rival.envelope,
        receipt: rivalReceipt,
      }, { maxEntries: 1, maxBytes: cfg.maxSpoolBytes }),
      error => error.code === 'SPOOL_FAILED',
      'a live verified-copy owner must not be displaced by mtime',
    )
    assert.notEqual(
      await stat(join(cfg.verifiedDir, victim.bundleId, 'receipt.json')).catch(() => undefined),
      undefined,
      'the checked copy survives the competing write',
    )
    await writeFile(holder.go, '')
    const exit = await waitForExit(holder.child)
    assert.equal(exit.code, 0, `retirement completes under its own lock: ${holder.stderr()}`)
    assert.equal(await spool.read(victim.bundleId), undefined)
    assert.ok((await retiredIds(cfg, spool)).includes(victim.bundleId))
    assert.notEqual(
      await stat(join(cfg.verifiedDir, victim.bundleId, 'receipt.json')).catch(() => undefined),
      undefined,
    )
  } finally {
    await stopChild(holder)
    await fixture.cleanup()
  }
})

// --- G6/F1M lock identity and transition fencing regressions ----------------

const LOCK_OWNER_SCHEMA = 'dsh-ssh-tui/diagnostics-admission-owner/v2'
const TRANSITION = '.admission.lock.transition'

async function procIdentity() {
  if (process.platform !== 'linux') return { startTime: null, bootId: null, pidNs: null }
  const bootId = (await readFile('/proc/sys/kernel/random/boot_id', 'utf8')).trim()
  const pidNs = await readlink('/proc/self/ns/pid')
  const raw = await readFile(`/proc/${process.pid}/stat`, 'utf8')
  const close = raw.lastIndexOf(')')
  const fields = raw.slice(close + 1).trim().split(/\s+/)
  return { startTime: fields[19], bootId, pidNs }
}

async function lockOwnerBody(overrides = {}) {
  const identity = await procIdentity()
  return {
    schema: LOCK_OWNER_SCHEMA,
    token: randomBytes(16).toString('hex'),
    pid: process.pid,
    startTime: identity.startTime,
    bootId: identity.bootId,
    pidNs: identity.pidNs,
    createdAt: new Date().toISOString(),
    ...overrides,
  }
}

async function writeCanonicalOwner(dir, name, body) {
  const ownerPath = join(dir, `${name}.owner-${body.token}.json`)
  await writeFile(ownerPath, `${JSON.stringify(body)}\n`)
  const canonical = join(dir, name)
  await rm(canonical, { force: true })
  await link(ownerPath, canonical)
  return { canonical, ownerPath }
}

async function enqueueRejected(spool, bundle, cfg) {
  try {
    await spool.enqueue(bundle, cfg, 1)
    return false
  } catch (error) {
    return error.code === 'SPOOL_FAILED'
  }
}

test('a malformed start time cannot reclaim a live owner', { skip: process.platform !== 'linux' }, async () => {
  const fixture = await createDiagnosticsFixture()
  const cfg = config({
    spoolDir: join(fixture.dir, 'spool'),
    verifiedDir: join(fixture.dir, 'verified'),
    maxSpoolEntries: 2,
  })
  const { spool } = await makeSpool(cfg)
  const holder = await spawnEnqueueHolder(fixture, cfg, { name: 'malformed-start', bundleId: lockBundleId(20) })
  let ownerPath
  try {
    await waitForFile(holder.ready)
    const lockPath = join(cfg.spoolDir, '.admission.lock')
    const current = JSON.parse(await readFile(lockPath, 'utf8'))
    const malformed = {
      ...current,
      // The shape is still readable by the F1L code: only the identity field is
      // corrupt. An unvalidated start time compares unequal and looks like PID
      // reuse even though the recorded child is alive.
      schema: 'dsh-ssh-tui/diagnostics-admission-owner/v1',
      token: 'ab'.repeat(16),
      startTime: 'not-a-proc-starttime',
    }
    ;({ ownerPath } = await writeCanonicalOwner(cfg.spoolDir, '.admission.lock', malformed))
    const bundle = await makeBundle(fixture, 20)
    assert.equal(
      await enqueueRejected(spool, bundle, cfg),
      true,
      'a malformed start time is not proof that the live child exited',
    )
    assert.equal(await pathExists(lockPath), true, 'the live owner lock is preserved')
    assert.equal(holder.child.exitCode, null, 'the recorded child is still running')
  } finally {
    if (ownerPath !== undefined) await rm(ownerPath, { force: true })
    await stopChild(holder)
    await fixture.cleanup()
  }
})

test('a malformed boot id cannot reclaim a live owner', { skip: process.platform !== 'linux' }, async () => {
  const fixture = await createDiagnosticsFixture()
  const cfg = config({
    spoolDir: join(fixture.dir, 'spool'),
    verifiedDir: join(fixture.dir, 'verified'),
    maxSpoolEntries: 2,
  })
  const { spool } = await makeSpool(cfg)
  const holder = await spawnEnqueueHolder(fixture, cfg, { name: 'malformed-boot', bundleId: lockBundleId(21) })
  let ownerPath
  try {
    await waitForFile(holder.ready)
    const lockPath = join(cfg.spoolDir, '.admission.lock')
    const current = JSON.parse(await readFile(lockPath, 'utf8'))
    const malformed = {
      ...current,
      schema: 'dsh-ssh-tui/diagnostics-admission-owner/v1',
      token: 'bc'.repeat(16),
      bootId: 'not-a-boot-uuid',
    }
    ;({ ownerPath } = await writeCanonicalOwner(cfg.spoolDir, '.admission.lock', malformed))
    const bundle = await makeBundle(fixture, 21)
    assert.equal(
      await enqueueRejected(spool, bundle, cfg),
      true,
      'a malformed boot id is not proof of a different boot',
    )
    assert.equal(await pathExists(lockPath), true)
    assert.equal(holder.child.exitCode, null)
  } finally {
    if (ownerPath !== undefined) await rm(ownerPath, { force: true })
    await stopChild(holder)
    await fixture.cleanup()
  }
})

test('an old-schema owner record fails closed instead of being reclaimed', { skip: process.platform !== 'linux' }, async () => {
  const fixture = await createDiagnosticsFixture()
  const cfg = config({
    spoolDir: join(fixture.dir, 'spool'),
    verifiedDir: join(fixture.dir, 'verified'),
    maxSpoolEntries: 2,
  })
  const { spool } = await makeSpool(cfg)
  const identity = await procIdentity()
  const owner = {
    schema: 'dsh-ssh-tui/diagnostics-admission-owner/v1',
    token: 'cd'.repeat(16),
    pid: process.pid,
    startTime: '0',
    bootId: identity.bootId,
    createdAt: new Date().toISOString(),
  }
  let ownerPath
  try {
    ;({ ownerPath } = await writeCanonicalOwner(cfg.spoolDir, '.admission.lock', owner))
    const lockPath = join(cfg.spoolDir, '.admission.lock')
    const bundle = await makeBundle(fixture, 22)
    assert.equal(
      await enqueueRejected(spool, bundle, cfg),
      true,
      'a pre-observation-domain record cannot prove abandonment',
    )
    assert.equal(await pathExists(lockPath), true, 'the old record is preserved for manual recovery')
  } finally {
    if (ownerPath !== undefined) await rm(ownerPath, { force: true })
    await fixture.cleanup()
  }
})

test('a v2 owner with a malformed start time cannot reclaim a live child', { skip: process.platform !== 'linux' }, async () => {
  const fixture = await createDiagnosticsFixture()
  const cfg = config({
    spoolDir: join(fixture.dir, 'spool'),
    verifiedDir: join(fixture.dir, 'verified'),
    maxSpoolEntries: 2,
  })
  const { spool } = await makeSpool(cfg)
  const holder = await spawnEnqueueHolder(fixture, cfg, { name: 'v2-malformed', bundleId: lockBundleId(23) })
  let ownerPath
  try {
    await waitForHolderReady(holder, { spoolDir: cfg.spoolDir })
    const current = JSON.parse(await readFile(join(cfg.spoolDir, '.admission.lock'), 'utf8'))
    const malformed = { ...current, token: 'de'.repeat(16), startTime: 'not-a-proc-starttime' }
    ;({ ownerPath } = await writeCanonicalOwner(cfg.spoolDir, '.admission.lock', malformed))
    assert.equal(await enqueueRejected(spool, await makeBundle(fixture, 23), cfg), true)
    assert.equal(holder.child.exitCode, null)
  } finally {
    if (ownerPath !== undefined) await rm(ownerPath, { force: true })
    await stopChild(holder)
    await fixture.cleanup()
  }
})

test('lock identity classification fails closed for unverifiable observations', { skip: process.platform !== 'linux' }, async () => {
  const spoolModule = await import('../lib/diagnostics/spool.js')
  assert.equal(
    typeof spoolModule.classifyAdmissionLockOwner,
    'function',
    'the observation-domain classifier must be inspectable',
  )
  const identity = await procIdentity()
  const owner = {
    schema: LOCK_OWNER_SCHEMA,
    token: 'ef'.repeat(16),
    pid: process.pid,
    startTime: identity.startTime,
    bootId: identity.bootId,
    pidNs: identity.pidNs,
    createdAt: new Date().toISOString(),
  }
  const domain = { bootId: identity.bootId, pidNs: identity.pidNs }
  const classify = spoolModule.classifyAdmissionLockOwner
  const ok = { kind: 'ok', state: 'R', startTime: identity.startTime }
  assert.equal(classify(owner, { ...domain, proc: ok }), 'live')
  assert.equal(classify({ ...owner, startTime: '0' }, { ...domain, proc: ok }), 'abandoned')
  assert.equal(classify({ ...owner, startTime: 'not-a-proc-starttime' }, { ...domain, proc: ok }), 'unknown')
  assert.equal(classify({ ...owner, bootId: 'not-a-boot-uuid' }, { ...domain, proc: ok }), 'unknown')
  assert.equal(classify({ ...owner, pidNs: 'pid:[1]' }, { ...domain, proc: ok }), 'unknown')
  assert.equal(classify(owner, { ...domain, proc: { kind: 'denied', code: 'EACCES' } }), 'unknown')
  assert.equal(classify(owner, { ...domain, proc: { kind: 'invalid' } }), 'unknown')
  assert.equal(classify(owner, { ...domain, proc: { kind: 'error', code: 'EIO' } }), 'unknown')
  assert.equal(
    classify(owner, { bootId: '00000000-0000-0000-0000-000000000000', pidNs: identity.pidNs, proc: ok }),
    'unknown',
    'a mismatched boot is a different observation domain, not abandonment',
  )
  assert.equal(classify(owner, { ...domain, proc: { kind: 'absent' } }), 'abandoned')
  assert.equal(classify({ ...owner, pidNs: null }, { ...domain, proc: ok }), 'unknown')
  assert.equal(classify(owner, { bootId: null, pidNs: null, proc: ok }), 'unknown')
})

test('a held transition blocks supported admission until it is released', async () => {
  const fixture = await createDiagnosticsFixture()
  const cfg = config({
    spoolDir: join(fixture.dir, 'spool'),
    verifiedDir: join(fixture.dir, 'verified'),
    maxSpoolEntries: 2,
  })
  const { spool } = await makeSpool(cfg)
  const body = await lockOwnerBody()
  const { canonical, ownerPath } = await writeCanonicalOwner(cfg.spoolDir, TRANSITION, body)
  try {
    const bundle = await makeBundle(fixture, 24)
    const started = Date.now()
    assert.equal(
      await enqueueRejected(spool, bundle, cfg),
      true,
      'a held transition must serialize supported admission',
    )
    assert.ok(Date.now() - started >= 1_500, 'the bounded wait is preserved')
    assert.equal(await pathExists(join(cfg.spoolDir, '.admission.lock')), false)
    assert.equal(await spool.read(bundle.bundleId), undefined)
    await rm(canonical, { force: true })
    await rm(ownerPath, { force: true })
    // The release is the test's own precondition: assert it happened instead of
    // assuming a successful `rm()` left nothing behind, then attribute a still
    // blocked admission to the facts on disk rather than to a guessed holder.
    assert.equal(await pathExists(canonical), false, 'the canonical transition link is gone after the release')
    assert.equal(await pathExists(ownerPath), false, 'the transition owner record is gone after the release')
    let resumed
    try {
      resumed = await spool.enqueue(bundle, cfg, 1)
    } catch (error) {
      // RC2.FINAL-SUPPLEMENT.R1 — the owner token is secret-shaped, so a file
      // name carrying it is never printed as-is, and the four inodes below are
      // observed separately. A path that cannot be read is `unreadable(code)`,
      // never `absent`: absence is only ENOENT. The transition owner and the
      // admission owner are distinct objects and are never conflated.
      const redacted = name => String(name).replace(/owner-[0-9a-f]{6,}(?=\.json$)/u, 'owner-<REDACTED>')
      const observe = async path => {
        try {
          const info = await lstat(path)
          const type = info.isFile() ? 'file'
            : info.isDirectory() ? 'dir'
              : info.isSymbolicLink() ? 'link' : 'other'
          return `present(${type} dev=${info.dev} ino=${info.ino} nlink=${info.nlink})`
        } catch (failure) {
          const code = failure?.code ?? 'UNKNOWN'
          return code === 'ENOENT' ? 'absent' : `unreadable(${code})`
        }
      }
      const entries = await readdir(cfg.spoolDir).catch(() => [])
      const lockEntries = entries.filter(name => name.startsWith('.admission.lock'))
      const admissionLock = join(cfg.spoolDir, '.admission.lock')
      let admissionToken
      let reservation = 'no readable owner record'
      try {
        const raw = JSON.parse(await readFile(admissionLock, 'utf8'))
        admissionToken = typeof raw.token === 'string' ? raw.token : undefined
        reservation = `token=${String(raw.token).slice(0, 4)}… pid=${raw.pid} ` +
          `startTime=${raw.startTime === null ? 'null' : 'set'} bootId=${raw.bootId === null ? 'null' : 'set'} ` +
          `pidNs=${raw.pidNs === null ? 'null' : 'set'}`
      } catch (failure) {
        reservation = `unreadable(${failure?.code ?? 'UNKNOWN'})`
      }
      const admissionOwner = admissionToken === undefined
        ? 'unknown (no readable admission token)'
        : await observe(join(cfg.spoolDir, `.admission.lock.owner-${admissionToken}.json`))
      throw new Error(
        `admission did not resume after the transition was released: stage=enqueue code=${error?.code ?? 'UNKNOWN'}; ` +
        `spoolEntries=[${entries.map(redacted).join(',')}]; ` +
        `lockEntries=[${lockEntries.map(redacted).join(',') || 'none'}]; ` +
        `transitionCanonical=${await observe(join(cfg.spoolDir, TRANSITION))}; ` +
        `transitionOwner=${await observe(ownerPath)}; ` +
        `admissionCanonical=${await observe(admissionLock)}; ` +
        `admissionOwner=${admissionOwner}; reservation=${reservation}`,
      )
    }
    assert.equal(resumed.state, 'pending', 'admission resumes after release')
  } finally {
    await rm(canonical, { force: true })
    await rm(ownerPath, { force: true })
    await fixture.cleanup()
  }
})

test('an externally replaced release link is restored without a third acquisition', async () => {
  const fixture = await createDiagnosticsFixture()
  const cfg = config({
    spoolDir: join(fixture.dir, 'spool'),
    verifiedDir: join(fixture.dir, 'verified'),
    maxSpoolEntries: 2,
  })
  const { spool } = await makeSpool(cfg)
  const releasingBundle = lockBundleId(25)
  const thirdBundle = lockBundleId(26)
  const probeReady = join(fixture.dir, 'release-probe-ready')
  const probeGo = join(fixture.dir, 'release-probe-go')
  const holder = await spawnEnqueueHolder(fixture, cfg, {
    name: 'release-barrier',
    bundleId: releasingBundle,
    env: {
      DSH_LOCK_PROBE_READY: probeReady,
      DSH_LOCK_PROBE_GO: probeGo,
      DSH_LOCK_PROBE_POINT: 'release:owner-checked',
    },
  })
  let third
  let successorOwner
  try {
    await waitForFile(holder.ready)
    await writeFile(holder.go, '')
    await Promise.race([waitForFile(probeReady), waitForFile(`${probeReady}.missing`)])
    assert.equal(
      await pathExists(probeReady),
      true,
      'the release must expose a deterministic point between ownership check and mutation',
    )
    const lockPath = join(cfg.spoolDir, '.admission.lock')
    const successor = await lockOwnerBody()
    ;({ ownerPath: successorOwner } = await writeCanonicalOwner(cfg.spoolDir, '.admission.lock', successor))
    third = await spawnEnqueueHolder(fixture, cfg, { name: 'after-restore', bundleId: thirdBundle })
    await new Promise(resolve => setTimeout(resolve, 300))
    await writeFile(probeGo, '')
    const [holderExit, thirdExit] = await Promise.all([
      waitForExit(holder.child),
      waitForExit(third.child),
    ])
    assert.equal(holderExit.code, 0, `the releasing owner completes: ${holder.stderr()}`)
    assert.equal(thirdExit.code, 2, 'the third acquisition times out and fails closed')
    assert.equal(await readFile(join(cfg.spoolDir, '.lock-error-after-restore'), 'utf8'), 'SPOOL_FAILED')
    assert.equal(await pathExists(lockPath), true, 'the successor lock is restored, not deleted')
    assert.equal(
      JSON.parse(await readFile(lockPath, 'utf8')).token,
      successor.token,
      'the successor identity survives the external replacement',
    )
    assert.equal(await pathExists(successorOwner), true)
    assert.equal(await spool.read(thirdBundle), undefined, 'the third acquisition wrote no evidence')
    assert.notEqual(await spool.read(releasingBundle), undefined, 'the release completed its own admission')
  } finally {
    await stopChild(third)
    await stopChild(holder)
    await fixture.cleanup()
  }
})

test('an externally replaced reclaim link is restored before acquisition', { skip: process.platform !== 'linux' }, async () => {
  const fixture = await createDiagnosticsFixture()
  const cfg = config({
    spoolDir: join(fixture.dir, 'spool'),
    verifiedDir: join(fixture.dir, 'verified'),
    maxSpoolEntries: 2,
  })
  const { spool } = await makeSpool(cfg)
  const probeReady = join(fixture.dir, 'reclaim-probe-ready')
  const probeGo = join(fixture.dir, 'reclaim-probe-go')
  // A same-domain record whose start time does not match the live process is
  // positive PID-reuse evidence on this exact base; the reclaim path then runs
  // its check -> rename transition and must not capture a replacement.
  const stale = await lockOwnerBody({ token: 'fa'.repeat(16), startTime: '0' })
  const { ownerPath: staleOwner } = await writeCanonicalOwner(cfg.spoolDir, '.admission.lock', stale)
  const holder = await spawnEnqueueHolder(fixture, cfg, {
    name: 'reclaim-barrier',
    bundleId: lockBundleId(27),
    env: {
      DSH_LOCK_PROBE_READY: probeReady,
      DSH_LOCK_PROBE_GO: probeGo,
      DSH_LOCK_PROBE_POINT: 'reclaim:owner-checked',
    },
  })
  let successorOwner
  try {
    await Promise.race([waitForFile(probeReady), waitForFile(`${probeReady}.missing`)])
    assert.equal(
      await pathExists(probeReady),
      true,
      'the reclaim must expose a deterministic point between ownership check and mutation',
    )
    const lockPath = join(cfg.spoolDir, '.admission.lock')
    const successor = await lockOwnerBody()
    ;({ ownerPath: successorOwner } = await writeCanonicalOwner(cfg.spoolDir, '.admission.lock', successor))
    await writeFile(probeGo, '')
    const exit = await waitForExit(holder.child)
    assert.equal(exit.code, 2, `the contender times out instead of stealing: ${holder.stderr()}`)
    assert.equal(await readFile(join(cfg.spoolDir, '.lock-error-reclaim-barrier'), 'utf8'), 'SPOOL_FAILED')
    assert.equal(await pathExists(lockPath), true)
    assert.equal(
      JSON.parse(await readFile(lockPath, 'utf8')).token,
      successor.token,
      'the replacement is restored instead of being captured',
    )
    assert.equal(await spool.read(lockBundleId(27)), undefined)
  } finally {
    await rm(staleOwner, { force: true })
    await stopChild(holder)
    await fixture.cleanup()
  }
})

test('replacing the spool lock during retirement aborts before tombstone and unlink', async () => {
  const fixture = await createDiagnosticsFixture()
  const cfg = config({
    spoolDir: join(fixture.dir, 'spool'),
    verifiedDir: join(fixture.dir, 'verified'),
    maxSpoolEntries: 4,
  })
  const { spool, setNow } = await makeSpool(cfg)
  const bundle = await makeBundle(fixture, 28)
  await succeed(spool, bundle, cfg)
  setNow(NOW + RETENTION + 1)
  const holder = await spawnRetireHolder(fixture, cfg, {
    name: 'verified',
    bundleId: bundle.bundleId,
    fakeNow: NOW + RETENTION + 1,
  })
  let successorOwner
  try {
    await waitForFile(holder.ready)
    const lockPath = join(cfg.spoolDir, '.admission.lock')
    const successor = await lockOwnerBody()
    ;({ ownerPath: successorOwner } = await writeCanonicalOwner(cfg.spoolDir, '.admission.lock', successor))
    await writeFile(holder.go, '')
    const exit = await waitForExit(holder.child)
    assert.equal(exit.code, 2, `retirement must fail closed after losing the spool lock: ${holder.stderr()}`)
    assert.equal(await readFile(join(cfg.spoolDir, '.lock-error-verified'), 'utf8'), 'SPOOL_FAILED')
    assert.notEqual(await spool.read(bundle.bundleId), undefined, 'the original evidence is preserved')
    assert.deepEqual(await retiredIds(cfg, spool), [], 'no tombstone is committed without spool ownership')
    assert.equal(await pathExists(lockPath), true, 'the successor spool lock is left intact')
    assert.equal(JSON.parse(await readFile(lockPath, 'utf8')).token, successor.token)
    assert.equal(await pathExists(successorOwner), true)
  } finally {
    await stopChild(holder)
    await fixture.cleanup()
  }
})
