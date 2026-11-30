/**
 * G6/M6 — live/replay and causal pairing through the real TUI routing.
 *
 * These tests drive `SshTui.handleSessionEvent`, `SshTui.handleError` (the
 * `agent/error` listener) and `replayHistory`, then wait for the real spool
 * publish path to finish. They are not a reproduction of the upstream Host's
 * ordering; they pin the application boundary the Host calls.
 *
 * Completion is the producer's own end state, not the first directory: the
 * TUI handler is fire-and-forget and `SpoolStore.enqueue` creates the entry
 * directory before it writes the payload, manifest, envelope and receipt. A
 * directory-count readiness check therefore reports success while the producer
 * is still writing (Windows rc.1: ENOTEMPTY during fixture cleanup and ENOENT
 * on `receipt.json`). `waitForCompleted` instead requires every payload file,
 * a valid terminal receipt, no in-flight atomic-write temp file and the publish
 * lease released; `withDiagnostics` drains any in-flight capture before it
 * restores the environment and removes the fixture, including when the body
 * throws.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { SshTui } from '../lib/tui.js'
import { createDiagnosticsFixture, envFor } from './helpers/diagnostics-fixture.mjs'
import { DiagnosticsMockServer } from './helpers/diagnostics-server.mjs'

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

const RECEIPT_SCHEMA = 'dsh-ssh-tui/diagnostics-receipt/v1'
const MANIFEST_SCHEMA = 'dsh-ssh-tui/diagnostics-manifest/v1'
const ENTRY_NAME = /^[0-9]{8}-[0-9]{6}-[0-9]{3}-[0-9a-f]{16}$/
const FAILURE_ID = /^[0-9a-f]{64}$/
const REQUIRED_PAYLOAD = ['bundle.tar.gz', 'manifest.json', 'envelope.bin', 'receipt.json']
// `pending`/`uploading` are mid-publish. Every other receipt state is a decision
// the producer has already committed; after that only lease release may remain.
const TERMINAL_STATES = new Set([
  'retry', 'abandoned', 'blocked', 'disabled',
  'verified', 'uploaded', 'envelope-verified', 'destination-changed',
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

function validCommittedReceipt(receipt, name) {
  return receipt !== undefined &&
    receipt !== null &&
    receipt.schema === RECEIPT_SCHEMA &&
    receipt.bundleId === name &&
    typeof receipt.failureId === 'string' && FAILURE_ID.test(receipt.failureId) &&
    typeof receipt.createdAt === 'string' &&
    typeof receipt.updatedAt === 'string' &&
    Number.isSafeInteger(receipt.attempts) &&
    TERMINAL_STATES.has(receipt.state)
}

/**
 * Read one spool entry without assuming the directory is quiescent. Missing
 * files and a receipt caught in the Windows remove+rename window are reported
 * as "not complete", never as a test failure.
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
  if (!validCommittedReceipt(receipt, name)) {
    return { name, dir, complete: false, receipt, reason: `receipt-${receipt.state}` }
  }
  return { name, dir, complete: true, receipt }
}

async function inspectSpool(env) {
  const root = env.DSH_DIAGNOSTICS_SPOOL_DIR
  const names = await readdir(root).catch(() => undefined)
  if (names === undefined) {
    return { rootExists: false, entries: [], lease: false, admission: false, tmp: [] }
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
    tmp: names.filter(name => name.endsWith('.tmp')),
  }
}

function describeSpool(snapshot) {
  if (!snapshot.rootExists) return 'spool root absent'
  const entries = snapshot.entries
    .map(entry => `${entry.name}[${entry.complete ? `complete:${entry.receipt.state}` : entry.reason}]`)
    .join(', ')
  return `lease=${snapshot.lease} admission=${snapshot.admission} ` +
    `tmp=${snapshot.tmp.join('|') || 'none'} entries=[${entries}]`
}

/** Bounded wait for exactly `want` fully committed captures. */
async function waitForCompleted(env, want, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const snapshot = await inspectSpool(env)
    const done = snapshot.entries.filter(entry => entry.complete)
    if (done.length === want &&
        snapshot.entries.length === want &&
        !snapshot.lease &&
        !snapshot.admission &&
        snapshot.tmp.length === 0) {
      return done
    }
    if (Date.now() >= deadline) {
      assert.fail(`timed out waiting for ${want} completed capture(s): ${describeSpool(snapshot)}`)
    }
    await sleep(25)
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
 * Drain every capture the body started before the environment is restored and
 * the fixture directory is removed. Requires all entries to be committed and
 * the spool to be quiet across two consecutive samples.
 */
async function drainDiagnostics(env, expected, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  let previous = ''
  for (;;) {
    const snapshot = await inspectSpool(env)
    const completed = snapshot.entries.filter(entry => entry.complete).length
    const quiet = snapshot.entries.every(entry => entry.complete) &&
      !snapshot.lease &&
      !snapshot.admission &&
      snapshot.tmp.length === 0
    const fingerprint = snapshot.entries
      .map(entry => `${entry.name}:${entry.complete ? entry.receipt.state : entry.reason}`)
      .sort()
      .join('|')
    if (quiet && completed >= expected && fingerprint === previous) return snapshot
    previous = fingerprint
    if (Date.now() >= deadline) {
      if (expected === 0 && snapshot.entries.length === 0) return snapshot
      throw new Error(`diagnostics drain timed out after ${timeoutMs}ms (${describeSpool(snapshot)})`)
    }
    await sleep(25)
  }
}

/**
 * `options.captures` is the number of real captures the body may start; it is
 * what drain waits for when the body fails before its own wait. `options.server`
 * starts a receiver whose port is injected into the fixture environment.
 */
async function withDiagnostics(fn, options = {}) {
  const fixture = await createDiagnosticsFixture()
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
  const saved = new Map()
  for (const [key, value] of Object.entries(env)) {
    saved.set(key, process.env[key])
    process.env[key] = value
  }
  let failure
  try {
    await fn(fixture, env, server)
  } catch (error) {
    failure = error
  }
  // Drain before env restore and before removing the fixture: a producer that
  // is still naming these paths must finish first, even on the failure path.
  try {
    await drainDiagnostics(env, options.captures ?? 0, failure === undefined ? 10_000 : 20_000)
  } catch (error) {
    if (failure === undefined) failure = error
    else failure.drainError = error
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
    // A body that failed before the barrier must not leave a request parked
    // while the receiver tries to close.
    server.release?.()
    try {
      await server.stop()
    } catch (error) {
      if (failure === undefined) failure = error
      else failure.serverStopError = error
    }
  }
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
    await sleep(700)
    assert.deepEqual(await spoolIds(env), [], 'a historical turn/end error is not a live capture')

    // Reattach/replay again: still history, not a second occurrence.
    await tui.replayHistory()
    await sleep(700)
    assert.deepEqual(await spoolIds(env), [], 'replaying the same durable error twice is still zero captures')

    // A live failure after replay is exactly one capture; live pairing was not
    // poisoned or reset by the historical events.
    tui.handleError({ agent, error: new Error('live failure'), turn: 2 })
    await waitForCompleted(env, 1)
    await sleep(400)
    assert.equal((await spoolIds(env)).length, 1, 'one live failure is one capture, not one per replay')
  }, { captures: 1 })
})

test('replay does not clear the live pairing token of an agent error', async () => {
  await withDiagnostics(async (_fixture, env) => {
    const history = [turnStart(1), turnEndError(1)]
    const { tui, agent } = createTui(history)

    // Live agent/error for turn 7: occurrence A, published now and waiting for
    // its paired turn/end.
    tui.handleError({ agent, error: new Error('turn 7 failure'), turn: 7 })
    await waitForCompleted(env, 1)

    // A resume in the middle must not publish history or reset A's token.
    await tui.replayHistory()
    await sleep(500)

    // The real paired turn/end is the same occurrence: no second capture.
    tui.handleSessionEvent({ id: agent.id }, turnEndError(7))
    await sleep(1_200)
    assert.equal((await spoolIds(env)).length, 1, 'the pair stayed one occurrence across replay')
  }, { captures: 1 })
})

test('turn/end first then its agent error is exactly one capture', async () => {
  await withDiagnostics(async (_fixture, env) => {
    const { tui, agent } = createTui()
    tui.handleSessionEvent({ id: agent.id }, turnEndError(5))
    tui.handleError({ agent, error: new Error('paired agent error'), turn: 5 })
    await waitForCompleted(env, 1)
    await sleep(500)
    assert.equal((await spoolIds(env)).length, 1)
  }, { captures: 1 })
})

test('agent error first then its turn/end is exactly one capture', async () => {
  await withDiagnostics(async (_fixture, env) => {
    const { tui, agent } = createTui()
    tui.handleError({ agent, error: new Error('paired agent error'), turn: 5 })
    tui.handleSessionEvent({ id: agent.id }, turnEndError(5))
    await waitForCompleted(env, 1)
    await sleep(500)
    assert.equal((await spoolIds(env)).length, 1)
  }, { captures: 1 })
})

test('two independently numbered failures in adjacent turns are two captures', async () => {
  await withDiagnostics(async (_fixture, env) => {
    const { tui, agent } = createTui()
    tui.handleError({ agent, error: new Error('same signature'), turn: 7 })
    await waitForCompleted(env, 1)
    tui.handleError({ agent, error: new Error('same signature'), turn: 8 })
    await waitForCompleted(env, 2)
    await sleep(400)
    assert.equal((await spoolIds(env)).length, 2, 'no cross-turn time-window collapse')
  }, { captures: 2 })
})

test('two unnumbered same-signature failures inside the old 10s window are two captures', async () => {
  await withDiagnostics(async (_fixture, env) => {
    const { tui, agent } = createTui()
    tui.handleError({ agent, error: new Error('same signature') })
    await waitForCompleted(env, 1)
    await sleep(1_100)
    tui.handleError({ agent, error: new Error('same signature') })
    await waitForCompleted(env, 2)
    await sleep(400)
    assert.equal((await spoolIds(env)).length, 2, 'an unnumbered error has no safe pair and stays independent')
  }, { captures: 2 })
})

test('two failures in the same turn at different steps are two captures', async () => {
  await withDiagnostics(async (_fixture, env) => {
    const { tui, agent } = createTui()
    tui.handleError({ agent, error: new Error('step 1'), turn: 9, step: 1 })
    await waitForCompleted(env, 1)
    tui.handleError({ agent, error: new Error('step 2'), turn: 9, step: 2 })
    const done = await waitForCompleted(env, 2)
    await sleep(400)
    assert.equal((await spoolIds(env)).length, 2)
    const receipts = []
    for (const entry of done) {
      const verified = await verifyCommittedCapture(env, entry)
      receipts.push(verified.receipt)
    }
    assert.equal(new Set(receipts.map(receipt => receipt.failureId)).size, 2)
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
    assert.equal(snapshot.entries[0].complete, false, 'a visible directory is not a completed capture')
    assert.equal(snapshot.entries[0].receipt?.state, 'pending', 'the receipt is still mid-publish')
    assert.equal(snapshot.lease, true, 'the producer still owns the publish lease')

    gated.release()
    const [entry] = await waitForCompleted(env, 1)
    const { receipt } = await verifyCommittedCapture(env, entry)
    assert.equal(receipt.state, 'verified', 'the receiver accepted the committed capture')
  }, { captures: 1, server: GatedDiagnosticsServer })
  assert.ok(server.requestCount >= 4, 'the real session/head/put/finalize path ran')
})

test('teardown drains an in-flight producer before env restore and cleanup, even when the body fails', async () => {
  let server
  let error
  try {
    await withDiagnostics(async (_fixture, _env, gated) => {
      server = gated
      const { tui, agent } = createTui()
      try {
        tui.handleError({ agent, error: new Error('teardown race failure'), turn: 12 })
        await withTimeout(gated.received.promise, 10_000, 'the gated receiver request')
      } finally {
        // Let the producer finish, then fail the body before any wait.
        gated.release()
      }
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
