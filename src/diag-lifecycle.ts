/**
 * Diagnostic-only structured lifecycle trace (RC4-DIAG.R5).
 *
 * Enabled only when `DSH_TUI_DIAG_FILE` names a writable base path. Each process
 * writes its OWN file — `<base>.<role>.<pid>.jsonl` — so Host and Launcher
 * processes cannot interleave records.
 *
 * Records internal stage names, state, timestamps and error classes only; never
 * credentials, API keys, configuration content or absolute user paths. Event calls
 * serialize into a small in-memory batch which is appended asynchronously at short
 * intervals. This avoids synchronous filesystem I/O on the paint/socket hot path.
 * A final synchronous append is used only for the small remainder at process exit.
 * Write failures are swallowed and cannot change the probe's exit result.
 */
import { appendFile, appendFileSync } from 'node:fs'
import process from 'node:process'

type Role = 'host' | 'launcher' | 'unknown'

const BASE = process.env.DSH_TUI_DIAG_FILE
const CORRELATION = process.env.DSH_TUI_DIAG_CORRELATION ?? ''
const STARTED = process.hrtime.bigint()
const FLUSH_INTERVAL_MS = 10
const MAX_BATCH_BYTES = 64 * 1024

// The role is corrected once the process knows what it is; until then a call site
// may name it, and its own record is filed under whatever role is current.
let currentRole: Role = 'unknown'
let file: string | undefined
let exitHookInstalled = false
let pending = ''
let writeInFlight = false
let flushTimer: NodeJS.Timeout | undefined

/** True when this process was asked to record a lifecycle trace. */
export const diagEnabled = typeof BASE === 'string' && BASE !== ''

function fileFor(role: Role): string {
  return `${BASE as string}.${role}.${process.pid}.jsonl`
}

/** The role this process believes it has, for callers that record derived facts. */
export function diagRole(): Role {
  return currentRole
}

function scheduleFlush(): void {
  if (!diagEnabled || flushTimer !== undefined) return
  flushTimer = setTimeout(() => {
    flushTimer = undefined
    flushAsync()
  }, FLUSH_INTERVAL_MS)
  flushTimer.unref()
}

/** Append the current batch without blocking the event loop. */
function flushAsync(): void {
  if (!diagEnabled || writeInFlight || pending.length === 0) return
  const target = file ?? fileFor(currentRole)
  const batch = pending
  pending = ''
  writeInFlight = true
  appendFile(target, batch, () => {
    writeInFlight = false
    if (pending.length > 0) scheduleFlush()
  })
}

/**
 * Declare this process's role. The first call pins the file; later calls only
 * relabel subsequent records, so a launcher that later becomes a host does not
 * rewrite history.
 */
export function setDiagRole(role: 'host' | 'launcher'): void {
  if (!diagEnabled) return
  currentRole = role
  file ??= fileFor(role)
  if (!exitHookInstalled) {
    exitHookInstalled = true
    diag(role, 'process.start', {
      ppid: process.ppid,
      bootstrap_pid: process.ppid,
      node: process.version,
      platform: process.platform,
    })
    process.on('beforeExit', () => {
      if (flushTimer !== undefined) {
        clearTimeout(flushTimer)
        flushTimer = undefined
      }
      flushAsync()
    })
    process.on('exit', code => {
      diag(role, 'process.exit', { exit_code: code, termination: 'exit-hook' })
      if (flushTimer !== undefined) {
        clearTimeout(flushTimer)
        flushTimer = undefined
      }
      if (pending.length > 0) {
        try {
          appendFileSync(file as string, pending)
          pending = ''
        } catch {
          // Diagnostics must never take the process down.
        }
      }
    })
  }
}

/**
 * Buffer one sanitised lifecycle record and schedule a short asynchronous flush.
 * @param role - which side is speaking when no role was declared yet.
 * @param event - internal stage name.
 * @param fields - already-sanitised facts for this stage.
 */
export function diag(role: 'host' | 'launcher', event: string, fields: Record<string, unknown> = {}): void {
  if (!diagEnabled) return
  const effective: Role = currentRole === 'unknown' ? role : currentRole
  let line: string
  try {
    line = `${JSON.stringify({
      ts_utc: new Date().toISOString(),
      monotonic_ms: Number((process.hrtime.bigint() - STARTED) / 1_000_000n),
      pid: process.pid,
      ppid: process.ppid,
      process_role: effective,
      event,
      correlation_id: CORRELATION,
      ...fields,
    })}\n`
  } catch {
    return
  }
  pending += line
  if (pending.length >= MAX_BATCH_BYTES) flushAsync()
  else scheduleFlush()
}

/** A bounded error class: the `code` when there is one, else the constructor name. */
export function diagErrorClass(error: unknown): string {
  if (typeof error !== 'object' || error === null) return 'UNKNOWN'
  const code = (error as { code?: unknown }).code
  if (typeof code === 'string' && /^[A-Z0-9_]{1,32}$/u.test(code)) return code
  const name = (error as { name?: unknown }).name
  return typeof name === 'string' && /^[A-Za-z]{1,32}$/u.test(name) ? name : 'UNKNOWN'
}
