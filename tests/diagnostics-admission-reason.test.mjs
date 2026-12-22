/**
 * Admission failures stay fail-closed `SPOOL_FAILED`, but the reason, lock
 * name, inspect kind and elapsed time must now tell timeout, unknown owner
 * and capacity apart. The public message remains the code.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { link, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { prepareBundle } from '../lib/diagnostics/bundle.js'
import { SpoolStore, listAdmissionLockArtifacts, setAdmissionLockProbeForTest } from '../lib/diagnostics/spool.js'
import { createDiagnosticsFixture, dumpAdmissionLockArtifacts } from './helpers/diagnostics-fixture.mjs'

const NOW = Date.UTC(2026, 10, 28, 12, 0, 0)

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
    ...overrides,
  }
}

async function makeBundle(fixture, index) {
  return prepareBundle({
    context: {
      kind: 'turn-error', failureCode: 'TURN_ERROR', phase: 'turn', exitCode: 1,
      elapsedMs: 1, problemClasses: ['UNKNOWN'],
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

async function makeSpool(cfg) {
  const spool = new SpoolStore(cfg.spoolDir, { now: () => NOW, random: () => 0.5 })
  await spool.init()
  return spool
}

async function holdLock(path, token, { unknown = true } = {}) {
  const ownerPath = `${path}.owner-${token}.json`
  const record = {
    schema: 'dsh-ssh-tui/diagnostics-admission-owner/v2',
    token,
    pid: process.pid,
    startTime: unknown ? null : '1',
    bootId: unknown ? null : '00000000-0000-0000-0000-000000000000',
    pidNs: unknown ? null : 'pid:[1]',
    createdAt: new Date().toISOString(),
  }
  await writeFile(ownerPath, `${JSON.stringify(record)}\n`)
  await link(ownerPath, path)
  return async () => {
    const { unlink } = await import('node:fs/promises')
    await unlink(path).catch(() => {})
    await unlink(ownerPath).catch(() => {})
  }
}

test('capacity refusal and lock timeout no longer share one indistinguishable signature', async () => {
  const fixture = await createDiagnosticsFixture()
  const cfg = config({
    spoolDir: join(fixture.dir, 'spool'),
    verifiedDir: join(fixture.dir, 'verified'),
    maxSpoolEntries: 1,
  })
  let release
  try {
    const spool = await makeSpool(cfg)
    const first = await spool.enqueue(await makeBundle(fixture, 1), cfg, 1)
    assert.equal(first.state, 'pending')
    await assert.rejects(
      spool.enqueue(await makeBundle(fixture, 2), cfg, 1),
      error => error.code === 'SPOOL_FAILED' && error.reason === 'capacity' && error.message === 'SPOOL_FAILED',
    )

    release = await holdLock(join(cfg.spoolDir, '.admission.lock'), 'a'.repeat(32))
    const started = Date.now()
    await assert.rejects(
      spool.enqueue(await makeBundle(fixture, 3), { ...cfg, maxSpoolEntries: 8 }, 1),
      error => error.code === 'SPOOL_FAILED'
        && (error.reason === 'unknown-owner' || error.reason === 'lock-wait-timeout')
        && error.lockName === '.admission.lock'
        && typeof error.elapsedMs === 'number'
        && error.elapsedMs >= 1_800
        && error.message === 'SPOOL_FAILED',
    )
    assert.ok(Date.now() - started >= 1_800, 'the held lock still waits out the bounded budget')
  } catch (error) {
    await dumpAdmissionLockArtifacts([cfg.spoolDir, cfg.verifiedDir], 'capacity-vs-timeout')
    throw error
  } finally {
    await release?.()
    await fixture.cleanup()
  }
})

test('a held transition is reported as transition-timeout', async () => {
  const fixture = await createDiagnosticsFixture()
  const cfg = config({
    spoolDir: join(fixture.dir, 'spool'),
    verifiedDir: join(fixture.dir, 'verified'),
    maxSpoolEntries: 4,
  })
  let release
  try {
    const spool = await makeSpool(cfg)
    await mkdir(cfg.spoolDir, { recursive: true })
    release = await holdLock(join(cfg.spoolDir, '.admission.lock.transition'), 'b'.repeat(32))
    await assert.rejects(
      spool.enqueue(await makeBundle(fixture, 4), cfg, 1),
      error => error.code === 'SPOOL_FAILED'
        && error.reason === 'transition-timeout'
        && error.lockName === '.admission.lock'
        && error.message === 'SPOOL_FAILED',
    )
    const artifacts = await listAdmissionLockArtifacts(cfg.spoolDir)
    assert.equal(artifacts.includes('.admission.lock.transition'), true)
  } catch (error) {
    await dumpAdmissionLockArtifacts([cfg.spoolDir], 'transition-timeout')
    throw error
  } finally {
    await release?.()
    await fixture.cleanup()
  }
})

test('an unknown inspect stays fail-closed and names the inspect kind', async () => {
  const fixture = await createDiagnosticsFixture()
  const cfg = config({
    spoolDir: join(fixture.dir, 'spool'),
    verifiedDir: join(fixture.dir, 'verified'),
    maxSpoolEntries: 4,
  })
  let release
  try {
    const spool = await makeSpool(cfg)
    await mkdir(cfg.spoolDir, { recursive: true })
    release = await holdLock(join(cfg.spoolDir, '.admission.lock'), 'c'.repeat(32), { unknown: true })
    await assert.rejects(
      spool.enqueue(await makeBundle(fixture, 5), cfg, 1),
      error => error.code === 'SPOOL_FAILED'
        && error.reason === 'unknown-owner'
        && error.inspectKind === 'unknown'
        && error.lockName === '.admission.lock',
    )
  } catch (error) {
    await dumpAdmissionLockArtifacts([cfg.spoolDir], 'unknown-owner')
    throw error
  } finally {
    await release?.()
    await fixture.cleanup()
  }
})

async function deferReleaseByHoldingTransition(spool, fixture, cfg, index) {
  const lockPath = join(cfg.spoolDir, '.admission.lock')
  let resumeAcquire
  const paused = new Promise(resolve => { resumeAcquire = resolve })
  let notifyLinked
  const linked = new Promise(resolve => { notifyLinked = resolve })
  let pausedOnce = false
  setAdmissionLockProbeForTest(async point => {
    if (point !== 'acquire:linked' || pausedOnce) return
    pausedOnce = true
    notifyLinked()
    await paused
  }, lockPath)
  const pending = spool.enqueue(await makeBundle(fixture, index), cfg, 1)
  await Promise.race([
    linked,
    pending.then(
      () => { throw new Error('the first enqueue finished before the admission lock probe') },
      error => { throw error },
    ),
  ])
  const releaseTransition = await holdLock(`${lockPath}.transition`, 'd'.repeat(32))
  resumeAcquire()
  const receipt = await pending
  setAdmissionLockProbeForTest(undefined)
  assert.equal(receipt.state, 'pending')
  const artifacts = await listAdmissionLockArtifacts(cfg.spoolDir)
  assert.equal(
    artifacts.includes('.admission.lock'),
    true,
    'a held transition leaves the owner lock in place and defers the release',
  )
  return { lockPath, releaseTransition }
}

test('a deferred release stays inside the original admission deadline', async () => {
  const fixture = await createDiagnosticsFixture()
  const cfg = config({
    spoolDir: join(fixture.dir, 'spool'),
    verifiedDir: join(fixture.dir, 'verified'),
    maxSpoolEntries: 8,
  })
  let releaseTransition
  try {
    const spool = await makeSpool(cfg)
    const held = await deferReleaseByHoldingTransition(spool, fixture, cfg, 7)
    releaseTransition = held.releaseTransition
    const ownerBefore = await readFile(held.lockPath)
    const started = Date.now()
    await assert.rejects(
      spool.enqueue(await makeBundle(fixture, 8), cfg, 1),
      error => error.code === 'SPOOL_FAILED'
        && (error.reason === 'lock-wait-timeout' || error.reason === 'transition-timeout' || error.reason === 'unknown-owner')
        && typeof error.elapsedMs === 'number'
        && error.elapsedMs < 3_500
        && error.message === 'SPOOL_FAILED',
    )
    const elapsed = Date.now() - started
    assert.ok(elapsed < 3_500, `deferred cleanup must not overrun the 2s budget (elapsed ${elapsed}ms)`)
    assert.ok(elapsed >= 1_500, 'the waiter still spends the original budget rather than failing open')
    const ownerAfter = await readFile(held.lockPath)
    assert.deepEqual(ownerAfter, ownerBefore, 'the waiter must not steal the deferred owner lock')

    await releaseTransition()
    releaseTransition = undefined
    const recovered = await spool.enqueue(await makeBundle(fixture, 9), cfg, 1)
    assert.equal(recovered.state, 'pending', 'later cleanup still finishes once the transition is free')
    const leftover = await listAdmissionLockArtifacts(cfg.spoolDir)
    assert.equal(leftover.includes('.admission.lock'), false, 'the deferred owner lock is released after recovery')
  } catch (error) {
    await dumpAdmissionLockArtifacts([cfg.spoolDir], 'deferred-release-deadline')
    throw error
  } finally {
    setAdmissionLockProbeForTest(undefined)
    await releaseTransition?.()
    await fixture.cleanup()
  }
})

test('the admission probe can be scoped to one lock path', async () => {
  const fixture = await createDiagnosticsFixture()
  const cfg = config({
    spoolDir: join(fixture.dir, 'spool'),
    verifiedDir: join(fixture.dir, 'verified'),
    maxSpoolEntries: 4,
  })
  const hits = []
  setAdmissionLockProbeForTest(async point => {
    hits.push(point)
  }, join(cfg.verifiedDir, '.admission.lock'))
  try {
    const spool = await makeSpool(cfg)
    const receipt = await spool.enqueue(await makeBundle(fixture, 6), cfg, 1)
    assert.equal(receipt.state, 'pending')
    assert.deepEqual(hits, [], 'a probe scoped to the verified lock must not fire on the spool lock')
  } finally {
    setAdmissionLockProbeForTest(undefined)
    await fixture.cleanup()
  }
})
