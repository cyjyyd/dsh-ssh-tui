/**
 * F4 contract tests for the extended `/notify` lifecycle events.
 *
 * The three new events (turn completed / failed / waiting for user) are explicit
 * opt-in additions on top of the existing question-wait notification. They share
 * the F1 Host lifecycle vocabulary and are background-only: a turn that succeeds,
 * fails or starts waiting while nobody is attached is announced once per
 * turn/state, minimal and redacted, non-blocking, and never re-announced by a
 * status poll, duplicate event or reattach. Legacy question notifications and old
 * settings keep their meaning.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { UI_LOCALE_SCHEMA, setLocale } from '../lib/i18n/index.js'
import { Config } from '../lib/index.js'
import {
  NOTIFY_EVENT_NAMES,
  LifecycleNotificationTracker,
  enabledNotifyEventNames,
  lifecycleNotifyEnv,
  lifecycleNotifyMessage,
  parseNotifyEventSettings,
  parseNotifyEventsCommand,
  safeNotifyOutcome,
} from '../lib/lifecycle-notify.js'
import { buildHostStatusPayload } from '../lib/host-status.js'
import { runLifecycleNotify, runNotify } from '../lib/question-wait.js'
import { SshTui } from '../lib/tui.js'
import { errorText, feedbackText, waitFor, waitForFeedback } from './wait.mjs'

const START = 1_700_000_000_000
const NOW = 1_700_000_020_000

const ALL_EVENTS = { completed: true, failed: true, waiting: true }
const ALL_SETTINGS = { notifyTurnCompleted: true, notifyTurnFailed: true, notifyWaitingUser: true }
const NO_EVENTS = { completed: false, failed: false, waiting: false }

function payload(overrides = {}) {
  return buildHostStatusPayload({
    sessionId: 'notify-session',
    pid: 4242,
    displayAttached: false,
    agentStatus: 'idle',
    waitingUser: false,
    pendingQuestions: 0,
    subagents: 0,
    turn: { number: 1, startedAt: START, endedAt: NOW, outcome: 'completed' },
    lastActivityAt: NOW,
    now: NOW,
    ...overrides,
  })
}

function outcomePayload(number, outcome, overrides = {}) {
  return payload({
    agentStatus: outcome === 'error' ? 'idle' : 'idle',
    turn: { number, startedAt: START, endedAt: NOW, outcome },
    ...overrides,
  })
}

function waitingPayload(number, overrides = {}) {
  return payload({
    agentStatus: 'running',
    waitingUser: true,
    pendingQuestions: 1,
    turn: { number, startedAt: START },
    ...overrides,
  })
}

function fakeChild(exitCode = 0) {
  const child = new EventEmitter()
  child.stdin = new EventEmitter()
  child.stdin.end = (data) => { child.stdin.__written = String(data ?? ''); return child.stdin }
  child.killed = false
  child.kill = () => { child.killed = true }
  child.finish = code => child.emit('exit', code)
  return child
}

async function withEnv(names, fn) {
  const saved = {}
  for (const name of names) saved[name] = process.env[name]
  try {
    return await fn()
  } finally {
    for (const name of names) {
      if (saved[name] === undefined) delete process.env[name]
      else process.env[name] = saved[name]
    }
  }
}

function makeSettings(initial = {}) {
  let data = { ...initial }
  const writes = []
  const service = {
    get(ns) {
      return ns === 'ssh-tui' ? { ...data } : undefined
    },
    async replace(ns, value) {
      if (ns !== 'ssh-tui') throw new Error(`unexpected namespace ${ns}`)
      data = { ...value }
      writes.push({ ...value })
    },
  }
  return { service, writes, read: () => data }
}

function makeTui(options = {}) {
  const box = makeSettings(options.settings ?? {})
  const handlers = new Map()
  const ctx = {
    get(name) {
      if (name === 'settings') return box.service
      if (name === 'commands') return { list: () => [] }
      if (name === 'sessionProjections') {
        return { stateOf: () => ({ questions: { active: [], settled: [] } }) }
      }
      if (name === 'appExit') return () => {}
      return undefined
    },
    on(name, handler) {
      handlers.set(name, handler)
      return () => {
        if (handlers.get(name) === handler) handlers.delete(name)
      }
    },
  }
  const agent = {
    id: options.sessionId ?? 'notify-session',
    options: {},
    status: options.status ?? 'running',
    session: { id: options.sessionId ?? 'notify-session', events: [] },
    cancel() { agent.status = 'idle' },
    followup() {},
    steer() {},
  }
  const tui = new SshTui(ctx, agent, {
    sessionId: agent.id,
    color: false,
    headlessDisplay: true,
  })
  tui.write = () => {}
  if (options.attached === true) {
    tui.displayHost = {
      attached: true,
      pendingBytes: () => 0,
      sendStdout() {},
      sendGoodbye() {},
      close: async () => {},
    }
    tui.displayDetached = false
  }
  return { tui, agent, box, ctx, handlers }
}

let turnSeq = 0
function turnCompleted(tui, agent, number) {
  turnSeq += 1
  agent.status = 'running'
  tui.handleSessionEvent(agent.session, {
    type: 'turn/start', seq: turnSeq, time: START, data: { turn: number },
  })
  tui.handleSessionEvent(agent.session, {
    type: 'turn/end', seq: ++turnSeq, time: NOW, data: { turn: number, reason: { kind: 'completed' } },
  })
  agent.status = 'idle'
  tui.handleStatus({ agent, status: 'idle' })
}

function turnFailed(tui, agent, number, message = 'provider error /private/path token') {
  turnSeq += 1
  agent.status = 'running'
  tui.handleSessionEvent(agent.session, {
    type: 'turn/start', seq: turnSeq, time: START, data: { turn: number },
  })
  tui.handleSessionEvent(agent.session, {
    type: 'turn/end',
    seq: ++turnSeq,
    time: NOW,
    data: { turn: number, reason: { kind: 'error', error: { message } } },
  })
  agent.status = 'idle'
  tui.handleStatus({ agent, status: 'idle' })
}

test('new lifecycle events are explicit opt-in and old/missing settings stay off', () => {
  setLocale('zh')
  assert.deepEqual(parseNotifyEventSettings(undefined), NO_EVENTS)
  assert.deepEqual(parseNotifyEventSettings({}), NO_EVENTS)
  assert.deepEqual(parseNotifyEventSettings({
    notify: 'mail old@example.com', notifySmtpUser: 'u', notifySmtpPassword: 'p',
  }), NO_EVENTS, 'old question-notify config never enables the new events')
  assert.deepEqual(parseNotifyEventSettings({
    notifyTurnCompleted: true, notifyTurnFailed: true, notifyWaitingUser: true,
  }), ALL_EVENTS)
  assert.deepEqual(parseNotifyEventSettings({
    notifyTurnCompleted: 'true', notifyTurnFailed: 1, notifyWaitingUser: 'yes',
  }), NO_EVENTS, 'only the boolean true opts in')
  assert.deepEqual(parseNotifyEventSettings({
    notifyTurnCompleted: true, notifyTurnFailed: false,
  }), { completed: true, failed: false, waiting: false })

  assert.deepEqual(NOTIFY_EVENT_NAMES, ['completed', 'failed', 'waiting'])
  assert.deepEqual(enabledNotifyEventNames(ALL_EVENTS), ['completed', 'failed', 'waiting'])
  assert.deepEqual(enabledNotifyEventNames(NO_EVENTS), [])

  assert.deepEqual(parseNotifyEventsCommand(''), { kind: 'show' })
  assert.deepEqual(parseNotifyEventsCommand('off'), { kind: 'off' })
  assert.deepEqual(parseNotifyEventsCommand('completed failed waiting'), { kind: 'set', settings: ALL_EVENTS })
  assert.deepEqual(parseNotifyEventsCommand('completed,waiting'), {
    kind: 'set', settings: { completed: true, failed: false, waiting: true },
  })
  assert.deepEqual(parseNotifyEventsCommand('error waiting-user'), {
    kind: 'set', settings: { completed: false, failed: true, waiting: true },
  })
  assert.equal(parseNotifyEventsCommand('bogus'), undefined)
  assert.equal(parseNotifyEventsCommand('off completed'), undefined, 'off cannot be mixed with names')

  // The settings schemas must declare every notify field so old settings.yaml
  // sections import and /notify writes work on the forms line; missing event
  // fields remain absent (off), not rewritten to true or a forced default.
  for (const key of [
    'notify', 'notifySmtpUser', 'notifySmtpPassword',
    'notifyTurnCompleted', 'notifyTurnFailed', 'notifyWaitingUser',
  ]) {
    assert.ok(key in Config.dict, `Config schema declares ${key}`)
    assert.ok(key in UI_LOCALE_SCHEMA.dict, `UI_LOCALE_SCHEMA declares ${key}`)
  }
    const plainConfig = value => Object.fromEntries(Object.entries(value).map(([key, entry]) => [
    key, entry !== null && typeof entry === 'object' && typeof entry.get === 'function' ? entry.get() : entry,
  ]))
  const old = plainConfig(Config({ notify: 'mail old@example.com', notifySmtpUser: 'u', notifySmtpPassword: 'p' }))
  assert.equal(old.notify, 'mail old@example.com')
  assert.equal(old.notifySmtpUser, 'u')
  assert.equal(old.notifySmtpPassword, 'p')
  assert.equal(old.notifyTurnCompleted, undefined, 'missing event field is not invented')
  assert.deepEqual(parseNotifyEventSettings(old), NO_EVENTS)
  const opted = plainConfig(Config({ notifyTurnCompleted: true, notifyTurnFailed: true, notifyWaitingUser: true }))
  assert.deepEqual(parseNotifyEventSettings(opted), ALL_EVENTS)
})

test('lifecycle notifications carry only minimal redacted state in zh and en', () => {
  setLocale('zh')
  const secrets = ['SECRET_PROMPT', 'SECRET_QUESTION', 'SECRET_ERROR', '/home/private/secret', 'sk-secret-key', 'tool-args']
  const context = {
    event: 'completed',
    sessionId: 'sess-redact',
    task: 'idle',
    turnState: 'ended',
    turnNumber: 7,
    outcome: 'completed',
    observedAt: NOW,
    startedAt: START,
    endedAt: NOW,
    pendingQuestions: 2,
    subagents: 1,
    resumeCommand: 'dsh --profile tui --resume sess-redact',
    smtpUser: 'mailer',
    smtpPassword: 's3cret-password',
  }
  const zhMessage = lifecycleNotifyMessage(context)
  const zhEnv = lifecycleNotifyEnv(context)
  assert.match(zhMessage, /sess-redact/)
  assert.match(zhMessage, /7/)
  assert.match(zhMessage, /已完成|完成/u)
  assert.match(zhMessage, /任务|task/u)
  assert.match(zhMessage, /2023-11-14T22:13:40\.000Z/u)
  assert.match(zhMessage, /dsh --profile tui --resume sess-redact/)
  assert.equal(zhEnv.DSH_TUI_NOTIFY_EVENT, 'completed')
  assert.equal(zhEnv.DSH_TUI_NOTIFY_SESSION, 'sess-redact')
  assert.equal(zhEnv.DSH_TUI_NOTIFY_TURN, '7')
  assert.equal(zhEnv.DSH_TUI_NOTIFY_TASK, 'idle')
  assert.equal(zhEnv.DSH_TUI_NOTIFY_TURN_STATE, 'ended')
  assert.equal(zhEnv.DSH_TUI_NOTIFY_OUTCOME, 'completed')
  assert.equal(zhEnv.DSH_TUI_NOTIFY_OBSERVED_AT, String(NOW))
  assert.equal(zhEnv.DSH_TUI_NOTIFY_TURN_STARTED_AT, String(START))
  assert.equal(zhEnv.DSH_TUI_NOTIFY_TURN_ENDED_AT, String(NOW))
  assert.equal(zhEnv.DSH_TUI_NOTIFY_PENDING_QUESTIONS, '2')
  assert.equal(zhEnv.DSH_TUI_NOTIFY_SUBAGENTS, '1')
  assert.equal(zhEnv.DSH_TUI_NOTIFY_RESUME, context.resumeCommand)
  assert.equal(zhEnv.DSH_TUI_NOTIFY_SMTP_USER, 'mailer')
  assert.equal(zhEnv.DSH_TUI_NOTIFY_SMTP_PASSWORD, 's3cret-password')
  assert.equal('DSH_TUI_NOTIFY_QUESTION' in zhEnv, false)
  assert.equal('DSH_TUI_NOTIFY_COUNT' in zhEnv, false)
  assert.equal(zhMessage.includes('s3cret-password'), false, 'credentials never enter the message body')
  assert.equal(zhEnv.DSH_TUI_NOTIFY_SUBJECT.includes('s3cret-password'), false)

  // The three event messages never accept prompt/question/error/tool/path text.
  for (const event of NOTIFY_EVENT_NAMES) {
    const text = lifecycleNotifyMessage({ ...context, event })
    const env = lifecycleNotifyEnv({ ...context, event })
    for (const secret of secrets) {
      assert.equal(text.includes(secret), false, `${event} message excludes ${secret}`)
      for (const value of Object.values(env)) {
        assert.equal(String(value).includes(secret), false, `${event} env excludes ${secret}`)
      }
    }
  }
  assert.equal(safeNotifyOutcome('completed'), 'completed')
  assert.equal(safeNotifyOutcome('error'), 'error')
  assert.equal(safeNotifyOutcome('SECRET /private token'), 'unknown', 'unrecognized outcomes are not echoed')

  const failed = lifecycleNotifyMessage({
    ...context, event: 'failed', task: 'failed', turnState: 'failed', outcome: 'error',
  })
  assert.match(failed, /失败|failed/u)
  assert.equal(failed.includes('provider error'), false)
  const waiting = lifecycleNotifyMessage({
    ...context, event: 'waiting', task: 'waiting-user', turnState: 'waiting-user', outcome: undefined,
  })
  assert.match(waiting, /等待|waiting/u)
  assert.match(waiting, /2/, 'pending question count is allowed')

  setLocale('en')
  const enMessage = lifecycleNotifyMessage({ ...context, event: 'failed', task: 'failed', turnState: 'failed', outcome: 'error' })
  const enWaiting = lifecycleNotifyMessage({ ...context, event: 'waiting', task: 'waiting-user', turnState: 'waiting-user' })
  assert.match(enMessage, /turn 7 failed/u)
  assert.match(enMessage, /task failed/u)
  assert.match(enWaiting, /waiting/u)
  assert.equal(lifecycleNotifyEnv({ ...context, event: 'completed' }).DSH_TUI_NOTIFY_SUBJECT.includes('completed'), true)
  setLocale('zh')
})

test('the lifecycle tracker notifies once per turn/state and absorbs stale, attached and replayed facts', () => {
  const tracker = new LifecycleNotificationTracker()
  const observe = (p, extra = {}) => tracker.observe(p, {
    background: true,
    settings: ALL_EVENTS,
    ...extra,
  })

  const first = observe(outcomePayload(1, 'completed'))
  assert.equal(first?.event, 'completed')
  assert.equal(observe(outcomePayload(1, 'completed')), undefined, 'duplicate polls/events are silent')
  assert.equal(observe(outcomePayload(1, 'completed', { displayAttached: true })), undefined)

  assert.equal(observe(outcomePayload(2, 'aborted')), undefined, 'aborted is neither completed nor failed')

  const failed = observe(outcomePayload(3, 'error'))
  assert.equal(failed?.event, 'failed')
  assert.equal(observe(outcomePayload(3, 'error')), undefined, 'failed is once per turn')

  const next = observe(outcomePayload(4, 'completed'))
  assert.equal(next?.event, 'completed', 'a new turn is a new fact')

  const wait1 = observe(waitingPayload(5))
  assert.equal(wait1?.event, 'waiting')
  assert.equal(observe(waitingPayload(5)), undefined, 'same waiting state/turn is once')
  assert.equal(observe(payload({
    agentStatus: 'running', waitingUser: false,
    turn: { number: 5, startedAt: START, outcome: 'running' },
  })), undefined)
  assert.equal(observe(waitingPayload(5)), undefined, 're-entering the same turn wait is still once')
  const wait2 = observe(waitingPayload(6))
  assert.equal(wait2?.event, 'waiting', 'a new turn waiting is a new fact')

  // A completed turn observed while attached is a past fact: detaching later
  // must not replay it as a fresh notification.
  assert.equal(observe(outcomePayload(7, 'completed'), { background: false }), undefined)
  assert.equal(observe(outcomePayload(7, 'completed')), undefined, 'stale attached completion is absorbed')

  // A currently waiting state first seen attached is still current after a drop.
  assert.equal(observe(waitingPayload(8), { background: false }), undefined)
  assert.equal(observe(waitingPayload(8), { background: true })?.event, 'waiting')
  assert.equal(observe(waitingPayload(8), { background: false }), undefined)
  assert.equal(observe(waitingPayload(8), { background: true }), undefined, 'reconnect/redrop does not resend')

  // Replayed history is absorbed without notifying; it stays absorbed when live.
  assert.equal(observe(outcomePayload(9, 'completed'), { replaying: true }), undefined)
  assert.equal(observe(outcomePayload(9, 'completed')), undefined)

  // A legacy question notification already told the user about this wait.
  assert.equal(observe(waitingPayload(10), { legacyWaitingNotified: true }), undefined)
  assert.equal(observe(waitingPayload(10)), undefined, 'lifecycle waiting does not duplicate legacy question')

  // Disabled events never send but still absorb terminal facts so enabling the
  // switch later cannot announce an old completion.
  assert.equal(tracker.observe(outcomePayload(11, 'completed'), {
    background: true, settings: NO_EVENTS,
  }), undefined)
  assert.equal(observe(outcomePayload(11, 'completed')), undefined)
})

test('the lifecycle notify backend reports failures/timeouts as outcomes without rejecting', async () => {
  const context = {
    event: 'completed',
    sessionId: 'sess-run',
    task: 'idle',
    turnState: 'ended',
    turnNumber: 3,
    outcome: 'completed',
    observedAt: NOW,
    startedAt: START,
    endedAt: NOW,
    pendingQuestions: 0,
    subagents: 0,
    resumeCommand: 'dsh --profile tui --resume sess-run',
  }
  const seen = []
  const okChild = fakeChild()
  const ok = await runLifecycleNotify('exit 0', context, {
    platform: 'linux',
    spawnFn: (command, args, options) => {
      seen.push({ command, args, options })
      queueMicrotask(() => okChild.finish(0))
      return okChild
    },
  })
  assert.equal(ok.ok, true)
  assert.equal(ok.reason, 'sent')
  assert.equal(seen.length, 1)
  assert.deepEqual(seen[0].args.slice(0, 2), ['-c', 'exit 0'])
  assert.equal(seen[0].options.env.DSH_TUI_NOTIFY_EVENT, 'completed')
  assert.equal(seen[0].options.env.DSH_TUI_NOTIFY_SESSION, 'sess-run')
  assert.equal(seen[0].options.env.DSH_TUI_NOTIFY_QUESTION, undefined)
  assert.match(String(okChild.stdin.__written ?? ''), /sess-run/u)

  const failedChild = fakeChild()
  const failed = await runLifecycleNotify('exit 7', context, {
    spawnFn: () => {
      queueMicrotask(() => failedChild.finish(7))
      return failedChild
    },
  })
  assert.equal(failed.ok, false)
  assert.equal(failed.reason, 'exit')
  assert.equal(failed.exitCode, 7)

  const timedChild = fakeChild()
  const timed = await runLifecycleNotify('sleep 10', context, {
    timeoutMs: 25,
    spawnFn: () => timedChild,
  })
  assert.equal(timed.ok, false)
  assert.equal(timed.reason, 'timeout')
  assert.equal(timedChild.killed, true)

  const thrown = await runLifecycleNotify('nowhere', context, {
    spawnFn: () => { throw new Error('spawn failed') },
  })
  assert.equal(thrown.ok, false)
  assert.equal(thrown.reason, 'spawn-error')

  // A fast command that exits 0 without reading stdin can close the pipe while
  // the message write is in flight (EPIPE); the exit status still decides success.
  const epipeChild = fakeChild()
  epipeChild.stdin = new EventEmitter()
  epipeChild.stdin.end = () => {
    queueMicrotask(() => {
      epipeChild.stdin.emit('error', Object.assign(new Error('EPIPE'), { code: 'EPIPE' }))
      epipeChild.finish(0)
    })
    return epipeChild.stdin
  }
  const epipe = await runLifecycleNotify('exit 0', context, {
    spawnFn: () => epipeChild,
  })
  assert.equal(epipe.ok, true, 'stdin EPIPE after a command exits 0 is not a failed send')
  assert.equal(epipe.reason, 'sent')

  // Known stale question payload fields are stripped from the inherited env,
  // while configured transport/SMTP fallback values stay available.
  await withEnv([
    'DSH_TUI_NOTIFY_QUESTION',
    'DSH_TUI_NOTIFY_COUNT',
    'DSH_TUI_NOTIFY_WAITED_MS',
    'DSH_TUI_NOTIFY_SMTP_USER',
    'DSH_TUI_NOTIFY_SMTP_PASSWORD',
    'DSH_TUI_NOTIFY_SMTP_HOST',
  ], async () => {
    process.env.DSH_TUI_NOTIFY_QUESTION = 'LEAKED_OLD_QUESTION'
    process.env.DSH_TUI_NOTIFY_COUNT = '99'
    process.env.DSH_TUI_NOTIFY_WAITED_MS = '123456'
    process.env.DSH_TUI_NOTIFY_SMTP_USER = 'env-mailer'
    process.env.DSH_TUI_NOTIFY_SMTP_PASSWORD = 'env-secret'
    process.env.DSH_TUI_NOTIFY_SMTP_HOST = 'smtp.example.test'
    const child = fakeChild()
    let captured
    await runLifecycleNotify('exit 0', context, {
      spawnFn: (_command, _args, options) => {
        captured = options
        queueMicrotask(() => child.finish(0))
        return child
      },
    })
    assert.equal(captured.env.DSH_TUI_NOTIFY_QUESTION, undefined)
    assert.equal(captured.env.DSH_TUI_NOTIFY_COUNT, undefined)
    assert.equal(captured.env.DSH_TUI_NOTIFY_WAITED_MS, undefined)
    assert.equal(captured.env.DSH_TUI_NOTIFY_SMTP_USER, 'env-mailer')
    assert.equal(captured.env.DSH_TUI_NOTIFY_SMTP_PASSWORD, 'env-secret')
    assert.equal(captured.env.DSH_TUI_NOTIFY_SMTP_HOST, 'smtp.example.test')
  })
})

test('legacy question notify keeps inherited transport env and explicit SMTP precedence with F4 off by default', async () => {
  // Old configs only carry the legacy target; F4 lifecycle events stay off by
  // default, and that must not change the legacy question environment contract.
  const legacy = Config({ notify: 'mail old@example.com' })
  assert.deepEqual(parseNotifyEventSettings(legacy), NO_EVENTS)

  await withEnv([
    'DSH_TUI_NOTIFY_SMTP_USER',
    'DSH_TUI_NOTIFY_SMTP_PASSWORD',
    'DSH_TUI_NOTIFY_SMTP_HOST',
    'DSH_TUI_NOTIFY_TRANSPORT_TOKEN',
    'DSH_TUI_NOTIFY_SESSION',
    'DSH_TUI_NOTIFY_COUNT',
    'DSH_TUI_NOTIFY_QUESTION',
    'DSH_TUI_NOTIFY_WAITED_MS',
    'DSH_TUI_NOTIFY_RESUME',
    'DSH_TUI_NOTIFY_SUBJECT',
  ], async () => {
    process.env.DSH_TUI_NOTIFY_SMTP_USER = 'env-smtp-user'
    process.env.DSH_TUI_NOTIFY_SMTP_PASSWORD = 'env-smtp-password'
    process.env.DSH_TUI_NOTIFY_SMTP_HOST = 'relay.example.test'
    process.env.DSH_TUI_NOTIFY_TRANSPORT_TOKEN = 'transport-token'
    process.env.DSH_TUI_NOTIFY_SESSION = 'stale-session'
    process.env.DSH_TUI_NOTIFY_COUNT = '99'
    process.env.DSH_TUI_NOTIFY_QUESTION = 'stale question'
    process.env.DSH_TUI_NOTIFY_WAITED_MS = '999999'
    process.env.DSH_TUI_NOTIFY_RESUME = 'stale resume'
    process.env.DSH_TUI_NOTIFY_SUBJECT = 'stale subject'

    const seen = []
    const facts = {
      sessionId: 'legacy-session',
      count: 2,
      question: 'fresh question',
      waitedMs: 5000,
      resumeCommand: 'dsh --profile tui --resume legacy-session',
    }
    const child = fakeChild()
    const spawnArgs = []
    const outcome = await runNotify('mail -s x a@b', facts, {
      platform: 'linux',
      spawnFn: (command, args, options) => {
        seen.push({ command, args, options })
        spawnArgs.push(args)
        queueMicrotask(() => child.finish(0))
        return child
      },
    })
    assert.equal(outcome.ok, true)
    assert.equal(seen.length, 1)
    const env = seen[0].options.env
    assert.equal(env.DSH_TUI_NOTIFY_SMTP_USER, 'env-smtp-user', 'legacy question inherits configured SMTP user')
    assert.equal(env.DSH_TUI_NOTIFY_SMTP_PASSWORD, 'env-smtp-password', 'legacy question inherits configured SMTP password')
    assert.equal(env.DSH_TUI_NOTIFY_SMTP_HOST, 'relay.example.test', 'other same-prefix transport settings stay inherited')
    assert.equal(env.DSH_TUI_NOTIFY_TRANSPORT_TOKEN, 'transport-token', 'custom same-prefix transport tokens stay inherited')
    assert.equal(env.DSH_TUI_NOTIFY_SESSION, 'legacy-session')
    assert.equal(env.DSH_TUI_NOTIFY_COUNT, '2')
    assert.equal(env.DSH_TUI_NOTIFY_QUESTION, 'fresh question')
    assert.equal(env.DSH_TUI_NOTIFY_WAITED_MS, '5000')
    assert.equal(env.DSH_TUI_NOTIFY_RESUME, facts.resumeCommand)
    assert.notEqual(env.DSH_TUI_NOTIFY_SUBJECT, 'stale subject')

    const explicitChild = fakeChild()
    let explicitEnv
    await runNotify('mail -s x a@b', {
      ...facts,
      smtpUser: 'call-smtp-user',
      smtpPassword: 'call-smtp-password',
    }, {
      platform: 'linux',
      spawnFn: (_command, _args, options) => {
        spawnArgs.push(_args)
        explicitEnv = options.env
        queueMicrotask(() => explicitChild.finish(0))
        return explicitChild
      },
    })
    assert.equal(explicitEnv.DSH_TUI_NOTIFY_SMTP_USER, 'call-smtp-user', 'explicit per-call SMTP user wins')
    assert.equal(explicitEnv.DSH_TUI_NOTIFY_SMTP_PASSWORD, 'call-smtp-password', 'explicit per-call SMTP password wins')
    assert.equal(explicitEnv.DSH_TUI_NOTIFY_SMTP_HOST, 'relay.example.test')
    assert.equal(explicitEnv.DSH_TUI_NOTIFY_TRANSPORT_TOKEN, 'transport-token')

    const partialChild = fakeChild()
    let partialEnv
    await runNotify('mail -s x a@b', { ...facts, smtpUser: 'partial-smtp-user' }, {
      platform: 'linux',
      spawnFn: (_command, _args, options) => {
        spawnArgs.push(_args)
        partialEnv = options.env
        queueMicrotask(() => partialChild.finish(0))
        return partialChild
      },
    })
    assert.equal(partialEnv.DSH_TUI_NOTIFY_SMTP_USER, 'partial-smtp-user')
    assert.equal(partialEnv.DSH_TUI_NOTIFY_SMTP_PASSWORD, 'env-smtp-password', 'unset SMTP password still inherits env')

    // Credentials only travel through the child environment, never stdin,
    // command arguments or the subject.
    const secrets = [
      'env-smtp-user', 'env-smtp-password', 'transport-token',
      'call-smtp-user', 'call-smtp-password', 'partial-smtp-user',
    ]
    for (const secret of secrets) {
      assert.equal(String(child.stdin.__written ?? '').includes(secret), false)
      assert.equal(String(explicitChild.stdin.__written ?? '').includes(secret), false)
      assert.equal(String(partialChild.stdin.__written ?? '').includes(secret), false)
      for (const args of spawnArgs) {
        assert.equal(args.join(' ').includes(secret), false)
      }
      assert.equal(String(env.DSH_TUI_NOTIFY_SUBJECT).includes(secret), false)
      assert.equal(String(explicitEnv.DSH_TUI_NOTIFY_SUBJECT).includes(secret), false)
      assert.equal(String(partialEnv.DSH_TUI_NOTIFY_SUBJECT).includes(secret), false)
    }
  })
})

test('lifecycle notify strips stale question and event payload while keeping transport fallback', async () => {
  const context = {
    event: 'completed',
    sessionId: 'fresh-session',
    task: 'idle',
    turnState: 'ended',
    observedAt: NOW,
    resumeCommand: 'dsh --profile tui --resume fresh-session',
  }
  await withEnv([
    'DSH_TUI_NOTIFY_QUESTION',
    'DSH_TUI_NOTIFY_COUNT',
    'DSH_TUI_NOTIFY_WAITED_MS',
    'DSH_TUI_NOTIFY_SESSION',
    'DSH_TUI_NOTIFY_RESUME',
    'DSH_TUI_NOTIFY_SUBJECT',
    'DSH_TUI_NOTIFY_EVENT',
    'DSH_TUI_NOTIFY_TURN',
    'DSH_TUI_NOTIFY_OUTCOME',
    'DSH_TUI_NOTIFY_TURN_STARTED_AT',
    'DSH_TUI_NOTIFY_TURN_ENDED_AT',
    'DSH_TUI_NOTIFY_PENDING_QUESTIONS',
    'DSH_TUI_NOTIFY_SUBAGENTS',
    'DSH_TUI_NOTIFY_SMTP_USER',
    'DSH_TUI_NOTIFY_SMTP_PASSWORD',
    'DSH_TUI_NOTIFY_SMTP_HOST',
    'DSH_TUI_NOTIFY_TRANSPORT_TOKEN',
  ], async () => {
    process.env.DSH_TUI_NOTIFY_QUESTION = 'stale secret question'
    process.env.DSH_TUI_NOTIFY_COUNT = '88'
    process.env.DSH_TUI_NOTIFY_WAITED_MS = '7777'
    process.env.DSH_TUI_NOTIFY_SESSION = 'stale-session'
    process.env.DSH_TUI_NOTIFY_RESUME = 'stale resume'
    process.env.DSH_TUI_NOTIFY_SUBJECT = 'stale subject'
    process.env.DSH_TUI_NOTIFY_EVENT = 'failed'
    process.env.DSH_TUI_NOTIFY_TURN = '99'
    process.env.DSH_TUI_NOTIFY_OUTCOME = 'failed'
    process.env.DSH_TUI_NOTIFY_TURN_STARTED_AT = '111'
    process.env.DSH_TUI_NOTIFY_TURN_ENDED_AT = '222'
    process.env.DSH_TUI_NOTIFY_PENDING_QUESTIONS = '42'
    process.env.DSH_TUI_NOTIFY_SUBAGENTS = '9'
    process.env.DSH_TUI_NOTIFY_SMTP_USER = 'env-user'
    process.env.DSH_TUI_NOTIFY_SMTP_PASSWORD = 'env-pass'
    process.env.DSH_TUI_NOTIFY_SMTP_HOST = 'relay.example.test'
    process.env.DSH_TUI_NOTIFY_TRANSPORT_TOKEN = 'custom-token'

    const child = fakeChild()
    const seenArgs = []
    const spawnArgs = []
    let env
    const outcome = await runLifecycleNotify('mail -s x a@b', context, {
      platform: 'linux',
      spawnFn: (command, args, options) => {
        seenArgs.push({ command, args })
        spawnArgs.push(args)
        env = options.env
        queueMicrotask(() => child.finish(0))
        return child
      },
    })
    assert.equal(outcome.ok, true)
    assert.equal(seenArgs.length, 1)
    assert.equal(env.DSH_TUI_NOTIFY_QUESTION, undefined)
    assert.equal(env.DSH_TUI_NOTIFY_COUNT, undefined)
    assert.equal(env.DSH_TUI_NOTIFY_WAITED_MS, undefined)
    assert.equal(env.DSH_TUI_NOTIFY_EVENT, 'completed')
    assert.equal(env.DSH_TUI_NOTIFY_SESSION, 'fresh-session')
    assert.equal(env.DSH_TUI_NOTIFY_RESUME, context.resumeCommand)
    assert.notEqual(env.DSH_TUI_NOTIFY_SUBJECT, 'stale subject')
    assert.equal(env.DSH_TUI_NOTIFY_TURN, undefined, 'stale optional lifecycle payload is stripped')
    assert.equal(env.DSH_TUI_NOTIFY_OUTCOME, undefined, 'stale outcome is stripped when the event has none')
    assert.equal(env.DSH_TUI_NOTIFY_TURN_STARTED_AT, undefined)
    assert.equal(env.DSH_TUI_NOTIFY_TURN_ENDED_AT, undefined)
    assert.equal(env.DSH_TUI_NOTIFY_PENDING_QUESTIONS, undefined)
    assert.equal(env.DSH_TUI_NOTIFY_SUBAGENTS, undefined)
    assert.equal(env.DSH_TUI_NOTIFY_SMTP_USER, 'env-user', 'lifecycle keeps configured SMTP fallback user')
    assert.equal(env.DSH_TUI_NOTIFY_SMTP_PASSWORD, 'env-pass', 'lifecycle keeps configured SMTP fallback password')
    assert.equal(env.DSH_TUI_NOTIFY_SMTP_HOST, 'relay.example.test')
    assert.equal(env.DSH_TUI_NOTIFY_TRANSPORT_TOKEN, 'custom-token')

    const explicitChild = fakeChild()
    let explicitEnv
    await runLifecycleNotify('mail -s x a@b', {
      ...context,
      smtpUser: 'call-user',
      smtpPassword: 'call-pass',
    }, {
      platform: 'linux',
      spawnFn: (_command, _args, options) => {
        spawnArgs.push(_args)
        explicitEnv = options.env
        queueMicrotask(() => explicitChild.finish(0))
        return explicitChild
      },
    })
    assert.equal(explicitEnv.DSH_TUI_NOTIFY_SMTP_USER, 'call-user', 'explicit lifecycle SMTP user wins')
    assert.equal(explicitEnv.DSH_TUI_NOTIFY_SMTP_PASSWORD, 'call-pass', 'explicit lifecycle SMTP password wins')
    assert.equal(explicitEnv.DSH_TUI_NOTIFY_SMTP_HOST, 'relay.example.test')
    assert.equal(explicitEnv.DSH_TUI_NOTIFY_TRANSPORT_TOKEN, 'custom-token')

    const secrets = [
      'env-user', 'env-pass', 'call-user', 'call-pass', 'custom-token',
      'stale secret question', 'stale-session', 'stale resume',
    ]
    for (const secret of secrets) {
      assert.equal(String(child.stdin.__written ?? '').includes(secret), false)
      assert.equal(String(explicitChild.stdin.__written ?? '').includes(secret), false)
      for (const args of spawnArgs) {
        assert.equal(args.join(' ').includes(secret), false)
      }
      assert.equal(String(env.DSH_TUI_NOTIFY_SUBJECT).includes(secret), false)
      assert.equal(String(explicitEnv.DSH_TUI_NOTIFY_SUBJECT).includes(secret), false)
    }
  })
})

test('/notify events is explicit, keeps legacy target settings, and renders narrowly in zh/en', async () => {
  setLocale('zh')
  await withEnv(['DSH_TUI_NOTIFY'], async () => {
    delete process.env.DSH_TUI_NOTIFY
    const { tui, agent, box } = makeTui({ settings: { notify: 'exit 0' } })
    try {
      // Bare /notify shows target + lifecycle events (off by default) without
      // rewriting the stored settings.
      tui.runCommand('/notify')
      await waitForFeedback(tui, '断线提问通知')
      await waitForFeedback(tui, '生命周期通知：关')
      assert.match(feedbackText(tui), /exit 0/u)
      assert.equal(box.writes.length, 0, 'viewing /notify never writes settings')

      tui.runCommand('/notify events bogus')
      await waitForFeedback(tui, '事件通知')
      const before = box.writes.length
      assert.equal(before, 0, 'invalid event names are rejected without a write')

      tui.runCommand('/notify events completed failed')
      await waitForFeedback(tui, '完成、失败')
      assert.equal(box.writes.length, 1)
      const saved = box.writes.at(-1)
      assert.equal(saved.notify, 'exit 0', 'event opt-in preserves the legacy notify target')
      assert.equal(saved.notifyTurnCompleted, true)
      assert.equal(saved.notifyTurnFailed, true)
      assert.equal(saved.notifyWaitingUser, false)
      assert.deepEqual(box.read(), saved)

      tui.runCommand('/notify events off')
      await waitForFeedback(tui, '生命周期通知已关闭')
      assert.equal(box.writes.at(-1).notify, 'exit 0', 'events off keeps the question target')
      assert.equal(box.read().notifyTurnCompleted, false)
      assert.equal(box.read().notifyTurnFailed, false)
      assert.equal(box.read().notifyWaitingUser, false)

      // Legacy question-only configuration stays valid when saved with a target.
      tui.runCommand('/notify mail you@example.com')
      await waitForFeedback(tui, 'you@example.com')
      assert.equal(box.read().notify.startsWith('mail -s '), true)
      assert.equal(box.read().notifyTurnCompleted, false, 'setting a target does not opt in to events')

      // /notify off clears the target, credentials and the opt-in switches.
      tui.runCommand('/notify off')
      await waitForFeedback(tui, '已关闭')
      assert.equal(box.read().notify, '')
      assert.equal(box.read().notifyTurnCompleted, false)

      // Narrow screen (44 cols) and English feedback/status stay within bounds.
      await tui.mergeUiSettings({
        notify: 'mail you@example.com',
        notifyTurnCompleted: true,
        notifyTurnFailed: true,
        notifyWaitingUser: true,
      })
      tui.runCommand('/notify')
      await waitForFeedback(tui, '生命周期通知：完成、失败、等待用户')
      for (const [index, line] of tui.captureFrame(44, 24).entries()) {
        assert.ok([...line.replace(/\x1b\[[0-9;?]*[a-zA-Z]/gu, '')].length <= 44, `row ${index + 1} fits 44 cols`)
      }
      setLocale('en')
      tui.runCommand('/notify')
      await waitForFeedback(tui, 'lifecycle events: completed, failed, waiting')
      tui.runCommand('/notify events waiting')
      await waitForFeedback(tui, 'lifecycle notifications set to waiting')
      assert.equal(box.read().notifyWaitingUser, true)
      assert.equal(box.read().notifyTurnCompleted, false)
      for (const [index, line] of tui.captureFrame(44, 24).entries()) {
        assert.ok([...line.replace(/\x1b\[[0-9;?]*[a-zA-Z]/gu, '')].length <= 44, `en row ${index + 1} fits 44 cols`)
      }
      // Triggering a turn with the completed switch off stays silent (old config).
      tui.runCommand('/notify events waiting')
      await waitForFeedback(tui, 'lifecycle notifications set to waiting')
      turnCompleted(tui, agent, 1)
      await new Promise(resolve => setTimeout(resolve, 40))
      assert.equal(tui.notifyOutcomes.length, 0, 'disabled event sends nothing')
    } finally {
      setLocale('zh')
      await tui.dispose()
    }
  })
})

test('enabled lifecycle events fire once per completed/failed/waiting turn and reconnect does not resend', async () => {
  setLocale('zh')
  const home = mkdtempSync(join(tmpdir(), 'dsh-notify-lifecycle-'))
  await withEnv(['DSH_TUI_NOTIFY', 'DSH_HOME'], async () => {
    delete process.env.DSH_TUI_NOTIFY
    process.env.DSH_HOME = home
    const { tui, agent } = makeTui({
      settings: { notify: 'exit 0', ...ALL_SETTINGS },
    })
    try {
      // Completed turn: one notification; duplicate event, repeated status polls,
      // hostStatusPayload reads and attach/detach cycles do not re-send.
      turnCompleted(tui, agent, 3)
      await waitFor(() => tui.notifyOutcomes.length === 1, { describe: 'completed notification' })
      assert.deepEqual(
        tui.notifyOutcomes.map(item => [item.event, item.ok]),
        [['completed', true]],
      )
      const polls = 5
      for (let i = 0; i < polls; i += 1) {
        tui.handleStatus({ agent, status: 'idle' })
        tui.hostStatusPayload()
      }
      tui.displayHost = {
        attached: true, pendingBytes: () => 0, sendStdout() {}, sendGoodbye() {}, close: async () => {},
      }
      tui.attachRelayDisplay()
      tui.displayHost.attached = false
      tui.detachDisplay()
      tui.handleStatus({ agent, status: 'idle' })
      await new Promise(resolve => setTimeout(resolve, 30))
      assert.equal(tui.notifyOutcomes.length, 1, 'poll/reconnect does not duplicate the completed fact')

      // A new turn is a new fact.
      turnCompleted(tui, agent, 4)
      await waitFor(() => tui.notifyOutcomes.length === 2, { describe: 'second turn notification' })
      assert.equal(tui.notifyOutcomes[1].event, 'completed')

      // Failed turn: one notification, existing transcript error still present.
      turnFailed(tui, agent, 5, 'boom /srv/private SECRET_TOKEN')
      await waitFor(() => tui.notifyOutcomes.length === 3, { describe: 'failed notification' })
      assert.equal(tui.notifyOutcomes[2].event, 'failed')
      assert.equal(tui.notifyOutcomes[2].ok, true)
      assert.match(errorText(tui), /boom \/srv\/private SECRET_TOKEN/u)
      tui.handleSessionEvent(agent.session, {
        type: 'turn/end', seq: ++turnSeq, time: NOW,
        data: { turn: 5, reason: { kind: 'error', error: { message: 'duplicate' } } },
      })
      tui.handleStatus({ agent, status: 'idle' })
      await new Promise(resolve => setTimeout(resolve, 30))
      assert.equal(tui.notifyOutcomes.length, 3, 'duplicate failed event is silent')

      // Aborted turn is neither completed nor failed.
      turnSeq += 1
      agent.status = 'running'
      tui.handleSessionEvent(agent.session, { type: 'turn/start', seq: turnSeq, time: START, data: { turn: 7 } })
      tui.handleSessionEvent(agent.session, {
        type: 'turn/end', seq: ++turnSeq, time: NOW, data: { turn: 7, reason: { kind: 'aborted' } },
      })
      agent.status = 'idle'
      tui.handleStatus({ agent, status: 'idle' })
      await new Promise(resolve => setTimeout(resolve, 30))
      assert.equal(tui.notifyOutcomes.length, 3, 'aborted turn sends no completion/failure')

      // Waiting for user (detached approval wait): one notification for the wait.
      tui.agent.status = 'running'
      tui.handleSessionEvent(agent.session, { type: 'turn/start', seq: ++turnSeq, time: START, data: { turn: 8 } })
      const abort = new AbortController()
      const approval = tui.handleApproval({
        toolName: 'bash',
        callId: 'call-wait',
        agent,
        reason: 'SECRET_REASON /private/path',
        signal: abort.signal,
      }, async () => 'rejected')
      await waitFor(() => tui.notifyOutcomes.length === 4, { describe: 'waiting notification' })
      assert.equal(tui.notifyOutcomes[3].event, 'waiting')
      assert.equal(tui.notifyOutcomes[3].ok, true)
      tui.handleStatus({ agent, status: 'running' })
      tui.hostStatusPayload()
      tui.handleStatus({ agent, status: 'running' })
      await new Promise(resolve => setTimeout(resolve, 30))
      assert.equal(tui.notifyOutcomes.length, 4, 'waiting state is once per turn/state')
      abort.abort()
      await approval
      assert.equal(tui.notifyOutcomes.length, 4, 'leaving the wait sends nothing')

      // Same turn/state waiting is still once: a detached question in the same
      // turn neither repeats the lifecycle waiting event nor sends the legacy
      // question body when the waiting event is the opted-in channel.
      const questionAbort = new AbortController()
      const question = tui.handleUserQuestions({
        questions: [{ id: 'q9', question: 'SECRET_QUESTION_TEXT', options: [{ label: 'ok' }] }],
        signal: questionAbort.signal,
      })
      void question.catch(() => {})
      await new Promise(resolve => setTimeout(resolve, 40))
      assert.equal(tui.notifyOutcomes.length, 4, 'same turn/state waiting does not resend')
      questionAbort.abort()
      await question.catch(() => {})
    } finally {
      await tui.dispose()
    }

    // Detached question with the opt-in waiting event enabled: one minimal
    // waiting notification (event waiting), not the legacy question body.
    const waitingQuestion = makeTui({ settings: { notify: 'exit 0', ...ALL_SETTINGS } })
    try {
      const abort = new AbortController()
      const pending = waitingQuestion.tui.handleUserQuestions({
        questions: [{ id: 'q91', question: 'SECRET_PROMPT_QUESTION', options: [{ label: 'ok' }] }],
        signal: abort.signal,
      })
      void pending.catch(() => {})
      await waitFor(() => waitingQuestion.tui.notifyOutcomes.length === 1, { describe: 'minimal waiting event' })
      assert.deepEqual(
        waitingQuestion.tui.notifyOutcomes.map(item => [item.event, item.ok]),
        [['waiting', true]],
        'the opt-in waiting event replaces the detailed legacy body for that wait',
      )
      await new Promise(resolve => setTimeout(resolve, 30))
      assert.equal(waitingQuestion.tui.notifyOutcomes.length, 1)
      abort.abort()
      await pending.catch(() => {})
    } finally {
      await waitingQuestion.tui.dispose()
    }

    // Old question-only config still sends the legacy question notification,
    // but no lifecycle event for a completed turn.
    const legacy = makeTui({ settings: { notify: 'exit 0' } })
    try {
      turnCompleted(legacy.tui, legacy.agent, 31)
      await new Promise(resolve => setTimeout(resolve, 40))
      assert.equal(legacy.tui.notifyOutcomes.length, 0, 'old config keeps lifecycle events off')
      const legacyAbort = new AbortController()
      const legacyQuestion = legacy.tui.handleUserQuestions({
        questions: [{ id: 'q31', question: 'old config question', options: [{ label: 'ok' }] }],
        signal: legacyAbort.signal,
      })
      void legacyQuestion.catch(() => {})
      await waitFor(() => legacy.tui.notifyOutcomes.length === 1, { describe: 'legacy question notification' })
      assert.equal(legacy.tui.notifyOutcomes[0].event, 'question')
      legacyAbort.abort()
      await legacyQuestion.catch(() => {})
    } finally {
      await legacy.tui.dispose()
    }

    // Resumed history is absorbed: replaying a completed turn never notifies,
    // while a later live turn still does.
    const replayed = makeTui({ settings: { notify: 'exit 0', ...ALL_SETTINGS } })
    try {
      const history = [
        { type: 'turn/start', seq: 0, time: START, data: { turn: 41 } },
        { type: 'turn/end', seq: 1, time: NOW, data: { turn: 41, reason: { kind: 'completed' } } },
      ]
      replayed.agent.session = {
        id: 'notify-session',
        seq: history.length,
        eventAt: seq => history[seq],
      }
      replayed.agent.status = 'idle'
      await replayed.tui.replayHistory()
      await new Promise(resolve => setTimeout(resolve, 40))
      assert.equal(replayed.tui.notifyOutcomes.length, 0, 'replayed history does not notify')
      turnCompleted(replayed.tui, replayed.agent, 42)
      await waitFor(() => replayed.tui.notifyOutcomes.length === 1, { describe: 'live turn after replay' })
      assert.equal(replayed.tui.notifyOutcomes[0].event, 'completed')
    } finally {
      await replayed.tui.dispose()
    }

    // A turn completed while attached is silent, and detaching later does not
    // announce that past completion.
    const attachedTurn = makeTui({ attached: true, settings: { notify: 'exit 0', ...ALL_SETTINGS } })
    try {
      turnCompleted(attachedTurn.tui, attachedTurn.agent, 51)
      await new Promise(resolve => setTimeout(resolve, 40))
      assert.equal(attachedTurn.tui.notifyOutcomes.length, 0, 'attached completion is silent')
      attachedTurn.tui.displayHost.attached = false
      attachedTurn.tui.detachDisplay()
      await new Promise(resolve => setTimeout(resolve, 40))
      assert.equal(attachedTurn.tui.notifyOutcomes.length, 0, 'stale attached completion is not sent on detach')
    } finally {
      await attachedTurn.tui.dispose()
    }

    // Waiting that starts while attached notifies once the reader drops, and not again.
    const attached = makeTui({ attached: true, settings: { notify: 'exit 0', ...ALL_SETTINGS } })
    try {
      const abort = new AbortController()
      const pending = attached.tui.handleUserQuestions({
        questions: [{ id: 'q10', question: 'SECRET_ATTACHED_QUESTION', options: [{ label: 'ok' }] }],
        signal: abort.signal,
      })
      void pending.catch(() => {})
      await waitFor(() => attached.tui.dialog?.kind === 'questions', { describe: 'attached question dialog' })
      assert.equal(attached.tui.notifyOutcomes.length, 0, 'nobody is absent while attached')
      attached.tui.displayHost.attached = false
      attached.tui.detachDisplay()
      await waitFor(() => attached.tui.notifyOutcomes.length === 1, { describe: 'waiting after detach' })
      assert.equal(attached.tui.notifyOutcomes[0].event, 'waiting')
      attached.tui.detachDisplay()
      await new Promise(resolve => setTimeout(resolve, 30))
      assert.equal(attached.tui.notifyOutcomes.length, 1, 'second detach does not resend')
      abort.abort()
      await pending.catch(() => {})
    } finally {
      await attached.tui.dispose()
    }
  })
  rmSync(home, { recursive: true, force: true })
})

test('a failing notify child never changes the turn result, UI or next notification', async () => {
  setLocale('zh')
  await withEnv(['DSH_TUI_NOTIFY'], async () => {
    delete process.env.DSH_TUI_NOTIFY
    const { tui, agent, box } = makeTui({
      settings: { notify: 'exit 7', ...ALL_SETTINGS },
    })
    try {
      const beforeRows = tui.rows.length
      turnCompleted(tui, agent, 21)
      await waitFor(() => tui.notifyOutcomes.length === 1, { describe: 'failed notifier outcome' })
      assert.equal(tui.notifyOutcomes[0].event, 'completed')
      assert.equal(tui.notifyOutcomes[0].ok, false)
      assert.equal(tui.notifyOutcomes[0].reason, 'exit')
      assert.equal(tui.notifyOutcomes[0].exitCode, 7)

      // The turn result and transcript are intact: one normal completion, no
      // notification error row, no failed status.
      assert.equal(agent.status, 'idle')
      assert.equal(tui.turnOutcome, 'completed')
      assert.equal(tui.turnNumber, 21)
      assert.equal(errorText(tui).includes('notify'), false, 'notify failure does not enter transcript errors')
      assert.equal(tui.rows.some(row => String(row.text ?? '').includes('exit 7')), false)
      assert.ok(tui.rows.length >= beforeRows)

      // The failure is recorded and observable through /notify status (and stderr).
      tui.runCommand('/notify')
      await waitForFeedback(tui, '上次通知：completed · 退出码 7')

      // Recovery: changing the command lets the next turn notify normally.
      await tui.mergeUiSettings({ notify: 'exit 0' })
      assert.equal(box.read().notify, 'exit 0')
      turnCompleted(tui, agent, 22)
      await waitFor(() => tui.notifyOutcomes.length === 2, { describe: 'second notification' })
      assert.equal(tui.notifyOutcomes[1].ok, true)
      assert.equal(tui.notifyOutcomes[1].event, 'completed')
      assert.equal(tui.turnOutcome, 'completed')
    } finally {
      await tui.dispose()
    }
  })
})
