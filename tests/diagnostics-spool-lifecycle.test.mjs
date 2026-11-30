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
import { mkdir, open, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { prepareBundle } from '../lib/diagnostics/bundle.js'
import { canonicalJson, sha256Hex } from '../lib/diagnostics/crypto.js'
import { publishDiagnosticFailure } from '../lib/diagnostics/index.js'
import { SpoolStore, writeVerifiedCopy } from '../lib/diagnostics/spool.js'
import { configFor, createDiagnosticsFixture } from './helpers/diagnostics-fixture.mjs'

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
    await spool.pruneRetention(cfg)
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
