/**
 * Host-injected `<system-reminder>` messages use the collapsed prompt card.
 *
 * The 0.3.0-rc.2 Host commits several reminders as durable `user/message`
 * records with `form: 'snapshot'`: runtime-context, time-context,
 * latest-reminder and todo-reminder all wrap their body in
 * `<system-reminder>`. The snapshot form also covers plain context snapshots
 * (tmux-context), so classification must not treat every snapshot as a card —
 * nor may it filter text to hide a reminder that was routed to the wrong row.
 *
 * These cases use placeholder text only. They pin the live turn, history
 * readback (`replayHistory`), and a real SSH display handover (a second relay
 * window replacing the first), including expand/collapse and the ordinary
 * user/assistant/tool rows beside the reminder.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { PassThrough } from 'node:stream'

import { DisplayHost, displaySockExists, isPipePath, runDisplayRelay, sessionSockPath } from '../lib/display-sock.js'
import { setLocale } from '../lib/i18n/index.js'
import { isSystemReminderMessage } from '../lib/plan.js'
import { CURSOR_POSITION_REQUEST } from '../lib/terminal-input.js'
import { SshTui } from '../lib/tui.js'
import { ctxWithCredentials, tick } from './wait.mjs'

setLocale('zh')

const FIXTURE_USER = 'FIXTURE-USER-PLACEHOLDER'
const FIXTURE_REMINDER_BODY = 'FIXTURE-REMINDER-BODY-PLACEHOLDER'
const FIXTURE_REMINDER_TEXT = [
  '<system-reminder>',
  'The following information describes your current session:',
  '',
  FIXTURE_REMINDER_BODY,
  '</system-reminder>',
].join('\n')
const FIXTURE_REPLY = 'FIXTURE-ASSISTANT-PLACEHOLDER'
const FIXTURE_TOOL_OUTPUT = 'FIXTURE-TOOL-OUTPUT-PLACEHOLDER'
const FIXTURE_CALL_ID = 'fixture-call-1'

function reminderEvent(kind, body, seq = 1) {
  return {
    type: 'user/message',
    seq,
    time: 1000 + seq,
    data: {
      id: `fixture-reminder-${seq}`,
      role: 'user',
      content: [{ type: 'text', text: `<system-reminder>\n${body}\n</system-reminder>` }],
      source: { kind, form: 'snapshot', sections: [{ name: kind, text: body }] },
    },
  }
}

function fixtureEvents() {
  return [
    { type: 'turn/start', seq: 0, time: 1000, data: { turn: 1 } },
    {
      type: 'user/message',
      seq: 1,
      time: 1001,
      data: {
        id: 'fixture-user',
        role: 'user',
        content: [{ type: 'text', text: FIXTURE_USER }],
        source: { kind: 'user' },
      },
    },
    {
      type: 'user/message',
      seq: 2,
      time: 1002,
      data: {
        id: 'fixture-reminder',
        role: 'user',
        content: [{ type: 'text', text: FIXTURE_REMINDER_TEXT }],
        source: {
          kind: 'runtime-context',
          form: 'snapshot',
          sections: [{ name: 'runtime-context', text: FIXTURE_REMINDER_BODY }],
        },
      },
    },
    {
      type: 'assistant/message',
      seq: 3,
      time: 1003,
      data: {
        turn: 1,
        step: 1,
        stream: [],
        message: {
          id: 'fixture-assistant',
          role: 'assistant',
          content: [{ type: 'text', text: FIXTURE_REPLY }],
          source: { kind: 'model', provider: 'fixture', model: 'fixture' },
        },
      },
    },
    {
      type: 'tool/call',
      seq: 4,
      time: 1004,
      data: { callId: FIXTURE_CALL_ID, name: 'bash', arguments: JSON.stringify({ command: 'printf fixture' }) },
    },
    {
      type: 'tool/result',
      seq: 5,
      time: 1005,
      data: {
        message: {
          role: 'tool',
          source: { callId: FIXTURE_CALL_ID },
          content: [{ type: 'text', text: FIXTURE_TOOL_OUTPUT }],
          isError: false,
        },
      },
    },
  ]
}

function fixtureTui(options = {}) {
  const ctx = ctxWithCredentials(options.services)
  const agent = {
    id: 'main-session',
    options: {},
    status: 'idle',
    session: { id: 'main-session', events: [] },
    cancel() {},
  }
  const tui = new SshTui(ctx, agent, {
    sessionId: 'main-session',
    color: false,
    headlessDisplay: true,
  })
  tui.displayHost = { attached: true, pendingBytes: () => 0, sendStdout() {}, sendGoodbye() {}, close: async () => {} }
  tui.write = () => {}
  return { tui, agent }
}

const deliver = (tui, agent, events) => {
  for (const event of events) tui.handleSessionEvent(agent.session, event)
}

const rowFingerprint = tui => JSON.stringify(tui.rows.map(row => ({
  kind: row.kind,
  text: row.text,
  summary: row.summary,
  expanded: row.expanded === true,
})))

const occurrences = (text, needle) => text.split(needle).length - 1

function assertCollapsedCard(tui, body = FIXTURE_REMINDER_BODY) {
  const promptRows = tui.rows.filter(row => row.kind === 'prompt')
  assert.equal(promptRows.length, 1, 'one collapsed system-reminder card')
  const card = promptRows[0]
  assert.equal(card.expanded, false, 'the card starts collapsed')
  assert.equal(card.text, FIXTURE_REMINDER_TEXT, 'the card keeps the received text verbatim')
  assert.equal(card.representation?.source, 'prompt-injection')
  assert.equal(
    tui.rows.some(row => row.kind === 'system' && String(row.text ?? '').includes(body)),
    false,
    'no raw system row carries the reminder body',
  )
  for (const row of tui.rows.filter(row => row !== card)) {
    assert.equal(
      JSON.stringify(row).includes(body),
      false,
      `${row.kind} row outside the card must not repeat the reminder body`,
    )
  }
  const collapsed = tui.captureFrame(110, 40).join('\n')
  assert.ok(collapsed.includes('提示词注入'), 'the collapsed card header is visible')
  assert.equal(collapsed.includes(body), false, 'the body stays inside the collapsed card')
  assert.equal(collapsed.includes('<system-reminder>'), false, 'the wrapper does not leak into the main flow')
  assert.ok(collapsed.includes(`❯ ${FIXTURE_USER}`), 'the ordinary user message still renders')
  assert.ok(collapsed.includes(FIXTURE_REPLY), 'the ordinary model message still renders')
  assert.ok(collapsed.includes('printf fixture'), 'the ordinary tool message still renders')
  return card
}

test('snapshot reminders classify by producer kind or framing; plain snapshots stay context', () => {
  assert.equal(isSystemReminderMessage('user', '<system-reminder>typed</system-reminder>'), false)
  for (const kind of ['runtime-context', 'latest-reminder', 'todo-reminder']) {
    assert.equal(isSystemReminderMessage(kind, `placeholder ${kind}`), true, kind)
  }
  assert.equal(isSystemReminderMessage('time-context', '<system-reminder>\nplaceholder\n</system-reminder>'), true)
  assert.equal(isSystemReminderMessage('time-context', 'Time sampled while preparing turn 1, step 1'), false)
  assert.equal(isSystemReminderMessage('plugin', '<system-reminder>\nlegacy\n</system-reminder>'), true)
  assert.equal(isSystemReminderMessage('tmux-context', 'session fixture, window 0'), false)
})

test('a live turn keeps every snapshot system reminder in a default-collapsed card', () => {
  for (const kind of ['runtime-context', 'time-context', 'latest-reminder', 'todo-reminder']) {
    const { tui, agent } = fixtureTui()
    const body = `FIXTURE-${kind.toUpperCase()}-BODY`
    tui.handleSessionEvent(agent.session, reminderEvent(kind, body, 1))
    const card = tui.rows.find(row => row.kind === 'prompt')
    assert.notEqual(card, undefined, `${kind}: reminder lands in the prompt card`)
    assert.equal(card.expanded, false, `${kind}: collapsed by default`)
    assert.ok(card.text.includes(body), `${kind}: card holds the body`)
    assert.equal(
      tui.rows.some(row => row.kind === 'system' && String(row.text ?? '').includes(body)),
      false,
      `${kind}: no expanded system row`,
    )
    assert.equal(tui.captureFrame(110, 30).join('\n').includes(body), false, `${kind}: body stays off the main flow`)
  }

  const { tui, agent } = fixtureTui()
  const plain = 'FIXTURE_TMUX_CONTEXT_PLACEHOLDER'
  tui.handleSessionEvent(agent.session, {
    type: 'user/message',
    seq: 1,
    time: 1,
    data: {
      id: 'fixture-tmux',
      role: 'user',
      content: [{ type: 'text', text: plain }],
      source: { kind: 'tmux-context', form: 'snapshot', sections: [{ name: 'tmux-context', text: plain }] },
    },
  })
  assert.equal(tui.rows.some(row => row.kind === 'prompt'), false, 'a non-reminder snapshot is not a prompt card')
  assert.equal(tui.rows.some(row => row.kind === 'system' && row.text === plain), true)
})

test('live turn, expand/collapse, and ordinary rows with placeholder fixture', () => {
  const { tui, agent } = fixtureTui()
  deliver(tui, agent, fixtureEvents())

  const card = assertCollapsedCard(tui)
  const initialRows = rowFingerprint(tui)

  tui.toggleCard(card)
  assert.equal(card.expanded, true, 'the reader-expanded card opens')
  const expanded = tui.captureFrame(110, 40).join('\n')
  assert.equal(occurrences(expanded, FIXTURE_REMINDER_BODY), 1, 'expanded card shows the body exactly once')
  assert.equal(occurrences(expanded, '<system-reminder>'), 1, 'the wrapper appears inside the expanded card only')

  tui.toggleCard(card)
  assert.equal(card.expanded, false, 'collapsing restores the default')
  const collapsedAgain = tui.captureFrame(110, 40).join('\n')
  assert.equal(collapsedAgain.includes(FIXTURE_REMINDER_BODY), false, 'body is hidden again')
  assert.equal(
    tui.rows.filter(row => JSON.stringify(row).includes(FIXTURE_REMINDER_BODY)).length,
    1,
    'no duplicate card or row was created',
  )
  assert.equal(rowFingerprint(tui), initialRows, 'the transcript rows survive expand/collapse unchanged')
})

test('history readback renders the same collapsed card and no expanded reminder body', async () => {
  const events = fixtureEvents()
  const { tui: live, agent } = fixtureTui()
  deliver(live, agent, events)
  const liveFingerprint = rowFingerprint(live)

  const { tui: replay } = fixtureTui()
  const replayAgent = {
    id: 'main-session',
    options: {},
    status: 'idle',
    session: { id: 'main-session', seq: events.length, eventAt: seq => events[seq] },
    cancel() {},
  }
  const restored = new SshTui(ctxWithCredentials(), replayAgent, {
    sessionId: 'main-session',
    color: false,
    headlessDisplay: true,
  })
  restored.displayHost = { attached: true, pendingBytes: () => 0, sendStdout() {}, sendGoodbye() {}, close: async () => {} }
  restored.write = () => {}
  await restored.replayHistory()

  assert.equal(rowFingerprint(restored), liveFingerprint, 'replayed rows match the live turn')
  assertCollapsedCard(restored)
})

// ── SSH reconnect / display handover ───────────────────────────────────────

const delay = ms => new Promise(resolve => setTimeout(resolve, ms))

async function waitUntil(check, what, timeoutMs = 5_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await check()) return
    await delay(10)
  }
  assert.fail(`timed out waiting for ${what}`)
}

const CSI = /\x1b\[[0-9;?]*[a-zA-Z]/gu
const OSC = /\x1b\][^\x07]*\x07/gu
const plain = text => text.replace(CSI, '').replace(OSC, '')

function sshTerminal() {
  const stdin = new PassThrough()
  stdin.isTTY = true
  stdin.setRawMode = () => stdin
  const stdout = {
    isTTY: true,
    columns: 100,
    rows: 30,
    writes: '',
    write(chunk) {
      const text = String(chunk)
      stdout.writes += text
      if (text.includes(CURSOR_POSITION_REQUEST)) setTimeout(() => stdin.write('\x1b[5;1R'), 20)
      return true
    },
    on() {},
    off() {},
    removeListener() {},
  }
  return { stdin, stdout }
}

function openWindow(sock) {
  const terminal = sshTerminal()
  let settle
  const ended = new Promise(resolve => { settle = resolve })
  const relay = runDisplayRelay(sock, {
    stdin: terminal.stdin,
    stdout: terminal.stdout,
    signals: new EventEmitter(),
    ssh: true,
  }).then(result => {
    settle(result)
    return result
  })
  return { terminal, relay, ended }
}

async function attachWindow(sock, expectText) {
  const window = openWindow(sock)
  await waitUntil(
    () => plain(window.terminal.stdout.writes).includes(expectText),
    `a painted frame containing ${JSON.stringify(expectText)}`,
    10_000,
  )
  return window
}

test('SSH reconnect repaints the same collapsed card without expanding or duplicating its body', { timeout: 60_000 }, async t => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-reminder-card-'))
  const previousHome = process.env.DSH_HOME
  const previousKey = process.env.DEEPSEEK_API_KEY
  const previousUpdateCheck = process.env.DSH_TUI_NO_UPDATE_CHECK
  process.env.DSH_HOME = home
  process.env.DEEPSEEK_API_KEY = ''
  process.env.DSH_TUI_NO_UPDATE_CHECK = '1'
  t.after(async () => {
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    if (previousKey === undefined) delete process.env.DEEPSEEK_API_KEY
    else process.env.DEEPSEEK_API_KEY = previousKey
    if (previousUpdateCheck === undefined) delete process.env.DSH_TUI_NO_UPDATE_CHECK
    else process.env.DSH_TUI_NO_UPDATE_CHECK = previousUpdateCheck
    await rm(home, { recursive: true, force: true })
  })

  const sessionId = 'main-session-reminder-card'
  const agent = { id: sessionId, options: {}, status: 'idle', session: { id: sessionId, events: [] }, cancel() {} }
  const tui = new SshTui(ctxWithCredentials(), agent, {
    sessionId,
    color: false,
    headlessDisplay: true,
  })
  const sock = sessionSockPath(sessionId, home)
  if (!isPipePath(sock)) await mkdir(dirname(sock), { recursive: true, mode: 0o700 })
  tui.start()
  await waitUntil(() => displaySockExists(sock), 'the display channel to listen')

  const windows = []
  t.after(async () => {
    for (const window of windows) window.terminal.stdin.end()
    await Promise.all(windows.map(window => window.ended))
    await tui.dispose()
  })

  const first = await attachWindow(sock, 'DeepSeek Harness')
  windows.push(first)
  deliver(tui, agent, fixtureEvents())
  await waitUntil(
    () => plain(first.terminal.stdout.writes).includes('提示词注入')
      && plain(first.terminal.stdout.writes).includes(FIXTURE_REPLY),
    'the live window to paint the reminder card and reply',
    10_000,
  )
  const firstText = plain(first.terminal.stdout.writes)
  assert.equal(firstText.includes(FIXTURE_REMINDER_BODY), false, 'first SSH window hides the reminder body')
  assert.ok(firstText.includes(FIXTURE_USER), 'first SSH window shows the user message')
  assert.ok(firstText.includes('printf fixture'), 'first SSH window shows the tool message')

  const rowsBefore = rowFingerprint(tui)
  const second = await attachWindow(sock, '提示词注入')
  windows.push(second)
  const replaced = await first.ended
  assert.equal(replaced.reason, 'replaced', 'the reconnect replaced the first window')

  await waitUntil(
    () => plain(second.terminal.stdout.writes).includes(FIXTURE_REPLY),
    'the reconnected window to repaint the transcript',
    10_000,
  )
  const secondText = plain(second.terminal.stdout.writes)
  assert.equal(secondText.includes(FIXTURE_REMINDER_BODY), false, 'reconnected SSH window hides the reminder body')
  assert.ok(secondText.includes(FIXTURE_USER), 'reconnected window repaints the user message')
  assert.ok(secondText.includes('printf fixture'), 'reconnected window repaints the tool message')
  assert.equal(rowFingerprint(tui), rowsBefore, 'the handover rewrote or duplicated no transcript row')

  const card = tui.rows.find(row => row.kind === 'prompt')
  assert.equal(card?.expanded, false, 'the reattached card is still collapsed')
  await tick(20)
})
