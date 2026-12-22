/**
 * F3 contract tests for the `/status` detail section.
 *
 * The status screen reuses the F1 snapshot/model — no transcript rescan and no
 * second status judgement — and adds the verified task/turn state, start time,
 * duration, last activity, pending questions and active subagents. Missing or
 * old-Host data is reported as unknown, never as a fake zero or percentage.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { DisplayHost, isPipePath, sessionSockPath } from '../lib/display-sock.js'
import { acquireSessionLock, releaseSessionLock } from '../lib/session-lock.js'
import { setLocale } from '../lib/i18n/index.js'
import {
  buildHostStatusPayload,
  formatHostStatusLines,
  historySessionStatus,
  probeSessionStatus,
  snapshotFromHostPayload,
} from '../lib/host-status.js'
import { SshTui } from '../lib/tui.js'
import { screenText, waitForScreen } from './wait.mjs'

const START = 1_700_000_000_000
const END = 1_700_000_012_000
const NOW = 1_700_000_030_000
const ACTIVITY = 1_700_000_005_000

function linesFor(snapshot, now = NOW) {
  return formatHostStatusLines(snapshot, { now }).join('\n')
}

function findLine(lines, prefix) {
  return lines.find(line => line.startsWith(prefix))
}

function fixture(status = 'idle') {
  const ctx = {
    get: name => {
      if (name === 'sessionProjections') return { stateOf: () => ({ questions: { active: [], settled: [] } }) }
      if (name === 'commands') return { list: () => [] }
      if (name === 'appExit') return () => {}
      return undefined
    },
    on() { return () => {} },
  }
  const agent = {
    id: 'main-session-status',
    options: {},
    status,
    session: { id: 'main-session-status', events: [] },
    cancel() {},
  }
  const tui = new SshTui(ctx, agent, { sessionId: 'main-session-status', color: false, headlessDisplay: true })
  tui.displayHost = { attached: true, pendingBytes: () => 0, sendStdout() {}, sendGoodbye() {}, close: async () => {} }
  tui.write = () => {}
  return { tui, agent }
}

test('status detail model reports task/turn/time/pending/subagents and honest unknown', () => {
  setLocale('zh')
  const running = snapshotFromHostPayload(buildHostStatusPayload({
    sessionId: 'sess',
    pid: 10,
    displayAttached: true,
    agentStatus: 'running',
    waitingUser: false,
    pendingQuestions: 0,
    subagents: 1,
    turn: { number: 3, startedAt: START },
    lastActivityAt: ACTIVITY,
    now: NOW,
  }))
  const runningText = linesFor(running, NOW)
  assert.match(runningText, /状态判定：实时 Host/u)
  assert.match(runningText, /任务：运行中/u)
  assert.match(runningText, /回合：运行中 · #3/u)
  assert.match(runningText, /回合开始：\d{2}-\d{2} \d{2}:\d{2}:\d{2}/u)
  assert.match(runningText, /回合耗时：30s/u)
  assert.match(runningText, /最近活动：\d{2}-\d{2} \d{2}:\d{2}:\d{2}/u)
  assert.match(runningText, /待答问题：0/u)
  assert.match(runningText, /活动子代理：1/u)
  assert.match(runningText, /状态来源：Host 实时应答 · 身份：已验证 · 健康：可达 · 协议：status-v1/u)
  assert.equal(runningText.includes('%'), false, 'the new status detail never invents a progress percentage')

  const waiting = snapshotFromHostPayload(buildHostStatusPayload({
    sessionId: 'sess', pid: 10, displayAttached: false, agentStatus: 'running',
    waitingUser: true, pendingQuestions: 2, subagents: 0,
    turn: { number: 3, startedAt: START }, lastActivityAt: ACTIVITY, now: NOW,
  }))
  const waitingText = linesFor(waiting, NOW)
  assert.match(waitingText, /任务：等待用户/u)
  assert.match(waitingText, /回合：等待用户 · #3/u)
  assert.match(waitingText, /待答问题：2/u)

  const failed = snapshotFromHostPayload(buildHostStatusPayload({
    sessionId: 'sess', pid: 10, displayAttached: true, agentStatus: 'idle',
    waitingUser: false, pendingQuestions: 0, subagents: 0,
    turn: { number: 4, startedAt: START, endedAt: END, outcome: 'error' },
    lastActivityAt: END, now: NOW,
  }))
  const failedText = linesFor(failed, NOW)
  assert.match(failedText, /任务：失败/u)
  assert.match(failedText, /回合：失败 · #4/u)
  assert.match(failedText, /回合耗时：12s/u)

  const ended = snapshotFromHostPayload(buildHostStatusPayload({
    sessionId: 'sess', pid: 10, displayAttached: true, agentStatus: 'idle',
    waitingUser: false, pendingQuestions: 0, subagents: 0,
    turn: { number: 5, startedAt: START, endedAt: END, outcome: 'aborted' },
    lastActivityAt: END, now: NOW,
  }))
  assert.match(linesFor(ended, NOW), /任务：已结束/u)

  // Old Host / missing capability: every new runtime field is explicitly
  // unknown — no stale lock value is promoted, and no zero is invented.
  const legacy = {
    sessionId: 'sess',
    classification: 'live',
    badge: 'unknown',
    source: 'legacy-lock',
    trust: {
      identity: 'verified', health: 'reachable', protocol: 'legacy',
      observedAt: NOW, evidenceAt: START,
    },
    observedAt: NOW,
    display: 'detached',
    task: 'unknown',
    turn: { state: 'unknown' },
    legacyLock: { state: 'paused', agentStatus: 'running' },
    reason: 'status-capability-missing',
  }
  const legacyText = linesFor(legacy, NOW)
  assert.match(legacyText, /任务：未知/u)
  assert.match(legacyText, /回合：未知/u)
  assert.match(legacyText, /回合开始：未知/u)
  assert.match(legacyText, /回合耗时：未知/u)
  assert.match(legacyText, /最近活动：未知/u)
  assert.match(legacyText, /待答问题：未知/u)
  assert.match(legacyText, /活动子代理：未知/u)
  assert.match(legacyText, /状态来源：旧 Host（仅锁回退） · 身份：已验证 · 健康：可达 · 协议：legacy/u)
  assert.match(legacyText, /证据时间：/u)
  assert.equal(legacyText.includes('待答问题：0'), false)
  assert.equal(legacyText.includes('活动子代理：0'), false)

  const history = historySessionStatus('sess', { observedAt: NOW, reason: 'host-gone' })
  const historyText = linesFor(history, NOW)
  assert.match(historyText, /状态判定：仅历史/u)
  assert.match(historyText, /任务：未知/u)
  assert.match(historyText, /回合：未知/u)
  assert.match(historyText, /待答问题：未知/u)
  assert.match(historyText, /活动子代理：未知/u)
  assert.match(historyText, /状态来源：仅历史/u)

  const pending = {
    ...legacy,
    classification: 'pending',
    badge: 'pending',
    source: 'legacy-lock',
    trust: { identity: 'unverified', health: 'unknown', protocol: 'none', observedAt: NOW },
    display: 'unknown',
    task: 'unknown',
    turn: { state: 'unknown' },
    reason: 'identity-and-health-unverified',
  }
  const pendingText = linesFor(pending, NOW)
  assert.match(pendingText, /状态判定：待确认/u)
  assert.match(pendingText, /待答问题：未知/u)

  setLocale('en')
  const enText = linesFor(running, NOW)
  assert.match(enText, /status class: live Host/u)
  assert.match(enText, /task: running/u)
  assert.match(enText, /turn: running · #3/u)
  assert.match(enText, /turn started: /u)
  assert.match(enText, /turn duration: 30s/u)
  assert.match(enText, /last activity: /u)
  assert.match(enText, /pending questions: 0/u)
  assert.match(enText, /active subagents: 1/u)
  assert.match(enText, /status source: live Host reply · identity: verified · health: reachable · protocol: status-v1/u)
  setLocale('zh')
})

test('/status keeps its existing lines and adds the F1 detail section in every state', async () => {
  setLocale('zh')
  const { tui, agent } = fixture('running')
  tui.handleSessionEvent({ id: agent.id }, {
    type: 'turn/start', seq: 1, time: START, data: { turn: 2 },
  })
  tui.activeSubagents.set('sub-1', { id: 'sub-1', provider: 'p', startedAt: START })
  tui.runCommand('/status')
  await waitForScreen(tui, '会话')
  const running = screenText(tui)
  for (const old of ['session: main-session-status', 'status: running', 'subagents: 1', 'questions: none']) {
    assert.ok(running.includes(old), `existing /status line kept: ${old}`)
  }
  for (const expected of [
    '任务：运行中', '回合：运行中 · #2', '回合开始：', '回合耗时：',
    '最近活动：', '待答问题：0', '活动子代理：1',
    '状态来源：Host 实时应答', '身份：已验证', '健康：可达', '协议：status-v1', '观测时间：',
  ]) {
    assert.ok(running.includes(expected), `new status detail line: ${expected}`)
  }
  assert.equal(tui.screen?.report, 'status')
  tui.handleEscape()

  // Waiting user state.
  tui.queuedQuestions = 2
  tui.runCommand('/status')
  await waitForScreen(tui, '会话')
  const waiting = screenText(tui)
  assert.ok(waiting.includes('任务：等待用户'), waiting)
  assert.ok(waiting.includes('回合：等待用户'), waiting)
  assert.ok(waiting.includes('待答问题：2'), waiting)
  tui.queuedQuestions = 0
  tui.handleEscape()

  // Ended (aborted) turn with a measured duration.
  agent.status = 'idle'
  tui.handleSessionEvent({ id: agent.id }, {
    type: 'turn/end', seq: 2, time: START + 5_000,
    data: { turn: 2, reason: { kind: 'aborted' } },
  })
  tui.runCommand('/status')
  await waitForScreen(tui, '会话')
  const ended = screenText(tui)
  assert.ok(ended.includes('任务：已结束'), ended)
  assert.ok(ended.includes('回合：已结束 · #2'), ended)
  assert.ok(ended.includes('回合耗时：5s'), ended)
  tui.handleEscape()

  // Fresh idle session: known idle task/turn, unknown start/duration (no turn).
  const fresh = fixture('idle')
  fresh.tui.runCommand('/status')
  await waitForScreen(fresh.tui, '会话')
  const idle = screenText(fresh.tui)
  assert.ok(idle.includes('任务：空闲'), idle)
  assert.ok(idle.includes('回合：空闲'), idle)
  assert.ok(idle.includes('回合开始：未知'), idle)
  assert.ok(idle.includes('回合耗时：未知'), idle)
  assert.ok(idle.includes('待答问题：0'), idle)
  assert.ok(idle.includes('活动子代理：0'), idle)

  // Narrow terminal: the report wraps without exceeding the columns.
  const painted = fresh.tui.captureFrame(44, 20)
  for (const [index, line] of painted.entries()) {
    assert.ok([...line.replace(/\x1b\[[0-9;?]*[a-zA-Z]/gu, '')].length <= 44, `row ${index + 1} fits 44 cols`)
  }
  fresh.tui.handleEscape()

  // Existing /diag and /doctor screens still open and behave after /status.
  tui.runCommand('/diag')
  await waitForScreen(tui, '诊断')
  assert.equal(tui.screen?.report, 'diag')
  tui.handleEscape()
  tui.runCommand('/doctor')
  await waitForScreen(tui, '体检')
  assert.equal(tui.screen?.report, 'doctor')
  tui.handleEscape()
})

test('/status follows a locale switch to English without losing unknown handling', async () => {
  setLocale('en')
  try {
    const { tui } = fixture('idle')
    tui.runCommand('/status')
    await waitForScreen(tui, 'session status')
    const report = screenText(tui)
    assert.ok(report.includes('task: idle'), report)
    assert.ok(report.includes('turn: idle'), report)
    assert.ok(report.includes('turn started: unknown'), report)
    assert.ok(report.includes('turn duration: unknown'), report)
    assert.ok(report.includes('pending questions: 0'), report)
    assert.ok(report.includes('active subagents: 0'), report)
    assert.ok(report.includes('status source: live Host reply'), report)
    tui.handleEscape()
  } finally {
    setLocale('zh')
  }
})

test('an old Host probed through F1 renders all new /status fields as unknown', async t => {
  setLocale('zh')
  const home = await mkdtemp(join(tmpdir(), 'dsh-status-old-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const id = 'main-session-status-old'
  const sock = sessionSockPath(id, home)
  if (!isPipePath(sock)) await mkdir(dirname(sock), { recursive: true, mode: 0o700 })
  const host = new DisplayHost(sock, {
    onStdin: () => {}, onResize: () => {}, onDetach: () => {}, onAttach: () => {},
  })
  await host.listen()
  t.after(() => host.close())
  const lock = await acquireSessionLock(id, {
    dshHome: home, pid: process.pid, sock, state: 'paused', agentStatus: 'running',
  })
  t.after(() => releaseSessionLock(lock.path, process.pid))
  const snapshot = await probeSessionStatus(id, { dshHome: home, timeoutMs: 150 })
  assert.equal(snapshot.classification, 'live')
  assert.equal(snapshot.trust.protocol, 'legacy')
  const text = linesFor(snapshot, NOW)
  assert.match(text, /任务：未知/u)
  assert.match(text, /回合：未知/u)
  assert.match(text, /回合开始：未知/u)
  assert.match(text, /回合耗时：未知/u)
  assert.match(text, /最近活动：未知/u)
  assert.match(text, /待答问题：未知/u)
  assert.match(text, /活动子代理：未知/u)
  assert.match(text, /状态来源：旧 Host（仅锁回退）/u)
  assert.equal(text.includes('%'), false)
})
