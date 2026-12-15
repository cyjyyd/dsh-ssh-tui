import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { createConnection, createServer } from 'node:net'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import {
  captureTerminalInput,
  detachFromSshSession,
  DisplayHost,
  displaySockExists,
  FRAME_HELLO,
  FRAME_GOODBYE,
  FRAME_STDIN,
  FRAME_STDOUT,
  FRAME_RESIZE,
  FrameReader,
  decodeResize,
  encodeFrame,
  encodeResize,
  encodeRtt,
  decodeRtt,
  FRAME_RTT,
  HOST_EXIT_GRACE_MS,
  hostArgvForSession,
  isPipePath,
  probeDisplaySock,
  queryDisplayAttachment,
  encodeProbeReply,
  FRAME_PROBE,
  sessionErrPath,
  sessionLabel,
  legacySessionErrPath,
  legacySessionSockPath,
  sessionSockLookupPaths,
  sessionSockPath,
  runDisplayRelay,
  waitForDisplaySock,
} from '../lib/display-sock.js'
import { parseSessionLock } from '../lib/session-lock.js'

test('encode/decode frames round-trip stdin and resize', () => {
  const reader = new FrameReader()
  const blob = Buffer.concat([
    encodeFrame(FRAME_STDIN, Buffer.from('abc')),
    encodeResize(120, 40),
    encodeFrame(FRAME_HELLO),
  ])
  const frames = reader.push(blob)
  assert.equal(frames.length, 3)
  assert.equal(frames[0].type, FRAME_STDIN)
  assert.equal(frames[0].payload.toString(), 'abc')
  assert.equal(frames[1].type, FRAME_RESIZE)
  assert.deepEqual(decodeResize(frames[1].payload), { columns: 120, rows: 40 })
  assert.equal(frames[2].type, FRAME_HELLO)
})

test('encode/decode rtt frames', () => {
  const reader = new FrameReader()
  const frames = reader.push(Buffer.concat([
    encodeRtt(90),
    encodeRtt(undefined),
  ]))
  assert.equal(frames[0].type, FRAME_RTT)
  assert.equal(decodeRtt(frames[0].payload), 90)
  assert.equal(decodeRtt(frames[1].payload), undefined)
})

test('FrameReader buffers a split header', () => {
  const reader = new FrameReader()
  const full = encodeFrame(FRAME_STDOUT, Buffer.from('hi'))
  assert.deepEqual(reader.push(full.subarray(0, 3)), [])
  const rest = reader.push(full.subarray(3))
  assert.equal(rest.length, 1)
  assert.equal(rest[0].payload.toString(), 'hi')
})

test('detachFromSshSession replaces launcher SIGTERM with an ignore handler', () => {
  const launcher = []
  const previous = process.listeners('SIGTERM').slice()
  const launcherFn = () => { launcher.push('launcher') }
  process.removeAllListeners('SIGTERM')
  process.on('SIGTERM', launcherFn)
  try {
    detachFromSshSession()
    assert.equal(process.listeners('SIGTERM').includes(launcherFn), false)
    process.emit('SIGTERM')
    assert.deepEqual(launcher, [])
  } finally {
    process.removeAllListeners('SIGTERM')
    for (const fn of previous) process.on('SIGTERM', fn)
  }
})

test('hostArgvForSession pins --resume=id and drops picker flags', () => {
  const argv = hostArgvForSession('sid-1', ['/usr/lib/node/dsh', '--profile', 'tui', '--resume'], [])
  assert.equal(argv.includes('--resume'), false)
  assert.ok(argv.includes('--resume=sid-1'))
  const withId = hostArgvForSession('sid-2', ['dsh', '--profile', 'tui', 'resume', 'old'], [])
  assert.equal(withId.includes('resume'), false)
  assert.equal(withId.includes('old'), false)
  assert.ok(withId.includes('--resume=sid-2'))
})

test('sessionSockPath sanitizes ids next to the lock dir', () => {
  const path = sessionSockPath('main-session/../evil id', '/tmp/dsh-home', 'linux')
  assert.equal(path.startsWith(join('/tmp/dsh-home', 'tui-socks')), true, path)
  assert.match(path, /main-session___evil_id-[0-9a-f]{8}\.sock$/u)
  // A home with room for the full label keeps the historical name byte for byte.
  assert.equal(
    sessionSockPath('main-session/../evil id', '/root/.dsh', 'linux'),
    join('/root/.dsh', 'tui-socks', `${sessionLabel('main-session/../evil id', 80)}.sock`),
  )
  // A home without it stays inside `sun_path` instead of failing `listen()`.
  assert.ok(Buffer.byteLength(path) <= 107, `${Buffer.byteLength(path)} bytes: ${path}`)
})

test('a deep DSH_HOME keeps the socket address inside sun_path', () => {
  const id = 'main-session-deep'
  // Byte budget, not taste: 39 characters of home plus an 80-character label
  // already overflowed the 107-byte address before this existed (see
  // docs/platform.md). The digest has to survive every one of these.
  for (const home of [
    '/root/.dsh',
    '/root/verify017/home/with/a/rather/deep/state',
    `/${'d'.repeat(60)}`,
    `/${'d'.repeat(76)}`,
  ]) {
    const path = sessionSockPath(id, home, 'linux')
    const bytes = Buffer.byteLength(path)
    assert.ok(bytes <= 107, `${home}: ${bytes} bytes`)
    assert.match(path, /[0-9a-f]{8}\.sock$/u, 'the digest is what keeps sessions apart')
    assert.equal(path, sessionSockPath(id, home, 'linux'), 'the name is deterministic')
    assert.notEqual(path, sessionSockPath('other-session', home, 'linux'))
    // macOS spends four fewer bytes on `sun_path`: whatever it returns there
    // must fit, and a home too deep for even that refuses loudly, not via EINVAL.
    try {
      const mac = sessionSockPath(id, home, 'darwin')
      assert.ok(Buffer.byteLength(mac) <= 103, `${home}: ${Buffer.byteLength(mac)} macOS bytes`)
    } catch (error) {
      assert.match(String(error.message), /sun_path allows/u)
    }
  }
})

test('a home too deep for a long name keeps a shortened but unique socket', () => {
  const home = `/${'d'.repeat(76)}`
  const path = sessionSockPath('main-session-compact', home, 'linux')
  // `join` uses the separator of the platform the test runs on, so compare the
  // name, not the whole path.
  const name = path.split(/[\\/]/u).pop()
  // Fourteen bytes of room: a five-character head plus the digest, no more.
  assert.match(name, /^main-+[0-9a-f]{8}\.sock$/u)
  assert.ok(name.startsWith('main'), 'the head is what got shortened')
  assert.ok(Buffer.byteLength(path) <= 107, `${Buffer.byteLength(path)} bytes`)
  assert.equal(path, sessionSockPath('main-session-compact', home, 'linux'))
  assert.notEqual(path, sessionSockPath('other-session', home, 'linux'))
})

test('a deep DSH_HOME can actually be listened on', { skip: process.platform === 'win32' }, async () => {
  // The assertions above only measure strings; this is the kernel verdict that
  // used to be EINVAL: `tui-socks` under a 75-byte home plus an 80-character
  // label was a 161-byte address (docs/platform.md has the field report).
  //
  // Use a relative home from inside the temp root: `sun_path` counts the bytes
  // of the address string passed to `listen()`, not the resolved directory, so
  // the 107-byte budget stays controlled no matter how long TMPDIR or the
  // checkout path is. The temp root still lives under TMPDIR (workspace-only
  // tests included) and is removed through its absolute path.
  const root = resolve(await mkdtemp(join(tmpdir(), 'dsh-sock-budget-')))
  const previous = process.cwd()
  try {
    process.chdir(root)
    const home = join('a'.repeat(25), 'b'.repeat(24), 'c'.repeat(24))
    assert.equal(Buffer.byteLength(home), 75, 'the home keeps the 75-byte deep shape')
    await mkdir(join(home, 'tui-socks'), { recursive: true })
    const path = sessionSockPath('main-session-deep', home, process.platform)
    const name = path.split(/[\\/]/u).pop()
    assert.ok(name.length < 80, `the readable label was shortened: ${name}`)
    assert.ok(Buffer.byteLength(path) <= 107, `${Buffer.byteLength(path)} bytes: ${path}`)
    const server = createServer()
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(path, resolve)
    })
    await new Promise(resolve => server.close(resolve))
  } finally {
    try {
      process.chdir(previous)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }
})

test('a home with no room even for a digest says so instead of EINVAL', () => {
  const home = `/${'d'.repeat(120)}`
  assert.throws(
    () => sessionSockPath('main-session', home, 'linux'),
    /sun_path allows[\s\S]*DSH_HOME/u,
  )
})

test('a non-ASCII DSH_HOME is budgeted in bytes, not characters', () => {
  // Twenty CJK characters are sixty UTF-8 bytes. Counting characters would ask
  // for a label the kernel then refuses, which is the bug this asserts against.
  const home = `/${'家'.repeat(20)}`
  const path = sessionSockPath('main-session-unicode', home, 'linux')
  assert.ok(Buffer.byteLength(path) <= 107, `${Buffer.byteLength(path)} bytes: ${path}`)
  assert.equal(path, sessionSockPath('main-session-unicode', home, 'linux'))
  assert.notEqual(path, sessionSockPath('other-session', home, 'linux'))
})

test('sessionSockLookupPaths still names the 0.7.1 socket', () => {
  const home = '/tmp/dsh-home'
  const id = 'main-session-legacy'
  const current = sessionSockPath(id, home, 'linux')
  const legacy = legacySessionSockPath(id, home, 'linux')
  assert.equal(legacy, join(home, 'tui-socks', `${id}.sock`))
  assert.notEqual(current, legacy)
  assert.deepEqual(sessionSockLookupPaths(id, home, 'linux'), [current, legacy])
  assert.equal(legacySessionSockPath(id, home, 'win32'), undefined)
  assert.deepEqual(sessionSockLookupPaths(id, home, 'win32'), [sessionSockPath(id, home, 'win32')])
  assert.equal(legacySessionErrPath(id, home, 'linux'), `${legacy}.err`)
})

test('sessionSockPath keeps sanitized-but-distinct ids apart on POSIX', () => {
  const home = '/tmp/dsh-home'
  const a = sessionSockPath('foo/bar', home, 'linux')
  const b = sessionSockPath('foo_bar', home, 'linux')
  const c = sessionSockPath('foo.bar', home, 'linux')
  assert.notEqual(a, b, 'slash and underscore must not share a socket')
  assert.notEqual(a, c)
  assert.notEqual(b, c)
  assert.equal(a, sessionSockPath('foo/bar', home, 'linux'), 'the name is deterministic')
  const longA = sessionSockPath(`${'x'.repeat(400)}-a`, home, 'linux')
  const longB = sessionSockPath(`${'x'.repeat(400)}-b`, home, 'linux')
  assert.notEqual(longA, longB, 'truncation must not collapse distinct sessions')
  assert.ok(longA.length < 200, `socket name too long: ${longA.length}`)
})

test('sessionSockPath uses a named pipe on win32', () => {
  const path = sessionSockPath('main-session/../evil id', 'C:\\Users\\me\\.dsh', 'win32')
  // Node only accepts \\.\pipe\... on Windows; a drive-letter path fails to bind.
  assert.ok(isPipePath(path), path)
  assert.ok(path.startsWith('\\\\.\\pipe\\dsh-tui-'), path)
  assert.ok(!path.includes('/'), 'pipe names are backslash-only')
  assert.ok(!path.includes('..'), 'no parent-directory sequence in the flat pipe namespace')
  assert.ok(path.length <= 200, `pipe name too long: ${path.length}`)
  // Two DSH_HOMEs, or two sessions, must never share one machine-wide pipe.
  assert.notEqual(path, sessionSockPath('main-session/../evil id', 'C:\\other\\.dsh', 'win32'))
  assert.notEqual(path, sessionSockPath('other-session', 'C:\\Users\\me\\.dsh', 'win32'))
  // Host and relay are separate processes: the name must be deterministic.
  assert.equal(path, sessionSockPath('main-session/../evil id', 'C:\\Users\\me\\.dsh', 'win32'))
})

test('sessionSockPath keeps long ids in-limit and distinct on win32', () => {
  const long = 'x'.repeat(400)
  const a = sessionSockPath(`${long}-a`, 'C:\\home\\.dsh', 'win32')
  const b = sessionSockPath(`${long}-b`, 'C:\\home\\.dsh', 'win32')
  assert.ok(a.length <= 200, `pipe name too long: ${a.length}`)
  assert.ok(b.length <= 200, `pipe name too long: ${b.length}`)
  assert.notEqual(a, b, 'truncation must not collapse distinct sessions')
  // The limit counts UTF-16 characters there, and the digest still has to fit.
  const wide = sessionSockPath(`${'会'.repeat(300)}-a`, 'C:\\home\\.dsh', 'win32')
  assert.ok(wide.length <= 200, `pipe name too long: ${wide.length}`)
  assert.ok(!wide.includes('/'), 'pipe names are backslash-only')
  assert.match(wide, /-[0-9a-f]{8}$/u, 'the digest survives the clamp')
})

test('isPipePath recognizes Windows pipe spellings only', () => {
  assert.equal(isPipePath('\\\\.\\pipe\\dsh-tui-x'), true)
  assert.equal(isPipePath('//./pipe/dsh-tui-x'), true)
  assert.equal(isPipePath('\\\\?\\pipe\\dsh-tui-x'), true)
  assert.equal(isPipePath(join(tmpdir(), 'tui-socks', 'x.sock')), false)
  assert.equal(isPipePath('/tmp/tui-socks/x.sock'), false)
})

// On Windows fs.access() is what used to make startup time out: it returns
// ENOENT for a live pipe. A pipe-shaped path must therefore be probed with a
// connect, never treated as a file — a plain file that merely looks like a pipe
// must not count as a ready channel.
test('displaySockExists connect-probes pipe-shaped paths', { skip: process.platform === 'win32' }, async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-tui-sock-'))
  const cwd = process.cwd()
  process.chdir(home)
  try {
    const pipeish = '\\\\.\\pipe\\dsh-tui-fake'
    await writeFile(pipeish, '')
    assert.equal(await displaySockExists(pipeish), false, 'a regular file is not a listening pipe')
  } finally {
    process.chdir(cwd)
    await rm(home, { recursive: true, force: true })
  }
})

test('sessionErrPath is a real file on both platforms', () => {
  // POSIX keeps the historical <sock>.err next to the socket.
  assert.equal(
    sessionErrPath('s', '/tmp/dsh-home', 'linux'),
    `${sessionSockPath('s', '/tmp/dsh-home', 'linux')}.err`,
  )
  const win = sessionErrPath('s', 'C:\\home\\.dsh', 'win32')
  assert.equal(win.startsWith(join('C:\\home\\.dsh', 'tui-socks')), true, win)
  assert.match(win, /s-[0-9a-f]{8}\.err$/u)
  assert.equal(isPipePath(win), false, 'host stderr cannot be captured into a pipe name')
  // A long id stays inside the Windows path budget, and the digest keeps the
  // file from becoming a reserved device name.
  const long = sessionErrPath('x'.repeat(400), 'C:\\home\\.dsh', 'win32')
  assert.ok(long.length < 120, `${long.length}: ${long}`)
  assert.match(sessionErrPath('CON', 'C:\\home\\.dsh', 'win32'), /CON-[0-9a-f]{8}\.err$/u)
})

test('waitForDisplaySock fails fast when the host exits first', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-tui-sock-'))
  const sock = sessionSockPath('exit-watch', home)
  const errFile = sessionErrPath('exit-watch', home)
  await mkdir(dirname(errFile), { recursive: true })
  await writeFile(errFile, 'host boom\n')
  const exitWatch = { exited: Promise.resolve(3), dispose: () => {} }
  const started = Date.now()
  await assert.rejects(
    () => waitForDisplaySock(sock, 5_000, process.pid, errFile, exitWatch),
    error => error instanceof Error
      && error.message.includes('exited before display socket appeared')
      && error.message.includes('exit code 3')
      && error.message.includes('host boom'),
  )
  assert.ok(Date.now() - started < 3_000, 'a dead host must not burn the whole timeout')
  await rm(home, { recursive: true, force: true })
})

test('waitForDisplaySock sees a listening host, including over a win32 pipe', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-tui-sock-'))
  // sessionSockPath resolves to a named pipe on Windows: this asserts that the
  // readiness check is a connect probe there, not fs.access (which never sees
  // a pipe and used to produce "host display socket did not appear").
  const path = sessionSockPath('ready-session', home)
  assert.equal(await displaySockExists(path), false)
  const host = new DisplayHost(path, {
    onStdin: () => {},
    onResize: () => {},
    onDetach: () => {},
    onAttach: () => {},
  })
  await host.listen()
  await waitForDisplaySock(path, 3_000, process.pid)
  assert.equal(await displaySockExists(path), true)
  await host.close()
  assert.equal(await displaySockExists(path), false)
  await rm(home, { recursive: true, force: true })
})

test('waitForDisplaySock reports host stderr when the pid dies first', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-tui-sock-'))
  const sock = join(home, 'missing.sock')
  const errFile = `${sock}.err`
  await writeFile(errFile, 'host boom\n')
  const deadPid = 2 ** 22 - 1
  await assert.rejects(
    () => waitForDisplaySock(sock, 400, deadPid, errFile),
    error => error instanceof Error
      && error.message.includes(`pid ${deadPid} exited before display socket appeared`)
      && error.message.includes('host boom'),
  )
  await rm(home, { recursive: true, force: true })
})

test('a dead pid waits for the exit event so the code reaches the report', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-tui-sock-'))
  const sock = join(home, 'missing.sock')
  const errFile = `${sock}.err`
  await writeFile(errFile, 'host boom\n')
  const deadPid = 2 ** 22 - 1
  // The poll sees the dead pid first and the `exit` event lands a moment later,
  // which is the Windows ordering that used to drop `(exit code N)`.
  const exitWatch = {
    exited: new Promise(resolve => { setTimeout(resolve, 60, 7) }),
    dispose: () => {},
  }
  const started = Date.now()
  await assert.rejects(
    () => waitForDisplaySock(sock, 5_000, deadPid, errFile, exitWatch),
    error => error instanceof Error
      && error.message.includes(`pid ${deadPid} exited before display socket appeared (exit code 7)`)
      && error.message.includes('host boom'),
  )
  assert.ok(Date.now() - started < 2_000, 'the grace must stay bounded, not the whole timeout')
  await rm(home, { recursive: true, force: true })
})

test('a dead pid whose exit event never arrives still fails within the grace', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-tui-sock-'))
  const sock = join(home, 'missing.sock')
  const deadPid = 2 ** 22 - 1
  const exitWatch = { exited: new Promise(() => {}), dispose: () => {} }
  const started = Date.now()
  await assert.rejects(
    () => waitForDisplaySock(sock, 5_000, deadPid, undefined, exitWatch),
    error => error instanceof Error
      && error.message.includes(`pid ${deadPid} exited before display socket appeared`)
      && !error.message.includes('exit code'),
  )
  const elapsed = Date.now() - started
  assert.ok(elapsed >= HOST_EXIT_GRACE_MS - 20, `waited for the grace (${elapsed}ms)`)
  assert.ok(elapsed < 2_000, `bounded by the grace, not the timeout (${elapsed}ms)`)
  await rm(home, { recursive: true, force: true })
})

test('parseSessionLock keeps sock and paused state', () => {
  const parsed = parseSessionLock(JSON.stringify({
    pid: 12,
    sessionId: 's1',
    sock: '/tmp/s1.sock',
    state: 'paused',
    disconnectPolicy: 'pause',
    agentStatus: 'idle',
  }))
  assert.equal(parsed?.sock, '/tmp/s1.sock')
  assert.equal(parsed?.state, 'paused')
  assert.equal(parsed?.disconnectPolicy, 'pause')
})

test('DisplayHost ignores a connect with no HELLO (liveness probe)', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-tui-sock-'))
  const path = sessionSockPath('probe', home)
  const attaches = []
  const detaches = []
  const host = new DisplayHost(path, {
    onStdin: () => {},
    onResize: () => {},
    onDetach: () => { detaches.push(1) },
    onAttach: () => { attaches.push(1) },
  })
  await host.listen()
  const probe = createConnection(path)
  await new Promise((resolve, reject) => {
    probe.once('connect', resolve)
    probe.once('error', reject)
  })
  await new Promise(resolve => setTimeout(resolve, 50))
  assert.equal(attaches.length, 0)
  assert.equal(host.attached, false)
  probe.destroy()
  await new Promise(resolve => setTimeout(resolve, 30))
  assert.equal(detaches.length, 0)
  await host.close()
  await rm(home, { recursive: true, force: true })
})

// The Host's own exit writes the goodbye frame and then destroys the socket. A
// write only *queues* on libuv until the peer drains it, and closing the handle
// cancels whatever is still queued — so the frame has to be out first. When it
// is not, the launcher reads the bare close as a crash and re-attaches instead
// of exiting: a `/exit` that never goes (the red the stdio probe shows on a
// loaded runner and never on a quiet one).
test('the goodbye is on the wire before the Host closes its socket', { timeout: 15_000 }, async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-tui-goodbye-'))
  const path = sessionSockPath('goodbye-flush', home)
  const host = new DisplayHost(path, {
    onStdin: () => {},
    onResize: () => {},
    onDetach: () => {},
    onAttach: () => {},
  })
  await host.listen()
  const client = createConnection(path)
  client.on('error', () => {})
  await new Promise((resolve, reject) => {
    client.once('connect', resolve)
    client.once('error', reject)
  })
  client.write(encodeFrame(FRAME_HELLO))
  const deadline = Date.now() + 2_000
  while (!host.attached && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 5))
  assert.equal(host.attached, true, 'the fake relay attached')

  // A relay that is behind, not gone: nothing is read yet, so the frames stay
  // in the writer's queue — which is the state a starting session is in.
  client.pause()
  assert.equal(
    host.sendStdout(Buffer.alloc(1024 * 1024, 0x61)),
    true,
    'a frame larger than any pipe buffer is accepted',
  )

  const received = []
  client.on('data', chunk => received.push(chunk))
  // Subscribed *before* the Host starts closing: `close()` waits out its own
  // reap window, so the client can be done before that await returns, and a
  // listener attached afterwards waits for an event that already happened — the
  // hang that cancelled the rest of this file on CI (the runner reports it as
  // "Promise resolution is still pending but the event loop has already
  // resolved").
  const closed = new Promise(resolve => client.once('close', resolve))
  const closing = host.close()
  // The relay starts reading while the Host is still closing: the queue drains,
  // and the goodbye with it.
  setTimeout(() => client.resume(), 20)
  await closing
  await closed
  const frames = new FrameReader().push(Buffer.concat(received))
  assert.equal(
    frames.some(frame => frame.type === FRAME_GOODBYE),
    true,
    `the close must not swallow the goodbye (${frames.length} frames arrived)`,
  )
  await rm(home, { recursive: true, force: true })
})

test('DisplayHost delivers HELLO then RESIZE from one chunk', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-tui-sock-'))
  const path = sessionSockPath('hello-resize', home)
  const resizes = []
  const attaches = []
  const host = new DisplayHost(path, {
    onStdin: () => {},
    onResize: (columns, rows) => { resizes.push([columns, rows]) },
    onDetach: () => {},
    onAttach: () => { attaches.push(1) },
  })
  await host.listen()
  const client = createConnection(path)
  await new Promise((resolve, reject) => {
    client.once('connect', resolve)
    client.once('error', reject)
  })
  client.write(Buffer.concat([
    encodeFrame(FRAME_HELLO),
    encodeResize(140, 42),
  ]))
  await new Promise(resolve => setTimeout(resolve, 40))
  assert.equal(attaches.length, 1)
  assert.deepEqual(resizes, [[140, 42]])
  client.destroy()
  await host.close()
  await rm(home, { recursive: true, force: true })
})

test('DisplayHost claims HELLO and kicks the previous relay', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-tui-sock-'))
  const path = sessionSockPath('kick', home)
  const stdin = []
  const detaches = []
  const attaches = []
  const host = new DisplayHost(path, {
    onStdin: (bytes) => { stdin.push(bytes.toString()) },
    onResize: () => {},
    onDetach: (info) => { detaches.push(info) },
    onAttach: () => { attaches.push(1) },
  })
  await host.listen()
  const first = createConnection(path)
  await new Promise((resolve, reject) => {
    first.once('connect', resolve)
    first.once('error', reject)
  })
  first.write(encodeFrame(FRAME_HELLO))
  await new Promise(resolve => setTimeout(resolve, 40))
  assert.equal(attaches.length, 1)
  assert.equal(host.attached, true)
  first.write(encodeFrame(FRAME_STDIN, Buffer.from('k')))
  await new Promise(resolve => setTimeout(resolve, 40))
  assert.deepEqual(stdin, ['k'])
  const second = createConnection(path)
  await new Promise((resolve, reject) => {
    second.once('connect', resolve)
    second.once('error', reject)
  })
  second.write(encodeFrame(FRAME_HELLO))
  await new Promise(resolve => setTimeout(resolve, 40))
  // The kick is reported as a replacement, never as a bare detach: a bare
  // detach would idle-exit a leftover Host the user just reattached to.
  assert.deepEqual(detaches, [{ replaced: true }])
  assert.equal(attaches.length, 2)
  assert.equal(host.attached, true)
  // The reattached relay drives the same session.
  second.write(encodeFrame(FRAME_STDIN, Buffer.from('j')))
  await new Promise(resolve => setTimeout(resolve, 40))
  assert.deepEqual(stdin, ['k', 'j'])
  second.destroy()
  first.destroy()
  await host.close()
  await rm(home, { recursive: true, force: true })
})

test('DisplayHost handles multiple resize events smoothly as window enlarges', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-tui-sock-'))
  const path = sessionSockPath('resize', home)
  const resizes = []
  const attaches = []
  const detaches = []
  const host = new DisplayHost(path, {
    onStdin: () => {},
    onResize: (columns, rows) => { resizes.push([columns, rows]) },
    onDetach: () => { detaches.push(1) },
    onAttach: () => { attaches.push(1) },
  })
  await host.listen()
  const client = createConnection(path)
  await new Promise((resolve, reject) => {
    client.once('connect', resolve)
    client.once('error', reject)
  })
  // Initial connect with 80x24
  client.write(Buffer.concat([
    encodeFrame(FRAME_HELLO),
    encodeResize(80, 24),
  ]))
  await new Promise(resolve => setTimeout(resolve, 40))
  // Enlarging window multiple steps: 120x40, 160x60, 200x80
  client.write(encodeResize(120, 40))
  client.write(encodeResize(160, 60))
  client.write(encodeResize(200, 80))
  await new Promise(resolve => setTimeout(resolve, 40))

  assert.equal(attaches.length, 1)
  assert.equal(detaches.length, 0)
  assert.deepEqual(resizes, [[80, 24], [120, 40], [160, 60], [200, 80]])
  client.destroy()
  await host.close()
  await rm(home, { recursive: true, force: true })
})

// A killed Host leaves its `.sock` file behind. `fs.access` reported that as
// ready, so the launcher attached to a dead peer and the first reconnect died
// with `write EPIPE` (and the picker listed it as `可接入`).
test('a channel that is not listening yet is not ready', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-tui-stale-'))
  const path = sessionSockPath('stale', home)
  if (!isPipePath(path)) {
    // POSIX only: a Host killed before it could unlink leaves the directory
    // entry behind (Node unlinks on a clean close, so create it directly).
    // Windows pipes vanish with their owner, so the equivalent is a name that
    // nobody is listening on.
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, '')
    assert.equal(existsSync(path), true)
  }
  assert.equal(await displaySockExists(path), false, 'an entry without a listener is not ready')
  assert.equal(await probeDisplaySock(path, 200), false)
  // A waiting launcher must not treat that entry as the Host coming up.
  const waiting = waitForDisplaySock(path, 1_500, process.pid)
  const early = await Promise.race([
    waiting.then(() => 'ready'),
    new Promise(resolve => setTimeout(() => resolve('still-waiting'), 400)),
  ])
  assert.equal(early, 'still-waiting')
  const host = new DisplayHost(path, {
    onStdin: () => {}, onResize: () => {}, onDetach: () => {}, onAttach: () => {},
  })
  await host.listen()
  await waiting
  assert.equal(await displaySockExists(path), true)
  await host.close()
  await rm(home, { recursive: true, force: true })
})

// While a fresh Host boots there is no relay, and stdin used to be flowing with
// nobody listening: every keystroke in that window was lost.
test('captureTerminalInput keeps typing and drops cursor replies', async () => {
  const { PassThrough } = await import('node:stream')
  const stdin = new PassThrough()
  stdin.isTTY = true
  stdin.setRawMode = () => stdin
  const capture = captureTerminalInput(stdin)
  stdin.write('ls')
  stdin.write('\x1b[17;1R')          // a reply left over from a dead launcher
  stdin.write(' -la\r')
  await new Promise(resolve => setTimeout(resolve, 20))
  const seed = capture.stop()
  assert.equal(seed, 'ls -la\r', 'the reply is stripped, the typing is kept')
  // After stop() the stream is paused, not left flowing with nobody reading:
  // a byte typed before the relay resumes has to still be there for it.
  stdin.write('x')
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.equal(String(stdin.read()), 'x', 'nothing is dropped in the handoff')
  stdin.destroy()
})

test('captureTerminalInput keeps the last burst when the buffer is full', async () => {
  const { PassThrough } = await import('node:stream')
  const stdin = new PassThrough()
  stdin.isTTY = true
  stdin.setRawMode = () => stdin
  const capture = captureTerminalInput(stdin)
  stdin.write('a'.repeat(9_000))
  stdin.write('tail')
  await new Promise(resolve => setTimeout(resolve, 20))
  const seed = capture.stop()
  assert.equal(seed.endsWith('tail'), true, 'the newest typing survives')
  assert.ok(seed.length <= 8 * 1024, `captured ${seed.length} characters`)
  stdin.destroy()
})

// --- display liveness -------------------------------------------------------
//
// "The socket answers" is not "a window is there". A cut SSH link leaves the
// launcher connected — it sees no hangup until sshd does, which can be hours —
// so the Host has to round-trip the terminal through the relay before it may
// call a session in use. These cases pin both halves of that exchange.

test('a Host with no relay answers "detached" without asking anyone', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-tui-sock-'))
  const path = sessionSockPath('query-idle', home)
  const host = new DisplayHost(path, {
    onStdin: () => {},
    onResize: () => {},
    onDetach: () => {},
    onAttach: () => {},
  })
  await host.listen()
  assert.equal(await queryDisplayAttachment(path, 1_000), 'detached')
  await host.close()
  await rm(home, { recursive: true, force: true })
})

test('the Host asks its relay to round-trip the terminal, and reports the answer', async () => {
  for (const [verdict, expected] of [['live', 'attached'], ['silent', 'detached']]) {
    const home = await mkdtemp(join(tmpdir(), 'dsh-tui-sock-'))
    const path = sessionSockPath(`query-${verdict}`, home)
    const probes = []
    const host = new DisplayHost(path, {
      onStdin: () => {},
      onResize: () => {},
      onDetach: () => {},
      onAttach: () => {},
    }, { probeTimeoutMs: 1_000 })
    await host.listen()
    const relay = createConnection(path)
    await new Promise((resolve, reject) => {
      relay.once('connect', resolve)
      relay.once('error', reject)
    })
    const reader = new FrameReader()
    relay.on('data', chunk => {
      for (const frame of reader.push(chunk)) {
        if (frame.type === FRAME_PROBE) {
          probes.push(1)
          relay.write(encodeProbeReply(verdict))
        }
      }
    })
    relay.write(encodeFrame(FRAME_HELLO))
    await new Promise(resolve => setTimeout(resolve, 40))
    assert.equal(await queryDisplayAttachment(path, 2_000), expected, verdict)
    assert.equal(probes.length, 1, 'the relay was asked exactly once')
    relay.destroy()
    await host.close()
    await rm(home, { recursive: true, force: true })
  }
})

test('a relay that never answers leaves the question open, never "free"', async () => {
  // An older relay does not know FRAME_PROBE. "Cannot tell" must not be read as
  // "nobody is there": the cost of the doubt is one confirmation prompt, the
  // cost of guessing wrong is taking the session from a window in use.
  const home = await mkdtemp(join(tmpdir(), 'dsh-tui-sock-'))
  const path = sessionSockPath('query-silent-relay', home)
  const host = new DisplayHost(path, {
    onStdin: () => {},
    onResize: () => {},
    onDetach: () => {},
    onAttach: () => {},
  }, { probeTimeoutMs: 150 })
  await host.listen()
  const relay = createConnection(path)
  await new Promise((resolve, reject) => {
    relay.once('connect', resolve)
    relay.once('error', reject)
  })
  relay.write(encodeFrame(FRAME_HELLO))
  await new Promise(resolve => setTimeout(resolve, 40))
  assert.equal(await queryDisplayAttachment(path, 2_000), 'unknown')
  relay.destroy()
  await host.close()
  await rm(home, { recursive: true, force: true })
})

test('a query does not claim the display it is asking about', async () => {
  // The prober is a second SSH window's picker. If its question counted as a
  // hello, asking about a session would kick the window it asked about.
  const home = await mkdtemp(join(tmpdir(), 'dsh-tui-sock-'))
  const path = sessionSockPath('query-no-claim', home)
  const attaches = []
  const detaches = []
  const host = new DisplayHost(path, {
    onStdin: () => {},
    onResize: () => {},
    onDetach: (info) => { detaches.push(info ?? {}) },
    onAttach: () => { attaches.push(1) },
  })
  await host.listen()
  const relay = createConnection(path)
  await new Promise((resolve, reject) => {
    relay.once('connect', resolve)
    relay.once('error', reject)
  })
  relay.write(encodeFrame(FRAME_HELLO))
  await new Promise(resolve => setTimeout(resolve, 40))
  assert.equal(attaches.length, 1)
  // No relay-side probe answer here: the claim check is what matters, and it
  // has to hold whether or not the round trip succeeds.
  await queryDisplayAttachment(path, 300)
  await new Promise(resolve => setTimeout(resolve, 40))
  assert.deepEqual(attaches, [1], 'the prober did not become the display')
  assert.deepEqual(detaches, [], 'and did not detach the one that is there')
  assert.equal(host.attached, true)
  relay.destroy()
  await host.close()
  await rm(home, { recursive: true, force: true })
})

// --- the relay's own picture of the terminal --------------------------------
//
// A relay owns a terminal, so the geometry it reports has to be the geometry
// *now*. It used to resolve `relayTerminalSize` once at attach and re-send that
// snapshot from its debounced resize handler: every later resize reported the
// old size, the Host saw no change, skipped the repaint, and the frame stayed at
// the width the user had already left. Dragging a window did nothing at all.
//
// This drives the real relay over a real socket with a fake TTY, which is the
// only place the wiring exists: `tui-probe.mjs` asserts that a resize produces
// *bytes*, and bytes are exactly what a stale size still produces.

/** A `stdout` that is a terminal as far as the relay is concerned. */
function fakeStdout(columns, rows) {
  const stream = new EventEmitter()
  stream.columns = columns
  stream.rows = rows
  stream.isTTY = true
  stream.written = []
  stream.write = chunk => { stream.written.push(String(chunk)); return true }
  return stream
}

/** A `stdin` the input pump can take over without a real TTY. */
function fakeStdin() {
  const stream = new PassThrough()
  stream.isTTY = true
  stream.setRawMode = () => stream
  return stream
}

test('a resize reports the terminal\'s current size, not the one it attached with', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-tui-resize-'))
  const path = sessionSockPath('resize-probe', home, process.platform)
  await mkdir(join(home, 'tui-socks'), { recursive: true })
  const sizes = []
  /** The accepted connection, so the test can end the relay deterministically. */
  let connection
  const server = createServer(socket => {
    connection = socket
    const reader = new FrameReader()
    socket.on('data', chunk => {
      for (const frame of reader.push(chunk)) {
        if (frame.type !== FRAME_RESIZE) continue
        const size = decodeResize(frame.payload)
        if (size !== undefined) sizes.push(size)
      }
    })
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(path, resolve)
  })

  const stdout = fakeStdout(120, 30)
  const stdin = fakeStdin()
  // The relay never settles by itself here; the test ends it through the fake
  // stdin, so a failing assertion cannot hang the file.
  const relay = runDisplayRelay(path, {
    stdin,
    stdout,
    signals: { on() {}, off() {}, removeListener() {} },
    // No glyph/RTT probing: this test is about the geometry frames, and the
    // poll is driven by the test rather than by a one-second wait.
    ssh: false,
    // Slower than the resize steps below, so a poll cannot interleave with them;
    // it still has to notice the last change within the wait below.
    sizeRecheckMs: 300,
  }).catch(() => 'closed')

  const waitUntil = async (predicate, timeoutMs, what) => {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      if (predicate()) return true
      await new Promise(resolve => setTimeout(resolve, 25))
    }
    throw new Error(`timed out waiting for ${what}; saw ${JSON.stringify(sizes)}`)
  }
  try {
    // The relay measures the link before it says hello, and a fake terminal
    // never answers a cursor probe: wait for the handshake rather than assuming
    // a duration, so the test is about the size and not about that timeout.
    await waitUntil(() => sizes.length >= 1, 6_000, 'the handshake resize')
    const geometry = size => `${size.columns}x${size.rows}`
    /** The geometries in order, with consecutive repeats collapsed. */
    const transitions = (list) => list.map(geometry).filter((value, index, all) => value !== all[index - 1])
    assert.deepEqual(
      [sizes[0].columns, sizes[0].rows],
      [120, 30],
      'the handshake carries the size the relay attached with',
    )
    const steps = [[88, 24], [64, 20], [160, 50]]
    for (const [columns, rows] of steps) {
      stdout.columns = columns
      stdout.rows = rows
      stdout.emit('resize')
      await waitUntil(
        () => transitions(sizes).includes(`${columns}x${rows}`),
        1_500,
        `the ${columns}x${rows} resize`,
      )
      await new Promise(resolve => setTimeout(resolve, 80))
    }
    assert.deepEqual(
      sizes.at(-1),
      { columns: 160, rows: 50 },
      `the last resize must report the size the terminal is now, got ${JSON.stringify(sizes)}`,
    )
    assert.deepEqual(
      transitions(sizes),
      ['120x30', '88x24', '64x20', '160x50'],
      'every resize must report the size in force when it fired, and never an older one',
    )

    // The backstop: a terminal that moved without an event saying so (a missed
    // SIGWINCH, a window dragged between monitors) still has to reach the Host.
    // A Host composing rows for the wrong width is not a cosmetic bug — the
    // columns it no longer fills keep their old glyphs, which is the "half the
    // screen is stale" shape — so the relay re-reads its own terminal on a slow
    // poll and speaks only when the geometry actually moved.
    stdout.columns = 132
    stdout.rows = 44
    await waitUntil(() => transitions(sizes).includes('132x44'), 3_000, 'the polled size')
    assert.deepEqual(sizes.at(-1), { columns: 132, rows: 44 }, 'the poll reported the new geometry')
  } finally {
    // Ending the *host* side is what settles the relay (`host-closed`); closing
    // stdin would leave it waiting for a goodbye that never comes.
    connection?.destroy()
    stdin.destroy()
    await Promise.race([relay, new Promise(resolve => setTimeout(resolve, 2_000))])
    await new Promise(resolve => server.close(resolve))
    await rm(home, { recursive: true, force: true })
  }
})
