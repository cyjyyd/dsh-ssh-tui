/**
 * End-to-end recovery classification over real lock files, real display channels
 * and the real session lister.
 *
 * The unit tests pin the pure state machine; this file drives the acceptance
 * scenarios the PR names against the actual filesystem objects a Host leaves
 * behind: a live same-Host lock (disconnect/reconnect), a Host that restarted or
 * expired (history only), a lock whose identity does not match the answering
 * channel (pending), and a live owner whose channel is gone (zombie pending).
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { DisplayHost, isPipePath, sessionSockPath } from '../lib/display-sock.js'
import {
  acquireSessionLock,
  inspectLiveHost,
  listRecoverableHosts,
  releaseSessionLock,
  sessionLockPath,
  writeSessionLock,
} from '../lib/session-lock.js'
import { listResumableSessions, sessionRecovery } from '../lib/session-list.js'
import { stepPicker } from '../lib/picker.js'
import { setLocale } from '../lib/i18n/index.js'

setLocale('zh')

function header(id, createdAt) {
  return { version: 0, id, createdAt, cwd: '/root', delegationDepth: 0 }
}

function readableSession(id, createdAt, text = `task ${id}`) {
  return {
    meta: header(id, createdAt),
    events: [
      { type: 'permission/preset', seq: 0, time: 100 },
      { type: 'turn/start', seq: 1, time: 200, data: { turn: 1 } },
      {
        type: 'user/message',
        seq: 2,
        time: 300,
        data: {
          id: 'm',
          role: 'user',
          content: [{ type: 'text', text }],
          source: { kind: 'user' },
        },
      },
      { type: 'turn/end', seq: 3, time: createdAt, data: { turn: 1, reason: { kind: 'completed' } } },
    ],
  }
}

function persistenceFor(ids) {
  const sessions = new Map(ids.map((id, index) => [id, readableSession(id, 500 - index)]))
  return {
    list: async () => ids.map((id, index) => ({ header: header(id, 500 - index), revision: 'r1' })),
    open: async (id) => {
      const session = sessions.get(id)
      if (session === undefined) throw new Error(`missing session: ${id}`)
      return {
        header: session.meta,
        read: async () => ({ events: session.events }),
        close: async () => {},
      }
    },
  }
}

const pickerState = (sessions) => ({
  sessions,
  query: '',
  cursor: 0,
  filterActive: false,
})

async function makeHome(t) {
  const home = await mkdtemp(join(tmpdir(), 'dsh-recovery-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  return home
}

async function listenHost(t, sock) {
  if (!isPipePath(sock)) {
    await mkdir(dirname(sock), { recursive: true, mode: 0o700 })
  }
  const host = new DisplayHost(sock, {
    onStdin: () => {},
    onResize: () => {},
    onDetach: () => {},
    onAttach: () => {},
  })
  await host.listen()
  t.after(() => host.close())
  return host
}

async function listOne(home, id) {
  const listed = await listResumableSessions(persistenceFor([id]), '', () => listRecoverableHosts(home))
  const row = listed.find(item => item.id === id)
  assert.notEqual(row, undefined, 'the session is listed')
  return row
}

/**
 * Lock identity fields that a live pid does not match, in the form the current
 * platform's classifier actually reads.
 *
 * POSIX compares `bootId` + `/proc/<pid>/stat` `pidStart`. Windows has no
 * procfs: `classifyLockOwner` ignores those POSIX-only fields and asks
 * `Get-Process` for the process creation time, which is a mismatch only when
 * the process was created after the lock's `startedAt` (beyond the 5 s slack).
 * Stamping the lock before any live process could have started is therefore the
 * deterministic Windows-native mismatch, instead of a pair of fields the
 * platform never consults.
 */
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

test('disconnect/reconnect: a live same Host with verified identity and health is reattachable', async t => {
  const home = await makeHome(t)
  const id = 'recovery-live-host'
  const sock = sessionSockPath(id, home)
  await listenHost(t, sock)
  const lock = await acquireSessionLock(id, {
    dshHome: home,
    pid: process.pid,
    state: 'running-detached',
    agentStatus: 'running',
  })
  t.after(() => releaseSessionLock(lock.path, process.pid))

  const inspected = await inspectLiveHost(id, home)
  assert.equal(inspected?.kind, 'attachable')
  assert.equal(inspected?.identity, 'verified')
  assert.equal(inspected?.health, 'reachable')

  const row = await listOne(home, id)
  assert.equal(sessionRecovery(row).kind, 'reattach')
  assert.equal(row.recovery?.kind, 'reattach')
  assert.equal(row.attach?.pid, process.pid)
  assert.deepEqual(stepPicker(pickerState([row]), { type: 'submit' }), {
    kind: 'done',
    result: { kind: 'attach', id, sock },
  })
})

test('Host restart / expired lock: the old Host is gone and only history can be read', async t => {
  const home = await makeHome(t)
  const id = 'recovery-restarted-host'
  const sock = sessionSockPath(id, home)
  const lockPath = sessionLockPath(id, home)
  await mkdir(dirname(lockPath), { recursive: true, mode: 0o700 })
  // A dead pid plus a leftover socket file: the exact shape a crashed/restarted
  // Host leaves behind. The lister must clean it and offer only the log.
  // Windows named pipes have no directory entry to leave behind (a pipe
  // vanishes with its owner, and a `\\.\pipe\...` path is not a file), so the
  // leftover-file half of the fixture is POSIX-only.
  if (!isPipePath(sock)) {
    await mkdir(dirname(sock), { recursive: true, mode: 0o700 })
    await writeFile(sock, '')
  }
  await writeFile(lockPath, `${JSON.stringify({
    pid: 1_000_000_000,
    sessionId: id,
    startedAt: new Date().toISOString(),
    sock,
    state: 'running-detached',
  }, null, 2)}\n`)

  assert.equal(await inspectLiveHost(id, home), undefined, 'a dead Host is not attachable')
  await assert.rejects(() => readFile(lockPath, 'utf8'), 'the stale lock is stolen')
  const row = await listOne(home, id)
  assert.equal(sessionRecovery(row).kind, 'history')
  assert.equal(row.attach, undefined)
  assert.deepEqual(stepPicker(pickerState([row]), { type: 'submit' }), {
    kind: 'done',
    result: { kind: 'resume', id },
  })
})

test('identity mismatch: an answering channel stays pending instead of being guessed attachable', async t => {
  const home = await makeHome(t)
  const id = 'recovery-mismatch-host'
  const sock = sessionSockPath(id, home)
  await listenHost(t, sock)
  const path = sessionLockPath(id, home)
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  // Current pid is alive and the channel answers, but the lock identity names
  // another boot/process. That is not verified as the same Host.
  await writeFile(path, `${JSON.stringify({
    pid: process.pid,
    sessionId: id,
    ...mismatchedIdentity(),
    sock,
    state: 'paused',
  }, null, 2)}\n`)

  const inspected = await inspectLiveHost(id, home)
  assert.equal(inspected?.kind, 'attachable', 'the answering channel remains an attach target for the launcher')
  assert.equal(inspected?.identity, 'mismatch')
  assert.equal(inspected?.health, 'reachable')

  const row = await listOne(home, id)
  assert.equal(sessionRecovery(row).kind, 'pending')
  assert.equal(row.recovery?.reason, 'identity-mismatch')
  const asked = stepPicker(pickerState([row]), { type: 'submit' })
  assert.equal(asked.kind, 'continue', 'picker never guesses attachable')
  assert.equal(asked.state.confirmPending?.canAttach, true)
  assert.deepEqual(stepPicker(asked.state, { type: 'type', text: 'y' }), {
    kind: 'done',
    result: { kind: 'attach', id, sock },
  })
})

test('identity mismatch with no answering channel is expired history, not a live Host', async t => {
  const home = await makeHome(t)
  const id = 'recovery-expired-mismatch'
  const sock = sessionSockPath(id, home)
  const lockPath = sessionLockPath(id, home)
  await mkdir(dirname(lockPath), { recursive: true, mode: 0o700 })
  await writeFile(lockPath, `${JSON.stringify({
    pid: process.pid,
    sessionId: id,
    ...mismatchedIdentity(),
    sock,
    state: 'paused',
  }, null, 2)}\n`)
  assert.equal(await inspectLiveHost(id, home), undefined)
  const row = await listOne(home, id)
  assert.equal(sessionRecovery(row).kind, 'history')
})

test('a live owner whose channel does not answer is pending and never starts a new active session', async t => {
  const home = await makeHome(t)
  const id = 'recovery-zombie-host'
  const sock = sessionSockPath(id, home)
  const host = await listenHost(t, sock)
  const lock = await acquireSessionLock(id, {
    dshHome: home,
    pid: process.pid,
    state: 'paused',
  })
  t.after(() => releaseSessionLock(lock.path, process.pid))
  await host.close()

  const inspected = await inspectLiveHost(id, home)
  assert.equal(inspected?.kind, 'zombie')
  assert.equal(inspected?.identity, 'verified')
  assert.equal(inspected?.health, 'unreachable')

  const row = await listOne(home, id)
  assert.equal(sessionRecovery(row).kind, 'pending')
  assert.equal(row.recovery?.reason, 'health-unverified')
  assert.equal(row.attach?.health, 'unreachable')
  const asked = stepPicker(pickerState([row]), { type: 'submit' })
  assert.equal(asked.kind, 'continue')
  assert.equal(asked.state.confirmPending?.canAttach, false)
  const blocked = stepPicker(asked.state, { type: 'submit' })
  assert.equal(blocked.kind, 'continue', 'a zombie is neither attachable nor history-resumable from the picker')
  assert.equal(blocked.state.confirmPending?.canAttach, false)
})

test('a session whose Host exited without leaving a lock is history-only and resumes from the log', async t => {
  const home = await makeHome(t)
  const id = 'recovery-cleared-host'
  // No lock directory or lock file at all: the service never left one behind.
  let row = await listOne(home, id)
  assert.equal(sessionRecovery(row).kind, 'history')
  assert.equal(row.recovery?.reason, 'host-gone')
  assert.equal(row.attach, undefined)
  assert.deepEqual(stepPicker(pickerState([row]), { type: 'submit' }), {
    kind: 'done',
    result: { kind: 'resume', id },
  })

  // A Host that acquired and then released its lock cleanly (active exit)
  // leaves the same history-only row, not a stale pending/reattach host.
  const lock = await acquireSessionLock(id, { dshHome: home, pid: process.pid, state: 'paused' })
  await releaseSessionLock(lock.path, process.pid)
  assert.equal(await inspectLiveHost(id, home), undefined)
  row = await listOne(home, id)
  assert.equal(sessionRecovery(row).kind, 'history')
  assert.equal(row.attach, undefined)
  assert.deepEqual(stepPicker(pickerState([row]), { type: 'submit' }), {
    kind: 'done',
    result: { kind: 'resume', id },
  })
})

test('a blank pending host is not killed or pruned on a guess', async t => {
  const home = await makeHome(t)
  const id = 'recovery-zombie-blank'
  const sock = sessionSockPath(id, home)
  const host = await listenHost(t, sock)
  const lock = await acquireSessionLock(id, { dshHome: home, pid: process.pid, state: 'paused' })
  t.after(() => releaseSessionLock(lock.path, process.pid))
  await host.close()
  const killed = []
  const originalKill = process.kill
  process.kill = (pid, signal) => {
      if (signal !== 0) killed.push([pid, signal])
      return true
    }
  try {
    const source = {
      list: async () => [{ header: header(id, 100), revision: 'r1' }],
      open: async () => ({
        header: header(id, 100),
        read: async () => ({
          events: [{ type: 'permission/preset', seq: 0, time: 100, data: {} }],
        }),
        close: async () => {},
      }),
    }
    await listResumableSessions(source, '', () => listRecoverableHosts(home))
    assert.deepEqual(killed, [], 'an unverified/zombie host must not be signalled')
  } finally {
    process.kill = originalKill
  }
})
