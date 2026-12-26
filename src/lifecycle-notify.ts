/**
 * Optional lifecycle notifications for the existing `/notify` channel.
 *
 * F4 adds three explicit opt-in events on top of the question-wait notice:
 * a background turn completed, a turn failed, and a Host waiting for the user.
 * The event vocabulary is the same read-only F1 Host lifecycle model
 * (`buildHostStatusPayload` -> `HostStatusPayload`), so task state and the
 * current/last turn stay separate and nothing here invents a state the Host did
 * not observe.
 *
 * Everything in this module is pure and read-only: it decides *whether* one
 * notification should be emitted from a status observation, deduplicates by
 * turn/state, and formats the minimal redacted payload (stable ids, enum states,
 * timestamps and counts — never prompts, questions, tool arguments, error text,
 * paths, credentials or transcript content). Sending is async in the TUI and a
 * failed child is recorded without touching the turn, UI or connection.
 */
import { t } from './i18n/index.js'
import type { HostStatusPayload } from './host-status.js'

export type NotifyEventName = 'completed' | 'failed' | 'waiting'

/** The three opt-in events, in the order `/notify` displays and sets them. */
export const NOTIFY_EVENT_NAMES: readonly NotifyEventName[] = ['completed', 'failed', 'waiting']

/** Explicit per-event switches; missing or non-boolean values mean off. */
export interface NotifyEventSettings {
  completed: boolean
  failed: boolean
  waiting: boolean
}

export const EMPTY_NOTIFY_EVENT_SETTINGS: NotifyEventSettings = {
  completed: false,
  failed: false,
  waiting: false,
}

/** Read the opt-in switches from `ssh-tui` settings; old configs stay all-off. */
export function parseNotifyEventSettings(raw: unknown): NotifyEventSettings {
  const record = raw !== null && typeof raw === 'object' && !Array.isArray(raw)
    ? raw as Record<string, unknown>
    : {}
  return {
    completed: record.notifyTurnCompleted === true,
    failed: record.notifyTurnFailed === true,
    waiting: record.notifyWaitingUser === true,
  }
}

export type NotifyEventsCommand =
  | { kind: 'show' }
  | { kind: 'off' }
  | { kind: 'set'; settings: NotifyEventSettings }

/**
 * Parse the argument after `/notify events`.
 *
 * Empty shows the switches, `off` clears them, and names set the exact set:
 * `completed`, `failed` (alias `error`), `waiting` (alias `waiting-user`).
 * Mixing `off` with names or any unknown token is rejected rather than guessed.
 */
export function parseNotifyEventsCommand(raw: string): NotifyEventsCommand | undefined {
  const parts = raw.trim().toLowerCase().split(/[\s,]+/u).filter(part => part !== '')
  if (parts.length === 0) return { kind: 'show' }
  if (parts.length === 1 && (parts[0] === 'off' || parts[0] === 'none')) return { kind: 'off' }
  const settings: NotifyEventSettings = { completed: false, failed: false, waiting: false }
  for (const part of parts) {
    if (part === 'completed') settings.completed = true
    else if (part === 'failed' || part === 'error') settings.failed = true
    else if (part === 'waiting' || part === 'waiting-user') settings.waiting = true
    else return undefined
  }
  return { kind: 'set', settings }
}

/** Enabled event names in canonical order, for status and feedback. */
export function enabledNotifyEventNames(settings: NotifyEventSettings): NotifyEventName[] {
  return NOTIFY_EVENT_NAMES.filter(name => settings[name])
}

const SAFE_OUTCOMES: ReadonlySet<string> = new Set([
  'completed',
  'error',
  'failed',
  'aborted',
  'cancelled',
  'canceled',
  'blocked',
  'interrupted',
  'max-tokens',
  'forked',
  'paused',
  'unknown',
])

/**
 * Keep only a stable host outcome token. Anything outside the known vocabulary
 * (for example an arbitrary string from a future/odd host) becomes `unknown`
 * rather than being echoed into the notification.
 */
export function safeNotifyOutcome(outcome: string | undefined): string | undefined {
  if (outcome === undefined || outcome === '') return undefined
  return SAFE_OUTCOMES.has(outcome) ? outcome : 'unknown'
}

/** What one lifecycle notification knows — only stable ids, states, times, counts. */
export interface NotifyEventContext {
  event: NotifyEventName
  sessionId: string
  task: HostStatusPayload['task']
  turnState: HostStatusPayload['turn']['state']
  turnNumber?: number
  outcome?: string
  observedAt: number
  startedAt?: number
  endedAt?: number
  pendingQuestions?: number
  subagents?: number
  resumeCommand: string
  smtpUser?: string
  smtpPassword?: string
}

/** Result of running one notify command; never rejects. */
export interface NotifyOutcome {
  ok: boolean
  reason: 'sent' | 'spawn-error' | 'timeout' | 'exit' | 'stdin-error'
  exitCode?: number | null
}

function safeTime(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return t('status.state.unknown')
  return new Date(ms).toISOString()
}

function turnLabel(turnNumber: number | undefined): string {
  return turnNumber === undefined ? '?' : String(turnNumber)
}

/**
 * The notification body for one lifecycle event.
 *
 * One fact per line, and only facts that are stable/enum/numeric/time: session
 * id, turn number, task/turn state, safe outcome token, ISO timestamp and the
 * F1 counts. It deliberately has no branch that could include a prompt,
 * question, tool argument, error message, path or log line.
 */
export function lifecycleNotifyMessage(context: NotifyEventContext): string {
  const turn = turnLabel(context.turnNumber)
  const lines = [t(`notify.event.${context.event}`, { session: context.sessionId, turn })]
  const state = t('notify.event.stateLine', {
    task: context.task,
    turn: context.turnState,
    time: safeTime(context.observedAt),
  })
  lines.push(state)
  const outcome = safeNotifyOutcome(context.outcome)
  if (outcome !== undefined) lines.push(t('notify.event.outcomeLine', { outcome }))
  const counts: string[] = []
  if (context.pendingQuestions !== undefined) {
    counts.push(t('notify.event.pending', { count: String(Math.max(0, Math.trunc(context.pendingQuestions))) }))
  }
  if (context.subagents !== undefined) {
    counts.push(t('notify.event.subagents', { count: String(Math.max(0, Math.trunc(context.subagents))) }))
  }
  if (counts.length > 0) {
    lines.push(t('notify.event.countsLine', { parts: counts.join(' · ') }))
  }
  lines.push(t('notify.resume', { command: context.resumeCommand }))
  return lines.join('\n')
}

/**
 * Facts exported to the notify command's environment.
 *
 * Only the event's own namespaced fields are set. No `DSH_TUI_NOTIFY_QUESTION`
 * or `DSH_TUI_NOTIFY_COUNT` leaks from the question-wait path, and the SMTP
 * credentials are the existing backend's only secret handoff (never in the
 * message body or command line).
 */
export function lifecycleNotifyEnv(context: NotifyEventContext): Record<string, string> {
  const env: Record<string, string> = {
    DSH_TUI_NOTIFY_EVENT: context.event,
    DSH_TUI_NOTIFY_SESSION: context.sessionId,
    DSH_TUI_NOTIFY_TASK: context.task,
    DSH_TUI_NOTIFY_TURN_STATE: context.turnState,
    DSH_TUI_NOTIFY_OBSERVED_AT: String(context.observedAt),
    DSH_TUI_NOTIFY_RESUME: context.resumeCommand,
    DSH_TUI_NOTIFY_SUBJECT: t(`notify.subject.${context.event}`),
  }
  if (context.turnNumber !== undefined) env.DSH_TUI_NOTIFY_TURN = String(context.turnNumber)
  const outcome = safeNotifyOutcome(context.outcome)
  if (outcome !== undefined) env.DSH_TUI_NOTIFY_OUTCOME = outcome
  if (context.startedAt !== undefined) env.DSH_TUI_NOTIFY_TURN_STARTED_AT = String(context.startedAt)
  if (context.endedAt !== undefined) env.DSH_TUI_NOTIFY_TURN_ENDED_AT = String(context.endedAt)
  if (context.pendingQuestions !== undefined) {
    env.DSH_TUI_NOTIFY_PENDING_QUESTIONS = String(Math.max(0, Math.trunc(context.pendingQuestions)))
  }
  if (context.subagents !== undefined) {
    env.DSH_TUI_NOTIFY_SUBAGENTS = String(Math.max(0, Math.trunc(context.subagents)))
  }
  if (context.smtpUser !== undefined && context.smtpUser !== '') {
    env.DSH_TUI_NOTIFY_SMTP_USER = context.smtpUser
  }
  if (context.smtpPassword !== undefined && context.smtpPassword !== '') {
    env.DSH_TUI_NOTIFY_SMTP_PASSWORD = context.smtpPassword
  }
  return env
}

export interface LifecycleNotificationDecision {
  event: NotifyEventName
  key: string
  payload: HostStatusPayload
}

export interface ObserveLifecycleOptions {
  /** True only when no display is attached (background Host). */
  background: boolean
  settings: NotifyEventSettings
  /** Replayed history is absorbed, never announced. */
  replaying?: boolean
  /** The legacy question-wait notice already told the user about this wait. */
  legacyWaitingNotified?: boolean
}

const SEEN_LIMIT = 256

function turnIdentity(payload: HostStatusPayload): string {
  const number = payload.turn.number
  if (typeof number === 'number' && Number.isInteger(number) && number >= 0) return `#${number}`
  const started = payload.turn.startedAt
  if (typeof started === 'number' && Number.isFinite(started) && started > 0) return `@${started}`
  const ended = payload.turn.endedAt
  if (typeof ended === 'number' && Number.isFinite(ended) && ended > 0) return `@e${ended}`
  return 'unknown'
}

function candidateOf(payload: HostStatusPayload): { event: NotifyEventName; key: string } | undefined {
  if (payload.task === 'waiting-user' || payload.turn.state === 'waiting-user') {
    return { event: 'waiting', key: `waiting:${turnIdentity(payload)}` }
  }
  if (payload.turn.state === 'failed' || (payload.turn.outcome === 'error' && payload.task === 'failed')) {
    return { event: 'failed', key: `failed:${turnIdentity(payload)}` }
  }
  if (payload.turn.outcome === 'completed' && (payload.turn.state === 'ended' || payload.task === 'idle')) {
    return { event: 'completed', key: `completed:${turnIdentity(payload)}` }
  }
  return undefined
}

/**
 * Dedupe the live lifecycle observations of one Host.
 *
 * One tracker lives with the Host process, so a reconnect (relay detach/attach)
 * keeps its memory and cannot resend a fact already announced. Replayed history
 * is marked seen without notifying. Terminal facts observed while attached or
 * with the event switch off are also marked seen, so a later detach/status poll
 * or enabling a switch cannot announce something stale. A currently waiting
 * state first observed attached is left unmarked until the reader is actually
 * gone, then announced once.
 */
export class LifecycleNotificationTracker {
  private readonly seen: string[] = []

  private hasSeen(key: string): boolean {
    return this.seen.includes(key)
  }

  private markSeen(key: string): void {
    if (this.hasSeen(key)) return
    this.seen.push(key)
    if (this.seen.length > SEEN_LIMIT) this.seen.splice(0, this.seen.length - SEEN_LIMIT)
  }

  observe(payload: HostStatusPayload, options: ObserveLifecycleOptions): LifecycleNotificationDecision | undefined {
    const candidate = candidateOf(payload)
    if (candidate === undefined) return undefined
    const { event, key } = candidate
    if (event === 'waiting') {
      if (options.legacyWaitingNotified === true) {
        if (options.background) this.markSeen(key)
        return undefined
      }
      if (this.hasSeen(key)) return undefined
      if (options.replaying === true) {
        this.markSeen(key)
        return undefined
      }
      if (!options.background) return undefined
      if (!options.settings.waiting) return undefined
      this.markSeen(key)
      return { event, key, payload }
    }
    if (this.hasSeen(key)) return undefined
    this.markSeen(key)
    if (options.replaying === true) return undefined
    if (!options.background) return undefined
    if (!options.settings[event]) return undefined
    return { event, key, payload }
  }
}
