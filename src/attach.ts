/**
 * The launcher's attach/reconnect state machine, kept out of the bundle entry
 * so it can be driven with fakes.
 *
 * This is the code that decides whether a launcher keeps fighting for a
 * session's display. It used to answer a bare `close` from the Host with a
 * retry — and since the Host answers a *replacement* by closing the previous
 * relay, two SSH windows kicked each other off the display in a loop: every
 * lap repainted the whole screen, every lap left the TTY cooked long enough to
 * echo the DSR replies still in flight as `^[[17;1R`, and neither window could
 * be typed into. `replaced` is now an exit, and the burst breaker below stops
 * any leftover launcher from an older release that would ignore it.
 */

import { observe } from './observation.js'

/** Why one relay session ended. */
export type RelayReason = 'goodbye' | 'host-closed' | 'signal' | 'replaced'

/** A relay that dies this soon after connecting reached a Host that was leaving. */
export const ATTACH_RECOVERY_WINDOW_MS = 5_000
/** How long to let a mid-dispose Host finish before starting a fresh one. */
export const ATTACH_RECOVERY_WAIT_MS = 3_000
/** Automatic re-attaches allowed inside this window before we stop trying. */
export const RECOVERY_BURST_WINDOW_MS = 10_000
export const RECOVERY_BURST_LIMIT = 3
/** How long to wait for a freshly spawned Host to accept on its channel. */
export const HOST_START_TIMEOUT_MS = 15_000
/** Pause between "is the old Host gone yet" checks while recovering. */
const RECOVERY_POLL_MS = 150

/**
 * Waits between the automatic re-attach attempts of one run.
 *
 * A single retry was not enough for a link that flaps for half a minute: the
 * burst breaker cut the run at three tries inside ten seconds and told the user
 * to come back later, when one more try would have caught the link. One run now
 * backs off — 250ms, 500ms, 1s, 2s, 4s — and only then gives up; the breaker
 * still stops *runs* from fighting each other, which is what it was for.
 */
export const RECOVERY_BACKOFF_MS = [250, 500, 1_000, 2_000, 4_000] as const

/**
 * How long to wait before attempt `attempt` (0-based), with jitter.
 *
 * Two windows that drop together must not retry in lockstep, so each wait is
 * taken from the upper half of its base: 0.5–1× the nominal delay.
 * @param attempt - 0 for the first retry after the initial failure.
 * @param random - injectable for tests.
 * @returns milliseconds to wait.
 */
export function recoveryDelay(attempt: number, random: () => number = Math.random): number {
  const last = RECOVERY_BACKOFF_MS[RECOVERY_BACKOFF_MS.length - 1] ?? 4_000
  const base = RECOVERY_BACKOFF_MS[Math.max(0, Math.min(attempt, RECOVERY_BACKOFF_MS.length - 1))] ?? last
  return Math.round(base * (0.5 + random() * 0.5))
}

/** True when a relay error means the peer vanished rather than a real fault. */
export function attachPeerVanished(error: unknown, elapsedMs: number): boolean {
  if (elapsedMs >= ATTACH_RECOVERY_WINDOW_MS) return false
  const code = (error as NodeJS.ErrnoException | undefined)?.code
  if (code === undefined) return false
  return code === 'EPIPE' || code === 'ECONNRESET' || code === 'ECONNREFUSED' || code === 'ERR_STREAM_DESTROYED'
}

export interface LiveHost {
  kind: 'attachable' | 'zombie'
  sock: string
  pid: number
  /**
   * The lock's own view of the session: `attached` while a display relay is
   * connected, `paused` / `running-detached` once its window is gone. Absent on
   * a lock written before the field existed, which must not read as "in use".
   */
  state?: string
  exitWatch?: { dispose(): void; exited: Promise<number | null> }
}

export interface SpawnedDisplayHost {
  sock: string
  pid: number
  errFile?: string
  exitWatch: { dispose(): void; exited: Promise<number | null> }
}

/** Everything the state machine touches; the bundle entry supplies the real ones. */
export interface AttacherDeps {
  /**
   * Run one relay; `seed` is typing captured while no display existed, and
   * `announce` asks it to erase the status line before the first paint.
   */
  relay(sock: string, seed: string, announce: boolean): Promise<{ reason: RelayReason }>
  /** Keep the TTY in raw mode and drop what is queued (stale replies, keys). */
  quiet(): void
  /**
   * Start keeping what the user types. A fresh Host takes a moment to boot,
   * and the old code left stdin flowing with nobody listening, so everything
   * typed in that window was silently dropped.
   */
  beginCapture?(): void
  /** Stop capturing and return the typing ('' when unsupported). */
  endCapture?(): string
  inspectLiveHost(sessionId: string): Promise<LiveHost | undefined>
  spawnHost(sessionId: string, options?: { ambiguousWide?: boolean }): SpawnedDisplayHost
  waitForDisplaySock(spawned: SpawnedDisplayHost): Promise<void>
  /**
   * One already-formatted status line for stderr. `transient` marks a line the
   * relay will erase before the first paint (see `DisplayRelayOptions.announce`).
   */
  report(message: string, transient?: boolean): void
  exit(code: number): void
  /** `t(...)` for the two state machine messages. */
  messages: {
    connecting(sessionId: string): string
    recovering(sessionId: string): string
    replaced(sessionId: string): string
    flapping(sessionId: string): string
    zombie(sessionId: string, pid: number): string
    /** Refused: a window is on this session right now (see `attachOrSpawn`). */
    attached(sessionId: string, pid: number): string
  }
  locksDisabled?(): boolean
  now?(): number
  debug?: boolean
  /** Override the burst breaker window/limit (tests). */
  burst?: { windowMs?: number; limit?: number }
  /** Override the backoff schedule (tests); defaults to {@link RECOVERY_BACKOFF_MS}. */
  backoff?: readonly number[]
  /** Jitter source for {@link recoveryDelay} (tests). */
  random?: () => number
  /** One run recovered after at least one retry; the Host side reports it. */
  onReconnected?(info: { attempts: number; elapsedMs: number }): void
}

export interface Attacher {
  /**
   * Attach to one Host channel. `announce` writes the "attaching" status line
   * for a user waiting on their own terminal; it is off for automatic retries
   * and takeovers, whose terminal may be a dead link that would later flush
   * whatever was written into it.
   */
  attachExisting(
    sessionId: string,
    sock: string,
    recover?: boolean,
    options?: { announce?: boolean; seed?: string },
  ): Promise<void>
  /** Attach to a live Host on this session, or spawn a fresh one and attach. */
  attachOrSpawn(sessionId: string, recover?: boolean, options?: { ambiguousWide?: boolean }): Promise<void>
  /** Recoveries recorded in the current burst window (tests). */
  readonly recoveries: number
}

export function createAttacher(deps: AttacherDeps): Attacher {
  const now = deps.now ?? (() => Date.now())
  const windowMs = deps.burst?.windowMs ?? RECOVERY_BURST_WINDOW_MS
  const limit = deps.burst?.limit ?? RECOVERY_BURST_LIMIT
  const recoveryWindow: number[] = []

  const recoveryAllowed = (): boolean => {
    const current = now()
    while (recoveryWindow.length > 0 && current - (recoveryWindow[0] ?? current) >= windowMs) {
      recoveryWindow.shift()
    }
    if (recoveryWindow.length >= limit) return false
    recoveryWindow.push(current)
    return true
  }

  const spawnHostAndRelay = async (
    sessionId: string,
    recover: boolean,
    options: { ambiguousWide?: boolean } = {},
  ): Promise<void> => {
    const live = deps.locksDisabled?.() === true ? undefined : await deps.inspectLiveHost(sessionId)
    if (live?.kind === 'attachable') {
      // The user asked for this session and is waiting: say so.
      await attachExisting(sessionId, live.sock, recover, { announce: true })
      return
    }
    if (live?.kind === 'zombie') {
      throw new Error(deps.messages.zombie(sessionId, live.pid))
    }
    const spawned = deps.spawnHost(sessionId, options)
    // The Host boots with the TTY in cooked mode: quiet it first so a reply
    // still in flight cannot be echoed over the boot splash, and keep whatever
    // the user types meanwhile instead of dropping it.
    deps.beginCapture?.()
    try {
      await deps.waitForDisplaySock(spawned)
    } finally {
      spawned.exitWatch.dispose()
    }
    const seed = deps.endCapture?.() ?? ''
    await attachExisting(sessionId, spawned.sock, recover, { announce: true, seed })
  }

  /** Wait out a Host that was mid-dispose, then take the normal path again. */
  /** Let a Host that was mid-dispose finish before starting a fresh one. */
  const waitOutLiveHost = async (sessionId: string): Promise<void> => {
    // The TTY is back in cooked mode between attempts: without this, a cursor
    // reply still owed to the relay that just ended is echoed as `^[[17;1R`
    // for the whole (up to 3s) wait.
    deps.quiet()
    const deadline = now() + ATTACH_RECOVERY_WAIT_MS
    for (;;) {
      const live = deps.locksDisabled?.() === true ? undefined : await deps.inspectLiveHost(sessionId)
      if (live === undefined || now() >= deadline) break
      await new Promise(resolve => setTimeout(resolve, RECOVERY_POLL_MS))
    }
  }

  /**
   * Attach again, with the bounded backoff in {@link RECOVERY_BACKOFF_MS}.
   *
   * One run gets the whole schedule; the burst breaker counts *runs*, not
   * attempts, so its guard against two windows fighting stays exactly as it
   * was while a single flapping link is no longer cut short. A real fault (not
   * a vanished peer) still ends the run on the spot: retrying it would only
   * repeat the same failure.
   */
  const recoverAttach = async (sessionId: string): Promise<void> => {
    if (!recoveryAllowed()) throw new Error(deps.messages.flapping(sessionId))
    const schedule = deps.backoff ?? RECOVERY_BACKOFF_MS
    const startedAt = now()
    for (let attempt = 0; attempt < Math.max(1, schedule.length); attempt += 1) {
      if (attempt > 0) {
        const wait = recoveryDelay(attempt - 1, deps.random)
        if (deps.debug === true) deps.report(`${deps.messages.recovering(sessionId)} [${attempt + 1}/${schedule.length} +${wait}ms]`)
        await new Promise(resolve => setTimeout(resolve, wait))
      } else if (deps.debug === true) {
        deps.report(deps.messages.recovering(sessionId))
      }
      await waitOutLiveHost(sessionId)
      const attemptStartedAt = now()
      try {
        await spawnHostAndRelay(sessionId, false)
        if (attempt > 0) deps.onReconnected?.({ attempts: attempt, elapsedMs: now() - startedAt })
        return
      } catch (error) {
        if (!attachPeerVanished(error, now() - attemptStartedAt)) throw error
      }
    }
    throw new Error(deps.messages.flapping(sessionId))
  }

  const attachExisting = async (
    sessionId: string,
    sock: string,
    recover = true,
    options: { announce?: boolean; seed?: string } = {},
  ): Promise<void> => {
    const announce = options.announce === true
    const seed = options.seed ?? ''
    // The status line is for a user who is waiting on their own terminal (boot
    // and picker attaches). Automatic retries and takeovers stay silent: their
    // terminal is usually a *dead* link, and anything written there sits in the
    // connection until that link comes back — the stray text the user sees when
    // they resume in a new window. `DSH_TUI_DEBUG=1` prints it either way.
    if (announce || deps.debug === true) deps.report(deps.messages.connecting(sessionId), announce)
    // Always before a relay: the previous one restored cooked mode on its way
    // out, and a cursor reply still in flight is *echoed* there as `^[[17;1R`
    // over the screen. The error path below used to skip this and leave the
    // TTY echoing for the whole recovery wait.
    deps.quiet()
    observe('relay.start', { announce })
    const startedAt = now()
    let result: { reason: RelayReason }
    try {
      result = await deps.relay(sock, seed, announce)
    } catch (error) {
      const elapsed = now() - startedAt
      const elapsedMs = Math.max(0, Math.min(3_600_000, Math.round(elapsed)))
      const peerVanished = attachPeerVanished(error, elapsed)
      observe('relay.error', {
        outcome: peerVanished ? 'peer-vanished' : 'error',
        elapsedMs,
      })
      if (!recover || !peerVanished) throw error
      await recoverAttach(sessionId)
      return
    }
    const elapsed = now() - startedAt
    const elapsedMs = Math.max(0, Math.min(3_600_000, Math.round(elapsed)))
    observe('relay.exit', {
      reason: result.reason,
      elapsedMs,
      recovered: recover,
    })
    if (result.reason === 'host-closed') {
      observe('relay.host_closed', {
        elapsedMs,
        recovered: recover && elapsed < ATTACH_RECOVERY_WINDOW_MS,
      })
    }
    if (result.reason === 'replaced') {
      // A newer Display claimed this session — the user opened another window
      // on it, or this launcher outlived an SSH drop. Exit instead of
      // re-attaching: that retry is what started the fight.
      //
      // No message either. This window no longer owns any screen, and the link
      // is usually the dead one (that is why the user is resuming elsewhere):
      // anything written here sits in the connection and is flushed onto that
      // terminal when it comes back — the leak the user sees on entry. The
      // takeover is already visible where it matters, in the new window.
      if (deps.debug === true) deps.report(deps.messages.replaced(sessionId))
      // Swallow whatever the probe is still owed. This path exits right after
      // the RTT measurement, so the terminal's cursor replies can still be in
      // flight; a launcher that exits with them queued hands the TTY back to
      // the shell, which echoes them as `^[[17;1R` — the garbage the user sees
      // on top of the shell prompt right after a launch.
      deps.quiet()
      observe('launcher.exit.request', { code: 0, reason: result.reason })
      deps.exit(0)
      return
    }
    if (recover && result.reason === 'host-closed' && elapsed < ATTACH_RECOVERY_WINDOW_MS) {
      // Accepted, then closed with no goodbye: the Host we reached was on its
      // way out. A second manual attempt used to be the only way in.
      await recoverAttach(sessionId)
      return
    }
    deps.quiet()
    observe('launcher.exit.request', { code: 0, reason: result.reason })
    deps.exit(0)
  }

  return {
    attachExisting,
    attachOrSpawn: async (sessionId, recover = true, options = {}) => {
      // A session another window is holding is not taken over by asking: this
      // path is what a script or a `--resume=<id>` launch reaches, and there is
      // nobody to confirm with. Attaching anyway silently kicked the window the
      // user was typing in — the guard is here rather than in the picker so that
      // every entry point obeys it. The picker asks first and attaches through
      // `attachExisting`, which is also what a window that really is gone needs:
      // it takes the session over.
      const live = deps.locksDisabled?.() === true ? undefined : await deps.inspectLiveHost(sessionId)
      if (live?.kind === 'attachable' && live.state === 'attached') {
        throw new Error(deps.messages.attached(sessionId, live.pid))
      }
      await spawnHostAndRelay(sessionId, recover, options)
    },
    get recoveries(): number {
      return recoveryWindow.length
    },
  }
}
