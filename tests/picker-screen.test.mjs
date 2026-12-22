/**
 * Screen-level guardrail for the launch picker.
 *
 * The picker borrows the terminal the TUI is about to use: it paints over the
 * alternate screen, and a frame left behind (or an alternate screen never given
 * back) is the "history picker flashes over my session" bug. Byte assertions
 * cannot see that; these replay the picker's real output into a terminal grid.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { showSessionPicker } from '../lib/picker.js'
import { encodeQueryReply, FrameReader, FRAME_QUERY, isPipePath, sessionSockPath } from '../lib/display-sock.js'
import { screen } from './screen.mjs'
import { terminalCapabilities } from '../lib/terminal-caps.js'

/** A terminal with every capability, so a test asserts the full sequence set
 *  instead of inheriting whatever TERM the runner happens to have. */
const fullTerminal = () => terminalCapabilities({ env: { TERM: 'xterm-256color', COLORTERM: 'truecolor' }, platform: 'linux' })


const ANSI = /\x1b\[[0-9;?]*[a-zA-Z]/gu

function pickerStreams(cols = 60, rows = 12) {
  const writes = []
  const listeners = new Map()
  const stdout = {
    columns: cols,
    rows,
    write: (chunk) => { writes.push(String(chunk)); return true },
    on: (event, handler) => { listeners.set(event, [...(listeners.get(event) ?? []), handler]) },
    removeListener: (event, handler) => {
      listeners.set(event, (listeners.get(event) ?? []).filter(entry => entry !== handler))
    },
    emit: (event) => { for (const handler of listeners.get(event) ?? []) handler() },
    listenerCount: (event) => (listeners.get(event) ?? []).length,
  }
  const stdinHandlers = []
  const stdin = {
    isTTY: true,
    setRawMode: () => {},
    resume: () => {},
    pause: () => {},
    on: (event, handler) => { if (event === 'data') stdinHandlers.push(handler) },
    removeListener: (event, handler) => {
      const at = stdinHandlers.indexOf(handler)
      if (event === 'data' && at >= 0) stdinHandlers.splice(at, 1)
    },
  }
  const type = (text) => { for (const handler of [...stdinHandlers]) handler(Buffer.from(text)) }
  return { stdout, stdin, writes, type, listeners }
}

const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms))

async function waitFor(predicate, label, timeoutMs = 3_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    // Awaited: a predicate that has to repaint the picker first is async, and
    // an unawaited promise is always truthy — a wait that returns at once.
    if (await predicate()) return
    await delay(10)
  }
  throw new Error(`timed out waiting for ${label}`)
}

function listingContext(sessions) {
  return {
    ctx: { get: (key) => key === 'sessionPersistence' ? {} : undefined },
    // One steady page, like the real pager's first read.
    openPager: async () => ({
      page: async () => ({ sessions, remaining: 0, done: true }),
      complete: async () => sessions,
    }),
  }
}

const SESSIONS = [
  { id: 'main-session-aaaa', label: '修复绘制残留', updatedAt: 3, cwd: '/root/a' },
  { id: 'main-session-bbbb', label: '写兼容护栏', updatedAt: 2, cwd: '/root/b' },
]

test('a cancelled picker gives the alternate screen back with the transcript intact', async () => {
  const io = pickerStreams(60, 12)
  const { ctx, openPager } = listingContext(SESSIONS)
  // The picker's screen ownership is what is under test, so the terminal is
  // declared rather than taken from the runner's environment.
  const settled = showSessionPicker(ctx, false, undefined, { ...io, openPager, terminalCaps: fullTerminal() })
  await waitFor(() => io.writes.join('').includes('修复绘制残留'), 'the first listing')
  io.type('\x1b')                       // Esc: cancel (the 60 ms hold releases it)
  assert.equal(await settled, null)

  // The TUI was already on screen when the picker started; it must come back.
  const term = screen(60, 12)
  await term.write('live transcript line\r\n> prompt')
  const leaveAt = io.writes.findIndex(write => write.includes('\x1b[?1049l'))
  assert.equal(leaveAt > 0, true, 'the picker switches to the alternate screen and leaves it again')
  for (const write of io.writes.slice(0, leaveAt)) await term.write(write)
  assert.equal(term.bufferType, 'alternate', 'the picker owns the alternate screen')
  const picked = term.grid().join('\n')
  assert.match(picked, /修复绘制残留/u, 'the list is painted')
  assert.equal(picked.includes('live transcript line'), false, 'the transcript is not under the picker')

  for (const write of io.writes.slice(leaveAt)) await term.write(write)
  assert.equal(term.bufferType, 'normal', 'the picker hands the normal screen back')
  assert.match(term.grid().join('\n'), /live transcript line/u, 'and nothing erased it')

  // A settled picker must stay settled: the launcher keeps this TTY as the
  // display relay, so a late resize must not repaint the dead picker.
  const painted = io.writes.length
  io.stdout.emit('resize')
  io.stdout.emit('resize')
  assert.equal(io.writes.length, painted, 'a settled picker paints nothing')
})

test('a session a window holds is painted as occupied, and Enter asks before taking it over', async () => {
  // The Host confirmed a live terminal, so this row really is occupied. A row
  // whose Host cannot answer the health query is 待确认 instead (see below).
  const home = await mkdtemp(join(tmpdir(), 'dsh-picker-occupied-'))
  const sock = sessionSockPath('picker-live', home)
  if (!isPipePath(sock)) await mkdir(dirname(sock), { recursive: true, mode: 0o700 })
  const server = createServer(socket => {
    const reader = new FrameReader()
    socket.on('data', chunk => {
      for (const frame of reader.push(chunk)) {
        if (frame.type === FRAME_QUERY) socket.write(encodeQueryReply('attached'))
      }
    })
  })
  await new Promise(resolve => server.listen(sock, resolve))
  try {
    const io = pickerStreams(72, 14)
    const rows = [
      { id: 'main-session-live', label: '窗口里的会话', updatedAt: 4, cwd: '/root/live', attach: { pid: 4242, sock, state: 'attached' } },
      { id: 'main-session-left', label: '断线留下的会话', updatedAt: 3, cwd: '/root/left', attach: { pid: 7, sock: '/root/.dsh/tui-socks/left.sock', state: 'paused' } },
    ]
    const { ctx, openPager } = listingContext(rows)
    const abort = new AbortController()
    const settled = showSessionPicker(ctx, false, abort.signal, { ...io, openPager, terminalCaps: fullTerminal() })
    await waitFor(() => io.writes.join('').includes('窗口里的会话'), 'the first listing')

    // Replay everything the picker wrote onto a grid: this is what the user sees,
    // and the whole bug was the *word* on that line.
    const painted = async () => {
      const term = screen(72, 14)
      for (const write of io.writes) await term.write(write)
      return term.grid().join('\n').replace(ANSI, '')
    }
    const first = await painted()
    // Two words, and the pid: a session a window holds is 已占用, anything else is
    // 可重新接入 — a Host left by a dropped link attaches in one keystroke, no question.
    assert.match(first, /已占用 · pid 4242/u, 'a session with a live relay says so')
    assert.match(first, /可重新接入 · pid 7/u, 'a Host left by a dropped link reads as reattachable')

    // Enter on that row must not attach: it asks, on the same screen, and the
    // picker stays open.
    io.type('\r')
    await waitFor(() => io.writes.length > 2, 'the confirmation frame')
    const asking = await painted()
    assert.match(asking, /已被 pid 4242 占用/u)
    assert.match(asking, /按 y \/ Enter 接管/u)
    assert.match(asking, /窗口里的会话/u, 'the list is still there')

    // Any other key cancels and leaves that window alone.
    io.type('n')
    await waitFor(() => !io.writes.at(-1).includes('按 y'), 'the cancelled frame')
    const cancelled = await painted()
    assert.equal(/按 y \/ Enter 接管/u.test(cancelled), false, 'the question is cleared off the screen')
    assert.match(cancelled, /已占用 · pid 4242/u, 'and the list is back')

    // `y` confirms: the picker settles with the attach the takeover needs.
    io.type('\r')
    await waitFor(() => io.writes.at(-1).includes('按 y'), 'the question again')
    io.type('y')
    assert.deepEqual(await settled, { kind: 'attach', id: 'main-session-live', sock })
  } finally {
    server.close()
    await rm(home, { recursive: true, force: true })
  }
})

test('a resize while the picker is live repaints one clean frame, not a stack', async () => {
  const io = pickerStreams(60, 12)
  const { ctx, openPager } = listingContext(SESSIONS)
  const abort = new AbortController()
  const settled = showSessionPicker(ctx, false, abort.signal, { ...io, openPager })
  await waitFor(() => io.writes.join('').includes('修复绘制残留'), 'the first listing')

  const before = io.writes.length
  io.stdout.emit('resize')
  await waitFor(() => io.writes.length > before, 'the resize repaint')
  abort.abort()
  await settled

  const term = screen(60, 12)
  await term.write('live transcript line\r\n> prompt')
  const leaveAt = io.writes.findIndex(write => write.includes('\x1b[?1049l'))
  for (const write of io.writes.slice(0, leaveAt)) await term.write(write)
  const painted = term.grid().join('\n').replace(ANSI, '')
  for (const label of ['修复绘制残留', '写兼容护栏']) {
    const seen = painted.split(label).length - 1
    assert.equal(seen, 1, `${label} must appear exactly once on the repainted screen`)
  }
  assert.equal(painted.includes('live transcript line'), false, 'the picker still owns the screen')
})

// The user-visible half of the lazy read: while the first page is being read
// the screen shows the loading line and nothing else — no session whose title
// is still an id — and the page then lands in one frame with the sessions it
// could not show yet counted below.
test('the first screen waits for real titles and shows what is left to read', async () => {
  const io = pickerStreams(60, 12)
  const page = [
    { id: 'main-session-aaaa', label: '修复绘制残留', updatedAt: 3, cwd: '/root/a' },
    { id: 'main-session-bbbb', label: '写兼容护栏', updatedAt: 2, cwd: '/root/b' },
  ]
  let release = () => {}
  const gate = new Promise(resolve => { release = resolve })
  let firstCall = true
  const openPager = async () => ({
    page: async () => {
      if (firstCall) {
        firstCall = false
        await gate
      }
      return { sessions: page, remaining: 7, done: false }
    },
    complete: async () => page,
  })
  const ctx = { get: (key) => key === 'sessionPersistence' ? {} : undefined }
  const abort = new AbortController()
  const settled = showSessionPicker(ctx, false, abort.signal, { ...io, openPager })

  const loading = screen(60, 12)
  await loading.write('live transcript line\r\n> prompt')
  for (const write of io.writes) await loading.write(write)
  const pendingScreen = loading.grid().join('\n')
  assert.match(pendingScreen, /正在读取历史会话/u, 'the loading line is up')
  assert.equal(pendingScreen.includes('修复绘制残留'), false, 'no session before its title is known')
  assert.equal(pendingScreen.includes('main-session-aaaa'), false, 'and never a raw id')

  release()
  await new Promise(resolve => setTimeout(resolve, 20))
  const steady = screen(60, 12)
  await steady.write('live transcript line\r\n> prompt')
  for (const write of io.writes) await steady.write(write)
  const painted = steady.grid().join('\n')
  assert.match(painted, /修复绘制残留/u, 'the steady page is painted')
  assert.match(painted, /写兼容护栏/u)
  assert.match(painted, /还有 7 条未加载/u, 'and the user is told what is not loaded yet')
  assert.match(painted, /继续加载更早的会话/u, 'with the key that reads it')
  assert.equal(io.stdout.listenerCount('resize'), 1, 'the picker is still live')

  abort.abort()
  await settled
})

test('a row whose display is gone is painted as free, never as occupied first', async () => {
  // The shape of the reported bug: the SSH link was cut, the launcher is still
  // connected (sshd has not noticed), so the lock says `attached` while the
  // window is already gone. The picker asks that Host — through it, the terminal
  // — *before* the first frame: showing 已占用 and correcting it a moment later is
  // the placeholder-then-replace the page read already refuses to do with titles.
  const answers = []
  const server = createServer(socket => {
    const reader = new FrameReader()
    socket.on('data', chunk => {
      for (const frame of reader.push(chunk)) {
        if (frame.type !== FRAME_QUERY) continue
        answers.push(1)
        socket.write(encodeQueryReply('detached'))
      }
    })
  })
  // The product's own rule for the channel name: a `.sock` file on POSIX, a
  // named pipe on Windows (which cannot listen on a filesystem path at all —
  // this test proved that by failing there with EACCES). The directory is the
  // product's too: `DisplayHost.listen` creates it, a test has to as well.
  const home = await mkdtemp(join(tmpdir(), 'dsh-picker-stale-'))
  const sock = sessionSockPath('picker-stale', home)
  if (!isPipePath(sock)) await mkdir(dirname(sock), { recursive: true, mode: 0o700 })
  await new Promise(resolve => server.listen(sock, resolve))
  try {
    const io = pickerStreams(72, 14)
    const rows = [{
      id: 'main-session-cut',
      label: '断线残留的会话',
      updatedAt: 5,
      cwd: '/root/cut',
      attach: { pid: 4242, sock, state: 'attached' },
    }]
    const { ctx, openPager } = listingContext(rows)
    const settled = showSessionPicker(ctx, false, undefined, { ...io, openPager, terminalCaps: fullTerminal() })
    const painted = async () => {
      const term = screen(72, 14)
      for (const write of io.writes) await term.write(write)
      return term.grid().join('\n').replace(ANSI, '')
    }
    await waitFor(() => io.writes.join('').includes('断线残留的会话'), 'the first listing')
    assert.equal(answers.length > 0, true, 'the row was questioned before it was painted')
    const paintedRow = await painted()
    assert.match(paintedRow, /可重新接入 · pid 4242/u, 'the final verdict is what the first frame carries')
    assert.equal(paintedRow.includes('已占用'), false, 'and the unverified answer is never on screen')
    assert.equal(paintedRow.includes('待确认'), false, 'a terminal-confirmed detach is reattachable, not pending')

    // The one keystroke is back: no takeover question for a window the terminal
    // itself said is not there.
    io.type('\r')
    assert.deepEqual(await settled, { kind: 'attach', id: 'main-session-cut', sock })
  } finally {
    server.close()
    await rm(home, { recursive: true, force: true })
  }
})


test('an attached row whose Host cannot answer the health query is 待确认, not occupied', async () => {
  // `state=attached` alone is not proof a window is still there: the Host is
  // asked through the channel and drops the query without an answer (old Host
  // or a stuck event loop). That must settle as 待确认/health-unverified before
  // the first frame, never as 已占用, and only explicit confirmation may attach.
  const home = await mkdtemp(join(tmpdir(), 'dsh-picker-unanswered-'))
  const sock = sessionSockPath('picker-unanswered', home)
  if (!isPipePath(sock)) await mkdir(dirname(sock), { recursive: true, mode: 0o700 })
  const server = createServer(socket => {
    socket.on('data', () => socket.destroy())
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(sock, resolve)
  })
  try {
    const io = pickerStreams(72, 14)
    const rows = [{
      id: 'main-session-unanswered',
      label: '无应答的会话',
      updatedAt: 5,
      cwd: '/root/unanswered',
      attach: { pid: 4343, sock, state: 'attached' },
    }]
    const { ctx, openPager } = listingContext(rows)
    const abort = new AbortController()
    const settled = showSessionPicker(ctx, false, abort.signal, { ...io, openPager, terminalCaps: fullTerminal() })
    const painted = async () => {
      const term = screen(72, 14)
      for (const write of io.writes) await term.write(write)
      return term.grid().join('\n').replace(ANSI, '')
    }
    await waitFor(() => io.writes.join('').includes('无应答的会话'), 'the unanswered row')
    const first = await painted()
    assert.match(first, /待确认 · pid 4343（健康未核实）/u, 'no answer is pending, not occupied')
    assert.equal(first.includes('已占用'), false, 'the unverified answer is never painted as occupied')
    assert.equal(first.includes('可重新接入'), false, 'nor guessed reattachable')
    io.type('\r')
    await waitFor(() => io.writes.join('').includes('按 y/Enter 接入该 Host'), 'the pending confirmation')
    io.type('y')
    assert.deepEqual(await settled, { kind: 'attach', id: 'main-session-unanswered', sock })
    abort.abort()
  } finally {
    server.close()
    await rm(home, { recursive: true, force: true })
  }
})

test('history-only rows say so and never attach a dead Host', async () => {
  const io = pickerStreams(72, 14)
  const rows = [
    { id: 'main-session-history', label: '只剩历史的会话', updatedAt: 3, cwd: '/root/old' },
  ]
  const { ctx, openPager } = listingContext(rows)
  const settled = showSessionPicker(ctx, false, undefined, { ...io, openPager, terminalCaps: fullTerminal() })
  const painted = async () => {
    const term = screen(72, 14)
    for (const write of io.writes) await term.write(write)
    return term.grid().join('\n').replace(ANSI, '')
  }
  await waitFor(() => io.writes.join('').includes('只剩历史的会话'), 'the history row')
  const first = await painted()
  assert.match(first, /仅可回读历史/u, 'no live Host means history-only is explicit')
  assert.equal(first.includes('可重新接入'), false)
  assert.equal(first.includes('待确认'), false)
  io.type('\r')
  assert.deepEqual(await settled, { kind: 'resume', id: 'main-session-history' })
})

test('an unverified identity or health is 待确认, not guessed reattachable', async () => {
  const io = pickerStreams(72, 14)
  const rows = [
    {
      id: 'main-session-pending',
      label: '无法核实的会话',
      updatedAt: 4,
      cwd: '/root/pending',
      attach: { pid: 55, sock: '/root/.dsh/tui-socks/pending.sock', state: 'paused', identity: 'unverifiable', health: 'unknown' },
    },
  ]
  const { ctx, openPager } = listingContext(rows)
  const abort = new AbortController()
  const settled = showSessionPicker(ctx, false, abort.signal, { ...io, openPager, terminalCaps: fullTerminal() })
  const painted = async () => {
    const term = screen(72, 14)
    for (const write of io.writes) await term.write(write)
    return term.grid().join('\n').replace(ANSI, '')
  }
  await waitFor(() => io.writes.join('').includes('无法核实的会话'), 'the pending row')
  const first = await painted()
  assert.match(first, /待确认 · pid 55（身份\/健康未核实）/u, 'the row carries the pending verdict')
  assert.equal(first.includes('可重新接入'), false, 'pending is not painted as reattachable')
  assert.equal(first.includes('仅可回读历史'), false, 'nor silently turned into history')

  // First Enter asks; it does not attach or resume on its own.
  io.type('\r')
  await waitFor(() => io.writes.join('').includes('按 y/Enter 接入该 Host'), 'the pending confirmation')
  const asking = await painted()
  assert.match(asking, /待确认/u)
  assert.equal(io.writes.length > 2, true)

  // A stray key cancels and leaves the picker open.
  io.type('n')
  await waitFor(() => !io.writes.at(-1).includes('按 y/Enter 接入该 Host'), 'cancelled pending')
  assert.equal(io.writes.at(-1).includes('按 y/Enter 接入该 Host'), false)

  // Explicit y confirms the attach only; it never starts a new Host from history.
  io.type('\r')
  await waitFor(() => io.writes.at(-1).includes('按 y/Enter 接入该 Host'), 'pending again')
  io.type('y')
  assert.deepEqual(await settled, { kind: 'attach', id: 'main-session-pending', sock: '/root/.dsh/tui-socks/pending.sock' })
  abort.abort()
})

test('a zombie pending row cannot attach and never starts a new active session', async () => {
  const io = pickerStreams(72, 14)
  const rows = [
    {
      id: 'main-session-zombie',
      label: '显示通道不通的会话',
      updatedAt: 4,
      cwd: '/root/zombie',
      attach: { pid: 77, sock: '/root/.dsh/tui-socks/zombie.sock', state: 'paused', identity: 'verified', health: 'unreachable' },
    },
  ]
  const { ctx, openPager } = listingContext(rows)
  const abort = new AbortController()
  const settled = showSessionPicker(ctx, false, abort.signal, { ...io, openPager, terminalCaps: fullTerminal() })
  const painted = async () => {
    const term = screen(72, 14)
    for (const write of io.writes) await term.write(write)
    return term.grid().join('\n').replace(ANSI, '')
  }
  await waitFor(() => io.writes.join('').includes('显示通道不通的会话'), 'the zombie row')
  const first = await painted()
  assert.match(first, /待确认 · pid 77（健康未核实）/u)
  io.type('\r')
  await waitFor(() => io.writes.join('').includes('不会新起活动会话'), 'the blocked pending message')
  const blocked = await painted()
  assert.match(blocked, /不能接入且不会新起活动会话/u)
  // Even Enter/y cannot turn it into an attach or into a fresh history Host.
  io.type('\r')
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.equal(io.writes.join('').includes('不会新起活动会话'), true)
  abort.abort()
  assert.equal(await settled, null)
})
