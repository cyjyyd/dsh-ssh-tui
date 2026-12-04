/**
 * Bounded, default-off, process-local observation sideband for the Windows
 * first-save lifecycle (issue #94, DEV091WINOBS1).
 *
 * This is diagnostic instrumentation, not product telemetry. It is enabled only
 * when the operator sets both `DSH_TUI_OBS=1` and an absolute
 * `DSH_TUI_OBS_DIR`; otherwise every call is a no-op and no directory or file
 * is created. When enabled, each process writes at most
 * `OBSERVATION_MAX_EVENTS` fixed-schema JSON lines (64 KiB) to its own file.
 * Events carry only fixed enums, booleans and bounded integers: no paths,
 * stacks, environment values, transcript or configuration content.
 *
 * Fail-closed means an observation write never changes the caller's behavior:
 * every filesystem error disables the sideband and is swallowed. A partial or
 * missing file is evidence of `UNKNOWN`, never of success.
 *
 * The HMR watcher/reconcile boundary lives in the upstream `dsh-hmr` package.
 * It is deliberately not wrapped or monkey-patched; the bundle marks it
 * `NOT_MEASURED` (see `scripts/tui-setup-probe.mjs`).
 *
 * @module dsh-ssh-tui/observation
 */
import { randomBytes } from 'node:crypto'
import { appendFileSync, mkdirSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'

/** Schema of one JSON line. Bump only when a consumer has to change. */
export const OBSERVATION_SCHEMA = 'dsh-ssh-tui/tui-observation/v1'
/** Enables the sideband. Anything except the exact string `1` is off. */
export const OBSERVATION_ENV = 'DSH_TUI_OBS'
/** Directory that receives one file per process. Must be absolute when set. */
export const OBSERVATION_DIR_ENV = 'DSH_TUI_OBS_DIR'
/** Hard per-process event bound. */
export const OBSERVATION_MAX_EVENTS = 256
/** Hard per-process byte bound, including the truncation marker. */
export const OBSERVATION_MAX_BYTES = 64 * 1024
/** Room kept for the final `observation.truncated` record. */
const OBSERVATION_RESERVE_BYTES = 512

export type ObservationRole = 'launcher' | 'host'

export type ObservationOutcome =
  | 'present'
  | 'written'
  | 'failed'
  | 'ok'
  | 'error'
  | 'nested'
  | 'disposed'
  | 'peer-vanished'

export type ObservationReason = 'goodbye' | 'host-closed' | 'signal' | 'replaced' | 'unknown'

/** The complete event vocabulary. This list is part of the schema. */
export const OBSERVATION_EVENT_NAMES = [
  'onboard.enter',
  'onboard.finish.enter',
  'onboard.patch.before',
  'onboard.patch.after',
  'onboard.paint.before',
  'onboard.paint.after',
  'onboard.exit',
  'onboard.hmr.enter',
  'onboard.hmr.skip',
  'onboard.hmr.exit',
  'onboard.hmr.error',
  'display.detach.enter',
  'display.detach.skip',
  'display.detach.exit',
  'tui.dispose.enter',
  'tui.dispose.detach.after',
  'tui.dispose.host.before',
  'tui.dispose.host.after',
  'tui.dispose.exit',
  'relay.start',
  'relay.exit',
  'relay.host_closed',
  'relay.error',
  'launcher.exit.request',
  'process.exit',
  'observation.truncated',
] as const

export type ObservationEventName = (typeof OBSERVATION_EVENT_NAMES)[number]

export type ObservationFieldName =
  | 'hmr'
  | 'started'
  | 'lineMode'
  | 'detached'
  | 'host'
  | 'recovered'
  | 'announce'
  | 'outcome'
  | 'reason'
  | 'code'
  | 'elapsedMs'
  | 'dialogs'
  | 'dropped'

/** Every event and the only fields it may carry. */
const EVENT_FIELDS: Record<ObservationEventName, readonly ObservationFieldName[]> = {
  'onboard.enter': ['hmr'],
  'onboard.finish.enter': [],
  'onboard.patch.before': [],
  'onboard.patch.after': ['outcome'],
  'onboard.paint.before': [],
  'onboard.paint.after': [],
  'onboard.exit': ['outcome'],
  'onboard.hmr.enter': [],
  'onboard.hmr.skip': [],
  'onboard.hmr.exit': ['outcome'],
  'onboard.hmr.error': ['outcome', 'started'],
  'display.detach.enter': ['lineMode', 'detached'],
  'display.detach.skip': ['lineMode', 'detached'],
  'display.detach.exit': ['lineMode'],
  'tui.dispose.enter': ['host', 'dialogs'],
  'tui.dispose.detach.after': [],
  'tui.dispose.host.before': ['host'],
  'tui.dispose.host.after': ['outcome'],
  'tui.dispose.exit': [],
  'relay.start': ['announce'],
  'relay.exit': ['reason', 'elapsedMs', 'recovered'],
  'relay.host_closed': ['elapsedMs', 'recovered'],
  'relay.error': ['outcome', 'elapsedMs'],
  'launcher.exit.request': ['code', 'reason'],
  'process.exit': ['code'],
  'observation.truncated': ['dropped'],
}

/** Fields every emitted record of an event must carry. */
const EVENT_REQUIRED: Record<ObservationEventName, readonly ObservationFieldName[]> = {
  'onboard.enter': ['hmr'],
  'onboard.finish.enter': [],
  'onboard.patch.before': [],
  'onboard.patch.after': ['outcome'],
  'onboard.paint.before': [],
  'onboard.paint.after': [],
  'onboard.exit': ['outcome'],
  'onboard.hmr.enter': [],
  'onboard.hmr.skip': [],
  'onboard.hmr.exit': ['outcome'],
  'onboard.hmr.error': ['outcome', 'started'],
  'display.detach.enter': ['lineMode', 'detached'],
  'display.detach.skip': ['lineMode', 'detached'],
  'display.detach.exit': ['lineMode'],
  'tui.dispose.enter': ['host', 'dialogs'],
  'tui.dispose.detach.after': [],
  'tui.dispose.host.before': ['host'],
  'tui.dispose.host.after': ['outcome'],
  'tui.dispose.exit': [],
  'relay.start': ['announce'],
  'relay.exit': ['reason', 'elapsedMs', 'recovered'],
  'relay.host_closed': ['elapsedMs', 'recovered'],
  'relay.error': ['outcome', 'elapsedMs'],
  'launcher.exit.request': ['code', 'reason'],
  'process.exit': ['code'],
  'observation.truncated': ['dropped'],
}

const BOOLEAN_FIELDS = new Set<ObservationFieldName>(['hmr', 'started', 'lineMode', 'detached', 'host', 'recovered', 'announce'])
const OUTCOMES = new Set<string>(['present', 'written', 'failed', 'ok', 'error', 'nested', 'disposed', 'peer-vanished'])
const REASONS = new Set<string>(['goodbye', 'host-closed', 'signal', 'replaced', 'unknown'])
const EVENT_SET = new Set<string>(OBSERVATION_EVENT_NAMES)
const PROC_PATTERN = /^[0-9a-f]{16}$/u

export interface ObservationFields {
  hmr?: boolean
  started?: boolean
  lineMode?: boolean
  detached?: boolean
  host?: boolean
  recovered?: boolean
  announce?: boolean
  outcome?: ObservationOutcome
  reason?: ObservationReason
  code?: number
  elapsedMs?: number
  dialogs?: number
  dropped?: number
}

export interface ObservationEvent {
  schema: typeof OBSERVATION_SCHEMA
  seq: number
  /** Process-local monotonic milliseconds since this module loaded. */
  t: number
  role: ObservationRole
  /** Random per-process nonce; groups one file without an identity. */
  proc: string
  ev: ObservationEventName
  f: Partial<ObservationFields>
}

interface ObservationState {
  enabled: boolean
  disabled: boolean
  truncated: boolean
  seq: number
  events: number
  bytes: number
  invalid: number
  dropped: number
  role: ObservationRole
  proc: string
  dir: string | undefined
  file: string | undefined
  created: boolean
  startedAt: bigint
}

function enabledFromEnv(env: NodeJS.ProcessEnv): boolean {
  return env[OBSERVATION_ENV] === '1'
    && typeof env[OBSERVATION_DIR_ENV] === 'string'
    && (env[OBSERVATION_DIR_ENV] ?? '').length > 0
    && isAbsolute(env[OBSERVATION_DIR_ENV] ?? '')
}

function createState(env: NodeJS.ProcessEnv = process.env): ObservationState {
  const enabled = enabledFromEnv(env)
  const host = env.DSH_TUI_HOST === '1' || env.DSH_TUI_HOST === 'true'
  return {
    enabled,
    disabled: false,
    truncated: false,
    seq: 0,
    events: 0,
    bytes: 0,
    invalid: 0,
    dropped: 0,
    role: host ? 'host' : 'launcher',
    proc: enabled ? randomBytes(8).toString('hex') : '',
    dir: enabled ? env[OBSERVATION_DIR_ENV] : undefined,
    file: undefined,
    created: false,
    startedAt: process.hrtime.bigint(),
  }
}

let state = createState()
let exitHookRegistered = false

function registerExitHook(): void {
  if (!state.enabled || exitHookRegistered) return
  exitHookRegistered = true
  process.once('exit', code => {
    observe('process.exit', { code: Number.isInteger(code) ? code : 0 })
  })
}

function ensureFile(): boolean {
  if (state.file !== undefined) return true
  const dir = state.dir
  if (dir === undefined) {
    state.disabled = true
    return false
  }
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    state.file = join(dir, `obs-${state.role}-${state.proc}.jsonl`)
    return true
  } catch {
    state.disabled = true
    return false
  }
}

function appendLine(line: string): boolean {
  if (!ensureFile() || state.file === undefined) return false
  try {
    // `wx` makes the first write own the file; a stale nonce collision must
    // disable the sideband instead of appending events with a restarted seq.
    appendFileSync(state.file, line, {
      encoding: 'utf8',
      mode: 0o600,
      flag: state.created ? 'a' : 'wx',
    })
    state.created = true
    return true
  } catch {
    state.disabled = true
    return false
  }
}

function boundDropped(value: number): number {
  return Math.max(0, Math.min(1_000_000, Math.floor(value)))
}

function currentT(): number {
  return Number((process.hrtime.bigint() - state.startedAt) / 1_000_000n)
}

function writeTruncated(): void {
  if (state.truncated || state.disabled) return
  state.truncated = true
  const record: ObservationEvent = {
    schema: OBSERVATION_SCHEMA,
    seq: state.seq,
    t: currentT(),
    role: state.role,
    proc: state.proc,
    ev: 'observation.truncated',
    f: { dropped: boundDropped(state.dropped) },
  }
  const line = `${JSON.stringify(record)}\n`
  if (appendLine(line)) {
    state.seq += 1
    state.events += 1
    state.bytes += Buffer.byteLength(line)
  }
}

function validateField(field: ObservationFieldName, value: unknown): boolean {
  if (BOOLEAN_FIELDS.has(field)) return typeof value === 'boolean'
  if (field === 'outcome') return typeof value === 'string' && OUTCOMES.has(value)
  if (field === 'reason') return typeof value === 'string' && REASONS.has(value)
  if (field === 'code') return Number.isInteger(value) && (value as number) >= -1 && (value as number) <= 255
  if (field === 'elapsedMs') return Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 3_600_000
  if (field === 'dialogs') return Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 64
  if (field === 'dropped') return Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 1_000_000
  return false
}

/** Keep only the event's fixed fields; an unexpected key drops the event. */
function normalizeFields(event: ObservationEventName, fields: ObservationFields): Partial<ObservationFields> | undefined {
  const allowed = EVENT_FIELDS[event]
  const normalized: Partial<ObservationFields> = {}
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue
    if (!allowed.includes(key as ObservationFieldName)) return undefined
    if (!validateField(key as ObservationFieldName, value)) return undefined
    ;(normalized as Record<string, unknown>)[key] = value
  }
  return normalized
}

/**
 * Record one fixed-category event. Never throws and never changes behavior.
 *
 * @param event - One of `OBSERVATION_EVENT_NAMES`.
 * @param fields - Only the fields declared for that event; anything else drops
 *   the event rather than writing a non-schema record.
 */
export function observe(event: ObservationEventName, fields: ObservationFields = {}): void {
  if (!state.enabled || state.disabled) return
  if (state.truncated) {
    state.dropped = boundDropped(state.dropped + 1)
    return
  }
  registerExitHook()
  const normalized = normalizeFields(event, fields)
  if (normalized === undefined) {
    state.invalid += 1
    return
  }
  const record: ObservationEvent = {
    schema: OBSERVATION_SCHEMA,
    seq: state.seq,
    t: currentT(),
    role: state.role,
    proc: state.proc,
    ev: event,
    f: normalized,
  }
  const line = `${JSON.stringify(record)}\n`
  const lineBytes = Buffer.byteLength(line)
  if (state.events >= OBSERVATION_MAX_EVENTS
    || state.bytes + lineBytes > OBSERVATION_MAX_BYTES - OBSERVATION_RESERVE_BYTES) {
    state.dropped = boundDropped(state.dropped + 1)
    writeTruncated()
    return
  }
  if (!appendLine(line)) return
  state.seq += 1
  state.events += 1
  state.bytes += lineBytes
}

export interface ObservationValidation {
  ok: boolean
  /** Fixed class only; never a value from the document. */
  error?: string
  events: ObservationEvent[]
  bytes: number
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Validate one process file before it can enter an evidence bundle.
 *
 * The validator is intentionally strict: exactly the seven top-level keys,
 * contiguous `seq` starting at 0, non-decreasing monotonic `t`, fixed event
 * names and event-specific fields. A failure is a class string, not the value,
 * so a malformed file cannot leak its content into a receipt or artifact.
 */
export function parseObservationText(
  text: string,
  options: { maxBytes?: number } = {},
): ObservationValidation {
  const maxBytes = options.maxBytes ?? OBSERVATION_MAX_BYTES
  const bytes = Buffer.byteLength(text)
  if (bytes === 0) return { ok: false, error: 'empty', events: [], bytes }
  if (bytes > maxBytes) return { ok: false, error: 'too-large', events: [], bytes }
  const lines = text.split('\n')
  if (lines.at(-1) === '') lines.pop()
  if (lines.length === 0) return { ok: false, error: 'empty', events: [], bytes }
  if (lines.length > OBSERVATION_MAX_EVENTS + 1) return { ok: false, error: 'too-many-events', events: [], bytes }
  const events: ObservationEvent[] = []
  let previousT = -1
  for (const [index, line] of lines.entries()) {
    let value: unknown
    try {
      value = JSON.parse(line)
    } catch {
      return { ok: false, error: 'invalid-json', events: [], bytes }
    }
    if (!isPlainObject(value)) return { ok: false, error: 'not-an-object', events: [], bytes }
    const keys = Object.keys(value)
    if (keys.length !== 7
      || !keys.includes('schema')
      || !keys.includes('seq')
      || !keys.includes('t')
      || !keys.includes('role')
      || !keys.includes('proc')
      || !keys.includes('ev')
      || !keys.includes('f')) {
      return { ok: false, error: 'schema-keys', events: [], bytes }
    }
    if (value.schema !== OBSERVATION_SCHEMA) return { ok: false, error: 'schema-id', events: [], bytes }
    if (value.seq !== index) return { ok: false, error: 'sequence', events: [], bytes }
    if (!Number.isInteger(value.t) || (value.t as number) < 0 || (value.t as number) < previousT) {
      return { ok: false, error: 'monotonic-time', events: [], bytes }
    }
    previousT = value.t as number
    if (value.role !== 'launcher' && value.role !== 'host') return { ok: false, error: 'role', events: [], bytes }
    if (typeof value.proc !== 'string' || !PROC_PATTERN.test(value.proc)) {
      return { ok: false, error: 'process-nonce', events: [], bytes }
    }
    if (typeof value.ev !== 'string' || !EVENT_SET.has(value.ev)) {
      return { ok: false, error: 'event', events: [], bytes }
    }
    if (value.ev === 'observation.truncated' && index !== lines.length - 1) {
      return { ok: false, error: 'truncation-position', events: [], bytes }
    }
    if (!isPlainObject(value.f)) return { ok: false, error: 'fields', events: [], bytes }
    const allowed = EVENT_FIELDS[value.ev as ObservationEventName]
    for (const [key, fieldValue] of Object.entries(value.f)) {
      if (!allowed.includes(key as ObservationFieldName)) return { ok: false, error: 'field-name', events: [], bytes }
      if (!validateField(key as ObservationFieldName, fieldValue)) {
        return { ok: false, error: 'field-value', events: [], bytes }
      }
    }
    for (const key of EVENT_REQUIRED[value.ev as ObservationEventName]) {
      if (!(key in value.f)) return { ok: false, error: 'field-required', events: [], bytes }
    }
    events.push(value as unknown as ObservationEvent)
  }
  if (events.at(-1)?.ev !== 'observation.truncated' && events.length > OBSERVATION_MAX_EVENTS) {
    return { ok: false, error: 'too-many-events', events: [], bytes }
  }
  return { ok: true, events, bytes }
}

export interface ObservationSummary {
  events: number
  seqStart: number
  seqEnd: number
  truncated: boolean
  counts: Record<string, number>
}

/** Fixed-shape summary; counts are event names from the schema. */
export function summarizeObservation(events: readonly ObservationEvent[]): ObservationSummary {
  const counts: Record<string, number> = {}
  for (const event of events) counts[event.ev] = (counts[event.ev] ?? 0) + 1
  return {
    events: events.length,
    seqStart: events[0]?.seq ?? -1,
    seqEnd: events.at(-1)?.seq ?? -1,
    truncated: (counts['observation.truncated'] ?? 0) > 0,
    counts,
  }
}

/** Test-only reset. Production reads the environment once at load. */
export function resetObservationForTests(env: NodeJS.ProcessEnv = process.env): void {
  state = createState(env)
}

/** Test-only readback; the probe never needs this. */
export function observationStateForTests(): {
  enabled: boolean
  disabled: boolean
  truncated: boolean
  seq: number
  events: number
  bytes: number
  invalid: number
  dropped: number
  role: ObservationRole
  file: string | undefined
} {
  return {
    enabled: state.enabled,
    disabled: state.disabled,
    truncated: state.truncated,
    seq: state.seq,
    events: state.events,
    bytes: state.bytes,
    invalid: state.invalid,
    dropped: state.dropped,
    role: state.role,
    file: state.file,
  }
}
