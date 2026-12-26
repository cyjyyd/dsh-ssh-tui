/**
 * F2 contract tests for the picker's independent status badge/summary.
 *
 * The four existing recovery states and takeover confirmation stay in charge of
 * what Enter does. These tests add the read-only Host status badge on top and
 * pin that it never rewrites the old recovery text, sorting/filtering/paging,
 * key behaviour, or treats history as a live Host.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { createConnection } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import {
  DisplayHost,
  encodeFrame,
  encodeProbeReply,
  FRAME_HELLO,
  FRAME_PROBE,
  FrameReader,
  isPipePath,
  sessionSockPath,
} from '../lib/display-sock.js'
import { buildHostStatusPayload, historySessionStatus } from '../lib/host-status.js'
import { setLocale } from '../lib/i18n/index.js'
import {
  PICKER_STATUS_BADGE_MAX_WIDTH,
  pickerStatusBadge,
  sessionMatchesQuery,
  showSessionPicker,
  stepPicker,
} from '../lib/picker.js'
import { displayWidth, resetAsciiChrome } from '../lib/term-text.js'
import { terminalCapabilities } from '../lib/terminal-caps.js'
import { screen } from './screen.mjs'

const fullTerminal = () => terminalCapabilities({
  env: { TERM: 'xterm-256color', COLORTERM: 'truecolor' }, platform: 'linux',
})
const ANSI = /\x1b\[[0-9;?]*[a-zA-Z]/gu
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))

async function waitFor(predicate, label, timeoutMs = 3_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await predicate()) return
    await delay(10)
  }
  throw new Error(`timed out waiting for ${label}`)
}

function pickerStreams(cols = 72, rows = 14) {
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
  return { stdout, stdin, writes, type }
}

function listingContext(sessions) {
  return {
    ctx: { get: (key) => key === 'sessionPersistence' ? {} : undefined },
    openPager: async () => ({
      page: async () => ({ sessions, remaining: 0, done: true }),
      complete: async () => sessions,
    }),
  }
}

async function makeHome(t) {
  const home = await mkdtemp(join(tmpdir(), 'dsh-picker-status-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  return home
}

async function listenHost(t, sock, status) {
  if (!isPipePath(sock)) await mkdir(dirname(sock), { recursive: true, mode: 0o700 })
  const host = new DisplayHost(sock, {
    onStdin: () => {},
    onResize: () => {},
    onDetach: () => {},
    onAttach: () => {},
    ...(status === undefined ? {} : { onStatus: ({ attached }) => status(attached) }),
  })
  await host.listen()
  t.after(() => host.close())
  return host
}

function payload(id, overrides = {}) {
  return buildHostStatusPayload({
    sessionId: id,
    pid: process.pid,
    displayAttached: false,
    agentStatus: 'running',
    waitingUser: false,
    pendingQuestions: 0,
    subagents: 1,
    turn: { number: 2, startedAt: 1_700_000_000_000 },
    lastActivityAt: 1_700_000_005_000,
    now: 1_700_000_010_000,
    ...overrides,
  })
}

async function paintedText(io, cols, rows) {
  const term = screen(cols, rows)
  for (const write of io.writes) await term.write(write)
  return { term, text: term.grid().join('\n').replace(ANSI, '') }
}

function connectRelay(sock) {
  const socket = createConnection(sock)
  const reader = new FrameReader()
  socket.on('data', chunk => {
    for (const frame of reader.push(chunk)) {
      if (frame.type === FRAME_PROBE) socket.write(encodeProbeReply('live'))
    }
  })
  return new Promise((resolve, reject) => {
    socket.once('connect', () => {
      socket.write(encodeFrame(FRAME_HELLO))
      resolve(socket)
    })
    socket.once('error', reject)
  })
}

test('picker status badges are independent, bounded and bilingual', () => {
  const session = (badge, attach) => ({
    id: `s-${badge}`,
    label: '任务',
    updatedAt: 1,
    cwd: '/root',
    ...(attach === undefined ? {} : { attach }),
    status: {
      sessionId: `s-${badge}`,
      classification: badge === 'history' ? 'history' : badge === 'pending' ? 'pending' : 'live',
      badge,
      source: 'host-status',
      trust: { identity: 'verified', health: 'reachable', protocol: 'status-v1', observedAt: 1 },
      observedAt: 1,
      display: badge === 'busy-detached' ? 'detached' : 'attached',
      task: badge === 'busy-detached' || badge === 'running' ? 'running' : badge === 'waiting-user' ? 'waiting-user' : 'unknown',
      turn: { state: 'unknown' },
    },
  })
  setLocale('zh')
  assert.equal(pickerStatusBadge(session('busy-detached', { pid: 1, sock: '/x', state: 'paused' })), '忙 · 已断线')
  assert.equal(pickerStatusBadge(session('waiting-user', { pid: 1, sock: '/x' })), '等待用户')
  assert.equal(pickerStatusBadge(session('pending', { pid: 1, sock: '/x', identity: 'unverifiable' })), '待确认')
  assert.equal(pickerStatusBadge(session('history')), '仅历史')
  assert.equal(pickerStatusBadge(session('unknown', { pid: 1, sock: '/x' })), '状态未知')
  setLocale('en')
  assert.equal(pickerStatusBadge(session('busy-detached', { pid: 1, sock: '/x' })), 'busy · detached')
  assert.equal(pickerStatusBadge(session('history')), 'history only')
  assert.equal(pickerStatusBadge(session('pending', { pid: 1, sock: '/x' })), 'needs confirmation')
  setLocale('zh')

  for (const badge of ['busy-detached', 'waiting-user', 'pending', 'history', 'unknown', 'needs confirmation']) {
    const sessionBadge = badge === 'needs confirmation' ? 'pending' : badge
    const text = pickerStatusBadge(session(sessionBadge, sessionBadge === 'history' ? undefined : { pid: 1, sock: '/x' }))
    assert.ok(displayWidth(text) <= PICKER_STATUS_BADGE_MAX_WIDTH, `${sessionBadge} is bounded: ${text}`)
    assert.equal(/%/.test(text), false, 'the badge never invents a percentage')
  }

  // History is never online; attaching a status field must not leak into the
  // filter haystack or the existing recovery/action semantics.
  const history = { ...session('history'), status: historySessionStatus('s-history', { observedAt: 1 }) }
  assert.equal(history.status.classification, 'history')
  assert.equal(history.status.badge, 'history')
  assert.equal(sessionMatchesQuery(history, '仅历史'), false, 'the new badge is not searchable filter text')
  assert.equal(pickerStatusBadge({ id: 'plain', label: 'x', updatedAt: 1, cwd: '/', attach: undefined }), '仅历史')
  assert.equal(pickerStatusBadge({ id: 'live-unknown', label: 'x', updatedAt: 1, cwd: '/', attach: { pid: 1, sock: '/x' } }), '状态未知')
})

test('picker paints a real live Host busy badge without replacing the recovery text or action', async t => {
  const home = await makeHome(t)
  const id = 'main-session-busy-picker'
  const sock = sessionSockPath(id, home)
  const host = await listenHost(t, sock, attached => payload(id, { displayAttached: attached }))
  assert.ok(host)
  const io = pickerStreams(76, 14)
  const rows = [
    {
      id,
      label: '长回合仍在跑的会话',
      updatedAt: 6,
      cwd: '/root/live',
      attach: { pid: process.pid, sock, state: 'paused', identity: 'verified', health: 'reachable' },
    },
    { id: 'main-session-history-row', label: '已经结束的会话', updatedAt: 5, cwd: '/root/old' },
  ]
  const { ctx, openPager } = listingContext(rows)
  const abort = new AbortController()
  const settled = showSessionPicker(ctx, false, abort.signal, { ...io, openPager, terminalCaps: fullTerminal() })
  await waitFor(() => io.writes.join('').includes('长回合仍在跑的会话'), 'the live row')
  const { text } = await paintedText(io, 76, 14)
  assert.match(text, /\[忙 · 已断线\]/u, 'the badge is painted alongside the recovery state')
  assert.match(text, new RegExp(`可重新接入 · pid ${process.pid}`, 'u'), 'the original recovery note is unchanged')
  assert.match(text, /\[仅历史\]/u, 'the ended row gets its own history badge')
  assert.match(text, /仅可回读历史/u, 'and keeps the original history-only recovery note')
  assert.equal(text.includes('已占用'), false)
  assert.equal(text.includes('待确认'), false)
  assert.equal(rows[0].status?.classification, 'live')
  assert.equal(rows[0].status?.badge, 'busy-detached')

  io.type('\r')
  assert.deepEqual(await settled, { kind: 'attach', id, sock })
  abort.abort()
})

test('same live Host stays busy-detached across a disconnect and reports running after reattach', async t => {
  const home = await makeHome(t)
  const id = 'main-session-busy-cycle'
  const sock = sessionSockPath(id, home)
  await listenHost(t, sock, attached => payload(id, { displayAttached: attached }))

  const row = () => ({
    id,
    label: '断线后仍忙的会话',
    updatedAt: 6,
    cwd: '/root/live',
    attach: { pid: process.pid, sock, state: 'attached', identity: 'verified', health: 'reachable' },
  })
  const probeOnce = async () => {
    const io = pickerStreams(72, 14)
    const input = row()
    const { ctx, openPager } = listingContext([input])
    const abort = new AbortController()
    const settled = showSessionPicker(ctx, false, abort.signal, { ...io, openPager, terminalCaps: fullTerminal() })
    await waitFor(() => io.writes.join('').includes('断线后仍忙的会话'), 'the row')
    abort.abort()
    await settled
    return input
  }

  // First window is attached: the Host reports running/attached, so the badge
  // is running and the existing occupied recovery state still asks for takeover.
  const socket = await connectRelay(sock)
  await delay(50)
  const attachedRow = await probeOnce()
  assert.equal(attachedRow.status?.badge, 'running')
  assert.equal(attachedRow.status?.display, 'attached')
  const stepAttached = stepPickerForRow(attachedRow)
  assert.equal(stepAttached.kind, 'continue')
  assert.equal(stepAttached.state.confirmTakeover?.id, id)

  // The window goes away while the same Host keeps the turn running.
  socket.destroy()
  await delay(50)
  const detachedRow = await probeOnce()
  assert.equal(detachedRow.status?.badge, 'busy-detached')
  assert.equal(detachedRow.status?.display, 'detached')
  const stepDetached = stepPickerForRow(detachedRow)
  assert.deepEqual(stepDetached, { kind: 'done', result: { kind: 'attach', id, sock } })

  // A new window reattaches to the same live Host and the status is running.
  const again = await connectRelay(sock)
  await delay(50)
  const reattachedRow = await probeOnce()
  assert.equal(reattachedRow.status?.badge, 'running')
  assert.equal(reattachedRow.status?.display, 'attached')
  again.destroy()
})

test('the launcher handoff keeps raw mode for attach results and restores it by default', async t => {
  const home = await makeHome(t)
  const id = 'main-session-raw-handoff'
  const sock = sessionSockPath(id, home)
  await listenHost(t, sock, attached => payload(id, { displayAttached: attached }))
  const makeRows = () => [{
    id,
    label: 'raw handoff row',
    updatedAt: 6,
    cwd: '/root/live',
    attach: { pid: process.pid, sock, state: 'paused', identity: 'verified', health: 'reachable' },
  }]
  for (const keepRawForHandoff of [true, false]) {
    const io = pickerStreams(72, 14)
    const rawCalls = []
    const pauses = []
    io.stdin.setRawMode = value => { rawCalls.push(value) }
    io.stdin.pause = () => { pauses.push(true) }
    const { ctx, openPager } = listingContext(makeRows())
    const settled = showSessionPicker(ctx, false, undefined, {
      ...io,
      openPager,
      terminalCaps: fullTerminal(),
      keepRawForHandoff,
    })
    await waitFor(() => io.writes.join('').includes('raw handoff row'), 'the handoff row')
    io.type('\r')
    assert.deepEqual(await settled, { kind: 'attach', id, sock })
    assert.deepEqual(
      rawCalls,
      keepRawForHandoff ? [true] : [true, false],
      keepRawForHandoff
        ? 'the picker -> relay handoff must not toggle Windows ConPTY raw mode'
        : 'a default caller still gets the picker restore-before-resolving contract',
    )
    assert.equal(pauses.length, 1, 'the picker always pauses stdin on cleanup')
  }
})

function stepPickerForRow(row) {
  // Reuse the real picker state machine rather than re-implementing the rule.
  return stepPicker({ sessions: [row], query: '', cursor: 0, filterActive: false }, { type: 'submit' })
}

test('waiting-user, old-Host unknown, pending and narrow/ASCII picker rows stay honest', async t => {
  const home = await makeHome(t)
  const waitingId = 'main-session-waiting-picker'
  const waitingSock = sessionSockPath(waitingId, home)
  await listenHost(t, waitingSock, attached => payload(waitingId, {
    displayAttached: attached,
    waitingUser: true,
    pendingQuestions: 2,
  }))
  const oldId = 'main-session-old-host-picker'
  const oldSock = sessionSockPath(oldId, home)
  await listenHost(t, oldSock, undefined)

  const io = pickerStreams(48, 18)
  const rows = [
    {
      id: waitingId,
      label: '等待用户回答的会话',
      updatedAt: 8,
      cwd: '/root/waiting-with-a-very-long-directory-name',
      attach: { pid: process.pid, sock: waitingSock, state: 'paused', identity: 'verified', health: 'reachable' },
    },
    {
      id: oldId,
      label: '旧 Host 的会话',
      updatedAt: 7,
      cwd: '/root/legacy',
      attach: { pid: process.pid, sock: oldSock, state: 'paused', identity: 'verified', health: 'reachable' },
    },
    {
      id: 'main-session-pending-picker',
      label: '待确认的会话',
      updatedAt: 6,
      cwd: '/root/pending',
      attach: { pid: 88, sock: '/root/.dsh/tui-socks/never-there.sock', state: 'paused', identity: 'unverifiable', health: 'unknown' },
    },
    { id: 'main-session-history-picker', label: '已结束仅回读的会话', updatedAt: 5, cwd: '/root/history' },
  ]
  const { ctx, openPager } = listingContext(rows)
  const abort = new AbortController()
  const settled = showSessionPicker(ctx, false, abort.signal, { ...io, openPager, terminalCaps: fullTerminal() })
  await waitFor(() => io.writes.join('').includes('已结束仅回读的会话'), 'the rows')
  const { term, text } = await paintedText(io, 48, 18)
  assert.match(text, /\[等待用户\]/u)
  assert.match(text, /\[状态未知\]/u, 'old Host missing capability is explicit unknown, not guessed busy')
  assert.match(text, /\[待确认\]/u)
  assert.match(text, /\[仅历史\]/u)
  assert.match(text, /仅可回读历史/u)
  assert.match(text, /可重新接入 · pid /u, 'original recovery text is preserved for live rows')
  // Every grid row fits the narrow terminal, and detail lines share the same
  // three-cell indent (badge insertion did not break column alignment).
  const grid = term.grid()
  for (const line of grid) {
    assert.ok([...line.replace(ANSI, '')].length <= 48, `narrow row fits: ${JSON.stringify(line)}`)
  }
  const detailLines = grid.filter(line => /\[.*\]/.test(line))
  assert.ok(detailLines.length >= 2)
  for (const line of detailLines) assert.match(line, /^   /u, 'detail rows keep the three-cell indent')

  // Explicit pending confirmation still asks; unknown live row still attaches
  // the same Host; history row still reads history (never automatic new Host).
  const pendingRow = rows[2]
  const pendingStep = stepPickerForRow(pendingRow)
  assert.equal(pendingStep.kind, 'continue')
  assert.equal(pendingStep.state.confirmPending?.id, pendingRow.id)
  const historyRow = rows[3]
  assert.deepEqual(stepPickerForRow(historyRow), { kind: 'done', result: { kind: 'resume', id: historyRow.id } })
  abort.abort()
  await settled

  // ASCII fallback maps the chrome glyphs while keeping the new badge readable.
  const previous = process.env.DSH_TUI_ASCII
  try {
    process.env.DSH_TUI_ASCII = '1'
    resetAsciiChrome()
    setLocale('en')
    const asciiIo = pickerStreams(72, 14)
    const asciiRows = [{
      id: waitingId,
      label: 'ascii row',
      updatedAt: 1,
      cwd: '/root/ascii',
      attach: { pid: process.pid, sock: waitingSock, state: 'paused', identity: 'verified', health: 'reachable' },
    }]
    const ascii = listingContext(asciiRows)
    const asciiAbort = new AbortController()
    const asciiSettled = showSessionPicker(ascii.ctx, false, asciiAbort.signal, {
      ...asciiIo, openPager: ascii.openPager, terminalCaps: fullTerminal(),
    })
    await waitFor(() => asciiIo.writes.join('').includes('ascii row'), 'the ascii row')
    const asciiText = (await paintedText(asciiIo, 72, 14)).text
    assert.match(asciiText, /\[waiting for you\]/u)
    assert.equal(asciiText.includes('·'), false, 'ASCII fallback replaces the middle-dot chrome')
    assert.match(asciiText, /waiting for you/u)
    asciiAbort.abort()
    await asciiSettled
  } finally {
    if (previous === undefined) delete process.env.DSH_TUI_ASCII
    else process.env.DSH_TUI_ASCII = previous
    resetAsciiChrome()
    setLocale('zh')
  }
})
