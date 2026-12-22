/**
 * Durable, bounded spool for remote diagnostics.
 *
 * One bundle per directory; `receipt.json` is the state machine and is written
 * atomically. A single-consumer lease prevents two TUI processes from uploading
 * the same bundle. Entries are bound to a destination fingerprint so changing
 * the endpoint or credential pins can never auto-send an old queue to a new
 * destination.
 */
import { constants } from 'node:fs'
import { chmod, link, lstat, mkdir, open, readdir, readFile, readlink, rename, rm, unlink } from 'node:fs/promises'
import { basename, dirname, join, sep } from 'node:path'
import { tmpdir } from 'node:os'
import { randomBytes } from 'node:crypto'
import {
  DEFAULT_BLOCKED_MAX_AGE_MS,
  DEFAULT_MAX_SPOOL_BYTES,
  DEFAULT_MAX_SPOOL_ENTRIES,
  DEFAULT_SPOOL_MAX_AGE_MS,
  DEFAULT_VERIFIED_MAX_AGE_MS,
  DiagnosticsError,
  RECEIPT_SCHEMA,
  type DiagnosticReceipt,
  type DiagnosticsConfig,
  type PreparedBundle,
  type RemoteLocator,
  type SpoolFailReason,
} from './types.js'
import { canonicalJson, sha256Hex } from './crypto.js'

const FILE_MODE = 0o600
const DIR_MODE = 0o700
const MAX_RECEIPT_BYTES = 64 * 1024
/**
 * Entry payloads are written into a private staging directory and published
 * with one rename, so the advisory admission lock never spans four fsyncs. The
 * prefix cannot match `BUNDLE_ID`, so `list()` and `usage()` ignore it: a
 * staging directory is not evidence and never counts against either cap.
 */
const STAGING_PREFIX = '.staging-'
/** A staging directory older than this was abandoned by a crashed publisher. */
const STAGING_MAX_AGE_MS = 30 * 60_000

export interface Lease {
  owner: string
  expiresAt: number
  path: string
}

export interface SpoolEntry {
  bundleId: string
  dir: string
  receipt: DiagnosticReceipt
}

export interface SpoolOptions {
  now?: () => number
  random?: () => number
  leaseTtlMs?: number
  /**
   * Grace before a successfully verified original spool entry may retire.
   * Defaults to the seven-day spool retention.
   */
  verifiedOriginalRetentionMs?: number
  /** Bounded dedupe window counted from retirement (default: 30 days). */
  retiredMaxAgeMs?: number
  /** Count cap for compact retired receipts; active entries stay under maxSpoolEntries. */
  retiredMaxEntries?: number
  /** Byte cap for compact retired receipts, counted in the spool byte budget. */
  retiredMaxBytes?: number
}

export interface VerifiedLimits {
  maxEntries?: number
  maxBytes?: number
  /** Explicit local retention for verified copies (default 30 days). */
  maxAgeMs?: number
}

const BUNDLE_ID = /^[0-9]{8}-[0-9]{6}-[0-9]{3}-[0-9a-f]{16}$/
const FAILURE_ID = /^[0-9a-f]{64}$/
const RETIRED_SCHEMA = 'dsh-ssh-tui/diagnostics-retired-receipt/v1'
const RETIRED_DIR = '.retired'
const RETIRED_TEMP_MAX_AGE_MS = 60 * 60 * 1000
const DEFAULT_RETIRED_MAX_ENTRIES = 512
const DEFAULT_RETIRED_MAX_BYTES = 2 * 1024 * 1024

interface RetiredRecord {
  schema: typeof RETIRED_SCHEMA
  retiredAt: string
  /** Compact immutable copy of the successful receipt; payload bytes are gone. */
  receipt: DiagnosticReceipt
  receiptSha256: string
  /** Independent digest of the verified-copy receipt that authorized retirement. */
  verifiedReceiptSha256: string
}

function isRetiredRecord(value: unknown): value is RetiredRecord {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  return record.schema === RETIRED_SCHEMA &&
    typeof record.retiredAt === 'string' &&
    typeof record.receiptSha256 === 'string' &&
    /^[0-9a-f]{64}$/.test(record.receiptSha256) &&
    typeof record.verifiedReceiptSha256 === 'string' &&
    /^[0-9a-f]{64}$/.test(record.verifiedReceiptSha256) &&
    record.receipt !== null && typeof record.receipt === 'object'
}

/**
 * Effective age anchor for a compact tombstone. The bounded dedupe window
 * starts when the original actually retires, not when its verified copy was
 * produced; using the copy age would make a delayed retirement create a
 * tombstone that is already expired. A malformed/missing `retiredAt` falls
 * back to the verified-copy timestamp, and the caller refuses retirement when
 * even that fallback is outside the window.
 */
function retiredBasis(record: RetiredRecord): number {
  const retiredAt = Date.parse(record.retiredAt)
  const verifiedAt = Date.parse(record.receipt.verifiedAt ?? record.receipt.updatedAt)
  if (!Number.isFinite(retiredAt)) return verifiedAt
  if (!Number.isFinite(verifiedAt)) return retiredAt
  return Math.max(retiredAt, verifiedAt)
}

async function ensureDir(path: string): Promise<void> {
  await mkdir(path, { recursive: true, mode: DIR_MODE })
  try {
    await chmod(path, DIR_MODE)
  } catch {
    // Windows has advisory modes; the directory ACL is the real boundary there.
  }
}

export async function writeAtomic(path: string, data: Buffer | string, mode = FILE_MODE): Promise<void> {
  const tmp = `${path}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
  let handle: Awaited<ReturnType<typeof open>> | undefined
  try {
    handle = await open(tmp, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, mode)
    await handle.writeFile(data)
    await handle.sync()
    await handle.close()
    handle = undefined
    if (process.platform === 'win32') {
      // Windows cannot atomically replace an existing file with rename(); remove
      // the old receipt first. The write is still single-consumer (lease).
      await rm(path, { force: true })
    }
    await rename(tmp, path)
  } catch (error) {
    if (handle !== undefined) await handle.close().catch(() => {})
    await unlink(tmp).catch(() => {})
    throw error instanceof DiagnosticsError ? error : spoolError('io-error', { cause: error })
  }
}

async function writeJson(path: string, value: unknown): Promise<void> {
  await writeAtomic(path, `${canonicalJson(value)}\n`)
}

/** Recount a directory tree the same way admission does; never follow links. */
async function treeBytes(root: string, depth = 0): Promise<number> {
  if (depth > 3) return 0
  let bytes = 0
  for (const child of await readdir(root).catch(() => [] as string[])) {
    const childPath = join(root, child)
    const info = await lstat(childPath).catch(() => undefined)
    if (info === undefined || info.isSymbolicLink()) continue
    if (info.isDirectory()) bytes += await treeBytes(childPath, depth + 1)
    else if (info.isFile()) bytes += info.size
  }
  return bytes
}

async function readRegularFile(path: string): Promise<Buffer> {
  const info = await lstat(path).catch(() => undefined)
  if (info === undefined || !info.isFile() || info.isSymbolicLink()) throw new DiagnosticsError('INTEGRITY_FAILED')
  try {
    return await readFile(path)
  } catch {
    throw new DiagnosticsError('INTEGRITY_FAILED')
  }
}

function sameRemote(a: RemoteLocator, b: RemoteLocator): boolean {
  return a.endpointId === b.endpointId &&
    a.port === b.port &&
    a.bundleId === b.bundleId &&
    a.manifestSha256 === b.manifestSha256 &&
    a.envelopeSha256 === b.envelopeSha256 &&
    a.archiveSha256 === b.archiveSha256 &&
    a.archiveBytes === b.archiveBytes
}

/**
 * Cross-process admission lock.
 *
 * The canonical lock path is a hard link to a fully-written owner record. The
 * record is only linked after it is durable, so a canonical lock is never
 * observed half-written. An owner is never displaced because of its age: a
 * live or unknown owner is waited on for the bounded 2 s window and then the
 * caller fails closed with the original evidence intact.
 *
 * Liveness requires one positively identified observation domain: the same
 * boot id and the same PID namespace, plus a syntactically valid
 * `/proc/<pid>/stat` record. A missing field, malformed encoding, different
 * boot/namespace or denied proc read is `unknown`, never abandonment.
 *
 * Every mutation of the canonical path is serialised by a short transition
 * lock (itself published as a hard link). Release and reclamation rename the
 * canonical link only inside that transition, verify the captured inode and
 * token, and restore a replaced successor before the transition is released.
 * This is not an atomic compare-and-swap: an out-of-protocol writer that
 * ignores the transition can still race the final restore, so such a capture
 * is kept as an orphan and never unlinked. If a process crashes while holding
 * the transition, automatic recovery is intentionally refused; docs/diagnostics.md
 * records the manual recovery boundary.
 */
const LOCK_OWNER_SCHEMA = 'dsh-ssh-tui/diagnostics-admission-owner/v2'
const LOCK_OWNER_MAX_BYTES = 4 * 1024
const LOCK_POLL_MS = 10
const LOCK_WAIT_MS = 2_000
const LOCK_TRANSITION = '.transition'
const LOCK_TOKEN = /^[0-9a-f]{32}$/
const LOCK_START_TIME = /^(0|[1-9][0-9]{0,15})$/
const LOCK_BOOT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const LOCK_PID_NS = /^pid:\[[0-9]{1,20}\]$/

interface LockOwnerRecord {
  schema: typeof LOCK_OWNER_SCHEMA
  token: string
  pid: number
  /** Linux /proc/<pid>/stat field 22; null where the platform has no proof. */
  startTime: string | null
  /** Linux boot id; null where the platform has no proof. */
  bootId: string | null
  /** Linux PID namespace marker; null where the platform has no proof. */
  pidNs: string | null
  createdAt: string
}

type LockLiveness = 'live' | 'abandoned' | 'unknown'

export type LockProcObservation =
  | { kind: 'ok'; state: string; startTime: string }
  | { kind: 'absent' }
  | { kind: 'denied'; code: string }
  | { kind: 'invalid' }
  | { kind: 'error'; code: string }

export interface LockObservation {
  bootId: string | null
  pidNs: string | null
  proc: LockProcObservation
}

type AdmissionLockProbePoint = 'release:owner-checked' | 'reclaim:owner-checked' | 'acquire:linked'
type AdmissionLockProbe = (point: AdmissionLockProbePoint) => void | Promise<void>

let admissionLockProbe: { probe: AdmissionLockProbe; path?: string } | undefined

/**
 * Deterministic test observation point between an owner check and a
 * destructive rename. Production code never installs a probe; lifecycle tests
 * use it to inject an external replacement at the exact non-atomic interval.
 *
 * `path` scopes the hook to one canonical lock. An omitted path keeps the
 * historical process-wide hook so older tests still fire.
 */
export function setAdmissionLockProbeForTest(
  probe: AdmissionLockProbe | undefined,
  path?: string,
): void {
  admissionLockProbe = probe === undefined ? undefined : { probe, path }
}

async function runLockProbe(point: AdmissionLockProbePoint, path: string): Promise<void> {
  if (admissionLockProbe === undefined) return
  if (admissionLockProbe.path !== undefined && admissionLockProbe.path !== path) return
  await admissionLockProbe.probe(point)
}

const INSPECT_RETRY_ATTEMPTS = 4
const INSPECT_RETRY_MS = 15

function spoolError(
  reason: SpoolFailReason,
  extra: {
    cause?: unknown
    inspectKind?: string
    elapsedMs?: number
    lockName?: string
  } = {},
): DiagnosticsError {
  return new DiagnosticsError('SPOOL_FAILED', { reason, ...extra })
}

function lockNameOf(path: string): string {
  return basename(path)
}

async function delayMs(ms: number): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, ms))
}

async function lstatRetry(path: string): Promise<Awaited<ReturnType<typeof lstat>> | undefined> {
  let last: unknown
  for (let attempt = 0; attempt < INSPECT_RETRY_ATTEMPTS; attempt += 1) {
    try {
      return await lstat(path)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
      last = error
      if (attempt + 1 < INSPECT_RETRY_ATTEMPTS) await delayMs(INSPECT_RETRY_MS)
    }
  }
  throw last
}

/** Lock artifact names only: never file bodies, never a diagnostic bundle. */
export async function listAdmissionLockArtifacts(dir: string): Promise<string[]> {
  const names = await readdir(dir).catch(() => [] as string[])
  return names.filter(name => name.includes('.admission.lock')).sort()
}

interface AdmissionLock {
  assertOwned(): Promise<void>
  release(): Promise<void>
}

function lockOwnerPath(path: string, token: string): string {
  return `${path}.owner-${token}.json`
}

function transitionPath(path: string): string {
  return `${path}${LOCK_TRANSITION}`
}

function isLockOwnerRecord(value: unknown): value is LockOwnerRecord {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  if (record.schema !== LOCK_OWNER_SCHEMA) return false
  if (typeof record.token !== 'string' || !LOCK_TOKEN.test(record.token)) return false
  if (!Number.isSafeInteger(record.pid) || (record.pid as number) <= 0 || (record.pid as number) > 0x7fffffff) {
    return false
  }
  if (record.startTime !== null &&
    (typeof record.startTime !== 'string' || !LOCK_START_TIME.test(record.startTime))) return false
  if (record.bootId !== null &&
    (typeof record.bootId !== 'string' || !LOCK_BOOT_ID.test(record.bootId))) return false
  if (record.pidNs !== null &&
    (typeof record.pidNs !== 'string' || !LOCK_PID_NS.test(record.pidNs))) return false
  return typeof record.createdAt === 'string' && Number.isFinite(Date.parse(record.createdAt))
}

function parseProcStat(raw: string): { state: string; startTime: string } | undefined {
  const close = raw.lastIndexOf(')')
  if (close < 0) return undefined
  const fields = raw.slice(close + 1).trim().split(/\s+/)
  // /proc/<pid>/stat field 3 is state and field 22 is starttime. After the
  // command field is removed, state is index 0 and starttime is index 19.
  if (fields.length <= 19) return undefined
  const state = fields[0]
  const startTime = fields[19]
  if (state === undefined || !/^[A-Za-z]$/.test(state)) return undefined
  if (startTime === undefined || !LOCK_START_TIME.test(startTime)) return undefined
  return { state, startTime }
}

interface ObservationDomain {
  bootId: string | null
  pidNs: string | null
}

let cachedObservationDomain: Promise<ObservationDomain> | undefined

function observationDomain(): Promise<ObservationDomain> {
  if (process.platform !== 'linux') return Promise.resolve({ bootId: null, pidNs: null })
  // The boot id and our PID namespace cannot change while this process lives.
  cachedObservationDomain ??= (async () => {
    const bootRaw = await readFile('/proc/sys/kernel/random/boot_id', 'utf8').then(
      value => value.trim(),
      () => null,
    )
    const bootId = bootRaw !== null && LOCK_BOOT_ID.test(bootRaw) ? bootRaw : null
    const pidNsRaw = await readlink('/proc/self/ns/pid').catch(() => null)
    const pidNs = pidNsRaw !== null && LOCK_PID_NS.test(pidNsRaw) ? pidNsRaw : null
    return { bootId, pidNs }
  })()
  return cachedObservationDomain
}

async function observeProc(pid: number): Promise<LockProcObservation> {
  let raw: string
  try {
    raw = await readFile(`/proc/${pid}/stat`, 'utf8')
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT') return { kind: 'absent' }
    if (code === 'EACCES' || code === 'EPERM') return { kind: 'denied', code }
    return { kind: 'error', code: code ?? 'UNKNOWN' }
  }
  const parsed = parseProcStat(raw)
  if (parsed === undefined) return { kind: 'invalid' }
  return { kind: 'ok', state: parsed.state, startTime: parsed.startTime }
}

async function processIdentity(): Promise<{
  startTime: string | null
  bootId: string | null
  pidNs: string | null
}> {
  if (process.platform !== 'linux') return { startTime: null, bootId: null, pidNs: null }
  const domain = await observationDomain()
  if (domain.bootId === null || domain.pidNs === null) {
    return { startTime: null, bootId: domain.bootId, pidNs: domain.pidNs }
  }
  const proc = await observeProc(process.pid)
  return {
    startTime: proc.kind === 'ok' ? proc.startTime : null,
    bootId: domain.bootId,
    pidNs: domain.pidNs,
  }
}

/**
 * Single classification point for an owner record plus one explicit observation.
 * Same-domain absence, a recycled starttime or a zombie is abandonment; a
 * different boot/namespace, a malformed record/stat or a denied read is unknown
 * and must never be used as permission to reclaim.
 */
export function classifyAdmissionLockOwner(owner: unknown, observation: LockObservation): LockLiveness {
  if (!isLockOwnerRecord(owner)) return 'unknown'
  if (owner.startTime === null || owner.bootId === null || owner.pidNs === null) return 'unknown'
  if (observation.bootId === null || observation.pidNs === null) return 'unknown'
  if (owner.bootId !== observation.bootId || owner.pidNs !== observation.pidNs) return 'unknown'
  const proc = observation.proc
  if (proc.kind === 'absent') return 'abandoned'
  if (proc.kind !== 'ok') return 'unknown'
  if (proc.state === 'Z' || proc.state === 'X' || proc.state === 'x') return 'abandoned'
  return proc.startTime === owner.startTime ? 'live' : 'abandoned'
}

async function lockOwnerLiveness(owner: LockOwnerRecord): Promise<LockLiveness> {
  if (process.platform !== 'linux') return 'unknown'
  const domain = await observationDomain()
  if (domain.bootId === null || domain.pidNs === null) return 'unknown'
  const proc = await observeProc(owner.pid)
  return classifyAdmissionLockOwner(owner, { ...domain, proc })
}

async function readLockOwner(path: string): Promise<LockOwnerRecord | undefined> {
  const info = await lstat(path).catch(() => undefined)
  if (info === undefined || !info.isFile() || info.isSymbolicLink()) return undefined
  if (info.size <= 0 || info.size > LOCK_OWNER_MAX_BYTES) return undefined
  try {
    const parsed: unknown = JSON.parse(await readFile(path, 'utf8'))
    return isLockOwnerRecord(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

type LockInspection =
  | { kind: 'absent' }
  | { kind: 'unknown' }
  | { kind: 'live'; owner: LockOwnerRecord }
  | { kind: 'abandoned'; owner: LockOwnerRecord }

async function inspectAdmissionLock(path: string): Promise<LockInspection> {
  let info
  try {
    info = await lstatRetry(path)
  } catch {
    return { kind: 'unknown' }
  }
  if (info === undefined) return { kind: 'absent' }
  if (!info.isFile() || info.isSymbolicLink()) return { kind: 'unknown' }
  const owner = await readLockOwner(path)
  if (owner === undefined) return { kind: 'unknown' }
  const liveness = await lockOwnerLiveness(owner)
  if (liveness === 'abandoned') return { kind: 'abandoned', owner }
  if (liveness === 'live') return { kind: 'live', owner }
  return { kind: 'unknown' }
}

async function createLockOwner(path: string, token: string): Promise<void> {
  const identity = await processIdentity()
  const owner: LockOwnerRecord = {
    schema: LOCK_OWNER_SCHEMA,
    token,
    pid: process.pid,
    startTime: identity.startTime,
    bootId: identity.bootId,
    pidNs: identity.pidNs,
    createdAt: new Date().toISOString(),
  }
  let handle: Awaited<ReturnType<typeof open>> | undefined
  let created = false
  try {
    handle = await open(path, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, FILE_MODE)
    created = true
    await handle.writeFile(`${canonicalJson(owner)}\n`)
    await handle.sync()
  } catch (error) {
    await handle?.close().catch(() => {})
    handle = undefined
    if (created) await unlink(path).catch(() => {})
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw error
    throw error instanceof DiagnosticsError ? error : spoolError('io-error', { cause: error })
  } finally {
    await handle?.close().catch(() => {})
  }
}

async function createUniqueLockOwner(path: string): Promise<{ token: string; ownerPath: string }> {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const token = randomBytes(16).toString('hex')
    const ownerPath = lockOwnerPath(path, token)
    try {
      await createLockOwner(ownerPath, token)
      return { token, ownerPath }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  }
  throw spoolError('io-error')
}

async function assertLockOwned(path: string, ownerPath: string, token: string): Promise<void> {
  const current = await readLockOwner(path)
  if (current === undefined || current.token !== token) throw spoolError('lock-release', { lockName: lockNameOf(path) })
  const [linked, own] = await Promise.all([
    lstat(path).catch(() => undefined),
    lstat(ownerPath).catch(() => undefined),
  ])
  if (linked === undefined || own === undefined) throw spoolError('lock-release', { lockName: lockNameOf(path) })
  if (linked.ino !== 0 && own.ino !== 0 && (linked.ino !== own.ino || linked.dev !== own.dev)) {
    throw spoolError('lock-release', { lockName: lockNameOf(path) })
  }
}

/**
 * Detach the canonical link only after re-reading the owner. The caller must
 * hold the path's transition. The pathname is renamed to a unique trash first;
 * the captured inode and token are then compared with the checked values. A
 * replacement captured in that interval is restored before returning. An
 * out-of-protocol third writer that links the free pathname while the restore
 * is pending wins the pathname: the captured record is left as an orphan and
 * is never unlinked by this handle.
 */
async function detachOwnedLink(
  path: string,
  token: string,
  probePoint: AdmissionLockProbePoint | undefined,
): Promise<'removed' | 'restored' | 'absent'> {
  const before = await lstat(path).catch(() => undefined)
  if (before === undefined || !before.isFile() || before.isSymbolicLink()) return 'absent'
  const current = await readLockOwner(path)
  if (current === undefined || current.token !== token) return 'absent'
  if (probePoint !== undefined) await runLockProbe(probePoint, path)
  const trash = `${path}.trash-${randomBytes(8).toString('hex')}`
  try {
    await rename(path, trash)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 'absent'
    throw spoolError('io-error', { cause: error, lockName: lockNameOf(path) })
  }
  const [moved, captured] = await Promise.all([
    readLockOwner(trash),
    lstat(trash).catch(() => undefined),
  ])
  // The captured inode is a strong identity, but some supported filesystems
  // report ino 0. A readable token is the primary owner identity; the inode
  // check is the fallback when the content cannot be re-read.
  const sameInode = captured !== undefined && captured.ino !== 0 && before.ino !== 0 &&
    captured.ino === before.ino && captured.dev === before.dev
  const tokenMatches = moved !== undefined && moved.token === token
  if (!tokenMatches && !sameInode) {
    // The pathname changed after the ownership read. Restore the successor's
    // record while the transition is still held; never unlink it.
    const restored = await link(trash, path).then(() => true, () => false)
    if (restored) await unlink(trash).catch(() => {})
    return 'restored'
  }
  await unlink(trash).catch(() => {})
  return 'removed'
}

async function reclaimAdmissionLock(path: string, observed: LockOwnerRecord): Promise<void> {
  // The caller holds the path's transition; re-inspect so an externally
  // replaced record is never treated as the observed abandoned owner.
  const current = await inspectAdmissionLock(path)
  if (current.kind !== 'abandoned' || current.owner.token !== observed.token) return
  const detached = await detachOwnedLink(path, observed.token, 'reclaim:owner-checked')
  if (detached === 'removed') {
    await rm(lockOwnerPath(path, observed.token), { force: true }).catch(() => {})
  }
}

/** How long one release attempt waits for the transition before retrying. */
const RELEASE_ATTEMPT_MS = 250
/** Attempts before an unfinished release is remembered for the next acquisition. */
const RELEASE_ATTEMPTS = 5
/** Spacing between release attempts. */
const RELEASE_RETRY_MS = 25

/**
 * Releases this process could not finish, keyed by the lock pathname they failed
 * to detach, each holding the retry to run before that path is acquired again.
 *
 * Releasing an admission lock has to take the transition mutex first, and on a
 * loaded Windows runner either that acquisition or the rename inside the detach
 * fails transiently (an antivirus holding the file that was just closed). Leaving
 * the canonical link in place is fail-closed for other processes — the record
 * still names a live pid, so nobody may reclaim it — but it traps *this* process:
 * the next acquisition inspects its own live record, waits out the whole two
 * second budget and then fails closed. That is the retirement regression's
 * signature (`SPOOL_FAILED` from `acquireAdmissionLockUntil` immediately after a
 * bounded refusal, run 49119525394 job test-windows (0.2.2-rc.5)).
 *
 * Retrying here is strictly narrower than reclaiming: only the owner retries its
 * own relinquishment, nobody's liveness judgement changes, and a release that
 * still cannot complete leaves the lock exactly as fail-closed as before.
 */
const pendingLockReleases = new Map<string, (deadline?: number) => Promise<void>>()

function remainingMs(deadline: number | undefined): number | undefined {
  if (deadline === undefined) return undefined
  return deadline - Date.now()
}

function releaseRetryDelay(deadline?: number): Promise<void> {
  const remain = remainingMs(deadline)
  if (remain !== undefined && remain <= 0) return Promise.resolve()
  const wait = remain === undefined ? RELEASE_RETRY_MS : Math.min(RELEASE_RETRY_MS, remain)
  return new Promise(resolve => setTimeout(resolve, wait))
}

function rememberPendingRelease(
  path: string,
  retry: (deadline?: number) => Promise<void>,
): void {
  pendingLockReleases.set(path, retry)
}

/** Detach a link this process owns, without needing a transition (raw owner locks). */
async function releaseRawOwnership(
  path: string,
  token: string,
  ownerPath: string,
  deadline?: number,
): Promise<void> {
  pendingLockReleases.delete(path)
  for (let attempt = 0; attempt < RELEASE_ATTEMPTS; attempt += 1) {
    const remain = remainingMs(deadline)
    if (remain !== undefined && remain <= 0) break
    try {
      await detachOwnedLink(path, token, undefined)
    } catch {
      await releaseRetryDelay(deadline)
      continue
    }
    await rm(ownerPath, { force: true }).catch(() => {})
    return
  }
  rememberPendingRelease(path, nextDeadline => releaseRawOwnership(path, token, ownerPath, nextDeadline))
}

/** Detach an admission link under a bounded transition, retrying a transient failure. */
async function releaseAdmissionOwnership(
  path: string,
  token: string,
  ownerPath: string,
  deadline?: number,
): Promise<void> {
  pendingLockReleases.delete(path)
  for (let attempt = 0; attempt < RELEASE_ATTEMPTS; attempt += 1) {
    const remain = remainingMs(deadline)
    if (remain !== undefined && remain <= 0) break
    const attemptBudget = remain === undefined
      ? RELEASE_ATTEMPT_MS
      : Math.max(1, Math.min(RELEASE_ATTEMPT_MS, remain))
    const transition = await acquireOwnerLockRaw(transitionPath(path), Date.now() + attemptBudget)
      .catch(() => undefined)
    if (transition === undefined) {
      await releaseRetryDelay(deadline)
      continue
    }
    try {
      await detachOwnedLink(path, token, 'release:owner-checked')
    } catch {
      await releaseRetryDelay(deadline)
      continue
    } finally {
      await transition.release()
    }
    await rm(ownerPath, { force: true }).catch(() => {})
    return
  }
  rememberPendingRelease(path, nextDeadline => releaseAdmissionOwnership(path, token, ownerPath, nextDeadline))
}

/**
 * Finish a release this process deferred before taking the same path again. The
 * entry is removed first so a retry that fails again cannot recurse. The
 * calling acquisition's absolute deadline is the only budget: deferred retries,
 * transition waits and backoff stop when it is exhausted, and an unfinished
 * release stays pending for a later caller.
 */
async function flushPendingLockRelease(path: string, deadline: number): Promise<void> {
  while (pendingLockReleases.has(path) && Date.now() < deadline) {
    const retry = pendingLockReleases.get(path)
    if (retry === undefined) return
    pendingLockReleases.delete(path)
    await retry(deadline).catch(() => {})
    if (!pendingLockReleases.has(path)) return
    const remain = deadline - Date.now()
    if (remain <= 0) return
    await delayMs(Math.min(RELEASE_RETRY_MS, remain))
  }
}

/** The one place an admission lock is released, so the retry story has one home. */
function ownedAdmissionLock(path: string, token: string, ownerPath: string): AdmissionLock {
  let released = false
  return {
    async assertOwned(): Promise<void> {
      await assertLockOwned(path, ownerPath, token)
    },
    async release(): Promise<void> {
      if (released) return
      released = true
      await releaseAdmissionOwnership(path, token, ownerPath)
    },
  }
}

/** The one place a raw (transition) lock is released. */
function ownedRawLock(path: string, token: string, ownerPath: string): AdmissionLock {
  let released = false
  return {
    async assertOwned(): Promise<void> {
      await assertLockOwned(path, ownerPath, token)
    },
    async release(): Promise<void> {
      if (released) return
      released = true
      await releaseRawOwnership(path, token, ownerPath)
    },
  }
}

/** Raw mutex on the transition pathname; no transition of its own. */
async function acquireOwnerLockRaw(path: string, deadline: number): Promise<AdmissionLock> {
  const started = Date.now()
  let owner: { token: string; ownerPath: string } | undefined
  let acquired = false
  try {
    while (Date.now() < deadline) {
      await flushPendingLockRelease(path, deadline)
      // Waiters do not mint an owner record until the pathname looks free.
      // Creating and fsyncing that record on every poll was extra disk work
      // inside the same 2 s budget the holder needs to release.
      const occupied = await lstatRetry(path).catch(() => 'unreadable' as const)
      if (occupied !== undefined) {
        await delayMs(Math.min(LOCK_POLL_MS, Math.max(1, deadline - Date.now())))
        continue
      }
      if (owner === undefined) owner = await createUniqueLockOwner(path)
      try {
        await link(owner.ownerPath, path)
        acquired = true
        break
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
          throw spoolError('io-error', { cause: error, lockName: lockNameOf(path), elapsedMs: Date.now() - started })
        }
        await delayMs(Math.min(LOCK_POLL_MS, Math.max(1, deadline - Date.now())))
      }
    }
    if (!acquired || owner === undefined) {
      throw spoolError('transition-timeout', {
        inspectKind: 'held',
        elapsedMs: Date.now() - started,
        lockName: lockNameOf(path),
      })
    }
  } catch (error) {
    if (owner !== undefined) await rm(owner.ownerPath, { force: true }).catch(() => {})
    throw error instanceof DiagnosticsError ? error : spoolError('io-error', { cause: error, lockName: lockNameOf(path) })
  }
  return ownedRawLock(path, owner.token, owner.ownerPath)
}

async function acquireAdmissionLockUntil(
  path: string,
  deadline: number,
  allowReclaim: boolean,
): Promise<AdmissionLock> {
  const started = Date.now()
  let owner: { token: string; ownerPath: string } | undefined
  let acquired = false
  let lastKind: LockInspection['kind'] = 'absent'
  try {
    while (Date.now() < deadline) {
      await flushPendingLockRelease(path, deadline)
      // A waiting contender has nothing to mutate. Reading the canonical state
      // without the transition keeps the 10 ms poll from queueing a transition
      // acquisition behind every other waiter: with ten contenders that convoy
      // is thousands of create-write-fsync-link-rename-unlink cycles inside the
      // 2 s budget, and on a slow Windows filesystem it starved both the
      // waiters and the holder's own release. Only a state that needs a
      // mutation (claim an absent path, reclaim an abandoned one) takes it.
      const observed = await inspectAdmissionLock(path)
      lastKind = observed.kind
      const actionable = observed.kind === 'absent'
        || (allowReclaim && observed.kind === 'abandoned')
      if (actionable) {
        const transition = await acquireOwnerLockRaw(transitionPath(path), deadline).catch(() => undefined)
        if (transition === undefined) {
          throw spoolError('transition-timeout', {
            inspectKind: lastKind,
            elapsedMs: Date.now() - started,
            lockName: lockNameOf(path),
          })
        }
        try {
          // Re-inspect under the transition: the lock-free read above is only a
          // hint, and the decision that mutates must still be made here.
          const state = await inspectAdmissionLock(path)
          lastKind = state.kind
          if (state.kind === 'absent') {
            if (owner === undefined) owner = await createUniqueLockOwner(path)
            try {
              await link(owner.ownerPath, path)
              acquired = true
            } catch (error) {
              if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
                throw spoolError('io-error', {
                  cause: error,
                  inspectKind: lastKind,
                  elapsedMs: Date.now() - started,
                  lockName: lockNameOf(path),
                })
              }
            }
          } else if (allowReclaim && state.kind === 'abandoned') {
            await reclaimAdmissionLock(path, state.owner)
          }
        } finally {
          await transition.release()
        }
      }
      if (acquired || Date.now() >= deadline) break
      await delayMs(Math.min(LOCK_POLL_MS, Math.max(1, deadline - Date.now())))
    }
    if (!acquired || owner === undefined) {
      throw spoolError(lastKind === 'unknown' ? 'unknown-owner' : 'lock-wait-timeout', {
        inspectKind: lastKind,
        elapsedMs: Date.now() - started,
        lockName: lockNameOf(path),
      })
    }
  } catch (error) {
    if (owner !== undefined) await rm(owner.ownerPath, { force: true }).catch(() => {})
    throw error instanceof DiagnosticsError ? error : spoolError('io-error', { cause: error, lockName: lockNameOf(path) })
  }
  // After the transition is released: a test can hold that mutex here so the
  // later owner release defers instead of racing the helper that plants it.
  await runLockProbe('acquire:linked', path)
  return ownedAdmissionLock(path, owner.token, owner.ownerPath)
}

async function acquireAdmissionLock(path: string): Promise<AdmissionLock> {
  return await acquireAdmissionLockUntil(path, Date.now() + LOCK_WAIT_MS, true)
}

function isReceipt(value: unknown): value is DiagnosticReceipt {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  return record.schema === RECEIPT_SCHEMA &&
    typeof record.bundleId === 'string' &&
    typeof record.state === 'string' &&
    typeof record.destinationFingerprint === 'string'
}

function validateReceipt(receipt: DiagnosticReceipt): void {
  if (receipt.schema !== RECEIPT_SCHEMA) throw new DiagnosticsError('SPOOL_FAILED')
  if (typeof receipt.bundleId !== 'string' || !/^[0-9]{8}-[0-9]{6}-[0-9]{3}-[0-9a-f]{16}$/.test(receipt.bundleId)) {
    throw new DiagnosticsError('SPOOL_FAILED')
  }
  const states = [
    'pending', 'uploading', 'uploaded', 'verified', 'envelope-verified', 'retry', 'blocked',
    'abandoned', 'destination-changed', 'disabled',
  ]
  if (!states.includes(receipt.state)) throw new DiagnosticsError('SPOOL_FAILED')
  if (receipt.failureId !== undefined && !FAILURE_ID.test(receipt.failureId)) throw new DiagnosticsError('SPOOL_FAILED')
  if (!Number.isSafeInteger(receipt.attempts) || receipt.attempts < 0 || receipt.attempts > 100) {
    throw new DiagnosticsError('SPOOL_FAILED')
  }
  if (Buffer.byteLength(canonicalJson(receipt), 'utf8') > MAX_RECEIPT_BYTES) throw new DiagnosticsError('SPOOL_FAILED')
}

export function backoffMs(attempt: number, random: () => number = Math.random): number {
  const exponent = Math.max(0, Math.min(4, attempt - 1))
  const base = Math.min(16_000, 1_000 * 2 ** exponent)
  return base + Math.floor(random() * Math.min(1_000, Math.floor(base / 2) + 1))
}

export class SpoolStore {
  readonly rootDir: string
  private readonly now: () => number
  private readonly random: () => number
  private readonly leaseTtlMs: number
  private readonly leasePath: string
  private readonly ratePath: string
  private readonly admissionPath: string
  private readonly retiredDir: string
  private readonly verifiedOriginalRetentionMs: number
  private readonly retiredMaxAgeMs: number
  private readonly retiredMaxEntries: number
  private readonly retiredMaxBytes: number

  constructor(rootDir: string, options: SpoolOptions = {}) {
    this.rootDir = rootDir
    this.now = options.now ?? Date.now
    this.random = options.random ?? Math.random
    this.leaseTtlMs = options.leaseTtlMs ?? 60_000
    this.leasePath = join(rootDir, '.lease.json')
    this.ratePath = join(rootDir, '.rate.json')
    this.admissionPath = join(rootDir, '.admission.lock')
    this.retiredDir = join(rootDir, RETIRED_DIR)
    this.verifiedOriginalRetentionMs = options.verifiedOriginalRetentionMs ?? DEFAULT_SPOOL_MAX_AGE_MS
    this.retiredMaxAgeMs = options.retiredMaxAgeMs ?? DEFAULT_VERIFIED_MAX_AGE_MS
    this.retiredMaxEntries = options.retiredMaxEntries ?? DEFAULT_RETIRED_MAX_ENTRIES
    this.retiredMaxBytes = options.retiredMaxBytes ?? DEFAULT_RETIRED_MAX_BYTES
  }

  async init(): Promise<void> {
    await ensureDir(this.rootDir)
  }

  entryDir(bundleId: string): string {
    if (!/^[0-9]{8}-[0-9]{6}-[0-9]{3}-[0-9a-f]{16}$/.test(bundleId)) throw new DiagnosticsError('SPOOL_FAILED')
    return join(this.rootDir, bundleId)
  }

  private async withAdmission<T>(fn: (lock: AdmissionLock) => Promise<T>): Promise<T> {
    await this.init()
    const lock = await acquireAdmissionLock(this.admissionPath)
    try {
      await lock.assertOwned()
      return await fn(lock)
    } finally {
      await lock.release()
    }
  }

  /** Recount every byte on disk; an in-memory counter could drift after restart. */
  private async usage(): Promise<{ entries: number; bytes: number }> {
    let entries = 0
    let bytes = 0
    const names = await readdir(this.rootDir).catch(() => [] as string[])
    for (const name of names) {
      if (!BUNDLE_ID.test(name)) continue
      const dir = join(this.rootDir, name)
      const info = await lstat(dir).catch(() => undefined)
      if (info === undefined) continue
      entries += 1
      if (!info.isDirectory() || info.isSymbolicLink()) bytes += info.size
      else bytes += await treeBytes(dir)
    }
    // Compact retired receipts are not active evidence and do not consume the
    // entry cap, but their bytes are real and stay inside the byte budget.
    bytes += await this.retiredBytes()
    return { entries, bytes }
  }

  /** Bytes held by compact retired receipts, including in-flight temp files. */
  private async retiredBytes(): Promise<number> {
    let total = 0
    for (const name of await readdir(this.retiredDir).catch(() => [] as string[])) {
      const info = await lstat(join(this.retiredDir, name)).catch(() => undefined)
      if (info === undefined || !info.isFile() || info.isSymbolicLink()) continue
      total += info.size
    }
    return total
  }

  /** Parse valid retired receipts; corrupt files are preserved for the owner. */
  private async retiredRecords(): Promise<Array<{
    name: string
    path: string
    record: RetiredRecord
    bytes: number
    basis: number
  }>> {
    const records: Array<{ name: string; path: string; record: RetiredRecord; bytes: number; basis: number }> = []
    for (const name of await readdir(this.retiredDir).catch(() => [] as string[])) {
      if (!name.endsWith('.json')) continue
      const path = join(this.retiredDir, name)
      const info = await lstat(path).catch(() => undefined)
      if (info === undefined || !info.isFile() || info.isSymbolicLink()) continue
      let record: RetiredRecord
      try {
        const parsed: unknown = JSON.parse(await readFile(path, 'utf8'))
        if (!isRetiredRecord(parsed)) continue
        validateReceipt(parsed.receipt)
        if (sha256Hex(canonicalJson(parsed.receipt)) !== parsed.receiptSha256) continue
        record = parsed
      } catch {
        continue
      }
      const basis = retiredBasis(record)
      records.push({ name, path, record, bytes: info.size, basis })
    }
    return records
  }

  /**
   * Bound the compact dedupe ledger: expire old receipts, stale temp writes,
   * then evict the oldest valid entries until both caps fit. A retired receipt
   * is small; its loss only shortens the measured dedupe window.
   */
  private async pruneRetired(now: number): Promise<void> {
    const valid: Array<{ path: string; bytes: number; basis: number }> = []
    for (const name of await readdir(this.retiredDir).catch(() => [] as string[])) {
      const path = join(this.retiredDir, name)
      const info = await lstat(path).catch(() => undefined)
      if (info === undefined || !info.isFile() || info.isSymbolicLink()) continue
      if (name.endsWith('.tmp')) {
        if (now - info.mtimeMs > RETIRED_TEMP_MAX_AGE_MS) await rm(path, { force: true })
        continue
      }
      if (!name.endsWith('.json')) continue
      let parsed: unknown
      try {
        parsed = JSON.parse(await readFile(path, 'utf8'))
      } catch {
        continue
      }
      if (!isRetiredRecord(parsed)) continue
      const basis = retiredBasis(parsed)
      if (!Number.isFinite(basis) || now - basis > this.retiredMaxAgeMs) {
        await rm(path, { force: true })
        continue
      }
      valid.push({ path, bytes: info.size, basis })
    }
    valid.sort((a, b) => a.basis - b.basis)
    let total = valid.reduce((sum, entry) => sum + entry.bytes, 0)
    while (valid.length > this.retiredMaxEntries || total > this.retiredMaxBytes) {
      const oldest = valid.shift()
      if (oldest === undefined) break
      await rm(oldest.path, { force: true })
      total -= oldest.bytes
    }
  }

  /** Free room before writing a new retired receipt; never deletes active evidence. */
  private async makeRetiredRoom(incomingBytes: number): Promise<void> {
    for (;;) {
      const records = await this.retiredRecords()
      const total = await this.retiredBytes()
      if (records.length + 1 <= this.retiredMaxEntries && total + incomingBytes <= this.retiredMaxBytes) return
      records.sort((a, b) => a.basis - b.basis)
      const oldest = records.shift()
      if (oldest === undefined) throw new DiagnosticsError('SPOOL_FAILED')
      await rm(oldest.path, { force: true })
    }
  }

  private async findRetiredByFailureId(failureId: string, config: DiagnosticsConfig): Promise<SpoolEntry | undefined> {
    const now = this.now()
    const matches = (await this.retiredRecords()).filter((entry) =>
      entry.record.receipt.failureId === failureId &&
      entry.record.receipt.destinationFingerprint === config.destinationFingerprint &&
      (entry.record.receipt.state === 'verified' || entry.record.receipt.state === 'envelope-verified') &&
      Number.isFinite(entry.basis) && now - entry.basis <= this.retiredMaxAgeMs)
    matches.sort((a, b) => b.basis - a.basis)
    const match = matches[0]
    if (match === undefined) return undefined
    return {
      bundleId: match.record.receipt.bundleId,
      dir: join(this.retiredDir, match.name),
      receipt: match.record.receipt,
    }
  }

  /**
   * The dictionary that authorizes retirement: the verified copy must exist,
   * be the same identity/destination, and independently hash to the remote
   * locator recorded in the original receipt. Missing, corrupt or mismatched
   * copies throw and leave the original evidence untouched.
   *
   * The caller must hold the verified-copy admission lock. Keeping verification
   * and the subsequent tombstone/unlink handoff under one lock prevents a
   * competing `writeVerifiedCopy` from evicting the checked copy in between.
   */
  private async verifyRetiredCopyLocked(
    entry: SpoolEntry,
    config: DiagnosticsConfig,
  ): Promise<{ receipt: DiagnosticReceipt; digest: string }> {
    const dir = join(config.verifiedDir, entry.bundleId)
    const raw = await readFile(join(dir, 'receipt.json'), 'utf8').catch(() => undefined)
    if (raw === undefined) throw new DiagnosticsError('INTEGRITY_FAILED')
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      throw new DiagnosticsError('INTEGRITY_FAILED')
    }
    if (!isReceipt(parsed)) throw new DiagnosticsError('INTEGRITY_FAILED')
    validateReceipt(parsed)
    const expected = entry.receipt.remote
    if (parsed.state !== 'verified' || parsed.bundleId !== entry.bundleId ||
      parsed.destinationFingerprint !== entry.receipt.destinationFingerprint ||
      parsed.remote === null || expected === null || !sameRemote(parsed.remote, expected)) {
      throw new DiagnosticsError('INTEGRITY_FAILED')
    }
    const manifest = await readRegularFile(join(dir, 'manifest.json'))
    const envelope = await readRegularFile(join(dir, 'envelope.bin'))
    const archive = await readRegularFile(join(dir, 'bundle.tar.gz'))
    if (sha256Hex(manifest) !== expected.manifestSha256 ||
      sha256Hex(envelope) !== expected.envelopeSha256 ||
      archive.length !== expected.archiveBytes ||
      sha256Hex(archive) !== expected.archiveSha256) {
      throw new DiagnosticsError('INTEGRITY_FAILED')
    }
    return { receipt: parsed, digest: sha256Hex(canonicalJson(parsed)) }
  }

  /** Every artifact of the checked copy must still be a regular file at commit. */
  private async verifiedCopyPresent(entry: SpoolEntry, config: DiagnosticsConfig): Promise<boolean> {
    const dir = join(config.verifiedDir, entry.bundleId)
    for (const name of ['bundle.tar.gz', 'manifest.json', 'envelope.bin', 'receipt.json']) {
      const info = await lstat(join(dir, name)).catch(() => undefined)
      if (info === undefined || !info.isFile() || info.isSymbolicLink()) return false
    }
    return true
  }

  /** Retire one aged, verified original only after its verified copy checks out. */
  private async retireVerifiedLocked(
    entry: SpoolEntry,
    config: DiagnosticsConfig,
    now: number,
    spoolLock: AdmissionLock,
  ): Promise<boolean> {
    const receipt = entry.receipt
    if (receipt.state !== 'verified') return false
    if (receipt.destinationFingerprint !== config.destinationFingerprint) return false
    const basis = Date.parse(receipt.verifiedAt ?? receipt.updatedAt)
    if (!Number.isFinite(basis) || now - basis <= this.verifiedOriginalRetentionMs) return false

    // Hold the verified-copy admission lock from independent re-verification
    // through the durable tombstone commit and the original unlink. A competing
    // writer therefore cannot evict the checked copy in the handoff window.
    await ensureDir(config.verifiedDir)
    const lock = await acquireAdmissionLock(join(config.verifiedDir, '.admission.lock'))
    try {
      await lock.assertOwned()
      const copy = await this.verifyRetiredCopyLocked(entry, config)
      const record: RetiredRecord = {
        schema: RETIRED_SCHEMA,
        retiredAt: new Date(now).toISOString(),
        receipt: JSON.parse(JSON.stringify(receipt)) as DiagnosticReceipt,
        receiptSha256: sha256Hex(canonicalJson(receipt)),
        verifiedReceiptSha256: copy.digest,
      }
      const target = join(this.retiredDir, `${entry.bundleId}.json`)
      const existingRaw = await readFile(target, 'utf8').catch(() => undefined)
      let existingRecord: RetiredRecord | undefined
      if (existingRaw !== undefined) {
        let existing: unknown
        try {
          existing = JSON.parse(existingRaw)
        } catch {
          throw new DiagnosticsError('SPOOL_FAILED')
        }
        if (!isRetiredRecord(existing)) throw new DiagnosticsError('SPOOL_FAILED')
        // Never trust the stored digest strings alone: recompute the payload
        // digest and require the tombstone to describe the same occurrence and
        // the exact verified copy that was just re-checked. A crash may leave a
        // durable tombstone next to the original; a corrupt one must fail closed
        // and keep the only retryable evidence instead of unlinking it.
        validateReceipt(existing.receipt)
        if (sha256Hex(canonicalJson(existing.receipt)) !== existing.receiptSha256) {
          throw new DiagnosticsError('SPOOL_FAILED')
        }
        if (existing.receiptSha256 !== record.receiptSha256 ||
          existing.verifiedReceiptSha256 !== copy.digest ||
          existing.receipt.bundleId !== receipt.bundleId ||
          existing.receipt.failureId !== receipt.failureId ||
          existing.receipt.destinationFingerprint !== receipt.destinationFingerprint ||
          existing.receipt.state !== receipt.state ||
          existing.receipt.remote === null || receipt.remote === null ||
          !sameRemote(existing.receipt.remote, receipt.remote)) {
          throw new DiagnosticsError('SPOOL_FAILED')
        }
        existingRecord = existing
      }
      // Never delete the original on the strength of a tombstone that is already
      // outside its dedupe window (e.g. a malformed retiredAt fallback): that
      // would leave the occurrence with zero retry identity. Keep the evidence
      // and fail closed instead.
      const tombstoneBasis = retiredBasis(existingRecord ?? record)
      if (!Number.isFinite(tombstoneBasis) || now - tombstoneBasis > this.retiredMaxAgeMs) {
        throw new DiagnosticsError('SPOOL_FAILED')
      }
      if (existingRecord === undefined) {
        const body = Buffer.from(`${canonicalJson(record)}\n`)
        await ensureDir(this.retiredDir)
        // Verify both admission locks before room-making can evict any durable
        // tombstone, after it (before the new tombstone is written) and again
        // immediately before the only unlink in the handoff. A replaced/stolen
        // link fails closed with the original evidence intact.
        await spoolLock.assertOwned()
        await lock.assertOwned()
        await this.makeRetiredRoom(body.length)
        await spoolLock.assertOwned()
        await lock.assertOwned()
        if (!(await this.verifiedCopyPresent(entry, config))) {
          throw new DiagnosticsError('INTEGRITY_FAILED')
        }
        await writeAtomic(target, body)
      }
      // The tombstone is durable first; a crash before this unlink is recovered by
      // the next sweep, which sees the same tombstone and retries the removal.
      // Re-check under the still-held locks: a copy that vanished at commit must
      // never turn retirement into a silent deletion.
      if (!(await this.verifiedCopyPresent(entry, config))) {
        throw new DiagnosticsError('INTEGRITY_FAILED')
      }
      // Re-check exclusive ownership of both locks immediately before the only
      // unlink in the handoff; uncertainty keeps the original and a durable
      // tombstone.
      await spoolLock.assertOwned()
      await lock.assertOwned()
      await rm(entry.dir, { recursive: true, force: true })
      return true
    } finally {
      await lock.release()
    }
  }

  private async retireAgedVerifiedLocked(
    config: DiagnosticsConfig,
    now: number,
    spoolLock: AdmissionLock,
  ): Promise<void> {
    for (const entry of await this.list()) {
      try {
        await this.retireVerifiedLocked(entry, config, now, spoolLock)
      } catch {
        // Missing/corrupt/mismatched handoff: keep the original evidence and
        // let admission stay fail-closed rather than dropping the only copy.
      }
    }
  }

  /**
   * Controlled terminal lifecycle; never touches active evidence:
   *   pending/retry/uploading -> abandoned in `due()`;
   *   blocked                 -> abandoned after 30 days (files retained);
   *   abandoned/destination-changed/disabled -> removed 7 days later;
   *   verified                -> compacted after the original-retention grace,
   *                              only when its verified copy still checks out.
   */
  private async pruneExpired(config: DiagnosticsConfig | undefined, spoolLock: AdmissionLock): Promise<void> {
    const now = this.now()
    await this.pruneStaging(now)
    await this.pruneRetired(now)
    if (config !== undefined) await this.retireAgedVerifiedLocked(config, now, spoolLock)
    for (const entry of await this.list()) {
      const receipt = entry.receipt
      const created = Date.parse(receipt.createdAt)
      const updated = Date.parse(receipt.updatedAt)
      if (receipt.state === 'blocked') {
        if (!Number.isFinite(created) || now - created <= DEFAULT_BLOCKED_MAX_AGE_MS) continue
        receipt.state = 'abandoned'
        receipt.errorClass = 'EXPIRED'
        receipt.nextRetryAt = null
        receipt.updatedAt = new Date(now).toISOString()
        await this.update(receipt)
        continue
      }
      if (receipt.state !== 'abandoned' && receipt.state !== 'destination-changed' && receipt.state !== 'disabled') {
        continue
      }
      const basis = Number.isFinite(updated) ? updated : created
      if (!Number.isFinite(basis) || now - basis <= DEFAULT_SPOOL_MAX_AGE_MS) continue
      await rm(entry.dir, { recursive: true, force: true })
    }
    await this.pruneRetired(now)
  }

  /** Public sweep for long-running drains that do not enqueue new captures. */
  async pruneRetention(config?: DiagnosticsConfig): Promise<void> {
    await this.withAdmission(async (lock) => {
      await this.pruneExpired(config, lock)
    })
  }

  /**
   * Explicitly retire one successful original entry. Public for the lifecycle
   * tests and for an operator-invoked drain; normal admission calls it through
   * `pruneExpired`. Returns false when the entry is absent or not yet eligible.
   */
  async retireVerified(bundleId: string, config: DiagnosticsConfig): Promise<boolean> {
    return await this.withAdmission(async (lock) => {
      const entry = await this.read(bundleId)
      if (entry === undefined) return false
      return await this.retireVerifiedLocked(entry, config, this.now(), lock)
    })
  }

  async findByFailureId(failureId: string, config: DiagnosticsConfig): Promise<SpoolEntry | undefined> {
    if (!FAILURE_ID.test(failureId)) return undefined
    const matches = (await this.list()).filter((entry) =>
      entry.receipt.failureId === failureId &&
      entry.receipt.destinationFingerprint === config.destinationFingerprint)
    matches.sort((a, b) => Date.parse(b.receipt.updatedAt) - Date.parse(a.receipt.updatedAt))
    if (matches[0] !== undefined) return matches[0]
    return await this.findRetiredByFailureId(failureId, config)
  }

  private dedupable(_entry: SpoolEntry): boolean {
    // `failureId` is now a per-occurrence identity: a retry of the same
    // occurrence must find the same bundle even after a restart. Independent
    // failures receive a fresh incident id instead of relying on a time window.
    return true
  }

  /** A private directory a publisher writes into before it is an entry. */
  private stagingDir(bundleId: string): string {
    return join(this.rootDir, `${STAGING_PREFIX}${bundleId}-${randomBytes(6).toString('hex')}`)
  }

  /** Best-effort removal of an unpublished payload; a leak is swept later. */
  private async discardStaging(dir: string | undefined): Promise<void> {
    if (dir === undefined) return
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }

  /**
   * Remove staging directories abandoned by a publisher that died before its
   * rename. Only directories are swept, only past the age bound, and only under
   * the admission lock, so a live publisher's own directory is never touched: it
   * keeps refreshing the directory mtime while it writes.
   */
  private async pruneStaging(now: number): Promise<void> {
    for (const name of await readdir(this.rootDir).catch(() => [] as string[])) {
      if (!name.startsWith(STAGING_PREFIX)) continue
      const path = join(this.rootDir, name)
      const info = await lstat(path).catch(() => undefined)
      if (info === undefined || !info.isDirectory() || info.isSymbolicLink()) continue
      if (now - info.mtimeMs <= STAGING_MAX_AGE_MS) continue
      await rm(path, { recursive: true, force: true }).catch(() => {})
    }
  }

  async enqueue(
    bundle: PreparedBundle,
    config: DiagnosticsConfig,
    originalExitCode: number | null,
    failureId?: string,
  ): Promise<DiagnosticReceipt> {
    await this.init()
    const now = this.now()
    const maxEntries = config.maxSpoolEntries ?? DEFAULT_MAX_SPOOL_ENTRIES
    const maxBytes = config.maxSpoolBytes ?? DEFAULT_MAX_SPOOL_BYTES
    const stableFailureId = failureId ?? sha256Hex(canonicalJson({
      schema: 'dsh-ssh-tui/diagnostics-failure/v1',
      bundleId: bundle.bundleId,
      archiveSha256: bundle.archiveSha256,
    }))
    const nowIso = new Date(now).toISOString()
    const receipt: DiagnosticReceipt = {
      schema: RECEIPT_SCHEMA,
      bundleId: bundle.bundleId,
      sourceSha: config.sourceSha ?? null,
      createdAt: nowIso,
      updatedAt: nowIso,
      state: 'pending',
      attempts: 0,
      nextRetryAt: now,
      errorClass: null,
      destinationFingerprint: config.destinationFingerprint,
      originalExitCode,
      redaction: bundle.manifest.redaction,
      remote: null,
      verifiedAt: null,
      failureId: stableFailureId,
    }
    validateReceipt(receipt)

    const incoming = bundle.archive.length + bundle.manifestBytes.length + bundle.envelope.length + 4 * 1024
    // The four durable writes (each fsync'd) happen first, outside the advisory
    // lock. Nothing outside the staging directory can observe them: `list()`,
    // `read()` and `usage()` all key off the entry name pattern, which a staging
    // directory cannot match. Holding the lock across them was what broke under
    // Windows contention — a competing producer waited out LOCK_WAIT_MS and came
    // back as a spurious SPOOL_FAILED even though the cap had room.
    //
    // Admission stays a single acquisition, as it always was: the capacity
    // decision cannot be split across two locks, because only `pruneExpired` under
    // the lock may retire an aged verified original to make room. The price is that
    // a capture the cap refuses has already been staged; it is deleted before the
    // refusal is reported, so nothing partial and nothing unbounded is left behind.
    let staging: string | undefined
    try {
      const staged = this.stagingDir(bundle.bundleId)
      staging = staged
      await mkdir(staged, { mode: DIR_MODE })
      await chmod(staged, DIR_MODE).catch(() => {})
      await writeAtomic(join(staged, 'bundle.tar.gz'), bundle.archive)
      await writeAtomic(join(staged, 'manifest.json'), `${canonicalJson(bundle.manifest)}\n`)
      await writeAtomic(join(staged, 'envelope.bin'), bundle.envelope)
      await writeAtomic(join(staged, 'receipt.json'), `${canonicalJson(receipt)}\n`)

      return await this.withAdmission(async (lock) => {
        await this.pruneExpired(config, lock)
        const existing = await this.findByFailureId(stableFailureId, config)
        if (existing !== undefined && this.dedupable(existing)) return existing.receipt

        const usage = await this.usage()
        if (usage.entries + 1 > maxEntries || usage.bytes + incoming > maxBytes) {
          throw spoolError('capacity')
        }

        // Capacity is decided under the lock, and the entry appears in one step, so
        // no reader can ever list a half-written bundle. The rename is the only
        // mutating call inside the lock.
        const dir = this.entryDir(bundle.bundleId)
        if ((await lstat(dir).catch(() => undefined)) !== undefined) throw new DiagnosticsError('SPOOL_FAILED')
        try {
          await rename(staged, dir)
        } catch (error) {
          throw new DiagnosticsError('SPOOL_FAILED', { cause: error })
        }
        staging = undefined
        return receipt
      })
    } catch (error) {
      throw error instanceof DiagnosticsError ? error : new DiagnosticsError('SPOOL_FAILED', { cause: error })
    } finally {
      await this.discardStaging(staging)
    }
  }

  async list(): Promise<SpoolEntry[]> {
    await this.init()
    let names: string[]
    try {
      names = await readdir(this.rootDir)
    } catch {
      return []
    }
    const entries: SpoolEntry[] = []
    for (const name of names.sort()) {
      if (!/^[0-9]{8}-[0-9]{6}-[0-9]{3}-[0-9a-f]{16}$/.test(name)) continue
      try {
        const entry = await this.read(name)
        if (entry !== undefined) entries.push(entry)
      } catch {
        // A corrupt entry is left alone for the owner to inspect; it must never
        // crash a TUI startup.
      }
    }
    return entries
  }

  async read(bundleId: string): Promise<SpoolEntry | undefined> {
    const dir = this.entryDir(bundleId)
    const info = await lstat(dir).catch(() => undefined)
    if (info === undefined || !info.isDirectory() || info.isSymbolicLink()) return undefined
    const raw = await readFile(join(dir, 'receipt.json'), 'utf8').catch(() => undefined)
    if (raw === undefined) return undefined
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      throw new DiagnosticsError('SPOOL_FAILED')
    }
    if (!isReceipt(parsed)) throw new DiagnosticsError('SPOOL_FAILED')
    validateReceipt(parsed)
    return { bundleId, dir, receipt: parsed }
  }

  async update(receipt: DiagnosticReceipt): Promise<void> {
    validateReceipt(receipt)
    const dir = this.entryDir(receipt.bundleId)
    await writeJson(join(dir, 'receipt.json'), receipt)
  }

  async readArtifact(bundleId: string, name: 'bundle.tar.gz' | 'manifest.json' | 'envelope.bin'): Promise<Buffer> {
    const dir = this.entryDir(bundleId)
    try {
      return await readFile(join(dir, name))
    } catch (error) {
      throw new DiagnosticsError('SPOOL_FAILED', { cause: error })
    }
  }

  async acquireLease(owner: string = randomBytes(12).toString('hex')): Promise<Lease | undefined> {
    await this.init()
    const expiresAt = this.now() + this.leaseTtlMs
    const body = `${canonicalJson({ owner, expiresAt })}\n`
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const handle = await open(this.leasePath, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, FILE_MODE)
        try {
          await handle.writeFile(body)
          await handle.sync()
        } finally {
          await handle.close()
        }
        return { owner, expiresAt, path: this.leasePath }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
          throw new DiagnosticsError('SPOOL_FAILED', { cause: error })
        }
        const existing = await this.readLease()
        if (existing !== undefined && existing.expiresAt > this.now()) return undefined
        await unlink(this.leasePath).catch(() => {})
      }
    }
    return undefined
  }

  async readLease(): Promise<{ owner: string; expiresAt: number } | undefined> {
    try {
      const raw = await readFile(this.leasePath, 'utf8')
      const parsed = JSON.parse(raw) as { owner?: unknown; expiresAt?: unknown }
      if (typeof parsed.owner !== 'string' || typeof parsed.expiresAt !== 'number') return undefined
      return { owner: parsed.owner, expiresAt: parsed.expiresAt }
    } catch {
      return undefined
    }
  }

  async releaseLease(lease: Lease): Promise<void> {
    const current = await this.readLease()
    if (current?.owner === lease.owner) await unlink(this.leasePath).catch(() => {})
  }

  /**
   * Rate limit: one automatic upload per instance per five minutes and at most
   * three per hour globally. Only timestamps and a random instance id are kept.
   */
  async rateLimitAllowed(instanceId: string): Promise<boolean> {
    await this.init()
    const now = this.now()
    let state: { global: number[]; instances: Record<string, number[]> } = { global: [], instances: {} }
    try {
      const raw = JSON.parse(await readFile(this.ratePath, 'utf8')) as Partial<typeof state>
      if (Array.isArray(raw.global)) {
        state = {
          global: raw.global,
          instances: raw.instances !== null && typeof raw.instances === 'object' ? raw.instances : {},
        }
      }
    } catch {
      // First run.
    }
    state.global = state.global.filter((timestamp) => Number.isFinite(timestamp) && now - timestamp < 3_600_000)
    for (const [key, values] of Object.entries(state.instances)) {
      state.instances[key] = Array.isArray(values) ? values.filter((timestamp) => now - timestamp < 300_000) : []
      if (state.instances[key].length === 0) delete state.instances[key]
    }
    const instance = state.instances[instanceId] ?? []
    if (state.global.length >= 3 || instance.length >= 1) {
      await writeJson(this.ratePath, state)
      return false
    }
    state.global.push(now)
    state.instances[instanceId] = [...instance, now]
    await writeJson(this.ratePath, state)
    return true
  }

  async due(config: DiagnosticsConfig): Promise<SpoolEntry[]> {
    const now = this.now()
    const due: SpoolEntry[] = []
    for (const entry of await this.list()) {
      if (entry.receipt.destinationFingerprint !== config.destinationFingerprint) {
        entry.receipt.state = 'destination-changed'
        entry.receipt.errorClass = 'DESTINATION_CHANGED'
        entry.receipt.nextRetryAt = null
        entry.receipt.updatedAt = new Date(now).toISOString()
        await this.update(entry.receipt)
        continue
      }
      if (!['pending', 'retry', 'uploading'].includes(entry.receipt.state)) continue
      if (now - Date.parse(entry.receipt.createdAt) > 7 * 24 * 60 * 60 * 1000) {
        entry.receipt.state = 'abandoned'
        entry.receipt.errorClass = 'EXPIRED'
        entry.receipt.nextRetryAt = null
        entry.receipt.updatedAt = new Date(now).toISOString()
        await this.update(entry.receipt)
        continue
      }
      if (entry.receipt.nextRetryAt !== null && entry.receipt.nextRetryAt > now) continue
      due.push(entry)
    }
    return due
  }

  async markAttempt(
    receipt: DiagnosticReceipt,
    config: DiagnosticsConfig,
    error: DiagnosticsError,
    options: { retryable?: boolean } = {},
  ): Promise<DiagnosticReceipt> {
    const now = this.now()
    receipt.attempts += 1
    receipt.errorClass = error.code
    receipt.updatedAt = new Date(now).toISOString()
    const retryable = options.retryable ?? error.retryable
    if (retryable && receipt.attempts < config.maxAttempts) {
      receipt.state = 'retry'
      receipt.nextRetryAt = now + backoffMs(receipt.attempts, this.random)
    } else if (retryable) {
      receipt.state = 'abandoned'
      receipt.nextRetryAt = null
    } else {
      receipt.state = 'blocked'
      receipt.nextRetryAt = null
    }
    await this.update(receipt)
    return receipt
  }

  /** Pure view of the verified receipt, used before the bounded local copy exists. */
  verifiedReceipt(receipt: DiagnosticReceipt, remote: RemoteLocator): DiagnosticReceipt {
    const at = new Date(this.now()).toISOString()
    return {
      ...receipt,
      state: 'verified',
      errorClass: null,
      remote,
      verifiedAt: at,
      updatedAt: at,
      nextRetryAt: null,
    }
  }

  async markVerified(receipt: DiagnosticReceipt, remote: RemoteLocator): Promise<DiagnosticReceipt> {
    Object.assign(receipt, this.verifiedReceipt(receipt, remote))
    await this.update(receipt)
    return receipt
  }

  async markUploaded(receipt: DiagnosticReceipt, remote: RemoteLocator): Promise<DiagnosticReceipt> {
    receipt.state = 'uploaded'
    receipt.errorClass = null
    receipt.remote = remote
    receipt.updatedAt = new Date(this.now()).toISOString()
    await this.update(receipt)
    return receipt
  }

  async markDisabled(receipt: DiagnosticReceipt): Promise<DiagnosticReceipt> {
    receipt.state = 'disabled'
    receipt.nextRetryAt = null
    receipt.updatedAt = new Date(this.now()).toISOString()
    await this.update(receipt)
    return receipt
  }

  async purge(): Promise<void> {
    const resolved = this.rootDir
    const base = basename(resolved)
    const parent = basename(dirname(resolved))
    const inTmp = resolved.startsWith(`${tmpdir()}${sep}`)
    if (base !== 'spool' || (parent !== 'tui-diagnostics' && !inTmp)) {
      throw new DiagnosticsError('SPOOL_FAILED')
    }
    await rm(resolved, { recursive: true, force: true })
  }

  async stats(): Promise<Record<string, number>> {
    const counts: Record<string, number> = {}
    for (const entry of await this.list()) {
      counts[entry.receipt.state] = (counts[entry.receipt.state] ?? 0) + 1
    }
    return counts
  }
}

/** Write the verified local copy next to the spool. */
export async function writeVerifiedCopy(
  verifiedDir: string,
  bundleId: string,
  files: { archive?: Buffer; manifest: string; envelope: Buffer; receipt: DiagnosticReceipt },
  limits: VerifiedLimits = {},
): Promise<string> {
  if (!BUNDLE_ID.test(bundleId)) throw new DiagnosticsError('SPOOL_FAILED')
  await ensureDir(verifiedDir)
  const lock = await acquireAdmissionLock(join(verifiedDir, '.admission.lock'))
  try {
    await lock.assertOwned()
    return await writeVerifiedCopyLocked(verifiedDir, bundleId, files, limits)
  } finally {
    await lock.release()
  }
}

/**
 * Remove verified copies whose local retention has elapsed. Runs inside the
 * admission lock, before capacity is evaluated, so an unattended long-running
 * deployment has an explicit lifecycle instead of unbounded growth.
 */
async function pruneVerifiedDirectories(
  verifiedDir: string,
  names: string[],
  keep: string,
  maxAgeMs: number,
): Promise<void> {
  const now = Date.now()
  for (const name of [...names]) {
    if (name === keep) continue
    const dir = join(verifiedDir, name)
    const info = await lstat(dir).catch(() => undefined)
    if (info === undefined) continue
    let basis = info.mtimeMs
    try {
      const receipt = JSON.parse(await readFile(join(dir, 'receipt.json'), 'utf8')) as { updatedAt?: unknown }
      const updated = typeof receipt.updatedAt === 'string' ? Date.parse(receipt.updatedAt) : Number.NaN
      if (Number.isFinite(updated)) basis = updated
    } catch {
      // A copy without a readable receipt falls back to its mtime.
    }
    if (!Number.isFinite(basis) || now - basis <= maxAgeMs) continue
    await rm(dir, { recursive: true, force: true })
    const index = names.indexOf(name)
    if (index >= 0) names.splice(index, 1)
  }
}

async function writeVerifiedCopyLocked(
  verifiedDir: string,
  bundleId: string,
  files: { archive?: Buffer; manifest: string; envelope: Buffer; receipt: DiagnosticReceipt },
  limits: VerifiedLimits,
): Promise<string> {
  const dir = join(verifiedDir, bundleId)
  const maxEntries = limits.maxEntries ?? Number.POSITIVE_INFINITY
  const maxBytes = limits.maxBytes ?? Number.POSITIVE_INFINITY
  const maxAgeMs = limits.maxAgeMs ?? DEFAULT_VERIFIED_MAX_AGE_MS
  const incoming = (files.archive?.length ?? 0) + Buffer.byteLength(files.manifest, 'utf8') + files.envelope.length + 4 * 1024
  const names = (await readdir(verifiedDir).catch(() => [] as string[])).filter((name) => BUNDLE_ID.test(name))
  await pruneVerifiedDirectories(verifiedDir, names, bundleId, maxAgeMs)

  const replacement = names.includes(bundleId)
  const existingBytes = replacement ? await treeBytes(dir) : 0
  // Only the delta may be charged on a same-id update. Files that will not be
  // overwritten (for example a retained archive when an envelope-only fetch
  // refreshes the same id) stay counted, so subtract only the sizes of the
  // exact targets this write replaces.
  let replacedBytes = 0
  if (replacement) {
    const targets = ['manifest.json', 'envelope.bin', 'receipt.json']
    if (files.archive !== undefined) targets.push('bundle.tar.gz')
    for (const target of targets) {
      const info = await lstat(join(dir, target)).catch(() => undefined)
      if (info !== undefined && info.isFile() && !info.isSymbolicLink()) replacedBytes += info.size
    }
  }
  const delta = incoming - replacedBytes
  const candidates: Array<{ name: string; bytes: number; mtimeMs: number }> = []
  let totalBytes = 0
  for (const name of names) {
    const path = join(verifiedDir, name)
    const info = await lstat(path).catch(() => undefined)
    if (info === undefined) continue
    const bytes = name === bundleId ? existingBytes : await treeBytes(path)
    candidates.push({ name, bytes, mtimeMs: info.mtimeMs })
    totalBytes += bytes
  }
  let projectedEntries = candidates.length + (replacement ? 0 : 1)
  const evictable = candidates
    .filter((entry) => entry.name !== bundleId)
    .sort((a, b) => a.mtimeMs - b.mtimeMs)
  while (projectedEntries > maxEntries || totalBytes + delta > maxBytes) {
    const oldest = evictable.shift()
    if (oldest === undefined) {
      // Rejected: the existing copy (and every retained file) is left untouched.
      throw spoolError('capacity')
    }
    await rm(join(verifiedDir, oldest.name), { recursive: true, force: true })
    projectedEntries -= 1
    totalBytes -= oldest.bytes
  }
  await ensureDir(dir)
  if (files.archive !== undefined) await writeAtomic(join(dir, 'bundle.tar.gz'), files.archive)
  await writeAtomic(join(dir, 'manifest.json'), files.manifest)
  await writeAtomic(join(dir, 'envelope.bin'), files.envelope)
  await writeAtomic(join(dir, 'receipt.json'), `${canonicalJson(files.receipt)}\n`)
  return dir
}

export function receiptDigest(receipt: DiagnosticReceipt): string {
  return sha256Hex(canonicalJson(receipt))
}

