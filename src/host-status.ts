/**
 * Read-only Host status model and probes.
 *
 * The launcher and picker need to know whether a session belongs to a verified
 * live Host, to history only, or to something that must be confirmed first —
 * and, inside a live Host, whether it is running, busy after a drop, waiting
 * for the user, idle, failed or finished. This module owns that vocabulary so
 * the picker, `/status`, and tests cannot disagree about what a word means.
 *
 * Observation is strictly read-only: nothing here writes a lock, removes a
 * stale socket, steals a session, claims a display, wakes a model, or touches
 * Host lifecycle. `inspectLiveHost` in `session-lock.ts` is deliberately NOT
 * reused for the observer path because it unlinks stale locks and sockets.
 */
import { createConnection } from 'node:net'
import { t } from './i18n/index.js'
import {
  displaySockExists,
  encodeStatusQuery,
  FRAME_STATUS_REPLY,
  FrameReader,
  sessionSockLookupPaths,
  sessionSockPath,
} from './display-sock.js'
import {
  classifyLockOwner,
  readSessionLock,
  type HostHealthStatus,
  type HostIdentityStatus,
  type LockOwnerIdentity,
  type SessionLockAgentStatus,
  type SessionLockInfo,
  type SessionLockState,
} from './session-lock.js'

export const HOST_STATUS_PROTOCOL_VERSION = 1
/** How long a prober waits for a live Host's status reply. */
export const HOST_STATUS_QUERY_TIMEOUT_MS = 800

/** Overall task state reported by a Host. Never a percentage. */
export type HostTaskState = 'running' | 'waiting-user' | 'idle' | 'failed' | 'ended' | 'unknown'

/** State of the current or most recent turn, kept separate from the task state. */
export type HostTurnState = 'running' | 'waiting-user' | 'idle' | 'failed' | 'ended' | 'unknown'

/** Whether a display relay is claiming the Host right now. */
export type HostDisplayState = 'attached' | 'detached' | 'unknown'

export interface HostTurnSnapshot {
  state: HostTurnState
  number?: number
  startedAt?: number
  endedAt?: number
  outcome?: string
}

/** Wire payload a Host answers FRAME_STATUS_QUERY with (protocol v1). */
export interface HostStatusPayload {
  v: number
  observedAt: number
  pid: number
  sessionId: string
  displayAttached: boolean
  task: HostTaskState
  turn: HostTurnSnapshot
  lastActivityAt?: number
  pendingQuestions?: number
  subagents?: number
}

/** The three top-level classifications a row can carry. */
export type SessionStatusClassification = 'live' | 'history' | 'pending'

/** Compact badge vocabulary shared by the picker and `/status`. */
export type SessionStatusBadge =
  | 'busy-detached'
  | 'running'
  | 'waiting-user'
  | 'idle'
  | 'failed'
  | 'ended'
  | 'pending'
  | 'history'
  | 'unknown'

export type SessionStatusSource = 'host-status' | 'legacy-lock' | 'history' | 'none'

export interface SessionStatusTrust {
  identity: HostIdentityStatus | 'unknown'
  health: HostHealthStatus | 'unknown'
  protocol: 'status-v1' | 'legacy' | 'none'
  /** When this snapshot was produced or the Host reply was stamped. */
  observedAt: number
  /** When the underlying evidence was written (Host reply or lock write). */
  evidenceAt?: number
}

export interface SessionStatusSnapshot {
  sessionId: string
  classification: SessionStatusClassification
  badge: SessionStatusBadge
  source: SessionStatusSource
  trust: SessionStatusTrust
  observedAt: number
  host?: { pid: number; state?: SessionLockState; sock?: string }
  display: HostDisplayState
  task: HostTaskState
  turn: HostTurnSnapshot
  lastActivityAt?: number
  pendingQuestions?: number
  subagents?: number
  /** Why this verdict was chosen (stable machine-readable token). */
  reason?: string
  /** Conservative lock fields kept only when the legacy fallback is used. */
  legacyLock?: { state?: SessionLockState; agentStatus?: SessionLockAgentStatus }
}

const TASK_STATES: ReadonlySet<string> = new Set([
  'running', 'waiting-user', 'idle', 'failed', 'ended', 'unknown',
])
const TURN_STATES: ReadonlySet<string> = new Set([
  'running', 'waiting-user', 'idle', 'failed', 'ended', 'unknown',
])

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
}

function nonNegativeInt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : undefined
}

function nonEmpty(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

function validLockState(value: unknown): SessionLockState | undefined {
  return value === 'attached' || value === 'paused' || value === 'running-detached' ? value : undefined
}

function validAgentStatus(value: unknown): SessionLockAgentStatus | undefined {
  return value === 'idle' || value === 'running' || value === 'cancelling' ? value : undefined
}

/** Input for the Host's typed status payload (the Host reads only live state). */
export interface BuildHostStatusInput {
  sessionId: string
  pid?: number
  displayAttached: boolean
  agentStatus: string
  waitingUser?: boolean
  pendingQuestions?: number
  subagents?: number
  turn?: {
    number?: number
    startedAt?: number
    endedAt?: number
    outcome?: string
  }
  lastActivityAt?: number
  now?: number
}

/**
 * Build the Host payload from provable runtime facts.
 *
 * A turn outcome is kept separate from the overall task state: a completed
 * turn is task idle with turn ended, an error is task failed, an aborted turn
 * is task ended. Missing optional counters are omitted rather than invented.
 */
export function buildHostStatusPayload(input: BuildHostStatusInput): HostStatusPayload {
  const outcome = nonEmpty(input.turn?.outcome)
  const failedOutcome = outcome === 'error'
  const endedOutcome = outcome === 'aborted' || outcome === 'cancelled' || outcome === 'canceled'
  const agentRunning = input.agentStatus === 'running'
  const agentIdle = input.agentStatus === 'idle'
  const agentEnded = input.agentStatus === 'disposed' || input.agentStatus === 'ended'
  const waiting = input.waitingUser === true || (input.pendingQuestions ?? 0) > 0

  let task: HostTaskState
  if (waiting) task = 'waiting-user'
  else if (agentRunning) task = 'running'
  else if (failedOutcome) task = 'failed'
  else if (endedOutcome || agentEnded) task = 'ended'
  else if (agentIdle || outcome === 'completed') task = 'idle'
  else task = 'unknown'

  let turnState: HostTurnState
  if (waiting) turnState = 'waiting-user'
  else if (agentRunning) turnState = 'running'
  else if (failedOutcome) turnState = 'failed'
  else if (outcome === 'completed' || endedOutcome) turnState = 'ended'
  else if (agentIdle) turnState = 'idle'
  else turnState = 'unknown'

  const turnNumber = typeof input.turn?.number === 'number'
    && Number.isInteger(input.turn.number) && input.turn.number >= 0
    ? input.turn.number
    : undefined
  const startedAt = finiteNumber(input.turn?.startedAt)
  const endedAt = finiteNumber(input.turn?.endedAt)
  const lastActivityAt = finiteNumber(input.lastActivityAt)
  const pendingQuestions = nonNegativeInt(input.pendingQuestions)
  const subagents = nonNegativeInt(input.subagents)

  return {
    v: HOST_STATUS_PROTOCOL_VERSION,
    observedAt: finiteNumber(input.now) ?? Date.now(),
    pid: Number.isInteger(input.pid) && (input.pid ?? 0) > 0 ? (input.pid as number) : process.pid,
    sessionId: input.sessionId,
    displayAttached: input.displayAttached === true,
    task,
    turn: {
      state: turnState,
      ...(turnNumber === undefined ? {} : { number: turnNumber }),
      ...(startedAt === undefined ? {} : { startedAt }),
      ...(endedAt === undefined ? {} : { endedAt }),
      ...(outcome === undefined ? {} : { outcome }),
    },
    ...(lastActivityAt === undefined ? {} : { lastActivityAt }),
    ...(pendingQuestions === undefined ? {} : { pendingQuestions }),
    ...(subagents === undefined ? {} : { subagents }),
  }
}

/** Parse and validate a v1 payload; malformed or future-version data is undefined. */
export function parseHostStatusPayload(raw: string): HostStatusPayload | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return undefined
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined
  const record = parsed as Record<string, unknown>
  if (record.v !== HOST_STATUS_PROTOCOL_VERSION) return undefined
  const observedAt = finiteNumber(record.observedAt)
  const pid = record.pid
  const sessionId = nonEmpty(record.sessionId)
  const displayAttached = record.displayAttached
  const task = record.task
  const turnRaw = record.turn
  if (observedAt === undefined || typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) return undefined
  if (sessionId === undefined || typeof displayAttached !== 'boolean') return undefined
  if (typeof task !== 'string' || !TASK_STATES.has(task)) return undefined
  if (turnRaw === null || typeof turnRaw !== 'object' || Array.isArray(turnRaw)) return undefined
  const turnRecord = turnRaw as Record<string, unknown>
  if (typeof turnRecord.state !== 'string' || !TURN_STATES.has(turnRecord.state)) return undefined

  const turnNumber = typeof turnRecord.number === 'number'
    && Number.isInteger(turnRecord.number) && turnRecord.number >= 0
    ? turnRecord.number
    : undefined
  const startedAt = finiteNumber(turnRecord.startedAt)
  const endedAt = finiteNumber(turnRecord.endedAt)
  const outcome = nonEmpty(turnRecord.outcome)
  const lastActivityAt = finiteNumber(record.lastActivityAt)
  const pendingQuestions = nonNegativeInt(record.pendingQuestions)
  const subagents = nonNegativeInt(record.subagents)

  return {
    v: HOST_STATUS_PROTOCOL_VERSION,
    observedAt,
    pid,
    sessionId,
    displayAttached,
    task: task as HostTaskState,
    turn: {
      state: turnRecord.state as HostTurnState,
      ...(turnNumber === undefined ? {} : { number: turnNumber }),
      ...(startedAt === undefined ? {} : { startedAt }),
      ...(endedAt === undefined ? {} : { endedAt }),
      ...(outcome === undefined ? {} : { outcome }),
    },
    ...(lastActivityAt === undefined ? {} : { lastActivityAt }),
    ...(pendingQuestions === undefined ? {} : { pendingQuestions }),
    ...(subagents === undefined ? {} : { subagents }),
  }
}

/** Ask one display socket for its read-only status snapshot. */
export async function queryHostStatus(
  sock: string,
  options: { timeoutMs?: number } = {},
): Promise<HostStatusPayload | undefined> {
  if (sock === '') return undefined
  const timeoutMs = options.timeoutMs ?? HOST_STATUS_QUERY_TIMEOUT_MS
  return await new Promise(resolve => {
    const socket = createConnection(sock)
    const reader = new FrameReader()
    let settled = false
    const finish = (payload: HostStatusPayload | undefined): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      socket.destroy()
      resolve(payload)
    }
    const timer = setTimeout(() => finish(undefined), timeoutMs)
    socket.once('connect', () => {
      try {
        socket.write(encodeStatusQuery(HOST_STATUS_PROTOCOL_VERSION))
      } catch {
        finish(undefined)
      }
    })
    socket.on('data', chunk => {
      let frames: Array<{ type: number; payload: Buffer }>
      try {
        frames = reader.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk)
      } catch {
        finish(undefined)
        return
      }
      for (const frame of frames) {
        if (frame.type === FRAME_STATUS_REPLY) {
          finish(parseHostStatusPayload(frame.payload.toString('utf8')))
          return
        }
      }
    })
    socket.once('error', () => finish(undefined))
    socket.once('close', () => finish(undefined))
  })
}

/** Derive the compact badge from the verified classification and task state. */
export function deriveSessionStatusBadge(input: {
  classification: SessionStatusClassification
  task: HostTaskState
  display: HostDisplayState
}): SessionStatusBadge {
  if (input.classification === 'history') return 'history'
  if (input.classification === 'pending') return 'pending'
  switch (input.task) {
    case 'running':
      return input.display === 'detached' ? 'busy-detached' : 'running'
    case 'waiting-user':
      return 'waiting-user'
    case 'idle':
    case 'failed':
    case 'ended':
      return input.task
    default:
      return 'unknown'
  }
}

/** Localized, bounded status badge text. */
export function formatSessionStatusBadge(snapshot: SessionStatusSnapshot): string {
  return formatSessionStatusBadgeText(snapshot.badge)
}

/** Localized badge label from the badge token alone. */
export function formatSessionStatusBadgeText(badge: SessionStatusBadge): string {
  return t(`picker.badge.${badge}`)
}

/** Observed display state from the picker's own terminal probe. */
export function withObservedDisplay(
  snapshot: SessionStatusSnapshot,
  display: HostDisplayState,
): SessionStatusSnapshot {
  if (snapshot.classification !== 'live') return snapshot
  return {
    ...snapshot,
    display,
    badge: deriveSessionStatusBadge({ classification: 'live', task: snapshot.task, display }),
  }
}

/** A safe history-only snapshot for a row the lister already proved has no Host. */
export function historySessionStatus(
  sessionId: string,
  options: { observedAt?: number; reason?: string } = {},
): SessionStatusSnapshot {
  return historySnapshot(sessionId, {
    observedAt: options.observedAt ?? Date.now(),
    health: 'unknown',
    reason: options.reason ?? 'host-gone',
  })
}

/** Build a live snapshot from a Host runtime payload (used by `/status` locally). */
export function snapshotFromHostPayload(
  payload: HostStatusPayload,
  options: { sock?: string; state?: SessionLockState } = {},
): SessionStatusSnapshot {
  const display: HostDisplayState = payload.displayAttached ? 'attached' : 'detached'
  const state = validLockState(options.state)
  return {
    sessionId: payload.sessionId,
    classification: 'live',
    badge: deriveSessionStatusBadge({ classification: 'live', task: payload.task, display }),
    source: 'host-status',
    trust: {
      identity: 'verified',
      health: 'reachable',
      protocol: 'status-v1',
      observedAt: payload.observedAt,
      evidenceAt: payload.observedAt,
    },
    observedAt: payload.observedAt,
    host: {
      pid: payload.pid,
      ...(state === undefined ? {} : { state }),
      ...(options.sock === undefined || options.sock === '' ? {} : { sock: options.sock }),
    },
    display,
    task: payload.task,
    turn: payload.turn,
    ...(payload.lastActivityAt === undefined ? {} : { lastActivityAt: payload.lastActivityAt }),
    ...(payload.pendingQuestions === undefined ? {} : { pendingQuestions: payload.pendingQuestions }),
    ...(payload.subagents === undefined ? {} : { subagents: payload.subagents }),
  }
}

/** Local timestamp used by the `/status` detail section. */
export function formatStatusTimestamp(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return t('status.state.unknown')
  const date = new Date(ms)
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

/** Whole-unit duration used by the `/status` detail section. */
export function formatStatusDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return t('status.state.unknown')
  const seconds = ms / 1_000
  if (seconds < 60) return `${Math.round(seconds * 10) / 10}s`
  const whole = Math.round(seconds)
  return `${Math.floor(whole / 60)}m${whole % 60}s`
}

function statusStateLabel(state: HostTaskState | HostTurnState): string {
  const safe = state === 'running' || state === 'waiting-user' || state === 'idle'
    || state === 'failed' || state === 'ended'
    ? state
    : 'unknown'
  return t(`status.state.${safe}`)
}

function statusTrustLabel(value: string): string {
  const known = value === 'verified' || value === 'unverified' || value === 'unverifiable'
    || value === 'mismatch' || value === 'reachable' || value === 'unreachable'
    ? value
    : 'unknown'
  return t(`status.trust.${known}`)
}

function statusSourceLabel(source: SessionStatusSource): string {
  return t(`status.source.${source}`)
}

function statusClassLabel(classification: SessionStatusClassification): string {
  return t(`status.class.${classification}`)
}

function turnDurationMs(snapshot: SessionStatusSnapshot, now: number): number | undefined {
  if (snapshot.classification !== 'live') return undefined
  const started = snapshot.turn.startedAt
  if (started === undefined || !Number.isFinite(started)) return undefined
  const ended = snapshot.turn.endedAt
  if (ended !== undefined && Number.isFinite(ended) && ended >= started) return ended - started
  const active = snapshot.task === 'running' || snapshot.task === 'waiting-user'
    || snapshot.turn.state === 'running' || snapshot.turn.state === 'waiting-user'
  if (active && Number.isFinite(now) && now >= started) return now - started
  return undefined
}

/**
 * Lines for `/status` reusing the F1 snapshot.
 *
 * Live Host runtime is shown when proven; old Host / missing fields are
 * `unknown`, never a guessed zero or stale lock value. No percentages exist in
 * this section at all.
 */
export function formatHostStatusLines(
  snapshot: SessionStatusSnapshot,
  options: { now?: number } = {},
): string[] {
  const now = options.now ?? Date.now()
  const live = snapshot.classification === 'live'
  const unknown = t('status.state.unknown')
  const task = live ? snapshot.task : 'unknown'
  const turnState = live ? snapshot.turn.state : 'unknown'
  const number = live && snapshot.turn.number !== undefined ? ` · #${snapshot.turn.number}` : ''
  const startedAt = live ? snapshot.turn.startedAt : undefined
  const started = startedAt === undefined ? unknown : formatStatusTimestamp(startedAt)
  const duration = live ? turnDurationMs(snapshot, now) : undefined
  const lastActivity = live && snapshot.lastActivityAt !== undefined
    ? formatStatusTimestamp(snapshot.lastActivityAt)
    : unknown
  const pending = live && snapshot.pendingQuestions !== undefined
    ? String(snapshot.pendingQuestions)
    : unknown
  const subagents = live && snapshot.subagents !== undefined
    ? String(snapshot.subagents)
    : unknown
  const observed = formatStatusTimestamp(snapshot.trust.observedAt)
  const evidence = snapshot.trust.evidenceAt === undefined
    ? undefined
    : formatStatusTimestamp(snapshot.trust.evidenceAt)
  const lines = [
    t('status.classLine', { value: statusClassLabel(snapshot.classification) }),
    t('status.taskLine', { state: statusStateLabel(task) }),
    t('status.turnLine', { state: statusStateLabel(turnState), number }),
    t('status.turnStartedLine', { time: started }),
    t('status.turnDurationLine', {
      duration: duration === undefined ? unknown : formatStatusDuration(duration),
    }),
    t('status.lastActivityLine', { time: lastActivity }),
    t('status.pendingQuestionsLine', { count: pending }),
    t('status.subagentsLine', { count: subagents }),
    t('status.sourceLine', {
      source: statusSourceLabel(snapshot.source),
      identity: statusTrustLabel(snapshot.trust.identity),
      health: statusTrustLabel(snapshot.trust.health),
      protocol: snapshot.trust.protocol,
      observed,
    }),
  ]
  if (evidence !== undefined) lines.push(t('status.evidenceLine', { time: evidence }))
  return lines
}

export interface ProbeSessionStatusOptions {
  dshHome?: string
  timeoutMs?: number
  now?: () => number
  /** Test seams; production uses the real read-only probes. */
  sockExists?: (path: string) => Promise<boolean>
  classifyOwner?: (lock: SessionLockInfo) => Promise<LockOwnerIdentity>
  queryStatus?: (sock: string, options: { timeoutMs?: number }) => Promise<HostStatusPayload | undefined>
}

export interface AttachedHostStatusInput {
  sessionId: string
  pid: number
  sock: string
  state?: string
  agentStatus?: string
  identity?: HostIdentityStatus
  health?: HostHealthStatus
  lockStartedAt?: string
}

function legacyLockOf(info: { state?: unknown; agentStatus?: unknown }): {
  state?: SessionLockState
  agentStatus?: SessionLockAgentStatus
} | undefined {
  const state = validLockState(info.state)
  const agentStatus = validAgentStatus(info.agentStatus)
  if (state === undefined && agentStatus === undefined) return undefined
  return {
    ...(state === undefined ? {} : { state }),
    ...(agentStatus === undefined ? {} : { agentStatus }),
  }
}

function historySnapshot(
  sessionId: string,
  options: {
    observedAt: number
    identity?: HostIdentityStatus | 'unknown'
    health?: HostHealthStatus | 'unknown'
    host?: SessionStatusSnapshot['host']
    legacyLock?: SessionStatusSnapshot['legacyLock']
    evidenceAt?: number
    reason: string
  },
): SessionStatusSnapshot {
  return {
    sessionId,
    classification: 'history',
    badge: 'history',
    source: 'history',
    trust: {
      identity: options.identity ?? 'unknown',
      health: options.health ?? 'unreachable',
      protocol: 'none',
      observedAt: options.observedAt,
      ...(options.evidenceAt === undefined ? {} : { evidenceAt: options.evidenceAt }),
    },
    observedAt: options.observedAt,
    ...(options.host === undefined ? {} : { host: options.host }),
    display: 'unknown',
    task: 'unknown',
    turn: { state: 'unknown' },
    ...(options.legacyLock === undefined ? {} : { legacyLock: options.legacyLock }),
    reason: options.reason,
  }
}

function pendingSnapshot(
  sessionId: string,
  options: {
    observedAt: number
    source: SessionStatusSource
    protocol: 'status-v1' | 'legacy' | 'none'
    identity: HostIdentityStatus | 'unknown'
    health: HostHealthStatus | 'unknown'
    host?: SessionStatusSnapshot['host']
    legacyLock?: SessionStatusSnapshot['legacyLock']
    evidenceAt?: number
    reason: string
  },
): SessionStatusSnapshot {
  return {
    sessionId,
    classification: 'pending',
    badge: 'pending',
    source: options.source,
    trust: {
      identity: options.identity,
      health: options.health,
      protocol: options.protocol,
      observedAt: options.observedAt,
      ...(options.evidenceAt === undefined ? {} : { evidenceAt: options.evidenceAt }),
    },
    observedAt: options.observedAt,
    ...(options.host === undefined ? {} : { host: options.host }),
    display: 'unknown',
    task: 'unknown',
    turn: { state: 'unknown' },
    ...(options.legacyLock === undefined ? {} : { legacyLock: options.legacyLock }),
    reason: options.reason,
  }
}

function displayFromLegacyState(state: SessionLockState | undefined): HostDisplayState {
  if (state === 'attached') return 'attached'
  if (state === 'paused' || state === 'running-detached') return 'detached'
  return 'unknown'
}

/**
 * Observe live status from an already-classified attach target, without reading
 * or writing any lock file. Used by the picker over rows it already listed.
 */
export async function probeAttachedHostStatus(
  input: AttachedHostStatusInput,
  options: ProbeSessionStatusOptions = {},
): Promise<SessionStatusSnapshot> {
  const now = options.now?.() ?? Date.now()
  const timeoutMs = options.timeoutMs ?? HOST_STATUS_QUERY_TIMEOUT_MS
  const identity = input.identity ?? 'verified'
  const health = input.health ?? 'reachable'
  const state = validLockState(input.state)
  const legacyLock = legacyLockOf({ state, agentStatus: input.agentStatus })
  const host = {
    pid: input.pid,
    ...(state === undefined ? {} : { state }),
    ...(input.sock === '' ? {} : { sock: input.sock }),
  }
  const startedAt = Date.parse(input.lockStartedAt ?? '')
  const lockEvidenceAt = Number.isFinite(startedAt) ? startedAt : undefined

  let reply: HostStatusPayload | undefined
  if (input.sock !== '' && health !== 'unreachable') {
    const query = options.queryStatus ?? queryHostStatus
    try {
      reply = await query(input.sock, { timeoutMs })
    } catch {
      reply = undefined
    }
  }

  if (reply !== undefined && (reply.sessionId !== input.sessionId || reply.pid !== input.pid)) {
    return pendingSnapshot(input.sessionId, {
      observedAt: now,
      source: 'host-status',
      protocol: 'status-v1',
      identity: 'mismatch',
      health: 'reachable',
      host,
      legacyLock,
      evidenceAt: reply.observedAt,
      reason: 'reply-mismatch',
    })
  }

  if (identity === 'verified' && health === 'reachable') {
    if (reply !== undefined) {
      const display: HostDisplayState = reply.displayAttached ? 'attached' : 'detached'
      return {
        sessionId: input.sessionId,
        classification: 'live',
        badge: deriveSessionStatusBadge({ classification: 'live', task: reply.task, display }),
        source: 'host-status',
        trust: {
          identity,
          health,
          protocol: 'status-v1',
          observedAt: reply.observedAt,
          evidenceAt: reply.observedAt,
        },
        observedAt: reply.observedAt,
        host,
        display,
        task: reply.task,
        turn: reply.turn,
        ...(reply.lastActivityAt === undefined ? {} : { lastActivityAt: reply.lastActivityAt }),
        ...(reply.pendingQuestions === undefined ? {} : { pendingQuestions: reply.pendingQuestions }),
        ...(reply.subagents === undefined ? {} : { subagents: reply.subagents }),
        ...(legacyLock === undefined ? {} : { legacyLock }),
      }
    }
    const display = displayFromLegacyState(state)
    return {
      sessionId: input.sessionId,
      classification: 'live',
      badge: 'unknown',
      source: 'legacy-lock',
      trust: {
        identity,
        health,
        protocol: 'legacy',
        observedAt: now,
        ...(lockEvidenceAt === undefined ? {} : { evidenceAt: lockEvidenceAt }),
      },
      observedAt: now,
      host,
      display,
      task: 'unknown',
      turn: { state: 'unknown' },
      ...(legacyLock === undefined ? {} : { legacyLock }),
      reason: 'status-capability-missing',
    }
  }

  const reason = health === 'unreachable'
    ? 'health-unverified'
    : identity === 'mismatch'
      ? 'identity-mismatch'
      : identity === 'unverifiable'
        ? 'identity-unverified'
        : 'health-unverified'
  return pendingSnapshot(input.sessionId, {
    observedAt: reply?.observedAt ?? now,
    source: reply === undefined ? 'legacy-lock' : 'host-status',
    protocol: reply === undefined ? (health === 'reachable' ? 'legacy' : 'none') : 'status-v1',
    identity,
    health,
    host,
    legacyLock,
    evidenceAt: reply?.observedAt ?? lockEvidenceAt,
    reason,
  })
}

async function resolveObservedSock(
  info: SessionLockInfo,
  dshHome: string,
  sockExists: (path: string) => Promise<boolean>,
): Promise<string> {
  if (info.sock !== undefined && info.sock !== '') return info.sock
  for (const candidate of sessionSockLookupPaths(info.sessionId, dshHome)) {
    if (await sockExists(candidate)) return candidate
  }
  return sessionSockPath(info.sessionId, dshHome)
}

/**
 * Observe one session's status from scratch without any side effect.
 *
 * Unlike `inspectLiveHost`, a stale lock or dead socket is reported as history
 * and left exactly where it is. Missing lock means history-only for this
 * observer (the launcher's attach contract has no recoverable Host then).
 */
export async function probeSessionStatus(
  sessionId: string,
  options: ProbeSessionStatusOptions = {},
): Promise<SessionStatusSnapshot> {
  const now = options.now?.() ?? Date.now()
  const dshHome = options.dshHome ?? undefined
  const sockExists = options.sockExists ?? displaySockExists
  const classifyOwner = options.classifyOwner ?? classifyLockOwner
  const held = await readSessionLock(sessionId, dshHome as string | undefined)
  if (held === undefined) {
    return historySnapshot(sessionId, {
      observedAt: now,
      health: 'unknown',
      reason: 'no-lock',
    })
  }
  const info = held.info
  const sock = await resolveObservedSock(info, dshHome ?? '', sockExists)
  const sockAnswers = await sockExists(sock)
  let owner: LockOwnerIdentity
  try {
    owner = await classifyOwner(info)
  } catch {
    owner = { alive: sockAnswers, identity: 'unverifiable' }
  }
  const alive = sockAnswers || owner.alive
  const lockEvidenceAt = (() => {
    const time = Date.parse(info.startedAt)
    return Number.isFinite(time) ? time : undefined
  })()
  const legacyLock = legacyLockOf(info)
  const host = {
    pid: info.pid,
    ...(info.state === undefined ? {} : { state: info.state }),
    ...(sock === '' ? {} : { sock }),
  }

  if (!alive) {
    return historySnapshot(sessionId, {
      observedAt: now,
      identity: owner.identity,
      health: 'unreachable',
      host,
      legacyLock,
      evidenceAt: lockEvidenceAt,
      reason: owner.identity === 'mismatch' ? 'stale-or-reused' : 'host-gone',
    })
  }

  return await probeAttachedHostStatus({
    sessionId,
    pid: info.pid,
    sock,
    ...(info.state === undefined ? {} : { state: info.state }),
    ...(info.agentStatus === undefined ? {} : { agentStatus: info.agentStatus }),
    identity: owner.identity,
    health: sockAnswers ? 'reachable' : 'unreachable',
    ...(info.startedAt === '' ? {} : { lockStartedAt: info.startedAt }),
  }, { ...options, now: () => now })
}
