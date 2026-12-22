/**
 * F1 contract tests for the read-only Host status model and probes.
 *
 * The observer must distinguish a verified, reachable live Host from history-only
 * and unknown/pending rows, report only provable task/turn data, and never write,
 * steal or clean a lock/socket the way `inspectLiveHost` does. The cases below
 * drive real lock files and real display sockets so the side-effect boundary is
 * tested against the actual objects a Host leaves behind.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { createConnection } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import {
  DisplayHost,
  encodeFrame,
  FRAME_HELLO,
  FRAME_REPLACED,
  FrameReader,
  isPipePath,
  sessionSockPath,
} from '../lib/display-sock.js'
import {
  acquireSessionLock,
  inspectLiveHost,
  releaseSessionLock,
  sessionLockPath,
  writeSessionLock,
} from '../lib/session-lock.js'
import {
  buildHostStatusPayload,
  deriveSessionStatusBadge,
  probeSessionStatus,
} from '../lib/host-status.js'
import { SshTui } from '../lib/tui.js'

async function makeHome(t) {
  const home = await mkdtemp(join(tmpdir(), 'dsh-host-status-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  return home
}

async function listenHost(t, sock, status) {
  if (!isPipePath(sock)) await mkdir(dirname(sock), { recursive: true, mode: 0o700 })
  const counts = { queries: 0, attached: [] }
  const host = new DisplayHost(sock, {
    onStdin: () => {},
    onResize: () => {},
    onDetach: () => {},
    onAttach: () => {},
    ...(status === undefined
      ? {}
      : {
          onStatus: ({ attached }) => {
            counts.queries += 1
            counts.attached.push(attached)
            return status(attached)
          },
        }),
  })
  await host.listen()
  t.after(() => host.close())
  return { host, counts }
}

function mismatchedIdentity() {
  if (process.platform === 'win32') {
    return { startedAt: '2000-01-01T00:00:00.000Z' }
  }
  return {
    startedAt: new Date().toISOString(),
    bootId: '00000000-0000-0000-0000-000000000000',
    pidStart: '1',
  }
}

function statusPayload(sessionId, overrides = {}) {
  return buildHostStatusPayload({
    sessionId,
    pid: process.pid,
    displayAttached: false,
    agentStatus: 'running',
    waitingUser: false,
    pendingQuestions: 0,
    subagents: 0,
    turn: { number: 3, startedAt: 1_700_000_000_000 },
    lastActivityAt: 1_700_000_010_000,
    now: 1_700_000_020_000,
    ...overrides,
  })
}

async function snapshotFiles(home) {
  const locks = join(home, 'tui-locks')
  const socks = join(home, 'tui-socks')
  const out = {}
  for (const dir of [locks, socks]) {
    let names = []
    try { names = (await readdir(dir)).sort() } catch { /* absent is fine */ }
    for (const name of names) {
      const path = join(dir, name)
      const info = await readFile(path).catch(() => undefined)
      out[`${dir}/${name}`] = info === undefined ? '<non-file>' : info.toString('base64')
    }
  }
  return out
}

test('typed status model separates task and turn state and derives bounded badges', () => {
  const id = 'status-model'
  const runningAttached = buildHostStatusPayload({
    sessionId: id, pid: 7, displayAttached: true, agentStatus: 'running',
    waitingUser: false, pendingQuestions: 0, subagents: 1,
    turn: { number: 2, startedAt: 100, outcome: 'running' },
    lastActivityAt: 120, now: 150,
  })
  assert.equal(runningAttached.task, 'running')
  assert.equal(runningAttached.turn.state, 'running')
  assert.equal(runningAttached.turn.number, 2)
  assert.equal(runningAttached.turn.startedAt, 100)
  assert.equal(runningAttached.lastActivityAt, 120)
  assert.equal(runningAttached.subagents, 1)
  assert.equal(deriveSessionStatusBadge({
    classification: 'live', task: runningAttached.task,
    display: runningAttached.displayAttached ? 'attached' : 'detached',
  }), 'running')

  const runningDetached = buildHostStatusPayload({
    sessionId: id, displayAttached: false, agentStatus: 'running',
  })
  assert.equal(runningDetached.task, 'running')
  assert.equal(deriveSessionStatusBadge({
    classification: 'live', task: runningDetached.task, display: 'detached',
  }), 'busy-detached')

  const waiting = buildHostStatusPayload({
    sessionId: id, displayAttached: false, agentStatus: 'running',
    waitingUser: true, pendingQuestions: 2,
  })
  assert.equal(waiting.task, 'waiting-user')
  assert.equal(waiting.turn.state, 'waiting-user')
  assert.equal(waiting.pendingQuestions, 2)
  assert.equal(deriveSessionStatusBadge({
    classification: 'live', task: waiting.task, display: 'detached',
  }), 'waiting-user')

  const idle = buildHostStatusPayload({
    sessionId: id, displayAttached: true, agentStatus: 'idle',
    turn: { number: 4, startedAt: 10, endedAt: 20, outcome: 'completed' },
  })
  assert.equal(idle.task, 'idle')
  assert.equal(idle.turn.state, 'ended')
  assert.equal(idle.turn.endedAt, 20)
  assert.equal(idle.turn.outcome, 'completed')

  const failed = buildHostStatusPayload({
    sessionId: id, displayAttached: true, agentStatus: 'idle',
    turn: { number: 5, startedAt: 30, endedAt: 40, outcome: 'error' },
  })
  assert.equal(failed.task, 'failed')
  assert.equal(failed.turn.state, 'failed')

  const ended = buildHostStatusPayload({
    sessionId: id, displayAttached: true, agentStatus: 'idle',
    turn: { number: 6, startedAt: 50, endedAt: 60, outcome: 'aborted' },
  })
  assert.equal(ended.task, 'ended')
  assert.equal(ended.turn.state, 'ended')

  for (const [classification, expected] of [['history', 'history'], ['pending', 'pending']]) {
    assert.equal(deriveSessionStatusBadge({ classification, task: 'running', display: 'detached' }), expected)
  }
  assert.equal(deriveSessionStatusBadge({ classification: 'live', task: 'unknown', display: 'unknown' }), 'unknown')
  assert.equal('progress' in runningAttached, false, 'the model never carries a fake progress field')
  assert.equal('percent' in runningAttached, false)
})

test('a verified reachable Host reports its live task and turn over IPC without touching lock or socket', async t => {
  const home = await makeHome(t)
  const id = 'host-status-busy-detached'
  const sock = sessionSockPath(id, home)
  const { host, counts } = await listenHost(t, sock, () => statusPayload(id, {
    displayAttached: false,
    subagents: 2,
  }))
  const lock = await acquireSessionLock(id, {
    dshHome: home, pid: process.pid, sock,
    state: 'running-detached', agentStatus: 'running',
  })
  t.after(() => releaseSessionLock(lock.path, process.pid))

  const before = await snapshotFiles(home)
  const snapshot = await probeSessionStatus(id, { dshHome: home, timeoutMs: 1_000 })
  const after = await snapshotFiles(home)

  assert.equal(snapshot.classification, 'live')
  assert.equal(snapshot.badge, 'busy-detached')
  assert.equal(snapshot.source, 'host-status')
  assert.equal(snapshot.trust.identity, 'verified')
  assert.equal(snapshot.trust.health, 'reachable')
  assert.equal(snapshot.trust.protocol, 'status-v1')
  assert.equal(snapshot.trust.observedAt, 1_700_000_020_000)
  assert.equal(snapshot.task, 'running')
  assert.equal(snapshot.turn.state, 'running')
  assert.equal(snapshot.turn.number, 3)
  assert.equal(snapshot.turn.startedAt, 1_700_000_000_000)
  assert.equal(snapshot.display, 'detached')
  assert.equal(snapshot.lastActivityAt, 1_700_000_010_000)
  assert.equal(snapshot.pendingQuestions, 0)
  assert.equal(snapshot.subagents, 2)
  assert.equal(host.attached, false, 'answering status must not claim the display')
  assert.equal(counts.queries, 1)
  assert.deepEqual(after, before, 'the observer must not create, modify or remove lock/socket files')
})

test('an attached relay sees running, and a status query neither steals nor replaces it', async t => {
  const home = await makeHome(t)
  const id = 'host-status-attached'
  const sock = sessionSockPath(id, home)
  const { host } = await listenHost(t, sock, attached => statusPayload(id, {
    displayAttached: attached,
  }))
  const lock = await acquireSessionLock(id, {
    dshHome: home, pid: process.pid, sock, state: 'attached', agentStatus: 'running',
  })
  t.after(() => releaseSessionLock(lock.path, process.pid))

  const reader = new FrameReader()
  const socket = createConnection(sock)
  t.after(() => socket.destroy())
  const frames = []
  await new Promise((resolve, reject) => {
    socket.once('connect', resolve)
    socket.once('error', reject)
  })
  socket.on('data', chunk => {
    frames.push(...reader.push(chunk))
  })
  socket.write(encodeFrame(FRAME_HELLO))
  const deadline = Date.now() + 2_000
  while (!host.attached && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(host.attached, true, 'the relay claimed the display')

  const snapshot = await probeSessionStatus(id, { dshHome: home, timeoutMs: 1_000 })
  assert.equal(snapshot.classification, 'live')
  assert.equal(snapshot.badge, 'running')
  assert.equal(snapshot.display, 'attached')
  assert.equal(host.attached, true, 'the status observer must not take the display over')
  assert.equal(frames.some(frame => frame.type === FRAME_REPLACED), false, 'the attached relay was not kicked')
})

test('an old Host without the status capability is live but explicitly unknown', async t => {
  const home = await makeHome(t)
  const id = 'host-status-legacy'
  const sock = sessionSockPath(id, home)
  // A Host that understands the display protocol but not FRAME_STATUS_QUERY.
  await listenHost(t, sock, undefined)
  const lock = await acquireSessionLock(id, {
    dshHome: home, pid: process.pid, sock, state: 'paused', agentStatus: 'running',
  })
  t.after(() => releaseSessionLock(lock.path, process.pid))

  const before = await snapshotFiles(home)
  const started = Date.now()
  const snapshot = await probeSessionStatus(id, { dshHome: home, timeoutMs: 150 })
  const elapsed = Date.now() - started
  const after = await snapshotFiles(home)

  assert.equal(snapshot.classification, 'live')
  assert.equal(snapshot.badge, 'unknown')
  assert.equal(snapshot.source, 'legacy-lock')
  assert.equal(snapshot.trust.protocol, 'legacy')
  assert.equal(snapshot.trust.identity, 'verified')
  assert.equal(snapshot.trust.health, 'reachable')
  assert.equal(snapshot.task, 'unknown', 'a missing capability must not be guessed from a stale lock')
  assert.equal(snapshot.turn.state, 'unknown')
  assert.equal(snapshot.lastActivityAt, undefined)
  assert.equal(snapshot.pendingQuestions, undefined)
  assert.equal(snapshot.subagents, undefined)
  assert.deepEqual(snapshot.legacyLock, { state: 'paused', agentStatus: 'running' })
  assert.equal(elapsed < 3_000, true, `the fallback must be bounded (took ${elapsed}ms)`)
  assert.deepEqual(after, before, 'waiting out the capability probe must not modify the fixture')
})

test('unhealthy and unverified Hosts stay pending with unknown task data', async t => {
  const home = await makeHome(t)
  const id = 'host-status-zombie'
  const sock = sessionSockPath(id, home)
  const { host } = await listenHost(t, sock, () => statusPayload(id))
  const lock = await acquireSessionLock(id, {
    dshHome: home, pid: process.pid, sock, state: 'paused', agentStatus: 'running',
  })
  t.after(() => releaseSessionLock(lock.path, process.pid))
  await host.close()

  const before = await snapshotFiles(home)
  const zombie = await probeSessionStatus(id, { dshHome: home, timeoutMs: 150 })
  const after = await snapshotFiles(home)
  assert.equal(zombie.classification, 'pending')
  assert.equal(zombie.badge, 'pending')
  assert.equal(zombie.trust.identity, 'verified')
  assert.equal(zombie.trust.health, 'unreachable')
  assert.equal(zombie.task, 'unknown')
  assert.equal(zombie.turn.state, 'unknown')
  assert.equal(zombie.reason, 'health-unverified')
  assert.deepEqual(after, before, 'a zombie observer must not clean the lock or socket')

  // An answering channel with a mismatched identity is still pending, and its
  // runtime claim is not promoted to a verified live state.
  const id2 = 'host-status-identity-mismatch'
  const sock2 = sessionSockPath(id2, home)
  await listenHost(t, sock2, () => statusPayload(id2))
  const lockPath = sessionLockPath(id2, home)
  await mkdir(dirname(lockPath), { recursive: true, mode: 0o700 })
  await writeFile(lockPath, `${JSON.stringify({
    pid: process.pid,
    sessionId: id2,
    ...mismatchedIdentity(),
    sock: sock2,
    state: 'paused',
  }, null, 2)}\n`)
  const mismatch = await probeSessionStatus(id2, { dshHome: home, timeoutMs: 1_000 })
  assert.equal(mismatch.classification, 'pending')
  assert.equal(mismatch.badge, 'pending')
  assert.equal(mismatch.trust.identity, 'mismatch')
  assert.equal(mismatch.trust.health, 'reachable')
  assert.equal(mismatch.task, 'unknown')
  assert.equal(mismatch.turn.state, 'unknown')
  assert.equal(existsSync(lockPath), true, 'the mismatch observer leaves the lock in place')
})

test('a recycled pid or stale lock is history-only, and the observer never steals it', async t => {
  const home = await makeHome(t)
  const id = 'host-status-pid-reuse'
  const sock = join(home, 'tui-socks', 'pid-reuse.sock')
  const lockPath = sessionLockPath(id, home)
  await mkdir(dirname(lockPath), { recursive: true, mode: 0o700 })
  await mkdir(dirname(sock), { recursive: true, mode: 0o700 })
  await writeFile(sock, '')
  await writeFile(lockPath, `${JSON.stringify({
    pid: process.pid,
    sessionId: id,
    ...mismatchedIdentity(),
    sock,
    state: 'running-detached',
    agentStatus: 'running',
  }, null, 2)}\n`)
  const before = await snapshotFiles(home)

  const snapshot = await probeSessionStatus(id, { dshHome: home, timeoutMs: 200 })
  assert.equal(snapshot.classification, 'history')
  assert.equal(snapshot.badge, 'history')
  assert.equal(snapshot.source, 'history')
  assert.equal(snapshot.trust.identity, 'mismatch')
  assert.equal(snapshot.trust.health, 'unreachable')
  assert.equal(snapshot.task, 'unknown')
  assert.equal(snapshot.turn.state, 'unknown')
  assert.deepEqual(await snapshotFiles(home), before, 'a history verdict must not delete stale files')

  // The existing launcher helper deliberately mutates stale fixtures. Pinning it
  // here documents why the observer above cannot reuse that path.
  assert.equal(await inspectLiveHost(id, home), undefined)
  assert.equal(existsSync(lockPath), false, 'inspectLiveHost removes the stale lock')
  assert.equal(existsSync(sock), false, 'inspectLiveHost removes the stale socket')
})

test('concurrent probes and a disconnect/reattach cycle stay read-only and recover', async t => {
  const home = await makeHome(t)
  const id = 'host-status-cycle'
  const sock = sessionSockPath(id, home)
  const first = await listenHost(t, sock, () => statusPayload(id, { displayAttached: false }))
  const lock = await acquireSessionLock(id, {
    dshHome: home, pid: process.pid, sock, state: 'paused', agentStatus: 'running',
  })
  t.after(() => releaseSessionLock(lock.path, process.pid))
  const before = await snapshotFiles(home)

  const probes = await Promise.all(Array.from({ length: 6 }, () =>
    probeSessionStatus(id, { dshHome: home, timeoutMs: 1_000 })))
  assert.equal(probes.every(snapshot => snapshot.classification === 'live'), true)
  assert.equal(probes.every(snapshot => snapshot.badge === 'busy-detached'), true)
  assert.equal(first.counts.queries, 6)
  assert.deepEqual(await snapshotFiles(home), before)

  await first.host.close()
  const offline = await probeSessionStatus(id, { dshHome: home, timeoutMs: 150 })
  assert.equal(offline.classification, 'pending')
  assert.equal(offline.badge, 'pending')

  const second = await listenHost(t, sock, attached => statusPayload(id, {
    displayAttached: attached,
    agentStatus: 'running',
    waitingUser: true,
    pendingQuestions: 1,
  }))
  const recovered = await probeSessionStatus(id, { dshHome: home, timeoutMs: 1_000 })
  assert.equal(recovered.classification, 'live')
  assert.equal(recovered.badge, 'waiting-user')
  assert.equal(recovered.task, 'waiting-user')
  assert.equal(recovered.pendingQuestions, 1)
  assert.equal(second.counts.queries, 1)
  assert.deepEqual(await snapshotFiles(home), before, 'the recovery cycle did not rewrite the lock')
})

test('the Host runtime snapshot exposes turn timing, pending work and subagent count', () => {
  const ctx = {
    get: name => {
      if (name === 'sessionProjections') return { stateOf: () => ({ questions: { active: [], settled: [] } }) }
      if (name === 'commands') return { list: () => [] }
      return undefined
    },
    on() { return () => {} },
  }
  const agent = {
    id: 'main-session-runtime',
    options: {},
    status: 'running',
    session: { id: 'main-session-runtime', events: [] },
    cancel() {},
  }
  const tui = new SshTui(ctx, agent, { sessionId: agent.id, color: false, headlessDisplay: true })
  tui.write = () => {}
  tui.handleSessionEvent({ id: agent.id }, {
    type: 'turn/start', seq: 1, time: 1_700_000_000_000, data: { turn: 2 },
  })
  tui.activeSubagents.set('sub-1', { id: 'sub-1', provider: 'p', startedAt: 5 })
  const running = tui.hostStatusPayload({ attached: false, now: 1_700_000_030_000 })
  assert.equal(running.task, 'running')
  assert.equal(running.displayAttached, false)
  assert.equal(running.turn.state, 'running')
  assert.equal(running.turn.number, 2)
  assert.equal(running.turn.startedAt, 1_700_000_000_000)
  assert.equal(running.subagents, 1)
  assert.equal(running.pendingQuestions, 0)
  assert.equal(running.lastActivityAt !== undefined, true)
  assert.equal(running.observedAt, 1_700_000_030_000)

  tui.queuedQuestions = 2
  const waiting = tui.hostStatusPayload({ attached: true, now: 1_700_000_040_000 })
  assert.equal(waiting.task, 'waiting-user')
  assert.equal(waiting.turn.state, 'waiting-user')
  assert.equal(waiting.pendingQuestions, 2)

  tui.queuedQuestions = 0
  agent.status = 'idle'
  tui.handleSessionEvent({ id: agent.id }, {
    type: 'turn/end', seq: 2, time: 1_700_000_050_000,
    data: { turn: 2, reason: { kind: 'aborted' } },
  })
  const ended = tui.hostStatusPayload({ attached: true, now: 1_700_000_060_000 })
  assert.equal(ended.task, 'ended')
  assert.equal(ended.turn.state, 'ended')
  assert.equal(ended.turn.endedAt, 1_700_000_050_000)
  assert.equal(ended.turn.outcome, 'aborted')
})
