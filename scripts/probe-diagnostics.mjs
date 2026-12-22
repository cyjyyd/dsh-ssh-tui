/**
 * Diagnostics for the real-PTY probes.
 *
 * A probe failure used to leave only whatever the PTY stream happened to print. On
 * the 0.9.0 main-push red (run 45735121259 attempt 1) that was not enough to tell a
 * product hang from a probe bug, and the probe printed its success line *before* the
 * assertions were known to have passed. This module carries the missing half:
 *
 *   - `workspaceFrameReady` reads the *current* terminal frame (a composer boundary
 *     followed by its prompt, with the footer cwd chip below both) instead of the
 *     accumulated byte stream, where a cleared dialog or a transcript row can look
 *     like a workspace forever;
 *   - `reportOutcome` emits success lines only after every assertion passed;
 *   - `writeDiagnosticBundle` writes a sanitised, self-contained directory that CI can
 *     upload as an artifact (synthetic screen, transcript, child exit status, versions).
 *     The whole input is sanitised *before* any tail or excerpt is taken, and the
 *     result is re-checked before a single byte is written. Screen/transcript/version
 *     content that cannot be proven safe aborts the write; a derived problem message
 *     that cannot be proven safe is replaced by fixed class-only metadata. The log
 *     reporter applies the same fail-closed substitution instead of echoing a value.
 *
 * The bundle is public by construction: keys, bearer tokens, real home paths and
 * session ids are replaced before anything is written. The probe's home is a throwaway
 * tree, but the stream can still quote the runner's home or a pasted value, so the
 * sanitiser runs on every file.
 *
 * @module dsh-ssh-tui/scripts/probe-diagnostics
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { arch, platform, release } from 'node:os'
import { basename, join } from 'node:path'
import process from 'node:process'
import { spawnSync } from 'node:child_process'

/** The bundle schema; bump only when a consumer would have to change. */
export const DIAGNOSTICS_SCHEMA = 'dsh-ssh-tui/probe-diagnostics/v1'

const KEY = /\bsk-[A-Za-z0-9][A-Za-z0-9_-]{5,}\b/gu
const BEARER = /(\bBearer\s+)[A-Za-z0-9._~+/=-]+/giu
const SESSION = /\bsession-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/giu
const PROBE_HOME = /(?:[A-Za-z]:)?[\\/][^\s"'<>]*dsh-(?:artifact|probe)-home-[A-Za-z0-9_-]+/gu
const PROBE_HOME_PATH = /(?:~|[A-Za-z]:)?[\\/][^\s"'<>]*probe-home-[A-Za-z0-9_-]+/gu
const USER_HOME = /(?:[A-Za-z]:)?[\\/](?:home|Users)[\\/][^\s"'<>\\/]+/gu

// ANSI escapes are removed before the patterns run. A supported pattern is still a
// pattern when an SGR run lands in the middle of it (`sk-\x1b[31m...`), and a tail
// cut through the escape must not leave a fragment of the value behind either.
const CSI = /\x1b\[[0-?]*[ -/]*[@-~]/gu
const OSC = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/gu
const SINGLE_ESCAPE = /\x1b[@-_]/gu
const C0 = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu
// Zero-width/bidi controls can split a key prefix (`sk-\u200b…`) or hide it from a
// regex that only knows ASCII. They are not printable diagnostic content: a value
// carrying one cannot be classified, so it must fail closed rather than be published.
const FORMAT_CONTROL = /[\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/u

/** Strip terminal control sequences so a value split by SGR is one value again. */
export function stripTerminalControls(text) {
  return String(text ?? '')
    .replace(OSC, '')
    .replace(CSI, '')
    .replace(SINGLE_ESCAPE, '')
    .replace(C0, '')
}

/** Last `max` characters, with a marker when the head was dropped. */
function tail(text, max) {
  const value = String(text ?? '')
  if (value.length <= max) return value
  return `…[truncated ${value.length - max} chars]…\n${value.slice(-max)}`
}

/**
 * Remove values a public artifact must never carry.
 *
 * Deliberately conservative: the point is to keep a failure diagnosable, not to
 * publish a faithful copy of the user's environment. `home` is the real user's
 * home when the caller knows it; the probe's throwaway home is matched by shape.
 * The whole value is cleaned, never a tail of it: a caller that trims first can cut
 * exactly the `sk-` prefix that makes the rest match.
 */
export function sanitizeText(text, { home } = {}) {
  let safe = stripTerminalControls(text)
  if (typeof home === 'string' && home !== '') {
    const escaped = home.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
    safe = safe.replace(new RegExp(escaped, 'gu'), '<home>')
  }
  safe = safe
    .replace(PROBE_HOME, '<probe-home>')
    .replace(PROBE_HOME_PATH, '<probe-home>')
    .replace(USER_HOME, '<home>')
    .replace(KEY, '<redacted-key>')
    .replace(BEARER, '$1<redacted-token>')
    .replace(SESSION, '<session-id>')
  return safe
}

/**
 * Fail closed when sanitisation cannot be shown to have removed everything.
 *
 * The patterns are re-run over the cleaned value: a match means cleaning did not
 * converge (a split key, an escape this module does not know, an unredacted home),
 * and the caller must not publish the value. The thrown message names the class and
 * never quotes the value.
 */
export function assertDiagnosticSafe(text, { home } = {}) {
  const value = String(text ?? '')
  if (CSI.test(value) || OSC.test(value) || SINGLE_ESCAPE.test(value)) {
    CSI.lastIndex = 0
    OSC.lastIndex = 0
    SINGLE_ESCAPE.lastIndex = 0
    throw new Error('diagnostic output is unsafe: terminal control sequence remains')
  }
  if (FORMAT_CONTROL.test(value)) {
    throw new Error('diagnostic output is unsafe: unverifiable format control remains')
  }
  if (KEY.test(value)) {
    KEY.lastIndex = 0
    throw new Error('diagnostic output is unsafe: key-shaped value remains')
  }
  BEARER.lastIndex = 0
  if (BEARER.test(value)) {
    BEARER.lastIndex = 0
    throw new Error('diagnostic output is unsafe: bearer value remains')
  }
  if (SESSION.test(value)) {
    SESSION.lastIndex = 0
    throw new Error('diagnostic output is unsafe: session id remains')
  }
  if (PROBE_HOME.test(value) || PROBE_HOME_PATH.test(value) || USER_HOME.test(value)) {
    PROBE_HOME.lastIndex = 0
    PROBE_HOME_PATH.lastIndex = 0
    USER_HOME.lastIndex = 0
    throw new Error('diagnostic output is unsafe: home path remains')
  }
  if (typeof home === 'string' && home !== '' && value.includes(home)) {
    throw new Error('diagnostic output is unsafe: known home remains')
  }
  // A split or half-escaped key prefix is not a supported pattern, but it is still
  // evidence that a key may be in the value. Treat it as unverifiable, not safe.
  if (/\bsk-(?![A-Za-z0-9])/u.test(value)) {
    throw new Error('diagnostic output is unsafe: unverifiable key prefix remains')
  }
  return value
}

/** A sanitised excerpt: whole value first, then the tail. */
export function safeExcerpt(text, max, { home } = {}) {
  return tail(assertDiagnosticSafe(sanitizeText(text, { home }), { home }), max)
}

/** A sanitised tail of `count` rows, with the whole input cleaned first. */
export function safeRows(rows, count, { home } = {}) {
  const safe = assertDiagnosticSafe(sanitizeText(Array.isArray(rows) ? rows.join('\n') : rows, { home }), { home })
  return safe.split('\n').slice(-count).join('\n')
}

/** Fixed, value-free substitutes for content that cannot be proven safe. */
export const WITHHELD_DETAIL = '[diagnostic detail withheld: unsafe content class]'

const UNSAFE_CLASSES = new Set([
  'terminal control sequence remains',
  'unverifiable format control remains',
  'key-shaped value remains',
  'bearer value remains',
  'session id remains',
  'home path remains',
  'known home remains',
  'unverifiable key prefix remains',
])

/** The class name from this module's own assertion, never the offending value. */
function unsafeClass(error) {
  const message = String(error?.message ?? '')
  const prefix = 'diagnostic output is unsafe: '
  const klass = message.startsWith(prefix) ? message.slice(prefix.length) : ''
  return UNSAFE_CLASSES.has(klass) ? klass : 'unsafe content class'
}

/**
 * A problem string that is guaranteed not to carry an unverifiable value.
 *
 * The caller must still build the problem from the *whole* input (never a slice):
 * a key body whose prefix was already cut cannot be classified later. This helper
 * covers the remaining case where cleaning detects an unsafe class and replaces the
 * whole problem with fixed metadata instead of publishing it.
 */
export function safeProblem(problem, { home } = {}) {
  const raw = String(problem ?? '')
  try {
    return assertDiagnosticSafe(sanitizeText(raw, { home }), { home })
  } catch (error) {
    return `[diagnostic problem withheld: ${unsafeClass(error)}]`
  }
}

/**
 * A safe excerpt for stdout/stderr. The whole value is sanitised and checked before
 * the tail is taken; when that cannot be proven safe the caller gets metadata only.
 */
export function safeDetail(text, max = 1_600, { home } = {}) {
  try {
    return safeExcerpt(text, max, { home })
  } catch {
    return WITHHELD_DETAIL
  }
}

/** Row-oriented `safeDetail`: fixed metadata instead of a throw when unverifiable. */
export function safeRowsDetail(rows, count, { home } = {}) {
  try {
    return safeRows(rows, count, { home })
  } catch {
    return WITHHELD_DETAIL
  }
}

/**
 * Is this a composed workspace frame?
 *
 * The old wait accepted `/❯|╭/` on the accumulated stream, which a transcript row or
 * a dialog from *before* a clear can satisfy forever. Read the visible grid instead:
 * the composer opens with a full-width boundary, its prompt is the next row, and the
 * footer cwd chip is below it on one of the last two rows. A cleared dialog has none
 * of those rows even though its glyphs are still in the transcript.
 */
export function workspaceFrameReady(rows) {
  return workspaceFrameFacts(rows).ready
}

/**
 * The individual facts behind `workspaceFrameReady`.
 *
 * The runner's locale decides the cwd chip's label (`目录:` or `dir:`), so a
 * probe that only accepted the Chinese form reported a missing frame on an
 * English Host. The parts are reported separately so a failure names the one
 * that is actually absent instead of collapsing everything into "not ready".
 * @param rows - the current visible grid, bottom row last.
 * @returns the ready verdict plus each component fact.
 */
export function workspaceFrameFacts(rows) {
  const facts = {
    ready: false,
    composerVisible: false,
    cwdChipVisible: false,
    footerVisible: false,
    wizardGone: true,
  }
  if (!Array.isArray(rows) || rows.length === 0) return facts
  const lines = rows.map(row => stripTerminalControls(row).replace(/\s+$/u, ''))
  let composer = -1
  for (let index = 0; index < lines.length - 1; index += 1) {
    if (/^\s*╭─{3,}/u.test(lines[index]) && /^\s*(?:❯|>)(?:\s|$)/u.test(lines[index + 1])) {
      composer = index
      break
    }
  }
  facts.composerVisible = composer !== -1
  if (composer === -1) return facts
  // `目录:` in zh, `dir:` in en — the footer label follows the run's locale.
  const cwdChip = /(?:目录|dir)\s*[:：]/u
  let footer = -1
  for (let index = lines.length - 1; index > composer; index -= 1) {
    if (cwdChip.test(lines[index])) {
      footer = index
      break
    }
  }
  facts.cwdChipVisible = footer !== -1
  // The footer is the last or second-to-last visible row (the stats row sits above it).
  facts.footerVisible = footer >= lines.length - 2
  facts.wizardGone = !lines.some(line => /安装向导\s*\d+\/\d+/u.test(line))
  facts.ready = facts.cwdChipVisible && facts.footerVisible
  return facts
}

/**
 * Emit the run's verdict. Success text is only reachable when `problems` is empty.
 *
 * The callback seams are for the test and for callers that already own output; the
 * probe uses the defaults.
 */
export function reportOutcome({ problems = [], successLines = [], log = console.log, error = console.error, home } = {}) {
  if (problems.length > 0) {
    error('FAIL')
    for (const problem of problems) error(`  - ${safeProblem(problem, { home })}`)
    return 1
  }
  for (const line of successLines) log(line)
  return 0
}

/** A version string, or `unavailable` when the command is not on this machine. */
function commandVersion(command, args) {
  try {
    const result = spawnSync(command, args, {
      encoding: 'utf8',
      timeout: 3_000,
      windowsHide: true,
      shell: process.platform === 'win32',
    })
    if (result.status !== 0) return 'unavailable'
    const text = String(result.stdout ?? '').trim()
    return text === '' ? 'unavailable' : text
  } catch {
    return 'unavailable'
  }
}

/** Node/npm/pnpm/OS versions, the four facts a failure report needs. */
export function runtimeFacts() {
  return {
    node: process.version,
    npm: commandVersion('npm', ['--version']),
    pnpm: commandVersion('pnpm', ['--version']),
    os: `${platform()} ${release()} ${arch()}`,
  }
}

/**
 * Freeze the child's liveness/exit at the actual observation, before a teardown can
 * make a live child look like a spontaneous exit.
 */
export function observeChild(state, now = Date.now()) {
  const exit = state?.exit === undefined
    ? undefined
    : {
        exitCode: state.exit.exitCode ?? null,
        signal: state.exit.signal ?? null,
        ...(state.exit.at === undefined ? {} : { at: new Date(state.exit.at).toISOString() }),
      }
  return {
    name: String(state?.name ?? 'child'),
    pid: state?.pid,
    alive: exit === undefined,
    exit,
    teardown: state?.teardown === true,
    observedAt: new Date(now).toISOString(),
    ...(state?.startedAt === undefined ? {} : { elapsedMs: now - state.startedAt }),
  }
}

/**
 * Record that the probe is about to stop the child on purpose.
 *
 * Only a child that was alive at the observation is "torn down"; an exit that had
 * already happened is spontaneous, and a later cleanup does not turn it into one.
 */
export function markTeardown(state, now = Date.now()) {
  state.teardown = state.observed === undefined ? true : state.observed.alive !== false
  state.teardownAt = now
  return state
}

/**
 * The only stage names a public packet may carry.
 *
 * A probe timeline answers "how long after the spawn did the save/repair/frame
 * happen", which is exactly what the packed Windows RED could not answer: the old
 * packet had one child, one exit and no relative timing, so a launcher exit could
 * read as a product exit. The list is closed on purpose: an unlisted stage is a
 * caller defect, not free-form diagnostic text.
 */
export const TIMELINE_STAGES = Object.freeze([
  'spawn',
  'attach',
  'save-request',
  'row-insert',
  'backup',
  'confirmation',
  'current-frame',
  'relay-settle',
  'recovery',
  'host-dispose',
  'launcher-exit',
])

/**
 * Start a monotonic relative timeline for one PTY session.
 *
 * `performance.now()` is monotonic, unlike `Date.now()`: a clock correction during a
 * long boot cannot make a later stage look earlier. A caller may pass `now` for a
 * deterministic test.
 */
export function createTimeline(name, now = performance.now()) {
  return { name: String(name ?? 'probe'), startedAt: now, lastMs: 0, stages: [] }
}

/**
 * Record the first observation of an allowlisted stage.
 *
 * A repeated call keeps the first entry (the stage has happened), and a timestamp
 * that moves backwards is clamped to the previous elapsed time so the packet never
 * reorders itself. The returned entry is the one the packet will carry.
 */
export function recordStage(timeline, stage, now = performance.now()) {
  if (!TIMELINE_STAGES.includes(stage)) {
    throw new Error('diagnostic output is unsafe: timeline stage is not allowlisted')
  }
  if (timeline === null || typeof timeline !== 'object' || !Array.isArray(timeline.stages)) {
    throw new Error('diagnostic output is unsafe: timeline is malformed')
  }
  const earlier = timeline.stages.find(entry => entry.stage === stage)
  if (earlier !== undefined) return earlier
  const elapsedMs = Math.max(
    Number.isFinite(timeline.lastMs) ? timeline.lastMs : 0,
    Math.max(0, Math.round(now - timeline.startedAt)),
  )
  timeline.lastMs = elapsedMs
  const entry = { stage, elapsedMs }
  timeline.stages.push(entry)
  return entry
}

/**
 * A packet-ready timeline. The name is a fixed label (`setup`, `resumed-save`), never
 * caller content: an unexpected value fails the write instead of being published.
 */
export function timelineDocument(timeline) {
  if (timeline === undefined || timeline === null) return undefined
  const name = String(timeline.name ?? '')
  if (!/^[a-z][a-z0-9-]{0,63}$/u.test(name)) {
    throw new Error('diagnostic output is unsafe: timeline name is not a fixed label')
  }
  const stages = Array.isArray(timeline.stages) ? timeline.stages : []
  return {
    name,
    stages: stages.map(entry => {
      if (!TIMELINE_STAGES.includes(entry?.stage)) {
        throw new Error('diagnostic output is unsafe: timeline stage is not allowlisted')
      }
      if (!Number.isInteger(entry.elapsedMs) || entry.elapsedMs < 0) {
        throw new Error('diagnostic output is unsafe: timeline elapsed is not a non-negative integer')
      }
      return { stage: entry.stage, elapsedMs: entry.elapsedMs }
    }),
  }
}

const HOST_IDENTITIES = new Set(['VERIFIED', 'STALE', 'UNKNOWN'])
const HOST_ALIVE = new Set([true, false, 'UNKNOWN'])
const HOST_REASONS = new Set([
  'missing',
  'session-mismatch',
  'stale-or-reused',
  'unverifiable',
  'process-gone',
  'pid-gone-unverified',
])

/**
 * Decide what a Host observation is allowed to claim.
 *
 * The lock is an identity hint, not a liveness proof: its pid may be recycled, and a
 * missing lock is not an exit. `identityVerified` is the caller's OS-backed answer
 * (`bootId` + `/proc/<pid>/stat` on POSIX, image + creation time on Windows). Only a
 * verified identity may publish a Host pid or a boolean liveness. Everything else is
 * `UNKNOWN`; a pid that is gone without a verified identity is `pidState: 'gone'`,
 * never a Host exit.
 */
export function hostObservation({
  lock,
  expectedSessionId,
  identityVerified,
  alive,
  pidGone = false,
  now,
} = {}) {
  const base = { role: 'host' }
  const observedAt = Number.isFinite(now) ? { observedAt: new Date(now).toISOString() } : {}
  if (lock === undefined || lock === null || typeof lock !== 'object'
    || !Number.isInteger(lock.pid) || lock.pid <= 0) {
    return { ...base, identity: 'UNKNOWN', alive: 'UNKNOWN', reason: 'missing', ...observedAt }
  }
  if (typeof expectedSessionId === 'string' && expectedSessionId !== ''
    && lock.sessionId !== expectedSessionId) {
    return { ...base, identity: 'UNKNOWN', alive: 'UNKNOWN', reason: 'session-mismatch', ...observedAt }
  }
  if (identityVerified === false) {
    return { ...base, identity: 'STALE', alive: 'UNKNOWN', reason: 'stale-or-reused', ...observedAt }
  }
  if (identityVerified !== true || typeof alive !== 'boolean') {
    return {
      ...base,
      identity: 'UNKNOWN',
      alive: 'UNKNOWN',
      reason: pidGone ? 'pid-gone-unverified' : 'unverifiable',
      ...(pidGone ? { pidState: 'gone' } : {}),
      ...observedAt,
    }
  }
  if (alive === false) {
    return {
      ...base,
      identity: 'VERIFIED',
      alive: false,
      pidState: 'gone',
      exit: 'UNKNOWN',
      reason: 'process-gone',
      ...observedAt,
    }
  }
  return { ...base, identity: 'VERIFIED', alive: true, pid: lock.pid, ...observedAt }
}

/**
 * One verdict for the save outcome, in the terms the evidence supports.
 *
 * A launcher (the PTY child that relays) exiting is not a Host exit: the Host is a
 * separate, possibly still-live process. The old probe checked only the launcher and
 * printed "the TUI stays alive", which is why the Windows RED could be read as a
 * product crash. `host` is the {@link hostObservation} result.
 *
 * Precedence matters: a retained workspace frame is not evidence of a live
 * connection, so an exited launcher stays non-success even when the frame reader
 * still holds the last painted grid and the separate Host is verified alive.
 */
export function classifyOutcome({ frameReady, launcherAlive, host } = {}) {
  const identity = host?.identity ?? 'UNKNOWN'
  const hostAlive = host?.alive ?? 'UNKNOWN'
  // A verified-dead Host is a failure whatever the frame or launcher show.
  if (identity === 'VERIFIED' && hostAlive === false) return 'host-exited'
  // An exited launcher is a disconnection; name the launcher role, not a TUI crash.
  if (launcherAlive === false) {
    if (identity === 'VERIFIED' && hostAlive === true) return 'launcher-exited-host-alive'
    return 'launcher-exited-host-unknown'
  }
  // No connection observation means no success claim, frame or not.
  if (launcherAlive !== true) return 'indeterminate'
  return frameReady === true ? 'workspace-ready' : 'launcher-alive-frame-missing'
}

/**
 * The FI1 facts, computed together so the probe and its regression test cannot drift.
 *
 * `launcherAlive` is the independent success gate: only the attached PTY child is
 * evidence that the interactive session is still connected. A surviving Host is a
 * separate observation (`hostNotDead`); an unobservable Host is UNKNOWN, never a
 * failure. `frameReady` is retained-frame evidence only, and {@link classifyOutcome}
 * applies the precedence.
 */
export function resumedSaveVerdict({ frameReady, observed, host } = {}) {
  const launcherAlive = observed?.alive === true
    ? true
    : observed?.alive === false ? false : 'UNKNOWN'
  const hostNotDead = host?.identity !== 'VERIFIED' || host?.alive !== false
  return {
    frameReady: frameReady === true,
    launcherAlive,
    hostNotDead,
    outcome: classifyOutcome({ frameReady, launcherAlive, host }),
  }
}

/**
 * Patch facts: existence and counts only.
 *
 * The patch is the first-save repair's output. Its *content* can carry user rows and
 * paths, so the packet never receives the text; the caller reads the file, passes it
 * here, and only these derived facts are published. `patchDelta` is the change between
 * the pre-`y` and post-outcome reads, which is what separates "the save repaired the
 * agent plane" from "a previous configured boot had already done it".
 */
export function patchFacts({ exists = false, text = '', backupCount = 0 } = {}) {
  const value = typeof text === 'string' ? text : ''
  const count = id => [...value.matchAll(new RegExp(`^\\s*-\\s*id:\\s*['"]?${id}['"]?\\s*$`, 'gmu'))].length
  return {
    exists: exists === true,
    rowCount: [...value.matchAll(/^\s*-\s*id:/gmu)].length,
    toolAskUserCount: count('tool-ask-user'),
    presentCount: count('present'),
    agentDefaultModelRow: /^\s*-\s*id:\s*['"]?agent-default-model['"]?\s*$/mu.test(value),
    backupCount: Number.isInteger(backupCount) && backupCount > 0 ? backupCount : 0,
  }
}

/** The count delta between two {@link patchFacts} reads. */
export function patchDelta(before, after) {
  if (before === undefined || after === undefined) return undefined
  return {
    rowCount: after.rowCount - before.rowCount,
    toolAskUserCount: after.toolAskUserCount - before.toolAskUserCount,
    presentCount: after.presentCount - before.presentCount,
    backupCount: after.backupCount - before.backupCount,
  }
}

const PATCH_COUNT_KEYS = ['rowCount', 'toolAskUserCount', 'presentCount', 'backupCount']

/** Normalise a patch-facts object to counts/booleans; malformed text never passes through. */
function patchDocument(patch) {
  if (patch === undefined || patch === null) return undefined
  const facts = value => {
    const source = value ?? {}
    return {
      exists: source.exists === true,
      ...Object.fromEntries(PATCH_COUNT_KEYS.map(key => {
        const count = source[key]
        return [key, Number.isInteger(count) && count >= 0 ? count : 0]
      })),
      agentDefaultModelRow: source.agentDefaultModelRow === true,
    }
  }
  const delta = patch.delta ?? {}
  return {
    firstSave: patch.firstSave === true,
    configuredBootBeforeSave: patch.configuredBootBeforeSave === true,
    before: facts(patch.before),
    after: facts(patch.after),
    ...(patch.delta === undefined || patch.delta === null ? {} : {
      delta: Object.fromEntries(PATCH_COUNT_KEYS.map(key => {
        const count = delta[key]
        return [key, Number.isInteger(count) ? count : 0]
      })),
    }),
  }
}

/** Packet-ready host facts: only the allowlisted shape, never a raw lock field. */
function hostDocument(host) {
  if (host === undefined || host === null) return undefined
  const identity = HOST_IDENTITIES.has(host.identity) ? host.identity : 'UNKNOWN'
  const alive = HOST_ALIVE.has(host.alive) ? host.alive : 'UNKNOWN'
  const document = {
    role: 'host',
    identity,
    alive,
    ...(identity === 'VERIFIED' && alive === true && Number.isInteger(host.pid) && host.pid > 0
      ? { pid: host.pid }
      : {}),
    ...(host.pidState === 'gone' ? { pidState: 'gone' } : {}),
    ...(host.exit === 'UNKNOWN' ? { exit: 'UNKNOWN' } : {}),
    ...(HOST_REASONS.has(host.reason) ? { reason: host.reason } : {}),
    ...(typeof host.observedAt === 'string' && !Number.isNaN(Date.parse(host.observedAt))
      ? { observedAt: new Date(host.observedAt).toISOString() }
      : {}),
    ...(host.observedAfterLauncherExit === true ? { observedAfterLauncherExit: true } : {}),
  }
  assertDiagnosticSafe(JSON.stringify(document))
  return document
}

const OUTCOMES = new Set([
  'workspace-ready',
  'host-exited',
  'launcher-exited-host-unknown',
  'launcher-exited-host-alive',
  'launcher-alive-frame-missing',
  'indeterminate',
])

/** Normalise a tracked state or an already-frozen observation for the bundle. */
function childDocument(child, home) {
  if (child === undefined || child === null) return undefined
  const observed = child.observed ?? child
  const exit = observed.exit === undefined || observed.exit === null
    ? undefined
    : {
        exitCode: observed.exit.exitCode ?? null,
        signal: observed.exit.signal ?? null,
        ...(observed.exit.at === undefined ? {} : { at: observed.exit.at }),
      }
  const alive = observed.alive ?? (exit === undefined)
  const teardown = child.teardown === true
  const afterTeardown = teardown && observed.exit === undefined && child.exit !== undefined
    ? {
        exitCode: child.exit.exitCode ?? null,
        signal: child.exit.signal ?? null,
        ...(child.exit.at === undefined ? {} : { at: child.exit.at }),
      }
    : undefined
  const name = assertDiagnosticSafe(sanitizeText(String(child.name ?? observed.name ?? 'child'), { home }), { home })
  return {
    name,
    role: 'pty-launcher',
    pid: child.pid ?? observed.pid,
    alive,
    spontaneous: alive === false,
    exit,
    teardown,
    ...(child.teardownAt === undefined ? {} : { teardownAt: new Date(child.teardownAt).toISOString() }),
    ...(afterTeardown === undefined ? {} : { exitAfterTeardown: afterTeardown }),
    ...(observed.observedAt === undefined ? {} : { observedAt: observed.observedAt }),
    ...(observed.elapsedMs === undefined ? {} : { observedMs: observed.elapsedMs }),
  }
}

/**
 * Write a sanitised failure bundle and return its directory.
 *
 * `screen` is the synthetic terminal grid the caller rebuilt from the PTY bytes;
 * `output` is the plain transcript. Both are sanitised *whole* first and only then
 * tailed here, so a caller cannot leak a key whose prefix sits on the cut line.
 * Every value is re-checked before the first write; an unsafe or unverifiable value
 * throws and leaves no files behind (fail closed).
 */
export function writeDiagnosticBundle({
  dir,
  phase = 'unknown',
  problems = [],
  output = '',
  screen = '',
  child,
  timeline,
  host,
  patch,
  outcome,
  elapsedMs = 0,
  runtime = runtimeFacts(),
  now = new Date(),
  home,
} = {}) {
  const clean = text => assertDiagnosticSafe(sanitizeText(text, { home }), { home })
  // A problem is a derived *message*: when its class cannot be proven safe, keep the
  // packet class-only rather than failing the whole bundle. Screen/transcript/version
  // content stays strict: if that cannot be proven safe, nothing is written.
  const safeProblems = problems.map(problem => safeProblem(problem, { home }))
  const safeScreen = tail(clean(String(screen ?? '')), 32 * 1024)
  const safeTranscript = tail(clean(String(output ?? '')), 64 * 1024)
  const safeChild = childDocument(child, home)
  const safeTimeline = timelineDocument(timeline)
  const safeHost = hostDocument(host)
  const safePatch = patchDocument(patch)
  const safeOutcome = OUTCOMES.has(outcome) ? outcome : outcome === undefined ? undefined : 'indeterminate'
  const safeRuntime = {
    node: clean(runtime.node),
    npm: clean(runtime.npm),
    pnpm: clean(runtime.pnpm),
    os: clean(runtime.os),
  }
  const safePhase = clean(String(phase))
  const document = {
    schema: DIAGNOSTICS_SCHEMA,
    createdAt: now.toISOString(),
    phase: safePhase,
    elapsedMs,
    problems: safeProblems,
    child: safeChild,
    ...(safeTimeline === undefined ? {} : { timeline: safeTimeline }),
    ...(safeHost === undefined ? {} : { host: safeHost }),
    ...(safePatch === undefined ? {} : { patch: safePatch }),
    ...(safeOutcome === undefined ? {} : { outcome: safeOutcome }),
    runtime: safeRuntime,
    files: {
      screen: 'screen.txt',
      transcript: 'transcript.txt',
      versions: 'versions.txt',
    },
  }
  const screenText = safeScreen === '' ? '(no screen captured)\n' : `${safeScreen}\n`
  const transcriptText = safeTranscript === '' ? '(no transcript captured)\n' : `${safeTranscript}\n`
  const versionsText = [
    `node: ${safeRuntime.node}`,
    `npm: ${safeRuntime.npm}`,
    `pnpm: ${safeRuntime.pnpm}`,
    `os: ${safeRuntime.os}`,
    `created: ${now.toISOString()}`,
    '',
  ].join('\n')
  const jsonText = `${JSON.stringify(document, null, 2)}\n`
  for (const value of [jsonText, screenText, transcriptText, versionsText]) {
    assertDiagnosticSafe(value, { home })
  }

  const stamp = now.toISOString().replace(/[:.]/gu, '')
  const runDir = join(dir, `tui-setup-probe-${stamp}-${process.pid}`)
  mkdirSync(runDir, { recursive: true })
  const write = (name, text) => writeFileSync(join(runDir, name), text, { mode: 0o600 })
  write('diagnostics.json', jsonText)
  write('screen.txt', screenText)
  write('transcript.txt', transcriptText)
  write('versions.txt', versionsText)
  return { dir: runDir, files: ['diagnostics.json', 'screen.txt', 'transcript.txt', 'versions.txt'] }
}

/**
 * Stop a child the probe owns, and wait until it is actually gone.
 *
 * The pre-fix shape observed the child, marked teardown and called `kill()`
 * without waiting. On Windows that let the probe process exit while the pty child
 * still held the synthetic home's handles (CI run 47971006753 attempt 1:
 * `could not remove … EPERM`), and a teardown that never finished could not be
 * told apart from one that did.
 *
 * The exit *event* is the authority, never `kill(pid, 0)`: a pid can be recycled,
 * and a probe that trusts it can report a stranger's process as its own child.
 * The wait is bounded; a bound that expires is reported (`timedOut`,
 * `state.teardownTimedOut`) rather than thrown, so a caller's original assertion
 * still speaks first.
 *
 * Scope: only the child the probe spawned. A persistent resume Host is not this
 * function's to stop, and nothing here signals by pid.
 */
export async function stopOwnedChild(state, options = {}) {
  const timeoutMs = options.timeoutMs ?? 5_000
  const sleep = options.delay ?? (ms => new Promise(resolve => setTimeout(resolve, ms)))
  const now = options.now ?? Date.now
  if (state.observed === undefined) state.observed = observeChild(state)
  markTeardown(state)
  try { state.child.kill() } catch { /* already gone */ }
  const deadline = now() + timeoutMs
  while (state.exit === undefined && now() < deadline) await sleep(20)
  const exited = state.exit !== undefined
  state.teardownTimedOut = !exited
  return { exited, timedOut: !exited, ...(state.exit === undefined ? {} : { exit: state.exit }) }
}

/**
 * The verdict a probe records before the outer harness may remove its synthetic
 * home.
 *
 * R2/P0. The previous rule was "remove unless a danger marker exists", which makes
 * *absence of a negative* mean permission: a marker write that failed left no
 * marker, and the harness deleted the directory anyway. The rule is now positive —
 * the harness removes the home only when a verdict on disk proves the teardown
 * safe. A declaration is written before anything is spawned and says `false`, so a
 * probe that dies, hangs, or cannot write its final verdict can only ever leave
 * "not proven safe" behind.
 */
export const HOME_VERDICT_FILE = '.probe-home-verdict.json'
export const HOME_VERDICT_SCHEMA = 'dsh-ssh-tui/probe-home-verdict/v1'

/** Probe labels come from internal phase names; anything else is not echoed. */
const SAFE_LABEL = /^[a-z0-9][a-z0-9-]{0,31}$/u
/** A key shape must never survive the label whitelist either: `sk-secret` matches
 *  the character class but is not a phase name, so the shape is rejected too. */
const KEY_SHAPE = /\bsk-[A-Za-z0-9][A-Za-z0-9_-]{5,}\b/u
const SAFE_SCRIPT = /^[a-z0-9][a-z0-9-]{0,63}\.mjs$/u

function safeLabel(value) {
  if (typeof value !== 'string') return 'unknown'
  if (KEY_SHAPE.test(value)) return 'unknown'
  return SAFE_LABEL.test(value) ? value : 'unknown'
}

function safeScriptName(value) {
  return typeof value === 'string' && SAFE_SCRIPT.test(basename(value)) ? basename(value) : 'unknown'
}

/** An `errno`-style code only; never a message, which can quote a path. */
function errorClassOf(error) {
  if (error === null || typeof error !== 'object') return 'UNKNOWN'
  const code = error.code
  return typeof code === 'string' && /^[A-Z0-9_]{1,32}$/u.test(code) ? code : 'UNKNOWN'
}

/** Fresh, empty facts for one probe run. */
export function createHomeContract(home) {
  return { home, owned: [], unconfirmed: [], unrecordable: [] }
}

/**
 * Write the pessimistic declaration. Called before the probe spawns anything, so a
 * failure here cannot lose evidence: the home is still untouched at this point.
 */
export function declareHomeContract(contract, options = {}) {
  const writeFile = options.writeFile ?? writeFileSync
  if (typeof contract?.home !== 'string') return { ok: false, errorClass: 'NO_HOME' }
  try {
    writeFile(join(contract.home, HOME_VERDICT_FILE), `${JSON.stringify({
      schema: HOME_VERDICT_SCHEMA,
      state: 'declared',
      safeToDiscard: false,
      owned: [],
      unconfirmed: [],
      unrecordable: ['declaration'],
    }, null, 2)}\n`, { mode: 0o600 })
    return { ok: true }
  } catch (error) {
    // The declaration is the pessimistic baseline: a run that never durably
    // declared must not be able to upgrade itself to "safe" in its finally
    // block. Poison the contract so the final write stays unsafe too.
    if (Array.isArray(contract.unrecordable)) contract.unrecordable.push('declaration')
    return { ok: false, errorClass: errorClassOf(error) }
  }
}

/**
 * Write the final verdict. A failure here is not a hole: the pessimistic
 * declaration is still on disk and still says `false`, which is exactly the
 * answer the harness must act on.
 */
export function finishHomeContract(contract, options = {}) {
  const writeFile = options.writeFile ?? writeFileSync
  if (typeof contract?.home !== 'string') return { written: false, reason: 'no-home' }
  const owned = [...new Set(contract.owned.map(safeLabel))]
  const unconfirmed = [...new Set(contract.unconfirmed.map(safeLabel))]
  const unrecordable = [...new Set(contract.unrecordable.map(safeLabel))]
  const verdict = {
    schema: HOME_VERDICT_SCHEMA,
    state: 'final',
    safeToDiscard: unconfirmed.length === 0 && unrecordable.length === 0,
    owned,
    unconfirmed,
    unrecordable,
  }
  try {
    writeFile(join(contract.home, HOME_VERDICT_FILE), `${JSON.stringify(verdict, null, 2)}\n`, { mode: 0o600 })
    return { written: true, verdict }
  } catch (error) {
    return { written: false, reason: 'unrecordable', errorClass: errorClassOf(error), verdict }
  }
}

/**
 * Register one child in the run's lifecycle ledger at the moment it exists.
 *
 * R3/P0. The ledger used to be written only by the teardown helper, so a phase
 * that threw between `spawn()` and that call left it empty — and an empty ledger
 * was indistinguishable from "nothing was ever owned" when the final verdict was
 * written. A claim is unconfirmed by default; only the observed exit event
 * confirms it. There is deliberately no way to clear it from anywhere else.
 *
 * @returns a handle whose `confirm()` must be wired to the child's exit event.
 */
export function claimOwnedChild(contract, label) {
  const name = safeLabel(label)
  if (contract === null || typeof contract !== 'object' ||
    !Array.isArray(contract.owned) || !Array.isArray(contract.unconfirmed) ||
    !Array.isArray(contract.unrecordable)) {
    throw new Error('the home contract ledger is unavailable')
  }
  contract.owned.push(name)
  contract.unconfirmed.push(name)
  let confirmed = false
  return {
    label: name,
    confirm() {
      if (confirmed) return
      confirmed = true
      const at = contract.unconfirmed.indexOf(name)
      if (at !== -1) contract.unconfirmed.splice(at, 1)
    },
  }
}

/**
 * Spawn one probe child under the lifecycle contract, in the only safe order:
 * spawn → claim → bind events.
 *
 * R3/P0. Binding used to happen before registration, so a throw from `onData`
 * skipped registration entirely, no teardown ran, and the final verdict was
 * still `safeToDiscard: true`. A failure in `spawn` (which may still have left an
 * OS process behind) or in event binding now poisons the contract as well; the
 * caller keeps its own state building on top of the returned child.
 */
export function startTrackedChild({ contract, label, spawn, onData, onExit } = {}) {
  const name = safeLabel(label)
  let child
  try {
    if (typeof spawn !== 'function') throw new Error('no spawn function')
    child = spawn()
  } catch (error) {
    if (Array.isArray(contract?.unrecordable)) contract.unrecordable.push('spawn')
    throw error
  }
  const claim = claimOwnedChild(contract, name)
  try {
    child.onExit?.((event = {}) => {
      // The exit event is the only confirmation; it is recorded before the
      // caller's own observer runs so a throwing observer cannot resurrect it.
      claim.confirm()
      onExit?.(event)
    })
    if (typeof onData === 'function') child.onData(onData)
  } catch (error) {
    if (Array.isArray(contract.unrecordable)) contract.unrecordable.push('bind')
    throw error
  }
  return { child, claim }
}

/**
 * Classify what is on disk. `absent` is the only case that is not a verdict at all
 * — it belongs to the probes that have no teardown contract — and the harness keeps
 * its legacy behaviour for it. Everything else must be proven safe, or the home is
 * kept.
 *
 * R3/P1. The proof is strict now: every lifecycle field must be present and an
 * array of internal phase labels, `safeToDiscard` must be a boolean, and a final
 * `safeToDiscard: true` is only proof when both `unconfirmed` and `unrecordable`
 * are empty. A missing field is not an empty one, and a contradiction is not a
 * proof.
 */
export function readHomeVerdict(home, options = {}) {
  const exists = options.exists ?? existsSync
  const readFile = options.readFile ?? readFileSync
  if (typeof home !== 'string') return { state: 'absent' }
  const path = join(home, HOME_VERDICT_FILE)
  try {
    if (!exists(path)) return { state: 'absent' }
  } catch {
    return { state: 'unreadable', reason: 'existence-check-failed' }
  }
  let parsed
  try {
    parsed = JSON.parse(readFile(path, 'utf8'))
  } catch {
    return { state: 'unreadable', reason: 'unparseable' }
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { state: 'unreadable', reason: 'schema' }
  }
  if (parsed.schema !== HOME_VERDICT_SCHEMA) {
    return { state: 'unreadable', reason: 'schema' }
  }
  if (parsed.state !== 'declared' && parsed.state !== 'final') {
    return { state: 'unreadable', reason: 'state' }
  }
  if (typeof parsed.safeToDiscard !== 'boolean') {
    return { state: 'unreadable', reason: 'safe-to-discard' }
  }
  const fields = {}
  for (const name of ['owned', 'unconfirmed', 'unrecordable']) {
    const value = parsed[name]
    if (!Array.isArray(value)) return { state: 'unreadable', reason: `field-${name}` }
    if (value.some(entry =>
      typeof entry !== 'string' || !SAFE_LABEL.test(entry) || KEY_SHAPE.test(entry))) {
      return { state: 'unreadable', reason: `field-${name}` }
    }
    fields[name] = [...new Set(value.map(safeLabel))]
  }
  const verdict = { owned: fields.owned, unconfirmed: fields.unconfirmed }
  if (parsed.state === 'final' && parsed.safeToDiscard === true) {
    if (fields.unconfirmed.length > 0) {
      return { state: 'unsafe', reason: 'not-proven-safe', verdict }
    }
    if (fields.unrecordable.length > 0) {
      return { state: 'unsafe', reason: 'contradictory', verdict }
    }
    return { state: 'safe', verdict }
  }
  return {
    state: 'unsafe',
    reason: parsed.state === 'final' ? 'not-proven-safe' : 'declared-only',
    verdict,
  }
}

/**
 * A cleanup-only failure: the probe proved its own work, and the outer harness
 * could not remove the synthetic home.
 *
 * CI uploads `.ci-diagnostics/` only when the job fails, so without this a
 * cleanup-only red carried no evidence at all. The packet records what is known and
 * marks the rest UNKNOWN: the holder of the directory is **not** inferred from a pid
 * or a process name, because no verified handle-ownership source is read.
 */
export function writeCleanupDiagnostic(options = {}) {
  const {
    home,
    phase = 'cleanup-failed',
    probeExitCode = 0,
    probeScript,
    verdict,
    cleanup = {},
    dir = process.env.PROBE_DIAG_DIR ?? join(process.cwd(), '.ci-diagnostics'),
    now = () => new Date(),
    pid = process.pid,
    writeFile = writeFileSync,
    mkdir = mkdirSync,
  } = options
  const at = now()
  const stamp = at.toISOString().replace(/[:.]/gu, '')
  const runDir = join(dir, `probe-home-cleanup-${stamp}-${pid}`)
  const scrub = value => (typeof value === 'string' && typeof home === 'string' && home !== ''
    ? value.replaceAll(home, '<probe-home>')
    : (typeof value === 'string' ? value : ''))
  const document = {
    schema: 'dsh-ssh-tui/probe-home-cleanup/v1',
    phase,
    createdAt: at.toISOString(),
    probe: {
      script: safeScriptName(probeScript),
      exitCode: typeof probeExitCode === 'number' ? probeExitCode : 'UNKNOWN',
      pid: typeof pid === 'number' ? pid : 'UNKNOWN',
    },
    teardown: {
      verdict: typeof verdict?.state === 'string' ? verdict.state : 'absent',
      reason: typeof verdict?.reason === 'string' && SAFE_LABEL.test(verdict.reason) ? verdict.reason : 'none',
      safeToDiscard: verdict?.state === 'safe',
      owned: Array.isArray(verdict?.verdict?.owned) ? verdict.verdict.owned.map(safeLabel) : [],
      unconfirmed: Array.isArray(verdict?.verdict?.unconfirmed) ? verdict.verdict.unconfirmed.map(safeLabel) : [],
    },
    cleanup: {
      // What failed to be removed, stated as a fixed token: the real path never
      // leaves the run, and the packet is public by construction.
      target: typeof home === 'string' && home !== '' ? '<probe-home>' : 'UNKNOWN',
      outcome: cleanup.outcome === 'still-present' ? 'still-present' : 'UNKNOWN',
      errorClass: errorClassOf(cleanup.error),
      errno: typeof cleanup.error?.errno === 'number' ? cleanup.error.errno : 'UNKNOWN',
      syscall: typeof cleanup.error?.syscall === 'string' && SAFE_LABEL.test(cleanup.error.syscall)
        ? cleanup.error.syscall
        : 'UNKNOWN',
      message: scrub(cleanup.error?.message),
    },
    holder: {
      identity: 'UNKNOWN',
      basis: 'no verified handle-ownership source was read; the holder is not inferred from a pid or a process name',
    },
    runtime: { platform: platform(), release: release(), arch: arch(), node: process.version },
  }
  // Fail closed: a payload that still quotes the synthetic home, a key shape or a
  // raw escape is reduced to class-only facts rather than written.
  const forbidden = [home, 'sk-', '\x1b'].filter(value => typeof value === 'string' && value !== '')
  const unsafe = text => forbidden.some(value => text.includes(value))
  let payload = document
  let jsonText = `${JSON.stringify(payload, null, 2)}\n`
  if (unsafe(JSON.stringify(payload))) {
    payload = { ...payload, cleanup: { ...payload.cleanup, message: '<withheld: unsafe to publish>' } }
    jsonText = `${JSON.stringify(payload, null, 2)}\n`
  }
  if (unsafe(JSON.stringify(payload))) {
    payload = {
      schema: document.schema,
      phase: document.phase,
      createdAt: document.createdAt,
      holder: document.holder,
      runtime: document.runtime,
      withheld: 'derived fields could not be proven safe to publish',
    }
    jsonText = `${JSON.stringify(payload, null, 2)}\n`
  }
  const summaryText = [
    `phase: ${payload.phase ?? document.phase}`,
    `probe: ${document.probe.script} exitCode=${document.probe.exitCode} pid=${document.probe.pid}`,
    `teardown: ${document.teardown.verdict}/${document.teardown.reason} safeToDiscard=${document.teardown.safeToDiscard}`,
    `owned: ${document.teardown.owned.join(',') || 'none'}`,
    `unconfirmed: ${document.teardown.unconfirmed.join(',') || 'none'}`,
    `cleanup: ${document.cleanup.outcome} class=${document.cleanup.errorClass} errno=${document.cleanup.errno} syscall=${document.cleanup.syscall}`,
    `holder: ${document.holder.identity} (${document.holder.basis})`,
    `runtime: ${document.runtime.platform} ${document.runtime.release} ${document.runtime.arch} node ${document.runtime.node}`,
    '',
  ].join('\n')
  try {
    mkdir(runDir, { recursive: true })
    writeFile(join(runDir, 'cleanup.json'), jsonText, { mode: 0o600 })
    writeFile(join(runDir, 'cleanup.txt'), summaryText, { mode: 0o600 })
    return { dir: runDir, files: ['cleanup.json', 'cleanup.txt'] }
  } catch (error) {
    return { error: errorClassOf(error) }
  }
}

/**
 * Caller-side half of an owned-child teardown.
 *
 * `stopOwnedChild` reports `{ exited: false, timedOut: true }` when the exit event
 * never arrives. The callers used to discard that value: they restored the
 * credential fixture and let a later phase run on the same home while the child
 * they had spawned might still be alive. That is why "the credentials are restored
 * only after the child is gone" and "a teardown that never finished is a failed
 * gate" were claims about code nobody executed (independent review of 8846369).
 *
 * The branch is the contract. `onConfirmed` runs only after an observed exit and
 * `onUnconfirmed` only when there was none, so a caller cannot touch the fixture
 * over a child it never saw leave. An unconfirmed teardown records one sanitised
 * problem in the caller's own list: every later phase guards on
 * `problems.length === 0`, so that single entry also keeps the next phase off the
 * same home and fails the gate without a second rule to forget.
 */
export async function stopOwnedPhase(state, options = {}) {
  const { problems, facts, label = 'owned', onConfirmed, onUnconfirmed, timeoutMs = 5_000, ...rest } = options
  const result = await stopOwnedChild(state, { ...rest, timeoutMs })
  const confirmed = result.exited === true
  facts?.owned.push(label)
  if (confirmed) {
    await onConfirmed?.(result)
  } else {
    facts?.unconfirmed.push(label)
    // R3: a late exit event must not erase the fact that this teardown was never
    // confirmed. The unconfirmed entry is cleared by a real exit (as designed),
    // but this record is permanent for the run, so the home stays as evidence.
    if (Array.isArray(facts?.unrecordable)) facts.unrecordable.push(label)
    problems?.push(
      `${label} probe child teardown was not confirmed: no exit event arrived within ` +
      `${timeoutMs} ms after one kill, so the fixture was kept and no later phase ran on it`,
    )
    await onUnconfirmed?.(result)
  }
  return { ...result, confirmed, mayTouchHome: confirmed }
}
