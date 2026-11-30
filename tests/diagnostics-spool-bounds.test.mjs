import test from 'node:test'
import assert from 'node:assert/strict'
import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { prepareBundle } from '../lib/diagnostics/bundle.js'
import { SpoolStore, writeVerifiedCopy } from '../lib/diagnostics/spool.js'
import { DiagnosticsError } from '../lib/diagnostics/types.js'
import { createDiagnosticsFixture } from './helpers/diagnostics-fixture.mjs'

const NOW = Date.UTC(2026, 10, 28, 12, 0, 0)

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
    const results = await Promise.allSettled(
      bundles.map((bundle) => spool.enqueue(bundle, config({ maxSpoolEntries: 3 }), 1)),
    )
    assert.equal(results.filter((result) => result.status === 'fulfilled').length, 3)
    assert.equal((await spool.list()).length, 3)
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
