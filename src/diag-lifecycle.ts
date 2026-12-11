/**
 * Diagnostic-only structured lifecycle trace (RC4-DIAG.R4).
 *
 * Enabled only when `DSH_TUI_DIAG_FILE` names a writable base path. Each process
 * writes its OWN file — `<base>.<role>.jsonl` — so the Host and the Launcher can
 * never interleave records in one stream.
 *
 * Records internal stage names, state, timestamps and error classes only; never
 * credentials, API keys, configuration content or absolute user paths. Event calls
 * serialize into a bounded in-memory buffer; one synchronous append happens from
 * the process exit hook. This avoids per-frame filesystem I/O while preserving
 * timestamps and ordering. The exit hook is an `exit` listener, never a signal
 * handler. A write failure is swallowed and cannot change the probe's exit result.
 */
import { appendFileSync } from 'node:fs'
import process from 'node:process'

type Role = 'host' | 'launcher' | 'unknown'

const BASE = process.env.DSH_TUI_DIAG_FILE
const CORRELATION = process.env.DSH_TUI_DIAG_CORRELATION ?? ''
const STARTED = process.hrtime.bigint()
const MAX_RECORDS = 20_000

// The role is corrected once the process knows what it is; until then a call site
// may name it, and its own record is filed under whatever role is current.
let currentRole: Role = 'unknown'
let file: string | undefined
let exitHookInstalled = false
let flushed = false
let droppedRecords = 0
const records: string[] = []

/** True when this process was asked to record a lifecycle trace. */
export const diagEnabled = typeof BASE === 'string' && BASE !== ''

function fileFor(role: Role): string {
  return `${BASE as string}.${role}.jsonl`
}

/** The role this process believes it has, for callers that record derived facts. */
export function diagRole(): Role {
  return currentRole
}

/** Flush the trace once, at process exit, rather than doing I/O on the hot path. */
function flush(): void {
  if (!diagEnabled || flushed) return
  flushed = true
  const target = file ?? fileFor(currentRole)
  if (droppedRecords > 0) {
    try {
      records.push(`${JSON.stringify({
        ts_utc: new Date().toISOString(),
        monotonic_ms: Number((process.hrtime.bigint() - STARTED) / 1_000_000n),
        pid: process.pid,
        ppid: process.ppid,
        process_role: currentRole,
        event: 'trace.truncated',
        correlation_id: CORRELATION,
        dropped_records: droppedRecords,
      })}\n`)
    } catch {
      // A summary record is best-effort too.
    }
  }
  try {
    appendFileSync(target, records.join(''))
  } catch {
    // Diagnostics must never take the process down.
  }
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
    process.on('exit', code => {
      diag(role, 'process.exit', { exit_code: code, termination: 'exit-hook' })
      flush()
    })
  }
}

/**
 * Buffer one sanitised lifecycle record without touching the filesystem.
 * @param role - which side is speaking when no role was declared yet.
 * @param event - internal stage name.
 * @param fields - already-sanitised facts for this stage.
 */
export function diag(role: 'host' | 'launcher', event: string, fields: Record<string, unknown> = {}): void {
  if (!diagEnabled || flushed) return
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
  if (records.length >= MAX_RECORDS) {
    droppedRecords += 1
    return
  }
  records.push(line)
}

/** A bounded error class: the `code` when there is one, else the constructor name. */
export function diagErrorClass(error: unknown): string {
  if (typeof error !== 'object' || error === null) return 'UNKNOWN'
  const code = (error as { code?: unknown }).code
  if (typeof code === 'string' && /^[A-Z0-9_]{1,32}$/u.test(code)) return code
  const name = (error as { name?: unknown }).name
  return typeof name === 'string' && /^[A-Za-z]{1,32}$/u.test(name) ? name : 'UNKNOWN'
}
