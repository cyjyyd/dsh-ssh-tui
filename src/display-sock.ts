/**
 * Length-prefixed local-socket frames between a leftover Host and a new
 * Display relay. Binary on purpose: paint bytes are raw ANSI, not JSON.
 *
 * Transport: an AF_UNIX socket at `$DSH_HOME/tui-socks/<label>-<digest>.sock` on POSIX,
 * and a named pipe at `\\.\pipe\dsh-tui-<home>-<id>` on Windows. Node requires
 * the `\\.\pipe\` form there — a plain file path cannot be listened on — and
 * `fs.access()` cannot see pipes, so channel liveness always goes through
 * `displaySockExists()` instead of a raw filesystem check. The POSIX name is
 * budgeted against `sun_path` (107 bytes on Linux, 103 on macOS): a deep
 * `DSH_HOME` shortens the readable label, it never fails `listen()`.
 *
 * Frame: u32be length | u8 type | payload
 *   1 stdin   — relay → host (key bytes)
 *   2 stdout  — host → relay (paint bytes)
 *   3 resize  — relay → host (u16be cols | u16be rows)
 *   4 hello   — either side, payload ignored
 *   5 goodbye — host → relay, then close (user /exit)
 *   6 rtt     — relay → host (u32be milliseconds; 0xffffffff = unknown)
 *   7 replaced — host → relay, then close (a newer Display took the session)
 *   8 probe   — host → relay: round-trip your terminal and report it
 *   9 probe?  — relay → host: 1 live, 2 silent (answered before, not now), 0 unknown
 *  10 query   — any process → host: is a window really on this session?
 *  11 query?  — host → that process: 1 attached, 2 detached, 0 cannot tell
 *  12 metrics — relay → host: ambiguous-glyph measurement
 *  13 status  — any process → host: read-only task/turn status snapshot request
 *  14 status? — host → that process: JSON HostStatusPayload
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { StringDecoder } from 'node:string_decoder'
import { createHash } from 'node:crypto'
import { createConnection, createServer, type Server, type Socket } from 'node:net'
import { mkdir, readFile, unlink } from 'node:fs/promises'
import { appendFileSync, closeSync, constants as fsConstants, mkdirSync, openSync, readFileSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import {
  INPUT_HOLD_MS,
  RTT_SLOW_SAMPLE_TIMEOUT_MS,
  TerminalInputFilter,
  TerminalInputPump,
} from './terminal-input.js'
import { dirname, join, resolve } from 'node:path'
import {
  bootstrapEnv,
  hostBootstrapCommand,
  hostSpawnOptions,
  restrictPathToUserSync,
  usesSigwinch,
} from './platform.js'
import { terminalCapabilities } from './terminal-caps.js'
import { createParentResizeFilter } from './display-mode.js'
import { ambiguousWidthIsTwo, setAmbiguousWidthMeasured, setAmbiguousWidthReserve } from './term-text.js'
import { measureAmbiguousGlyphWidth } from './glyph-measure.js'
import type { GlyphWidthMeasurement } from './glyph-measure.js'
import type { HostStatusPayload } from './host-status.js'

export const FRAME_STDIN = 1
export const FRAME_STDOUT = 2
export const FRAME_RESIZE = 3
export const FRAME_HELLO = 4
export const FRAME_GOODBYE = 5
export const FRAME_RTT = 6
export const FRAME_REPLACED = 7
/** Host → relay: round-trip your terminal now and say what it answered. */
export const FRAME_PROBE = 8
/** Relay → Host: the answer to {@link FRAME_PROBE}. */
export const FRAME_PROBE_REPLY = 9
/** A prober → Host: is a window *really* on this session? Does not claim it. */
export const FRAME_QUERY = 10
/** Host → prober: the answer to {@link FRAME_QUERY}. */
export const FRAME_QUERY_REPLY = 11
/**
 * Relay → host: what this terminal does with the ambiguous glyphs.
 *
 * Payload: one byte, bit 0 = the terminal advances two cells, bit 1 = the second
 * cell has to be reserved by us with a space. Sent right after HELLO, because the
 * Host decides every width in the session and it is the relay — not the Host —
 * that owns the terminal to measure on.
 */
export const FRAME_METRICS = 12
/** A prober → Host: read-only status snapshot request. Does not claim display. */
export const FRAME_STATUS_QUERY = 13
/** Host → prober: a JSON {@link HostStatusPayload} answering FRAME_STATUS_QUERY. */
export const FRAME_STATUS_REPLY = 14

/**
 * What a relay's own terminal round trip said.
 *
 * `live` — the terminal answered just now, so somebody has a screen in front of
 *   them. `silent` — it answered when this relay attached and does not answer
 *   now: that window is gone. The distinction is the whole point: a cut SSH link
 *   leaves the launcher *connected* (it sees no hangup until sshd does, which
 *   can be hours with TCP keepalive), so the socket alone cannot tell a live
 *   window from a dead one — only the far end can. `unknown` — it never answered
 *   (a pipe, a dumb terminal, or a link that was already dead at attach), and
 *   silence must not be read as an answer.
 */
export type TerminalVerdict = 'live' | 'silent' | 'unknown'

/** What a Host tells a prober about the window on its session. */
export type AttachmentVerdict = 'attached' | 'detached' | 'unknown'

const MAX_FRAME = 1024 * 1024

/**
 * How long a connection may stay silent before the Host treats it as a
 * liveness probe and drops it.
 *
 * A relay measures the terminal round-trip *before* its HELLO (see
 * `runDisplayRelay`), and the slow-link path is long: the probe's budget is
 * RTT_MEASURE_BUDGET_MS (2.5 s) plus one widened 800 ms answer window, so a
 * ~600 ms link measured 3.1 s end to end. At 3 s the Host reaped such a relay
 * as a silent probe, the launcher saw `host-closed`, and a slow link could not
 * attach at all — hence the wider grace.
 */
const DISPLAY_HELLO_GRACE_MS = 6_000

/**
 * How long the Host waits for a relay's terminal round trip.
 *
 * The relay's own probe is two windows at most (a fast one, then a widened one
 * for a slow link), so this only has to cover those plus the socket hop.
 */
const DISPLAY_PROBE_TIMEOUT_MS = 3_000

/**
 * How long a farewell frame may hold its socket open before the backstop reaps
 * it: `FRAME_REPLACED` to a kicked relay, `FRAME_GOODBYE` on the way out.
 *
 * The frame is what tells the other end *why* the socket is going — a bare close
 * reads as a crash, and the launcher re-attaches over it. A write only queues on
 * libuv until that end drains it, so the socket is reaped on the write callback
 * and this is the bound that keeps a stalled reader from holding the shutdown
 * (`launcher-exit.ts` bounds the whole graceful exit at 2 s anyway).
 */
const FAREWELL_FLUSH_MS = 250

/**
 * How long the glyph probe may hold the Host's output waiting for an answer.
 *
 * The timing measurement immediately before it already says what a round trip
 * costs on this link, so the glyph probe does not need a fixed generous window:
 * two round trips plus a margin covers a terminal that answers late, and a
 * terminal that answers nothing costs the attach this budget once rather than
 * the full {@link DISPLAY_PROBE_TIMEOUT_MS}.
 * @param rttMs - the round trip just measured, if the terminal answered.
 */
function glyphProbeTimeoutMs(rttMs: number | undefined): number {
  if (rttMs === undefined || !Number.isFinite(rttMs) || rttMs <= 0) return 200
  return Math.min(DISPLAY_PROBE_TIMEOUT_MS, Math.max(120, Math.ceil(rttMs * 2 + 80)))
}

/**
 * The link is measured again this soon after an attach, then on the slower
 * cadence below.
 *
 * The first measurement is taken while the session is still booting, and a
 * jittery moment there used to be the only measurement there ever was: the
 * footer chip stayed red and the paint cadence — with the per-frame byte budget
 * — stayed at the slowest tier for hours. The early re-check corrects exactly
 * that case without waiting a full cadence.
 */
const RTT_RECHECK_FIRST_MS = 8_000
/**
 * How often a relay re-reads its own terminal's size.
 *
 * The resize *event* is the fast path and this is the backstop. A geometry the
 * Host never learns about is not a cosmetic bug: the Host composes rows for the
 * width it believes in, so a terminal that grew keeps the new columns filled with
 * whatever was there before — the "half the screen is stale" report — and one
 * that shrank gets its rows truncated at the edge. Resize events can be missed
 * (a multiplexer that does not forward them, a window manager that moves a window
 * between monitors, a console that only reports the *initial* size), and a
 * one-second poll of two integers costs nothing next to being wrong all session.
 */
const SIZE_RECHECK_MS = 1_000
/**
 * How long a burst of resize events is collapsed before the geometry is sent.
 *
 * The first event of a burst bypasses it: a lone resize is reported at once, and
 * only a *dragged* edge (an event every few milliseconds) pays the wait — that is
 * where collapsing matters, because the Host would otherwise be told about every
 * intermediate geometry the pointer passed through.
 */
const RELAY_RESIZE_DEBOUNCE_MS = 20

/** How often an attached relay re-measures the link for the Host's chip. */
const RTT_RECHECK_MS = 20_000

/** After this many silent measurements, stop asking so often. */
const RTT_RECHECK_MAX_MISSES = 3

/** A terminal that does not answer DSR is asked again only this rarely. */
const RTT_RECHECK_BACKOFF_MS = 600_000

/**
 * A measurement that moved by at least this much is confirmed soon after.
 *
 * The Host smooths over the last few measurements, so the *second* sample is
 * what makes a real change stick — or what retires a one-off spike — and waiting
 * a whole cadence for it keeps the chip on the wrong tier for that long.
 */
const RTT_MOVED_MS = 50

/** How soon a moved measurement is confirmed. */
const RTT_RECHECK_CONFIRM_MS = 5_000

/**
 * Drop launcher SIGTERM/SIGINT/SIGHUP so closing SSH cannot dispose the tree
 * before hangup handling. Leaving the session with setsid() is best-effort:
 * a TTY session leader gets EPERM and stays in the SSH process group.
 */
export function detachFromSshSession(): void {
  try {
    const setsid = (process as NodeJS.Process & { setsid?: () => number }).setsid
    setsid?.()
  } catch {
    // EPERM when already the session leader (typical under SSH).
  }
  const ignore = (): void => {}
  for (const name of ['SIGHUP', 'SIGTERM', 'SIGINT'] as const) {
    process.removeAllListeners(name)
    process.on(name, ignore)
  }
}

export const TUI_HOST_ENV = 'DSH_TUI_HOST'

export function isTuiHostProcess(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[TUI_HOST_ENV] === '1' || env[TUI_HOST_ENV] === 'true'
}

/**
 * Windows named-pipe namespace. Node's `net` passes the string straight to
 * CreateNamedPipeW/CreateFileW, and those require this prefix — a drive-letter
 * path fails with ENOENT/EACCES and the Host never listens.
 */
export const WINDOWS_PIPE_PREFIX = '\\\\.\\pipe\\'

/**
 * How long the hidden-console bootstrap may take to report the Host's pid. It
 * covers a cold PowerShell start on a busy machine, and nothing of the Host's
 * own boot: `Start-Process -PassThru` returns as soon as the process exists.
 */
const HOST_BOOTSTRAP_TIMEOUT_MS = 15_000

/** Windows rejects pipe names longer than 256 chars; leave generous headroom. */
const WINDOWS_PIPE_MAX = 200

/**
 * `sockaddr_un.sun_path` counts its NUL terminator, so a POSIX socket address
 * may occupy 107 bytes on Linux and 103 on macOS. Overrunning it fails
 * `listen()` with EINVAL before the Host can print anything, which the launcher
 * could only report as "the socket did not appear" — hence the budget below.
 */
function posixSocketPathMax(platform: NodeJS.Platform): number {
  return platform === 'darwin' ? 103 : 107
}

/** Every socket name ends in this; it is never part of the head budget. */
const SOCK_SUFFIX = '.sock'

/**
 * Longest readable head a socket name asks for. A home shallow enough to have
 * room for it keeps exactly the name it had before the budget existed.
 */
const SOCK_LABEL_MAX = 80

/**
 * Shortest socket name worth emitting: a five-character head, the separator and
 * the digest. Below this the head is noise and the address is refused with the
 * real reason instead of being handed to `listen()` to fail on.
 */
const SOCK_LABEL_MIN = 14

/** True for a Windows named-pipe address (`\\.\pipe\x`, `\\?\pipe\x`, `//./pipe/x`). */
export function isPipePath(path: string): boolean {
  const normalized = path.replaceAll('/', '\\').toLowerCase()
  return normalized.startsWith('\\\\.\\pipe\\') || normalized.startsWith('\\\\?\\pipe\\')
}

/**
 * `DSH_HOME` the way dsh itself resolves it: a blank value counts as unset, and
 * the result is absolute. Both matter here because the launcher and the
 * detached Host compute channel names independently and the Host chdirs into
 * the session's working directory first — a relative or empty home would give
 * them two different sockets (or pipe names) and time the launch out.
 */
export function resolveDshHome(env: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  const configured = env.DSH_HOME?.trim()
  return resolve(configured !== undefined && configured !== '' ? configured : join(home, '.dsh'))
}

function defaultDshHome(): string {
  return resolveDshHome()
}

/** Directory holding per-session display runtime state (error logs). */
export function sessionSockDir(dshHome: string = defaultDshHome()): string {
  return join(dshHome, 'tui-socks')
}

/** Filesystem/pipe-safe form of a session id, as used for locks and channels. */
export function safeSessionId(sessionId: string): string {
  const safe = sessionId.replaceAll(/[^A-Za-z0-9._-]/g, '_')
  return safe === '' ? 'session' : safe
}

/**
 * Digest that keeps two sessions with collapsing names apart. It is appended to
 * every label, however much head a tight path budget has to cut.
 */
function sessionDigest(sessionId: string): string {
  return createHash('sha1').update(sessionId).digest('hex').slice(0, 8)
}

/**
 * Readable, collision-free short label for one session: a sanitized head plus a
 * digest of the raw id. The digest is always appended because sanitizing alone
 * collapses distinct ids (`foo/bar` and `foo_bar`, `abc` and `abc.`) into one
 * name. On Windows the pipe namespace is machine-wide; on POSIX the same
 * collapse would share a socket file and a lock, so a relay could attach to
 * the wrong session.
 */
export function sessionLabel(sessionId: string, maxLength: number): string {
  const digest = sessionDigest(sessionId)
  const head = safeSessionId(sessionId)
    .replaceAll(/\.{2,}/gu, '_')
    .replace(/^[._-]+|[._-]+$/gu, '')
    .slice(0, Math.max(0, maxLength - digest.length - 1))
  return `${head === '' ? 'session' : head}-${digest}`
}

/**
 * One POSIX socket *name* (the directory is prepended by the caller).
 *
 * The directory is measured in bytes, not characters: `sun_path` counts the
 * encoded address, and a home with non-ASCII characters spends more than one
 * byte per character. As the directory grows the readable head shrinks — a deep
 * `DSH_HOME` loses the label, never the channel — while a home that used to fit
 * keeps its old name byte for byte. A home too deep even for a short head is
 * refused here, with the real reason, instead of by `listen()` EINVAL.
 */
function posixSocketName(sessionId: string, dir: string, platform: NodeJS.Platform): string {
  const limit = posixSocketPathMax(platform)
  // The separator and the suffix are not negotiable; only the head is.
  const room = limit - Buffer.byteLength(dir) - 1 - SOCK_SUFFIX.length
  if (room < SOCK_LABEL_MIN) {
    throw new Error(
      `dsh-ssh-tui: ${dir} is too deep for a Unix socket: only ${Math.max(0, room)} of the ${limit} bytes `
      + `sun_path allows are left for the name, and a usable name needs ${SOCK_LABEL_MIN}. `
      + 'Point DSH_HOME at a shorter path.',
    )
  }
  // Safe session ids are ASCII by construction (`safeSessionId`), so the label's
  // length in characters is its length in bytes.
  return `${sessionLabel(sessionId, Math.min(SOCK_LABEL_MAX, room))}${SOCK_SUFFIX}`
}

/**
 * Named pipes live in one flat, machine-wide namespace, so the DSH_HOME is
 * folded into the name (two homes must not fight over one session id) and the
 * label is clamped with a digest so long ids stay unique instead of truncated
 * into collisions.
 */
function windowsPipePath(sessionId: string, dshHome: string): string {
  const homeTag = sessionDigest(resolve(dshHome).toLowerCase())
  // `\\.\pipe\` is a flat, machine-wide namespace with a 256-character name
  // limit; WINDOWS_PIPE_MAX keeps the whole address well inside it, and the
  // label's digest keeps two long ids apart however much head gets cut.
  const head = `${WINDOWS_PIPE_PREFIX}dsh-tui-${homeTag}-`
  return `${head}${sessionLabel(sessionId, WINDOWS_PIPE_MAX - head.length)}`
}

/**
 * Address of the per-session display channel: a filesystem path on POSIX, a
 * named pipe on Windows. `platform` is injectable so the Windows shape stays
 * testable from a POSIX test run.
 */
export function sessionSockPath(
  sessionId: string,
  dshHome: string = defaultDshHome(),
  platform: NodeJS.Platform = process.platform,
): string {
  if (platform === 'win32') return windowsPipePath(sessionId, dshHome)
  const dir = sessionSockDir(dshHome)
  return join(dir, posixSocketName(sessionId, dir, platform))
}

/**
 * Pre-digest POSIX socket path (`tui-socks/<safeId>.sock`).
 *
 * 0.7.1 Hosts still listen here. A newer build's attach must find that channel
 * instead of spawning a second Host that dies on the session write handle.
 * Distinct ids that collapsed under sanitizing (`foo/bar` vs `foo_bar`)
 * share this name — that is why the digest form exists — so a leftover
 * file is only an attach target, never the path a new Host binds.
 */
export function legacySessionSockPath(
  sessionId: string,
  dshHome: string = defaultDshHome(),
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  if (platform === 'win32') return undefined
  return join(sessionSockDir(dshHome), `${safeSessionId(sessionId)}.sock`)
}

/**
 * Channel a leftover Host may still be listening on: the digested path first,
 * then the 0.7.1 name when it is different.
 */
export function sessionSockLookupPaths(
  sessionId: string,
  dshHome: string = defaultDshHome(),
  platform: NodeJS.Platform = process.platform,
): string[] {
  const current = sessionSockPath(sessionId, dshHome, platform)
  const legacy = legacySessionSockPath(sessionId, dshHome, platform)
  if (legacy === undefined || legacy === current) return [current]
  return [current, legacy]
}

/**
 * Host stderr log for one session. POSIX keeps the historical `<sock>.err`
 * next to the socket; a Windows pipe name is not a file path, so the log lives
 * in the `tui-socks` state directory instead — under the same digested label,
 * which also keeps long ids inside the Windows path limit and keeps reserved
 * device names (`CON`, `NUL`, …) from becoming the file stem.
 */
export function sessionErrPath(
  sessionId: string,
  dshHome: string = defaultDshHome(),
  platform: NodeJS.Platform = process.platform,
): string {
  const sock = sessionSockPath(sessionId, dshHome, platform)
  if (isPipePath(sock)) return join(sessionSockDir(dshHome), `${sessionLabel(sessionId, 64)}.err`)
  return `${sock}.err`
}

/**
 * Where the hidden-console bootstrap writes the Host's pid.
 *
 * On `\\.\pipe\` Windows there is no socket file to derive a name from, and the
 * state directory already holds the per-session lock and stderr log, so the pid
 * file lives beside them. It is removed as soon as it has been read.
 */
export function sessionBootstrapPidPath(sessionId: string, dshHome: string = defaultDshHome()): string {
  // Same label budget as the stderr log next to it: these live in the state
  // directory rather than next to a socket file, and a long name here is
  // MAX_PATH budget spent for nothing.
  return join(sessionSockDir(dshHome), `${sessionLabel(sessionId, 64)}.boot.pid`)
}

/** Pre-digest Host stderr log next to the 0.7.1 socket, when that name differs. */
export function legacySessionErrPath(
  sessionId: string,
  dshHome: string = defaultDshHome(),
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  const legacy = legacySessionSockPath(sessionId, dshHome, platform)
  if (legacy === undefined) return undefined
  const current = sessionErrPath(sessionId, dshHome, platform)
  const candidate = `${legacy}.err`
  return candidate === current ? undefined : candidate
}

export function encodeFrame(type: number, payload: Buffer = Buffer.alloc(0)): Buffer {
  if (type < 1 || type > 255) throw new Error(`dsh-ssh-tui: invalid frame type ${type}`)
  if (payload.length > MAX_FRAME) throw new Error('dsh-ssh-tui: frame too large')
  const header = Buffer.alloc(5)
  header.writeUInt32BE(1 + payload.length, 0)
  header.writeUInt8(type, 4)
  return Buffer.concat([header, payload])
}

/**
 * The size a relay should report.
 *
 * A terminal knows its own size; a parent that speaks the protocol on pipes is
 * not a terminal, so it declares one through `COLUMNS`/`LINES` — the convention
 * every shell and TUI already shares — and corrects it later with a resize frame
 * if the window changes. Without either, the historical 80×24 stands.
 * @param stdout - the stream that may be a terminal.
 * @param env - the environment to read.
 * @returns the columns and rows to send as the first resize.
 */
export function relayTerminalSize(
  stdout: { columns?: number; rows?: number } = process.stdout,
  env: NodeJS.ProcessEnv = process.env,
): { columns: number; rows: number } {
  const fromEnv = (name: string, fallback: number): number => {
    const raw = Number.parseInt(String(env[name] ?? ''), 10)
    return Number.isFinite(raw) && raw > 0 ? raw : fallback
  }
  const columns = Number.isFinite(stdout.columns) && (stdout.columns ?? 0) > 0
    ? Number(stdout.columns)
    : fromEnv('COLUMNS', 80)
  const rows = Number.isFinite(stdout.rows) && (stdout.rows ?? 0) > 0
    ? Number(stdout.rows)
    : fromEnv('LINES', 24)
  return { columns, rows }
}

export function encodeResize(columns: number, rows: number): Buffer {
  const payload = Buffer.alloc(4)
  payload.writeUInt16BE(Math.max(0, Math.min(0xffff, columns)), 0)
  payload.writeUInt16BE(Math.max(0, Math.min(0xffff, rows)), 2)
  return encodeFrame(FRAME_RESIZE, payload)
}

export function decodeResize(payload: Buffer): { columns: number; rows: number } | undefined {
  if (payload.length < 4) return undefined
  return { columns: payload.readUInt16BE(0), rows: payload.readUInt16BE(2) }
}

export function encodeRtt(rttMs: number | undefined): Buffer {
  const payload = Buffer.alloc(4)
  payload.writeUInt32BE(
    rttMs === undefined || !Number.isFinite(rttMs) || rttMs < 0 ? 0xffffffff : Math.min(0xfffffffe, Math.round(rttMs)),
    0,
  )
  return encodeFrame(FRAME_RTT, payload)
}

export function decodeRtt(payload: Buffer): number | undefined {
  if (payload.length < 4) return undefined
  const value = payload.readUInt32BE(0)
  return value === 0xffffffff ? undefined : value
}

/** One byte of verdict: 1 live, 2 silent, 0 anything else (unknown). */
function encodeVerdict(type: number, value: number): Buffer {
  return encodeFrame(type, Buffer.from([value]))
}

function decodeVerdict(payload: Buffer): number {
  return payload.length > 0 ? payload.readUInt8(0) : 0
}

export function encodeProbe(): Buffer {
  return encodeFrame(FRAME_PROBE)
}

export function encodeProbeReply(verdict: TerminalVerdict): Buffer {
  return encodeVerdict(FRAME_PROBE_REPLY, verdict === 'live' ? 1 : verdict === 'silent' ? 2 : 0)
}

export function decodeProbeReply(payload: Buffer): TerminalVerdict {
  const value = decodeVerdict(payload)
  return value === 1 ? 'live' : value === 2 ? 'silent' : 'unknown'
}

/** Encode {@link FRAME_METRICS}. */
export function encodeMetrics(metrics: { wide: boolean; reserve: boolean }): Buffer {
  return encodeFrame(FRAME_METRICS, Buffer.from([(metrics.wide ? 1 : 0) | (metrics.reserve ? 2 : 0)]))
}

/** Decode {@link FRAME_METRICS}; undefined when the payload is not one byte. */
export function decodeMetrics(payload: Buffer): { wide: boolean; reserve: boolean } | undefined {
  if (payload.length < 1) return undefined
  const flags = payload[0] ?? 0
  return { wide: (flags & 1) !== 0, reserve: (flags & 2) !== 0 }
}

export function encodeQuery(): Buffer {
  return encodeFrame(FRAME_QUERY)
}

export function encodeQueryReply(verdict: AttachmentVerdict): Buffer {
  return encodeVerdict(FRAME_QUERY_REPLY, verdict === 'attached' ? 1 : verdict === 'detached' ? 2 : 0)
}

export function decodeQueryReply(payload: Buffer): AttachmentVerdict {
  const value = decodeVerdict(payload)
  return value === 1 ? 'attached' : value === 2 ? 'detached' : 'unknown'
}

/**
 * Ask a live Host for its read-only task/turn status snapshot.
 *
 * The payload is a tiny versioned JSON object so future fields stay additive:
 * a Host that only knows v1 can ignore unknown properties, and an older Host
 * that does not know this frame ignores it entirely (the prober treats the
 * timeout as an unavailable capability, never as "idle").
 */
export function encodeStatusQuery(version = 1): Buffer {
  return encodeFrame(FRAME_STATUS_QUERY, Buffer.from(JSON.stringify({ v: version }), 'utf8'))
}

/** Host → prober reply carrying a status payload. */
export function encodeStatusReply(payload: HostStatusPayload | Record<string, unknown>): Buffer {
  return encodeFrame(FRAME_STATUS_REPLY, Buffer.from(JSON.stringify(payload), 'utf8'))
}

/** Incremental decoder for one socket. */
export class FrameReader {
  private buffer = Buffer.alloc(0)

  push(chunk: Buffer): Array<{ type: number; payload: Buffer }> {
    this.buffer = Buffer.concat([this.buffer, chunk])
    const frames: Array<{ type: number; payload: Buffer }> = []
    while (this.buffer.length >= 5) {
      const length = this.buffer.readUInt32BE(0)
      if (length < 1 || length > MAX_FRAME + 1) {
        throw new Error(`dsh-ssh-tui: invalid frame length ${length}`)
      }
      if (this.buffer.length < 4 + length) break
      const type = this.buffer.readUInt8(4)
      const payload = this.buffer.subarray(5, 4 + length)
      this.buffer = this.buffer.subarray(4 + length)
      frames.push({ type, payload })
    }
    return frames
  }
}

export interface DisplayHostHandlers {
  onStdin(bytes: Buffer): void
  onResize(columns: number, rows: number): void
  onRtt?(rttMs: number | undefined): void
  /** The relay measured this terminal's ambiguous glyphs; adopt the verdict. */
  onMetrics?(metrics: { wide: boolean; reserve: boolean }): void
  /**
   * Answer a read-only FRAME_STATUS_QUERY. The Host must not claim a display or
   * change any lifecycle state for it. Returning undefined keeps the old-Host
   * behaviour where the capability is simply absent.
   */
  onStatus?(info: { attached: boolean }): HostStatusPayload | Record<string, unknown> | undefined
  onDetach(info?: { replaced?: boolean }): void
  onAttach(): void
}

/**
 * Turn a raw listen() errno into an actionable message. Windows pipe failures
 * are opaque (`ENOENT` for a bad name, `EACCES`/`EADDRINUSE` for a pipe that a
 * live Host already owns), so name the likely cause.
 */
function wrapListenError(error: NodeJS.ErrnoException, path: string, pipe: boolean): Error {
  const code = error.code ?? error.message
  const hint = pipe && (code === 'EADDRINUSE' || code === 'EACCES' || code === 'EPERM')
    ? ' (another dsh-ssh-tui host may already own this session)'
    : ''
  const wrapped = new Error(`dsh-ssh-tui: cannot listen on display socket ${path} (${code})${hint}`)
  ;(wrapped as NodeJS.ErrnoException).code = error.code
  return wrapped
}

/**
 * Host-side listener. At most one Display is attached; a new hello kicks the
 * previous relay so two SSH windows cannot both drive the session.
 */
export class DisplayHost {
  private server: Server | undefined
  private socket: Socket | undefined
  private reader = new FrameReader()
  attached = false
  /** Set while a {@link FRAME_PROBE} round trip is waiting for its answer. */
  private probeSettle: ((verdict: TerminalVerdict) => void) | undefined
  private probeInFlight: Promise<TerminalVerdict> | undefined

  constructor(
    readonly path: string,
    private readonly handlers: DisplayHostHandlers,
    /** Test seams: how long a silent connection may wait for its HELLO, and
     *  how long a relay may take to report its terminal round trip. */
    private readonly options: { helloGraceMs?: number; probeTimeoutMs?: number } = {},
  ) {}

  async listen(): Promise<void> {
    const pipe = isPipePath(this.path)
    if (!pipe) {
      // Pipes are not files: they need no directory, cannot be unlinked, and
      // vanish with the owning process.
      await mkdir(dirname(this.path), { recursive: true, mode: 0o700 })
      try {
        await unlink(this.path)
      } catch {
        // missing is fine
      }
    }
    await new Promise<void>((resolve, reject) => {
      const server = createServer(socket => this.accept(socket))
      const onError = (error: NodeJS.ErrnoException): void => {
        server.removeListener('listening', onListening)
        reject(wrapListenError(error, this.path, pipe))
      }
      const onListening = (): void => {
        server.removeListener('error', onError)
        this.server = server
        resolve()
      }
      server.once('error', onError)
      server.once('listening', onListening)
      server.listen(this.path)
    })
  }

  private accept(socket: Socket): void {
    const reader = new FrameReader()
    let claimed = false
    const dropProbe = (): void => {
      if (claimed) return
      socket.destroy()
    }
    const claim = (): void => {
      if (claimed) return
      claimed = true
      if (this.socket !== undefined && this.socket !== socket) {
        const previous = this.socket
        this.socket = undefined
        this.attached = false
        // Tell the old relay *why* it is being dropped before the socket goes
        // away. It used to see a bare `close`, report `host-closed`, and retry
        // the attach — so two SSH windows kicked each other off the display in
        // a loop, each lap repainting the full screen and leaving the TTY in
        // cooked mode long enough to echo the replies still in flight.
        // Flush before reaping: if the relay is slow to read (a stalled event
        // loop, a paused process) the frame would still be in this socket's
        // buffer when the backstop below destroys it, and the kicked relay
        // would see a bare close — the retry this frame exists to prevent.
        const reap = setTimeout(() => {
          try {
            previous.destroy()
          } catch {
            // already gone
          }
        }, FAREWELL_FLUSH_MS)
        reap.unref?.()
        try {
          previous.end(encodeFrame(FRAME_REPLACED), () => {
            clearTimeout(reap)
            try {
              previous.destroy()
            } catch {
              // already gone
            }
          })
        } catch {
          clearTimeout(reap)
          try {
            previous.destroy()
          } catch {
            // already gone
          }
        }
        // Replacing a Display is not an SSH hangup. The previous socket's
        // `close` handler must not fire onDetach after we already claimed
        // the new relay — that would idle-exit a leftover Host the user
        // just reattached to.
        this.handlers.onDetach({ replaced: true })
      }
      this.reader = reader
      this.socket = socket
      this.attached = true
      this.handlers.onAttach()
      try {
        socket.write(encodeFrame(FRAME_HELLO))
      } catch {
        drop()
      }
    }
    const drop = (): void => {
      if (!claimed) return
      if (this.socket !== socket) return
      this.socket = undefined
      this.attached = false
      this.handlers.onDetach()
    }
    socket.on('data', chunk => {
      let frames: Array<{ type: number; payload: Buffer }>
      try {
        frames = reader.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk)
      } catch {
        socket.destroy()
        return
      }
      for (const frame of frames) {
        if (frame.type === FRAME_HELLO) claim()
        else if (frame.type === FRAME_QUERY) {
          // A prober asking whether a window is really on this session. It is
          // deliberately not a claim: answering must never steal the display
          // from the window the question is about.
          void this.answerQuery(socket)
        } else if (frame.type === FRAME_STATUS_QUERY) {
          // Read-only status observer: same no-claim rule as FRAME_QUERY.
          this.answerStatus(socket)
        } else if (!claimed || this.socket !== socket) {
          // A replaced relay remains locally 'claimed' until its async farewell
          // drains. Once another socket owns the session, old input, resize,
          // RTT, glyph metrics and probe replies must never reach this Host.
          // Read-only FRAME_QUERY is handled above and does not claim display.
          continue
        } else if (frame.type === FRAME_STDIN) this.handlers.onStdin(frame.payload)
        else if (frame.type === FRAME_RESIZE) {
          const size = decodeResize(frame.payload)
          if (size !== undefined) this.handlers.onResize(size.columns, size.rows)
        } else if (frame.type === FRAME_METRICS) {
          const metrics = decodeMetrics(frame.payload)
          if (metrics !== undefined) this.handlers.onMetrics?.(metrics)
        } else if (frame.type === FRAME_RTT) {
          this.handlers.onRtt?.(decodeRtt(frame.payload))
        } else if (frame.type === FRAME_PROBE_REPLY) {
          this.settleProbe(decodeProbeReply(frame.payload))
        }
      }
    })
    socket.on('close', () => {
      if (claimed) drop()
    })
    socket.on('error', () => {
      if (claimed) drop()
      else dropProbe()
    })
    // A connect() with no HELLO is a liveness probe; do not steal the display.
    const probeGrace = setTimeout(dropProbe, this.options.helloGraceMs ?? DISPLAY_HELLO_GRACE_MS)
    probeGrace.unref?.()
  }

  /**
   * Whether a window is really on this session — asked of the window itself.
   *
   * "The socket answers" is not evidence. A relay whose SSH link was cut stays
   * connected (its launcher sees no hangup until sshd does), and the Host then
   * truthfully reports a display that no longer has a screen behind it. Only the
   * far end can settle it, so this round-trips the terminal through the relay.
   */
  async attachmentVerdict(): Promise<AttachmentVerdict> {
    if (this.socket === undefined || this.attached !== true) return 'detached'
    const terminal = await this.probeTerminal()
    if (terminal === 'live') return 'attached'
    if (terminal === 'silent') return 'detached'
    return 'unknown'
  }

  /** One answer to one prober; never claims the display, never throws. */
  private async answerQuery(socket: Socket): Promise<void> {
    const verdict = await this.attachmentVerdict()
    try {
      socket.write(encodeQueryReply(verdict))
    } catch {
      // The prober gave up on its own deadline; nothing left to answer to.
    }
  }

  /**
   * Answer one status query from the Host's current runtime snapshot.
   *
   * Pure observation: no claim, no detach, no probe of the terminal, no model
   * wake-up and no lock/socket write. A Host without an `onStatus` handler is
   * the legacy capability (its prober sees a bounded timeout -> unknown).
   */
  private answerStatus(socket: Socket): void {
    const handler = this.handlers.onStatus
    if (handler === undefined) return
    let payload: HostStatusPayload | Record<string, unknown> | undefined
    try {
      payload = handler({ attached: this.attached === true && this.socket !== undefined })
    } catch {
      return
    }
    if (payload === undefined) return
    try {
      socket.write(encodeStatusReply(payload))
    } catch {
      // The prober gave up; nothing left to answer to.
    }
  }

  /**
   * Ask the claimed relay to round-trip its terminal, with a deadline.
   *
   * Sharing one in-flight round trip matters: a second question while the first
   * is unanswered would be settled by the first reply, and two windows asking at
   * once is a normal resume, not an error.
   */
  private async probeTerminal(): Promise<TerminalVerdict> {
    if (this.probeInFlight !== undefined) return await this.probeInFlight
    const socket = this.socket
    if (socket === undefined) return 'unknown'
    const pending = new Promise<TerminalVerdict>(resolve => {
      // Referenced on purpose: the timer *completes* the round trip, and an
      // unref'd one would let the loop drain with the caller still waiting.
      const timer = setTimeout(() => {
        this.probeSettle = undefined
        resolve('unknown')
      }, this.options.probeTimeoutMs ?? DISPLAY_PROBE_TIMEOUT_MS)
      this.probeSettle = verdict => {
        clearTimeout(timer)
        this.probeSettle = undefined
        resolve(verdict)
      }
    })
    this.probeInFlight = pending
    try {
      socket.write(encodeProbe())
    } catch {
      this.settleProbe('unknown')
    }
    try {
      return await pending
    } finally {
      this.probeInFlight = undefined
    }
  }

  private settleProbe(verdict: TerminalVerdict): void {
    const settle = this.probeSettle
    this.probeSettle = undefined
    settle?.(verdict)
  }

  /**
   * How many bytes are queued for the terminal and still undelivered.
   *
   * The Host composes every frame, and on a resize it is the only one that can
   * decide whether there is room for another one: the socket the frames travel on
   * belongs to this object. Without the number the Host can only *guess* how fast
   * the link is (from the measured round trip) and pace itself conservatively,
   * which is what made a drag lag behind the pointer on a fast link. With it, the
   * rule becomes the honest one: paint the new size now, unless the previous frame
   * has not left yet.
   * @returns queued bytes, or undefined when no display is attached.
   */
  pendingBytes(): number | undefined {
    const socket = this.socket
    if (socket === undefined || this.attached !== true) return undefined
    try {
      const size = Number(socket.writableLength)
      return Number.isFinite(size) ? size : undefined
    } catch {
      return undefined
    }
  }

  sendStdout(bytes: Buffer | string): boolean {
    const socket = this.socket
    if (socket === undefined || this.attached !== true) return false
    const payload = typeof bytes === 'string' ? Buffer.from(bytes, 'utf8') : bytes
    try {
      socket.write(encodeFrame(FRAME_STDOUT, payload))
      return true
    } catch {
      return false
    }
  }

  sendGoodbye(): void {
    const socket = this.socket
    if (socket === undefined) return
    try {
      socket.write(encodeFrame(FRAME_GOODBYE))
    } catch {
      // ignore
    }
  }

  /**
   * Say goodbye and let the frame leave before the socket is reaped.
   *
   * The frame is what tells the launcher to exit instead of reading the close as
   * a crash and re-attaching (`attach.ts`) — the replacement path flushes
   * `FRAME_REPLACED` for exactly the same reason. A write only *queues* on libuv
   * until the peer drains it, and reaping the socket cancels what is still
   * queued: on a busy link, with a starting session still painting into that
   * socket, the goodbye was dropped along with those frames and the launcher
   * re-attached over the user's own `/exit` instead of exiting.
   */
  private async farewellAndReap(socket: Socket): Promise<void> {
    await new Promise<void>(resolve => {
      let settled = false
      const done = (): void => {
        if (settled) return
        settled = true
        clearTimeout(reap)
        try {
          socket.destroy()
        } catch {
          // already gone
        }
        resolve()
      }
      const reap = setTimeout(done, FAREWELL_FLUSH_MS)
      reap.unref?.()
      try {
        socket.end(encodeFrame(FRAME_GOODBYE), done)
      } catch {
        done()
      }
    })
  }

  async close(): Promise<void> {
    const socket = this.socket
    this.socket = undefined
    this.attached = false
    if (socket !== undefined) await this.farewellAndReap(socket)
    const server = this.server
    this.server = undefined
    await new Promise<void>(resolve => {
      if (server === undefined) {
        resolve()
        return
      }
      server.close(() => resolve())
    })
    if (!isPipePath(this.path)) {
      try {
        await unlink(this.path)
      } catch {
        // ignore
      }
    }
  }
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/**
 * True once a Host is actually accepting on the display channel.
 *
 * Always a real connect, never a filesystem check: a leftover `.sock` file
 * (killed Host, or one that is mid-dispose) is a directory entry, not a peer,
 * and `fs.access()` used to report it as ready — the launcher then wrote HELLO
 * into a dead socket and the first reconnect after a drop died with
 * `write EPIPE`. Windows pipes additionally cannot be seen by `fs.access` at
 * all. The Host treats a connect without HELLO as a liveness probe and drops
 * it without stealing the display.
 */
export async function displaySockExists(path: string, timeoutMs = 250): Promise<boolean> {
  return await probeDisplaySock(path, timeoutMs)
}

/**
 * How long a prober waits for the Host's answer to {@link FRAME_QUERY}.
 *
 * It has to cover the relay's own two probe windows (see
 * {@link DISPLAY_PROBE_TIMEOUT_MS}) plus the hop; the answer only takes this
 * long when the display really is silent.
 */
export const DISPLAY_QUERY_TIMEOUT_MS = 4_000

/**
 * Ask a live Host whether a window is really on its session.
 *
 * `undefined` means the Host did not answer — an older Host that does not know
 * the frame, or one whose event loop is stuck. Every caller must read that as
 * "cannot tell" and never as "free": the cost of the doubt is one confirmation
 * prompt, and the cost of guessing wrong is taking a session away from a window
 * somebody is still typing in.
 */
export async function queryDisplayAttachment(
  path: string,
  timeoutMs = DISPLAY_QUERY_TIMEOUT_MS,
): Promise<AttachmentVerdict | undefined> {
  return await new Promise(resolve => {
    const socket = createConnection(path)
    const reader = new FrameReader()
    let settled = false
    const finish = (verdict: AttachmentVerdict | undefined): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      socket.destroy()
      resolve(verdict)
    }
    const timer = setTimeout(() => finish(undefined), timeoutMs)
    socket.once('connect', () => {
      try {
        socket.write(encodeQuery())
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
        if (frame.type === FRAME_QUERY_REPLY) {
          finish(decodeQueryReply(frame.payload))
          return
        }
      }
    })
    socket.once('error', () => finish(undefined))
    socket.once('close', () => finish(undefined))
  })
}

/** Watches a freshly spawned Host so a crash is reported immediately. */
export interface HostExitWatch {
  /** Resolves with the exit code (or null when killed) once the Host exits. */
  readonly exited: Promise<number | null>
  /** Stop watching; call once the channel is confirmed up. */
  dispose(): void
}

function watchHostExit(child: ChildProcess): HostExitWatch {
  let settle: (code: number | null) => void = () => {}
  const exited = new Promise<number | null>(resolve => { settle = resolve })
  const onExit = (code: number | null): void => { settle(code) }
  const onError = (): void => { settle(null) }
  child.once('exit', onExit)
  child.once('error', onError)
  return {
    exited,
    dispose(): void {
      child.removeListener('exit', onExit)
      child.removeListener('error', onError)
    },
  }
}

/**
 * Watch a Host this process did not spawn itself.
 *
 * The hidden-console bootstrap (see `hostBootstrapCommand`) starts the Host
 * through PowerShell, so there is no `ChildProcess` handle to listen on — the
 * only handle on the Host is the pid it printed. Polling that pid is enough for
 * what the watch is for: a Host that dies before its display socket appears
 * should be reported at once instead of after the whole boot timeout. The code
 * is unknown here (null), and the poll interval is the detection delay; the
 * watch is disposed as soon as the channel is up, so it never runs for the life
 * of the session.
 *
 * The poll timer is deliberately **not** unref'd. `exited` is a promise this
 * watch is the only thing that can resolve, and an unref'd timer does not keep
 * the event loop alive: a caller that awaits nothing else — a test, or a
 * launcher whose only remaining work is the boot — let the loop drain first and
 * never saw the answer (node:test reports that as "Promise resolution is still
 * pending but the event loop has already resolved", which is how this was
 * found). Every caller disposes the watch once the channel is up, and
 * `waitForDisplaySock` disposes it in its `finally`, so holding the loop for the
 * boot window is the point rather than a leak.
 */
const HOST_PID_POLL_MS = 250

/** Exported for the test that pins its loop-ref behaviour; not public API. */
export function watchHostPid(pid: number): HostExitWatch {
  let settle: (code: number | null) => void = () => {}
  const exited = new Promise<number | null>(resolve => { settle = resolve })
  let timer: NodeJS.Timeout | undefined
  const tick = (): void => {
    if (!isPidAlive(pid)) {
      timer = undefined
      settle(null)
      return
    }
    timer = setTimeout(tick, HOST_PID_POLL_MS)
  }
  tick()
  return {
    exited,
    dispose(): void {
      if (timer !== undefined) clearTimeout(timer)
      timer = undefined
    },
  }
}

/**
 * How long a dead-pid report waits for the child's `exit` event before giving
 * up on its code. The event is normally delivered within a tick; the bound only
 * exists so a host that never reports still fails fast.
 */
export const HOST_EXIT_GRACE_MS = 250

export async function waitForDisplaySock(
  path: string,
  timeoutMs = 15_000,
  pid?: number,
  errFile?: string,
  exitWatch?: HostExitWatch,
): Promise<void> {
  const readDetail = async (): Promise<string> => {
    if (errFile === undefined) return ''
    try {
      const detail = (await readFile(errFile, 'utf8')).trim()
      await unlink(errFile)
      return detail
    } catch {
      return ''
    }
  }
  const exitedWith = (detail: string, code: number | null): Error => {
    const reason = code === null ? '' : ` (exit code ${code})`
    const suffix = detail !== '' ? `:\n${detail}` : ''
    return new Error(
      `dsh-ssh-tui: host process pid ${pid ?? '?'} exited before display socket appeared${reason}${suffix}`,
    )
  }
  const deadline = Date.now() + timeoutMs
  let hostExited = false
  let hostExitCode: number | null = null
  if (exitWatch !== undefined) {
    void exitWatch.exited.then(code => {
      hostExited = true
      hostExitCode = code
    })
  }
  while (Date.now() < deadline) {
    if (await displaySockExists(path)) {
      if (errFile !== undefined) {
        try { await unlink(errFile) } catch { /* ignore */ }
      }
      return
    }
    if (hostExited) {
      // The pid may still answer kill(pid, 0) on Windows while the handle is
      // open, so trust the exit event: fail fast instead of waiting 15s.
      throw exitedWith(await readDetail(), hostExitCode)
    }
    if (pid !== undefined && !isPidAlive(pid)) {
      // A poll can observe the dead pid before the child's `exit` event is
      // delivered (observed on Windows), which used to report the pid and the
      // captured stderr with no code. Wait a bounded moment for the event so
      // the code reaches the message; a host that never reports still fails
      // here rather than burning the full timeout.
      let code: number | null = hostExitCode
      if (exitWatch !== undefined && !hostExited) {
        code = await Promise.race([
          exitWatch.exited,
          new Promise<null>(resolve => { setTimeout(resolve, HOST_EXIT_GRACE_MS, null) }),
        ])
      }
      throw exitedWith(await readDetail(), code)
    }
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  const detail = await readDetail()
  const suffix = detail !== '' ? `:\n${detail}` : ''
  throw new Error(`dsh-ssh-tui: host display socket did not appear: ${path}${suffix}`)
}

export function hostArgvForSession(sessionId: string, argv = process.argv.slice(1), execArgv = process.execArgv): string[] {
  const args = [...execArgv, ...argv]
  const filtered: string[] = []
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? ''
    if (arg === 'resume' || arg === '--resume') {
      const next = args[index + 1]
      if (next !== undefined && !next.startsWith('-')) index += 1
      continue
    }
    if (arg.startsWith('--resume=')) continue
    if (arg === '--new') continue
    filtered.push(arg)
  }
  filtered.push(`--resume=${sessionId}`)
  return filtered
}

export interface SpawnedHost {
  pid: number
  /** Channel address: a socket file on POSIX, a named pipe on Windows. */
  sock: string
  /** Host stderr log; present when it could be opened. */
  errFile?: string
  /** Exit watch so a Host that dies before listening is reported at once. */
  exitWatch: HostExitWatch
}

/**
 * Keep what the user types while no display exists yet.
 *
 * A fresh Host takes a moment to boot; the launcher used to leave stdin flowing
 * with nobody listening, so every key pressed in that window was dropped. The
 * capture strips cursor replies (it is the same stream the relay will probe)
 * and hands the rest to the relay as its `seed`.
 */
export function captureTerminalInput(stdin: NodeJS.ReadStream = process.stdin): { stop(): string } {
  const filter = new TerminalInputFilter()
  const decoder = new StringDecoder('utf8')
  let kept = ''
  const onData = (chunk: Buffer): void => {
    const text = filter.push(decoder.write(chunk)).forward
    if (text === '') return
    kept += text
    if (kept.length > MAX_CAPTURED_INPUT) kept = kept.slice(-MAX_CAPTURED_INPUT)
  }
  try {
    stdin.setRawMode?.(true)
    stdin.resume()
    stdin.on('data', onData)
  } catch {
    // A dying TTY cannot be captured; the seed stays empty.
  }
  return {
    stop(): string {
      try {
        stdin.removeListener('data', onData)
        // Pause rather than leave the stream flowing with no listener: bytes
        // typed between here and the relay's own `resume()` would otherwise be
        // discarded instead of waiting for it.
        stdin.pause()
      } catch {
        // ignore
      }
      const tail = (() => {
        try {
          return decoder.end()
        } catch {
          return ''
        }
      })()
      const text = filter.flush() + tail
      return text === '' ? kept : kept + text
    },
  }
}

/** Longest typing burst carried across a Host boot. */
const MAX_CAPTURED_INPUT = 8 * 1024

/**
 * Keep the terminal quiet while the launcher retries or waits for a Host.
 *
 * Between attempts the TTY is back in cooked mode, so a DSR reply still in
 * flight from the previous probe is echoed to the screen as `^[[17;1R`-style
 * garbage. Raw mode plus a drain swallows those bytes instead: they are either
 * stale replies or keys typed before any display existed, and neither should
 * reach the shell.
 */
export function quietTerminalInput(stdin: NodeJS.ReadStream = process.stdin): number {
  let dropped = 0
  try {
    stdin.setRawMode?.(true)
    stdin.resume()
    for (;;) {
      const chunk = stdin.read() as Buffer | null
      if (chunk === null) break
      dropped += chunk.length
    }
  } catch {
    // A dying TTY cannot be quieted; nothing to do.
  }
  return dropped
}

/**
 * Hand the TTY back to the shell: cooked mode, echo back, input paused.
 *
 * `quietTerminalInput` deliberately leaves raw mode on while a relay is about
 * to take the terminal, and the relay restores it on its way out — but every
 * exit path then calls `quiet()` once more to drain a cursor reply still owed,
 * which turns raw mode back on. Without this the shell comes back with no line
 * discipline and no echo: the user cannot type, and the only recovery is
 * dropping the SSH connection. Only local termios calls here — nothing is
 * written into a link that may already be dead.
 */
export function restoreTerminalInput(stdin: NodeJS.ReadStream = process.stdin): void {
  try {
    stdin.setRawMode?.(false)
  } catch {
    // A dead TTY cannot be restored; the kernel will not keep it either.
  }
  try {
    stdin.pause()
  } catch {
    // ignore
  }
}

/**
 * The environment a detached Host is started with.
 *
 * Notable entries: the marker that tells the child it *is* the Host, and the
 * ambiguous-width decision. The Host paints, but its own stdout is the relay
 * socket, so it cannot look at a TTY to know how wide the window's terminal
 * draws `①` or `—`; this process has that terminal, so it decides and hands the
 * answer over. An explicit value in the environment still wins.
 * @param env - the parent environment (a test passes its own).
 * @param onTerminal - whether *this* process owns a terminal; it is the evidence
 *   the width table is chosen from, and a test harness is not a terminal.
 * @returns the child environment.
 */
export function hostChildEnv(
  env: NodeJS.ProcessEnv = process.env,
  onTerminal = process.stdout?.isTTY === true,
  measuredAmbiguousWide?: boolean,
): NodeJS.ProcessEnv {
  // Two facts travel, because they are two facts: how many cells the terminal
  // *advances* for these glyphs, and whether the second one has to be spent by
  // us with a reserving space (the glyph drawn wider than its cell). Sending only
  // the advance would leave the Host painting the collision the measurement was
  // taken to fix.
  const envValue = env.DSH_TUI_AMBIGUOUS_WIDTH
  const measured = measuredAmbiguousWide === undefined
    ? undefined
    : (measuredAmbiguousWide
        ? { width: '2', reserve: '0' }
        : { width: '1', reserve: '1' })
  const fallback = measured === undefined
    ? { width: ambiguousWidthIsTwo(env, onTerminal) ? '2' : '1', reserve: '0' }
    : measured
  return {
    ...env,
    [TUI_HOST_ENV]: '1',
    DSH_HOME: resolveDshHome(),
    // An explicit setting is the reader's, and is left alone in both directions.
    ...(envValue === undefined
      ? {
          DSH_TUI_AMBIGUOUS_WIDTH: fallback.width,
          DSH_TUI_AMBIGUOUS_RESERVE: fallback.reserve,
        }
      : {}),
  }
}

/** Test seam for {@link spawnDetachedHost}; production passes nothing. */
export interface SpawnHostOptions {
  /**
   * What the launcher measured for the ambiguous glyphs, when it measured.
   *
   * The Host paints every frame with a socket for stdout, so it cannot ask the
   * terminal anything; the answer travels in its environment instead.
   */
  ambiguousWide?: boolean
  /**
   * Start the Host through this command instead of resolving the real one, or
   * `null` to spawn it directly even where a bootstrap exists.
   *
   * `null` is for the tests that are about the *direct* path — the fixture Hosts
   * in `tests/display-host-e2e.test.mjs` assert on the child's exit code, which
   * only a real child handle can report (a pid watch resolves `null`). The
   * bootstrap has its own coverage: the builders on every platform, and the real
   * Windows probes end to end.
   */
  bootstrap?: { command: string; args: string[] } | null | undefined
  /** How long the bootstrap may take to report a pid (Windows PowerShell start). */
  bootstrapTimeoutMs?: number
}

/**
 * Start the Host through the hidden-console bootstrap and return its pid, or
 * `undefined` when the bootstrap could not report one.
 *
 * `spawnSync` on purpose. The pid has to be in hand before this function
 * returns (the caller watches it, and the fallback must never leave two Hosts
 * for one session), and the cost is one bounded wait while the boot splash is
 * already on screen. PowerShell exits as soon as `Start-Process` has created the
 * Host, so the wait is its own start-up, not the Host's.
 *
 * Falling back is safe exactly when nothing was printed: `Start-Process -PassThru`
 * either starts the Host and prints its id, or throws before starting anything
 * (`$ErrorActionPreference = 'Stop'`). A *timeout* is the one case where a Host
 * might exist and the pid was lost, so it does not fall back — it reports.
 */
export function spawnHostThroughBootstrap(
  bootstrap: { command: string; args: string[] },
  options: {
    env: NodeJS.ProcessEnv
    platform: NodeJS.Platform
    timeoutMs: number
    /** File the bootstrap writes the Host's pid to. */
    pidFile: string
  },
): { pid: number } | undefined {
  // A pid file left by an earlier boot would be read as this one's answer.
  try { rmSync(options.pidFile, { force: true }) } catch { /* best effort */ }
  const result = spawnSync(bootstrap.command, bootstrap.args, {
    env: options.env,
    ...hostSpawnOptions(options.platform),
    // No pipes at all. `Start-Process` may hand this script's stdio to the Host,
    // and a live reader of that pipe would wait for the Host to exit instead of
    // for the bootstrap: measured here as a 15 s stall before the pid was read.
    // The pid travels through a file, and the Host's own stderr is redirected by
    // the script itself.
    stdio: ['ignore', 'ignore', 'ignore'],
    timeout: options.timeoutMs,
  })
  let written = ''
  try {
    written = readFileSync(options.pidFile, 'utf8').trim()
  } catch {
    // No file: nothing was started (or the script failed before writing it).
  }
  try { rmSync(options.pidFile, { force: true }) } catch { /* best effort */ }
  const match = /^(\d+)$/u.exec(written)
  if (match !== null) {
    const pid = Number(match[1])
    // Checked before the timeout: a bootstrap that wrote the pid and then hung
    // still started exactly one Host, and that pid is the answer.
    if (Number.isInteger(pid) && pid > 0) return { pid }
  }
  const timedOut = (result.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT'
  if (timedOut || result.signal !== null) {
    throw new Error(
      `dsh-ssh-tui: the hidden-console bootstrap did not report a host pid in ${options.timeoutMs}ms;`
      + ' refusing to start a second host for this session',
    )
  }
  return undefined
}

/**
 * Spawn a detached Host copy of this `dsh` invocation and return its sock path.
 *
 * On Windows the Host goes through {@link hostBootstrapCommand} when the OS
 * PowerShell is available: a direct spawn there cannot both survive the
 * launcher (libuv's `KILL_ON_JOB_CLOSE` job takes a non-detached child with it)
 * and avoid flashing console windows (`detached` is DETACHED_PROCESS, which makes
 * Windows ignore `CREATE_NO_WINDOW`). The bootstrap gives the Host a console of
 * its own, hidden — see `docs/platform.md`. Without it, the direct spawn below
 * is still what runs, with the old semantics.
 */
export function spawnDetachedHost(
  sessionId: string,
  platform: NodeJS.Platform = process.platform,
  options: SpawnHostOptions = {},
): SpawnedHost {
  const sock = sessionSockPath(sessionId)
  // On Windows the channel is a pipe name, which is not a file path: the log
  // must live in the state directory next to the locks instead.
  const errFile = sessionErrPath(sessionId)
  let errFd: number | undefined
  try {
    mkdirSync(dirname(errFile), { recursive: true, mode: 0o700 })
    // The Host's stderr can quote a provider error; the directory and the log
    // both get the intent applied, since `mode` is POSIX-only.
    restrictPathToUserSync(dirname(errFile), { mode: 0o700, directory: true })
    errFd = openSync(errFile, 'w')
    restrictPathToUserSync(errFile, { mode: 0o600 })
  } catch {
    errFd = undefined
  }
  // DSH_HOME is pinned to the resolved absolute path: the Host chdirs into the
  // session's working directory before it listens, so an unset, blank or
  // relative home would otherwise resolve differently there and the two
  // processes would compute different channel names.
  const env = hostChildEnv(process.env, process.stdout?.isTTY === true, options.ambiguousWide)
  const argv = hostArgvForSession(sessionId)
  // Without the stderr log there is nowhere to redirect the Host's stderr, and
  // leaving it un-redirected would hand it this process's stdio; the direct
  // spawn is the honest fallback there.
  const pidFile = sessionBootstrapPidPath(sessionId)
  const bootstrap = options.bootstrap === null
    ? undefined
    : options.bootstrap ?? (errFd === undefined ? undefined : hostBootstrapCommand({
        platform,
        execPath: process.execPath,
        argv,
        stderrFile: errFile,
        pidFile,
      }))
  let started: { pid: number } | undefined
  if (bootstrap !== undefined) {
    started = spawnHostThroughBootstrap(bootstrap, {
      // The marker rides the bootstrap's environment, which `Start-Process`
      // passes on to the Host.
      env: bootstrapEnv(env),
      platform,
      timeoutMs: options.bootstrapTimeoutMs ?? HOST_BOOTSTRAP_TIMEOUT_MS,
      pidFile,
    })
    if (started !== undefined) {
      // The bootstrap redirects the Host's stderr to this path itself, so this
      // process must not keep a descriptor on it.
      if (errFd !== undefined) {
        try { closeSync(errFd) } catch { /* ignore */ }
      }
      return {
        pid: started.pid,
        sock,
        exitWatch: watchHostPid(started.pid),
        ...errFd === undefined ? {} : { errFile },
      }
    }
  }
  const child = spawn(process.execPath, argv, {
    env,
    ...hostSpawnOptions(platform),
    stdio: ['ignore', 'ignore', errFd ?? 'ignore'],
  })
  if (errFd !== undefined) {
    try { closeSync(errFd) } catch { /* ignore */ }
  }
  if (child.pid === undefined) throw new Error('dsh-ssh-tui: failed to spawn host process')
  const exitWatch = watchHostExit(child)
  child.unref()
  return { pid: child.pid, sock, exitWatch, ...errFd !== undefined ? { errFile } : {} }
}

export async function probeDisplaySock(path: string, timeoutMs = 400): Promise<boolean> {
  return await new Promise(resolve => {
    const socket = createConnection(path)
    let settled = false
    const finish = (ok: boolean): void => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(ok)
    }
    const timer = setTimeout(() => finish(false), timeoutMs)
    socket.once('connect', () => {
      clearTimeout(timer)
      finish(true)
    })
    socket.once('error', () => {
      clearTimeout(timer)
      finish(false)
    })
  })
}

export interface RelayResult {
  /** Host sent goodbye — user exited from the attached session. */
  reason: 'goodbye' | 'host-closed' | 'signal' | 'replaced'
}

/** Typing that arrives while the relay is still measuring is kept, then sent. */
const MAX_PENDING_INPUT = 64 * 1024

/** Terminal and signal sources; injectable so a test can drive the relay. */
export interface DisplayRelayOptions {
  stdin?: NodeJS.ReadStream
  stdout?: NodeJS.WriteStream
  signals?: Pick<NodeJS.Process, 'on' | 'off' | 'removeListener'>
  /** Link kind for the RTT probe; defaults to this process's SSH env. */
  ssh?: boolean
  /** Re-measure cadences (tests); defaults to {@link RTT_RECHECK_FIRST_MS} / {@link RTT_RECHECK_MS}. */
  rttFirstRecheckMs?: number
  rttRecheckMs?: number
  /** Terminal-size poll cadence (tests); default {@link SIZE_RECHECK_MS}. */
  sizeRecheckMs?: number
  /** Typing captured before this relay existed; sent to the Host after HELLO. */
  seed?: string
  /**
   * The waiting status line currently on screen, if the launcher announced one.
   * It is erased here — after the measurement, before the Host's first paint —
   * so the picker's screen does not sit frozen while the probe runs.
   */
  announce?: boolean
}

/**
 * Turn this process into a Display relay until the Host hangs up or the
 * local TTY dies. Restores the terminal before resolving.
 */
export async function runDisplayRelay(
  path: string,
  options: DisplayRelayOptions = {},
): Promise<RelayResult> {
  const stdin = options.stdin ?? process.stdin
  const stdout = options.stdout ?? process.stdout
  const signals = options.signals ?? process
  const launchTracePath = process.env.DSH_TUI_LAUNCH_TRACE
  const traceRelay = (event: string, detail = ''): void => {
    if (launchTracePath === undefined || launchTracePath === '') return
    try {
      appendFileSync(launchTracePath, `${Date.now()} ${process.pid} ${event}${detail === '' ? '' : ` ${detail}`}\n`)
    } catch {
      // Diagnostics must never affect the relay.
    }
  }
  // The relay and the Host must agree on the screen: both ask the capability
  // table, so a console without an alternate screen never gets half of one.
  const useAltScreen = terminalCapabilities().alternateScreen
  return await new Promise((resolve, reject) => {
    const socket = createConnection(path)
    const reader = new FrameReader()
    let settled = false
    let live = false
    /** Whether this terminal has ever answered a cursor probe. */
    let terminalAnswered = false
    let probeInFlight = false
    /** The value the Host already has, so only real changes are reported. */
    let reportedRtt: number | undefined
    let recheckMisses = 0
    let rttTimer: NodeJS.Timeout | undefined
    // Set when the Host tells us a newer Display took this session over. The
    // terminal restore below is the one write that must NOT happen then: this
    // relay no longer owns any screen, and if the link is dead (window killed,
    // laptop asleep, network dropped) those escape bytes sit in the connection
    // and are flushed onto that user's terminal the moment it comes back — the
    // "character leak on entry" line, exactly when they resumed in a new window.
    let replaced = false
    const pending: Buffer[] = []
    let pendingBytes = 0
    // The Host's output while the glyph probe owns the terminal. Writing a frame
    // between the probe's print and its erase is what puts the erase on the
    // frame's row and leaves the glyphs on the screen the shell comes back to.
    let holdingOutput = false
    let heldOutput: Buffer[] = []
    let heldOutputBytes = 0
    const heldOutputLimit = 256 * 1024
    const flushHeldOutput = (): void => {
      const held = heldOutput
      heldOutput = []
      heldOutputBytes = 0
      for (const payload of held) {
        try {
          stdout.write(payload)
        } catch {
          finish('signal')
          return
        }
      }
    }
    /** Drop the frames held for the glyph probe without writing them. */
    const discardHeldOutput = (): void => {
      heldOutput = []
      heldOutputBytes = 0
    }
    if (options.seed !== undefined && options.seed !== '') {
      const seed = Buffer.from(options.seed, 'utf8')
      pending.push(seed)
      pendingBytes += seed.length
    }
    /**
     * Say out loud what settled the relay, under `DSH_TUI_DEBUG=1`.
     *
     * The reason decides whether the launcher exits or re-attaches
     * (`attach.ts`), and nothing on either side of the socket prints it: a red
     * probe shows frames and a process that never went, with no way to tell "the
     * Host said goodbye and the launcher ignored it" from "the link broke before
     * the goodbye arrived". One line each way is what makes that readable, and
     * it is off unless the variable is set.
     */
    const note = (message: string): void => {
      // Probe homes are throwaway trees, so the settle reason can land in the
      // diagnostic packet without waiting for an operator to set DEBUG.
      if (process.env.DSH_TUI_DEBUG === '1' || (process.env.PROBE_HOME ?? '') !== '') {
        process.stderr.write(`dsh-ssh-tui: display relay ${message}\n`)
      }
    }
    const finish = (reason: RelayResult['reason']): void => {
      if (settled) return
      settled = true
      traceRelay('relay-finish', reason)
      note(`settling: ${reason}`)
      void releaseTerminal().then(() => {
        cleanup()
        resolve({ reason })
      })
    }
    /** Reject like `finish`, but restore the terminal first. */
    const fail = (error: unknown): void => {
      if (settled) return
      settled = true
      traceRelay('relay-fail', error instanceof Error ? `${error.name}: ${error.message}` : String(error))
      note(`failed: ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`)
      void releaseTerminal().then(() => {
        cleanup()
        reject(error)
      })
    }
    /**
     * One more round trip in raw mode before the shell gets the TTY back.
     *
     * A reply to a probe we have already given up on would otherwise be echoed
     * by the tty as `^[[25;1R` text at the user's prompt — the leaked escape
     * sequence readers report after leaving a session over a slow link.
     */
    const releaseTerminal = async (): Promise<void> => {
      const grace = reportedRtt === undefined
        ? 0
        : Math.min(400, Math.max(60, Math.ceil(reportedRtt * 2 + 40)))
      await pump.handBack(grace)
    }
    const cleanup = (): void => {
      if (sizeTimer !== undefined) clearTimeout(sizeTimer)
      sizeTimer = undefined
      if (rttTimer !== undefined) clearTimeout(rttTimer)
      rttTimer = undefined
      pump.stop()
      stdout.removeListener('resize', onResize)
      stdin.removeListener('end', onLocalHangup)
      stdin.removeListener('close', onLocalHangup)
      stdin.removeListener('error', onLocalHangup)
      signals.removeListener('SIGHUP', onLocalHangup)
      signals.removeListener('SIGTERM', onLocalHangup)
      try {
        stdin.setRawMode?.(false)
      } catch {
        // ignore
      }
      if (resizeTimer !== undefined) {
        clearTimeout(resizeTimer)
        resizeTimer = undefined
      }
      // A run still held for a report that never came is dropped, not forwarded:
      // the relay is going away, and every path here has already stopped reading
      // stdin (`handBack` above marks the pump as dropping), so nothing can turn
      // it into a report now.
      if (parentResizeTimer !== undefined) {
        clearTimeout(parentResizeTimer)
        parentResizeTimer = undefined
      }
      stdout.off('resize', onResize)
      if (usesSigwinch()) {
        signals.off('SIGWINCH', onResize)
      }
      try {
        stdin.pause()
      } catch {
        // ignore
      }
      // A replaced relay still has to release its end of the display link: the
      // terminal restore below is what must be skipped (the link is usually
      // dead and those bytes would surface later), not the close. Leaving the
      // socket open keeps a live handle on a finished relay — an embedder that
      // awaits the relay then waits forever for the event loop to drain.
      if (!replaced) {
        try {
          stdout.write('\x1b]0;\x07')
          stdout.write('\x1b[0m\x1b[2J\x1b[3J\x1b[H')
          // Leaving is always safe (an unused mode is ignored) and skipping it
          // is not: this relay may be the only one that gets to restore a screen
          // the Host entered under a different classification.
          stdout.write(`\x1b[?1000l\x1b[?1002l\x1b[?1006l\x1b[?2004l\x1b[?25h\x1b[?1049l`)
        } catch {
          // TTY may already be gone
        }
      }
      socket.destroy()
    }
    /**
     * Keystrokes typed while the relay was still measuring used to be dropped
     * on the floor: the probe owned the only stdin listener and the forwarder
     * was attached afterwards. Hold them (bounded) and flush on HELLO.
     */
    const parentResize = createParentResizeFilter()
    let parentResizeTimer: NodeJS.Timeout | undefined
    const forwardInput = (text: string): void => {
      if (text === '') return
      const bytes = Buffer.from(text, 'utf8')
      if (!live) {
        pending.push(bytes)
        pendingBytes += bytes.length
        while (pendingBytes > MAX_PENDING_INPUT && pending.length > 1) {
          pendingBytes -= pending.shift()?.length ?? 0
        }
        return
      }
      try {
        socket.write(encodeFrame(FRAME_STDIN, bytes))
      } catch {
        finish('host-closed')
      }
    }
    /**
     * Hand a held run over once its window passes.
     *
     * A lone `ESC` is the case this exists for: it is the first byte of a report
     * that could still be split across two reads, but it is far more often the
     * user's Escape key — and the pump in front of this filter has already given
     * it the same window. Held without a deadline of its own, Escape reached the
     * Host only when another key arrived, and then glued to it as an Alt chord:
     * cancelling a dialog or interrupting a running turn did nothing.
     */
    const releaseParentResize = (): void => {
      if (parentResizeTimer !== undefined) {
        clearTimeout(parentResizeTimer)
        parentResizeTimer = undefined
      }
      const held = parentResize.flush()
      // A relay that has been replaced (or told goodbye) writes nothing more —
      // not even a key it was still holding. `finish` only settles the relay and
      // then waits out a round trip before `cleanup`, so this deadline can fire
      // inside that window; the key goes with the link it was typed on.
      if (settled) return
      forwardInput(held)
    }
    let resizeTimer: NodeJS.Timeout | undefined
    /**
     * The geometry to report, resolved at the moment it is sent.
     *
     * Two callers own the size in two different ways, and conflating them is what
     * made a window resize do nothing at all:
     *
     * - a **pipe parent** has no `resize` event and no SIGWINCH; it declares the
     *   panel's geometry with `CSI 8 ; rows ; cols t`, which arrives on the input
     *   pipe and is remembered here (`reported`), and
     * - a **terminal we own** is read *now*. Snapshotting `relayTerminalSize` once
     *   per relay and re-sending it from the debounced handler meant every resize
     *   after the first reported the attach-time geometry, so the Host saw no
     *   change, skipped the repaint, and the frame stayed at the old width while
     *   the user dragged the window.
     *
     * Reading at send time also collapses a burst of events to the newest size,
     * which is the point of the debounce in the first place.
     */
    let reportedSize: { columns: number; rows: number } | undefined
    /** What the Host was told last, so a re-check only speaks when it moved. */
    let lastSentSize = { columns: 0, rows: 0 }
    let sizeTimer: NodeJS.Timeout | undefined
    const currentSize = (): { columns: number; rows: number } =>
      reportedSize ?? relayTerminalSize(stdout)
    const sendResize = (): void => {
      const size = currentSize()
      lastSentSize = { columns: size.columns, rows: size.rows }
      try {
        socket.write(encodeResize(size.columns, size.rows))
      } catch {
        finish('host-closed')
      }
    }
    /**
     * Report the size again if it moved without an event saying so.
     *
     * Only the terminal this relay owns is polled: a pipe parent's geometry is
     * the parent's to declare, and reading `columns` there would answer with a
     * default the parent never chose.
     */
    const recheckSize = (): void => {
      if (settled) return
      if (reportedSize === undefined) {
        const now = relayTerminalSize(stdout)
        if (now.columns !== lastSentSize.columns || now.rows !== lastSentSize.rows) sendResize()
      }
      sizeTimer = setTimeout(recheckSize, options.sizeRecheckMs ?? SIZE_RECHECK_MS)
      sizeTimer.unref?.()
    }
    /**
     * Report a resize, collapsing a burst.
     *
     * The first event of a burst goes out at once: a single resize (a window
     * snap, a `tmux` pane change) has nothing to be collapsed with, and making it
     * wait 20 ms added that delay to every one of them for no benefit. The
     * debounce is for the rest of the burst — a dragged edge emits events every
     * few milliseconds, and the Host only needs the geometry the drag lands on.
     */
    const onResize = (): void => {
      if (resizeTimer === undefined) {
        sendResize()
        resizeTimer = setTimeout(() => {
          resizeTimer = undefined
        }, RELAY_RESIZE_DEBOUNCE_MS)
        return
      }
      clearTimeout(resizeTimer)
      resizeTimer = setTimeout(() => {
        resizeTimer = undefined
        sendResize()
      }, RELAY_RESIZE_DEBOUNCE_MS)
    }
    const deliver = (text: string): void => {
      // A pipe parent has no `resize` event to fire and no SIGWINCH to raise:
      // `CSI 8 ; rows ; cols t` on the input pipe is how it says the panel is
      // now a different size. Those bytes are not typing, and the rest of the
      // read is.
      const { forward, sizes } = parentResize.push(text)
      for (const reported of sizes) {
        // The parent's declaration outranks the terminal we cannot see: a pipe
        // parent may not even have a `columns` for this process to read.
        reportedSize = { columns: reported.columns, rows: reported.rows }
        sendResize()
      }
      if (parentResize.pending) {
        if (parentResizeTimer !== undefined) clearTimeout(parentResizeTimer)
        // Referenced on purpose, like the pump's own hold timer: this timer
        // *completes* an operation the caller started (releasing a held key),
        // and an unref'd one would let the event loop drain with the release
        // still pending.
        parentResizeTimer = setTimeout(releaseParentResize, INPUT_HOLD_MS)
      }
      forwardInput(forward)
    }
    const pump = new TerminalInputPump({
      stdin,
      stdout,
      onInput: deliver,
      ...(options.ssh === undefined ? {} : { ssh: options.ssh }),
      // Only while the boot splash is up: the TUI is not painted yet, so a
      // diagnostic line cannot garble a live screen.
      ...(process.env.DSH_TUI_DEBUG === '1'
        ? { debug: (message: string) => { process.stderr.write(`dsh-ssh-tui: ${message}\n`) } }
        : {}),
    })
    /**
     * Keep the Host's picture of the link current.
     *
     * The chip and the paint cadence (and the byte budget per frame) all come
     * from this number, and a link measured once at attach is a link measured at
     * its worst moment forever. The probe is a cursor round trip on a quiet
     * line: it costs one write and one reply, and the pump routes anything the
     * user typed meanwhile to the Host as usual.
     */
    const recheckRtt = async (): Promise<void> => {
      // Never probe a terminal we have already given back: the request would be
      // answered by the shell's tty in cooked mode, which echoes it as text.
      if (settled) return
      const measured = await pump.measure()
      if (settled) return
      if (measured === undefined) {
        recheckMisses += 1
        // A terminal that never answers DSR (a pipe, a dumb terminal) must not
        // be probed every twenty seconds for the rest of the session; one that
        // answers sometimes — a flapping link — keeps the normal cadence.
        scheduleRttRecheck(recheckMisses >= RTT_RECHECK_MAX_MISSES ? RTT_RECHECK_BACKOFF_MS : (options.rttRecheckMs ?? RTT_RECHECK_MS))
        return
      }
      recheckMisses = 0
      const moved = reportedRtt !== undefined && Math.abs(measured - reportedRtt) >= RTT_MOVED_MS
      reportedRtt = measured
      // Reported every time, even when it did not move: the Host takes the
      // median of the last few measurements, and a value sent once can never
      // outvote the stale one it replaced. An unchanged frame costs the screen
      // nothing (the painter is incremental), so the repetition is free.
      try {
        socket.write(encodeRtt(measured))
      } catch {
        // The socket is gone; the close handler settles the relay.
      }
      scheduleRttRecheck(moved
        ? RTT_RECHECK_CONFIRM_MS
        : (options.rttRecheckMs ?? RTT_RECHECK_MS))
    }
    const scheduleRttRecheck = (delayMs: number): void => {
      if (settled) return
      rttTimer = setTimeout(() => {
        rttTimer = undefined
        void recheckRtt()
      }, delayMs)
      rttTimer.unref?.()
    }
    /**
     * The Host asking whether this display still has a terminal.
     *
     * The answer has to come from a real round trip. A cut SSH link leaves this
     * relay connected and its event loop healthy — the launcher sees no hangup
     * until sshd does, which can be hours — so anything cheaper (a ping its own
     * loop answers) would keep reporting a window nobody can see any more.
     */
    const answerProbe = async (): Promise<void> => {
      if (probeInFlight) return
      probeInFlight = true
      try {
        // A slow link gets the widened window before its silence is believed:
        // "silent" is what lets a resume take the session over, and a live
        // window must never be misread into it.
        const alive = await pump.measureOnce() || await pump.measureOnce(RTT_SLOW_SAMPLE_TIMEOUT_MS)
        terminalAnswered ||= alive
        socket.write(encodeProbeReply(alive ? 'live' : terminalAnswered ? 'silent' : 'unknown'))
      } catch {
        // The socket is gone; the close handler settles the relay.
      } finally {
        probeInFlight = false
      }
    }
    const onLocalHangup = (): void => {
      finish('signal')
    }
    socket.once('error', error => {
      fail(error)
    })
    socket.on('connect', () => {
      traceRelay('relay-socket-connect')
      void (async () => {
        try {
          // Optional: a pipe parent (`DSH_TUI_DISPLAY=stdio`) has no line
          // discipline to put in raw mode, and calling it unguarded threw here —
          // before the relay could say hello, which made the mode unusable.
          stdin.setRawMode?.(true)
          stdin.resume()
          // Subscribed before the first await: an EOF that lands during the
          // probe (SSH dropped while the TTY was quiet) used to be missed
          // entirely, and the launcher then stayed alive with a dead TTY —
          // the zombie that fought the next window for the display.
          stdin.on('end', onLocalHangup)
          stdin.on('close', onLocalHangup)
          // A PTY can report EIO instead of a clean EOF; without this the
          // launcher dies on an unhandled 'error' event instead of resolving.
          stdin.on('error', onLocalHangup)
          signals.on('SIGHUP', onLocalHangup)
          signals.on('SIGTERM', onLocalHangup)
          // A TTY that is already gone (this launcher started after the SSH
          // session ended) never fires `end` again; without this the relay
          // would sit on a dead channel as another zombie.
          if (stdin.readableEnded === true || stdin.destroyed === true) {
            finish('signal')
            return
          }
          pump.start()
          // Measure *before* HELLO: the Host answers a HELLO with a full
          // repaint, and a request queued behind that burst measures the
          // repaint (1900 ms) instead of the link (50 ms).
          const rtt = await pump.measure()
          traceRelay('relay-rtt', String(rtt))
          if (settled) return
          // The baseline a liveness check is compared against: a terminal that
          // answered once and is silent later is gone, one that never answered
          // tells us nothing (see `TerminalVerdict`).
          terminalAnswered = rtt !== undefined
          reportedRtt = rtt
          // The handshake carries the geometry as it is *now*: a parent that
          // declared a size on the input pipe before HELLO has already won
          // (`reportedSize`), and a terminal is read fresh.
          const { columns, rows } = currentSize()
          // The handshake *is* a resize report, and the size poll compares
          // against what the Host was told: leave this out and the first poll
          // speaks up to repeat a geometry the Host already has.
          lastSentSize = { columns, rows }
          socket.write(Buffer.concat([
            encodeFrame(FRAME_HELLO),
            encodeResize(columns, rows),
            encodeRtt(rtt),
          ]))
          traceRelay('relay-hello-sent', `${columns}x${rows}`)
          live = true
          // Measure what this terminal does with `①` and friends, now that the
          // pump is running and the reply will be swallowed rather than echoed.
          // `DSH_TUI_NO_GLYPH_PROBE=1` keeps the write out of the stream entirely
          // for a harness that asserts the exact bytes of an attach.
          // The Host decides every width in the session, so the verdict travels
          // as a frame; it is sent after HELLO, because the Host ignores
          // everything that arrives before the claim.
          //
          // The probe prints the glyphs and then asks where the cursor ended up:
          // both writes belong to the terminal, and nothing else may land between
          // them. On a slow SSH link the answer takes longer than the Host takes
          // to paint its first frame, so the frame used to arrive inside that
          // window — the erase then wiped a row of it, and the glyphs stayed on
          // the screen for the shell to show again on the way out. Hold the
          // Host's output for the round trip instead; it is one frame, and the
          // boot splash is what the user is looking at.
          // A terminal that never answered the timing probe will not answer this
          // one either: asking would only cost the reply budget at every attach.
          if (terminalAnswered && process.env.DSH_TUI_NO_GLYPH_PROBE !== '1') {
            holdingOutput = true
            let measured: GlyphWidthMeasurement | undefined
            try {
              measured = await measureAmbiguousGlyphWidth({
                pump,
                timeoutMs: glyphProbeTimeoutMs(rtt ?? reportedRtt),
              })
            } finally {
              holdingOutput = false
              // A relay that was replaced (or told goodbye) while the probe was
              // waiting owes this link nothing — that is the replacement path's
              // whole contract. Flushing here put the old Host's queued frame
              // back on a window the user has left: a live one shows a stale
              // frame, and a dropped SSH link buffers it until it comes back,
              // where it paints over the session that took over.
              if (settled) discardHeldOutput()
              else flushHeldOutput()
            }
            if (settled) return
            if (measured !== undefined) {
              const reserve = measured.wide === false
              setAmbiguousWidthReserve(reserve)
              setAmbiguousWidthMeasured(measured.wide)
              try {
                socket.write(encodeMetrics({ wide: measured.wide, reserve }))
              } catch {
                // The link is gone; the Host keeps the locale default.
              }
            }
          }
          scheduleRttRecheck(options.rttFirstRecheckMs ?? RTT_RECHECK_FIRST_MS)
          // The size backstop, started with the geometry the handshake claimed:
          // every later poll compares against what the Host was actually told.
          recheckSize()
          if (options.announce === true) {
            try {
              stdout.write('\r\x1b[2K')
            } catch {
              // The TTY may already be gone.
            }
          }
          for (const chunk of pending.splice(0)) {
            try {
              socket.write(encodeFrame(FRAME_STDIN, chunk))
            } catch {
              finish('host-closed')
              return
            }
          }
          pendingBytes = 0
          stdout.on('resize', onResize)
          if (usesSigwinch()) {
            signals.on('SIGWINCH', onResize)
          }
        } catch (error) {
          fail(error)
        }
      })()
    })
    socket.on('data', chunk => {
      let frames: Array<{ type: number; payload: Buffer }>
      try {
        frames = reader.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk)
      } catch (error) {
        fail(error)
        return
      }
      for (const frame of frames) {
        if (frame.type === FRAME_STDOUT) {
          if (holdingOutput) {
            // Bound the hold: a Host that streams into a probe that never comes
            // back must not be able to grow this without bound.
            if (heldOutputBytes + frame.payload.length > heldOutputLimit) {
              holdingOutput = false
              flushHeldOutput()
            } else {
              heldOutput.push(frame.payload)
              heldOutputBytes += frame.payload.length
              continue
            }
          }
          try {
            stdout.write(frame.payload)
          } catch {
            finish('signal')
            return
          }
        } else if (frame.type === FRAME_GOODBYE) {
          finish('goodbye')
          return
        } else if (frame.type === FRAME_REPLACED) {
          // A newer Display owns this session now. Caller exits quietly; the
          // retry it used to trigger is what made two windows fight. Nothing is
          // written back to this link either — see `replaced`.
          replaced = true
          finish('replaced')
          return
        } else if (frame.type === FRAME_PROBE) {
          void answerProbe()
        }
      }
    })
    socket.on('close', () => finish('host-closed'))
  })
}
