/**
 * dsh-ssh-tui — an SSH-friendly interactive terminal front door for DeepSeek
 * Harness. The bundle rides over @deepseek-ai/dsh-base and drives one
 * configured agent, so the whole plugin ecosystem (shell, filesystem, skills,
 * subagents, sandbox approvals) is the same one the web surface uses.
 */

import { installModelSelection, type AgentHandle, type ModelSelection } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/cordis-plugin-loader'
import { errorChain, ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import type { Context } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session'
import { randomUUID } from 'node:crypto'
import { appendFileSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import yaml from 'js-yaml'
import { agentModelOf, currentAgentSelection, installModelSelectionCompat, selectAgentModel, type ModelSelectionRefLike } from './dsh-compat.js'

/** Read the user's `agent-default-model` straight from `$DSH_HOME/settings.yaml`. */
function readAgentDefaultFromFile(): Record<string, unknown> | undefined {
  const home = resolveDshHome()
  try {
    const parsed = yaml.load(readFileSync(join(home, 'settings.yaml'), 'utf8')) as unknown
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined
    const section = (parsed as Record<string, unknown>)['agent-default-model']
    return section !== null && typeof section === 'object' && !Array.isArray(section)
      ? section as Record<string, unknown>
      : undefined
  } catch {
    return undefined
  }
}
import { showSessionPicker } from './picker.js'
import { createDiagnosticIncident, drainDiagnosticsSpool, publishDiagnosticFailure } from './diagnostics/index.js'
import { copyTrapHint } from './doctor.js'
import { presetLabel } from './preset-label.js'

// The attach/recovery state machine (and its constants) live in attach.ts so
// they can be driven by tests; re-exported here for the bundle's own API.
export { ATTACH_RECOVERY_WINDOW_MS, attachPeerVanished } from './attach.js'
import { lineModeEnabled } from './line-mode.js'
import { writeBootSplash } from './paint.js'
import { mountTui, type TuiController } from './tui.js'
import { defaultReasoningEffort } from './reasoning.js'
import { createSubagentSelection, releaseSessionSubagentSelection, SUBAGENT_SETTINGS_NAMESPACE } from './subagent-model.js'
import {
  acquireSessionLock,
  inspectLiveHost,
  releaseSessionLock,
  sessionLockDisabled,
  writeSessionLock,
  type SessionLockInfo,
} from './session-lock.js'
import {
  captureTerminalInput,
  isTuiHostProcess,
  queryDisplayAttachment,
  quietTerminalInput,
  resolveDshHome,
  runDisplayRelay,
  spawnDetachedHost,
  waitForDisplaySock,
} from './display-sock.js'
import {
  createAttacher,
  HOST_START_TIMEOUT_MS,
} from './attach.js'
import { createLauncherExit } from './launcher-exit.js'
import { installRouteMemory, latestRememberedRoute, parseRouteMemory, ROUTE_MEMORY_NAMESPACE } from './route-memory.js'
import { enterSessionCwd, pruneSessionById } from './session-list.js'
import { DISPLAY_MODE_ENV, requestedDisplayMode } from './display-mode.js'
import {
  BUILTIN_ROUTABLE_PROVIDERS,
  providerIsRoutable,
  resolveLaunchRoute,
  restoreSessionRoute,
  sameSessionRoute,
  saveSessionRoute,
  sessionRouteInput,
  type SessionRoute,
} from './session-route.js'
import {
  liveField,
  readSettingsSection,
  settingsDocument,
  settingsNamespace,
} from './dsh-compat.js'
import z from '@deepseek-ai/schemastery'
import { installUiLocale, t } from './i18n/index.js'
import {
  desktopLauncher,
  inactiveNotice,
  requiredTerminalError,
  terminalAvailability,
} from './platform.js'


export const name = 'ssh-tui'

/** Core services required before the terminal channel can drive an agent. */
export const inject = ['agents', 'agentDefaultModel']

/** How long the lock queue may hold up a process exit before it is abandoned. */
const LOCK_DRAIN_TIMEOUT_MS = 1_000

// Re-exported for the bundle's own API; the exit path (and its reasons) live in
// `launcher-exit.ts` so the picker, `/exit`, the attach recovery and the error
// paths all hand the terminal back the same way.
export { EXIT_FALLBACK_MS, createLauncherExit } from './launcher-exit.js'
export {
  publishDiagnosticFailure,
  fetchDiagnosticBundle,
  drainDiagnosticsSpool,
  diagnosticsStatus,
} from './diagnostics/index.js'
export type {
  FailureContext as DiagnosticFailureContext,
  DiagnosticReceipt,
  DiagnosticsManifest,
} from './diagnostics/types.js'

/** Plugin config: the session identity and presentation defaults. */
export interface Config {
  sessionId: string
  showReasoning?: boolean
  maxToolOutputLines?: number
  color?: boolean
  welcome?: string
  /** Whether this launch resumes an existing persisted session. */
  resume?: boolean
  /** Show the history-session picker before mounting the main interface. */
  resumePicker?: boolean
  /** CLI-supplied provider override; otherwise the saved default is used. */
  provider?: string
  /** CLI-supplied model override; otherwise the saved default is used. */
  model?: string
  /** Minimum milliseconds between paints; see DSH_TUI_PAINT_MS. */
  paintIntervalMs?: number
  /**
   * The fields below are the TUI's live settings, i.e. the `ssh-tui` section.
   * They ride on this entry's schema so 0.1.7 can project a form for it — and so
   * a pre-0.1.7 `$DSH_HOME/settings.yaml` `ssh-tui:` section is imported into
   * this entry rather than left behind.
   */
  /** UI language (`/language`); zh unless the environment says otherwise. */
  language?: string
  /** Palette (`/theme`): default | catppuccin | gruvbox | mono. */
  theme?: string
  /** Newest plugin version whose update notice was dismissed. */
  skipUpdate?: string
  /** Workspace pane layout (`/view`). */
  view?: string
  /** What a dropped display does (`/disconnect`). */
  disconnect?: string
  /** Auto-approval mode (`/autoapproval`). */
  autoApproval?: string
  /** Milliseconds a leftover finished Host waits before exiting; 0 = never. */
  idleExit?: number
  /**
   * Retry once when the *provider* rejects a request with 401/403 while a local
   * credential is configured (see `auth-failure.ts`). Off by default: the retry
   * re-sends the whole context, which in a long session is expensive.
   */
  retryProviderAuth?: boolean
  /** Command for the existing question-wait `/notify` channel (empty = off). */
  notify?: string
  /** SMTP account stored beside that command; never part of the command string. */
  notifySmtpUser?: string
  notifySmtpPassword?: string
  /** Explicit opt-in background lifecycle events; missing/false means off. */
  notifyTurnCompleted?: boolean
  notifyTurnFailed?: boolean
  notifyWaitingUser?: boolean
  /**
   * Fail loudly instead of staying inert when there is no terminal.
   *
   * The default (`false`) logs one line and mounts nothing — that is what keeps
   * this plugin harmless in a GUI host with no console (the desktop app) and in
   * pipes. Set it when a missing terminal *is* an error for the caller: a script
   * asserting that a terminal profile really starts, for one.
   */
  requireTerminal?: boolean
}

/** Every field above, as schemastery resolves them (all optional). */
interface ConfigFields {
  sessionId?: string
  requireTerminal?: boolean
  showReasoning?: boolean
  maxToolOutputLines?: number
  color?: boolean
  welcome?: string
  resume?: boolean
  resumePicker?: boolean
  provider?: string
  model?: string
  paintIntervalMs?: number
  language?: string
  theme?: string
  skipUpdate?: string
  view?: string
  disconnect?: string
  autoApproval?: string
  idleExit?: number
  retryProviderAuth?: boolean
  notify?: string
  notifySmtpUser?: string
  notifySmtpPassword?: string
  notifyTurnCompleted?: boolean
  notifyTurnFailed?: boolean
  notifyWaitingUser?: boolean
}

/**
 * The entry's schema. Everything a launch supplies (`config:` in
 * `cordis.patch.yml`, including its `!!js` expressions) stays ordinary,
 * non-live configuration; the TUI's own settings are the live fields, which is
 * what makes them visible to, and writable through, the 0.1.7 settings service.
 */
export const Config: z<ConfigFields> = z.object({
  sessionId: z.string(),
  showReasoning: z.boolean(),
  maxToolOutputLines: z.number(),
  color: z.boolean(),
  welcome: z.string(),
  resume: z.boolean(),
  resumePicker: z.boolean(),
  provider: z.string(),
  model: z.string(),
  paintIntervalMs: z.number(),
  language: liveField(z.string()),
  theme: liveField(z.string()),
  skipUpdate: liveField(z.string()),
  view: liveField(z.string()),
  disconnect: liveField(z.string()),
  autoApproval: liveField(z.string()),
  idleExit: liveField(z.number()),
  retryProviderAuth: liveField(z.boolean()),
  notify: liveField(z.string()),
  notifySmtpUser: liveField(z.string()),
  notifySmtpPassword: liveField(z.string()),
  notifyTurnCompleted: liveField(z.boolean()),
  notifyTurnFailed: liveField(z.boolean()),
  notifyWaitingUser: liveField(z.boolean()),
  requireTerminal: z.boolean(),
})

/**
 * Mount the SSH TUI. The `main` agent is created here after the loader
 * settles, reading the saved default provider/model from
 * `agent-default-model` (the same settings memory the official Models page
 * uses). Launch flags still win when supplied.
 */
export function apply(ctx: Context, config: Config): void {
  // A terminal UI with nowhere to draw must not take its host down with it. The
  // desktop app mounts this plugin in a process that has no console at all (see
  // `terminalAvailability`), and throwing there surfaced as "1 entry did not
  // activate" — and, on the desktop, as a crash of the app the user was using.
  // So the default is to log one calm line and mount nothing: an inert plugin
  // cannot break anything, and the line says which command brings the TUI back.
  // `requireTerminal: true` restores the hard failure for callers who want it.
  const hostProcess = isTuiHostProcess()
  const desktop = desktopLauncher({
    electron: process.versions.electron,
    execPath: process.execPath,
    argv: process.argv,
  })
  const availability = terminalAvailability({
    hostProcess,
    stdinIsTty: process.stdin.isTTY === true,
    stdoutIsTty: process.stdout.isTTY === true,
    desktop,
  })
  // `DSH_TUI_DISPLAY=stdio` (or the `--display stdio` sugar) is a parent saying
  // "I speak the display protocol on these pipes": no TTY is needed, because the
  // relay's three requirements — bytes in, bytes out, a size — all travel as
  // frames. See `docs/display-mode.md`.
  const displayRequest = requestedDisplayMode()
  const relayOverStdio = displayRequest.mode === 'stdio'
  if (relayOverStdio && displayRequest.invalid === undefined) {
    if (availability !== 'terminal' && availability !== 'host-relay') {
      process.stderr.write('dsh-ssh-tui: display mode "stdio" — the parent relays stdin/stdout\n')
    }
  }
  if (displayRequest.invalid !== undefined) {
    // A typo must not read as "the plugin is inert for no reason".
    process.stderr.write(
      `dsh-ssh-tui: unknown ${DISPLAY_MODE_ENV} value "${displayRequest.invalid}" (expected tty or stdio)\n`,
    )
  }
  if (!relayOverStdio && availability !== 'terminal' && availability !== 'host-relay') {
    if (config.requireTerminal === true) throw new Error(requiredTerminalError(desktop))
    // `ctx.logger(name)` when the host has one (the desktop shows it in its logs),
    // stderr as the fallback. Never fatal, and never more than one line.
    const line = inactiveNotice(availability)
    const logger = (ctx as unknown as { logger?: (name: string) => { info?: (message: string) => void } }).logger
    const named = typeof logger === 'function' ? logger('ssh-tui') : undefined
    if (typeof named?.info === 'function') named.info(line)
    else process.stderr.write(`dsh-ssh-tui: ${line}\n`)
    return
  }
  // Recover any due spool entries from a previous process. This is deliberately
  // fire-and-forget and bounded by the spool's lease/attempt rules: a slow or
  // disabled endpoint can never delay the first frame.
  void drainDiagnosticsSpool({ maxEntries: 3 }).catch(() => {})
  const subagentSelection = createSubagentSelection(ctx)
  installRouteMemory(ctx)
  installUiLocale(ctx)
  ctx.effect(() => {
    let disposed = false
    let handle: AgentHandle | undefined
    let controller: TuiController | undefined
    let sessionLockPathHeld: string | undefined
    let sessionLockInfoHeld: SessionLockInfo | undefined
    let hostOrphaned = false

    const dropSessionLock = async (): Promise<void> => {
      const path = sessionLockPathHeld
      sessionLockPathHeld = undefined
      sessionLockInfoHeld = undefined
      // A write still queued must not resurrect the file we are about to drop:
      // the queue reads `sessionLockPathHeld` when it runs, so clearing it
      // first is what makes the queued patch a no-op.
      //
      // It must not be able to hold the exit either. This runs from the effect's
      // dispose — the path `/exit` takes — and the promise chain is one more
      // thing that has to settle before the process may go, so it gets a
      // deadline: the lock file is best-effort, the process exiting is not. (The
      // probe that waits for the launcher on `/exit` is exactly the assertion
      // that caught a lingering handle here before.)
      await Promise.race([
        lockWrites,
        new Promise<void>(resolve => { setTimeout(resolve, LOCK_DRAIN_TIMEOUT_MS).unref?.() }),
      ])
      if (path !== undefined) await releaseSessionLock(path)
    }

    const takeSessionLock = async (sessionId: string): Promise<void> => {
      if (sessionLockDisabled()) return
      const { path, info } = await acquireSessionLock(sessionId, {
        tty: process.env.SSH_TTY ?? process.env.TTY,
        state: 'attached',
        agentStatus: 'idle',
        disconnectPolicy: 'pause',
      })
      sessionLockPathHeld = path
      sessionLockInfoHeld = info
    }

    /**
     * Lock writes run one after another, in call order.
     *
     * One drop patches the lock twice — `onDetach` when the display goes,
     * `onHangup` once the Host knows whether it stays — and a reattach patches it
     * back. Those used to be independent promises, so the file could end up
     * holding a state older than the last event: a session with a window on it
     * still reading `paused` (the picker then offers it as free and the takeover
     * kicks the window), or a dropped session reading `attached` (the resume is
     * refused as "already attached"). Merging inside the queue keeps each write
     * layered on the previous one.
     */
    let lockWrites: Promise<void> = Promise.resolve()
    const patchLock = (patch: Partial<SessionLockInfo>): Promise<void> => {
      lockWrites = lockWrites
        .catch(() => {})
        .then(async () => {
          const path = sessionLockPathHeld
          const current = sessionLockInfoHeld
          if (path === undefined || current === undefined) return
          const next = { ...current, ...patch }
          sessionLockInfoHeld = next
          try {
            await writeSessionLock(path, next)
          } catch {
            // lock file is best-effort while detached
          }
        })
      return lockWrites
    }

    let inputCapture: { stop(): string } | undefined
    const exitLauncher = createLauncherExit({
      appExit: () => ctx.get('appExit'),
    })
    const launchTracePath = process.env.DSH_TUI_LAUNCH_TRACE
    const traceLaunch = (event: string, detail = ''): void => {
      if (launchTracePath === undefined || launchTracePath === '') return
      try {
        appendFileSync(launchTracePath, `${Date.now()} ${process.pid} ${event}${detail === '' ? '' : ` ${detail}`}\n`)
      } catch {
        // Diagnostics must never affect launch behaviour.
      }
    }
    const attacher = createAttacher({
      relay: async (sock, seed, announce) => {
        traceLaunch('relay-start', sock)
        try {
          const result = await runDisplayRelay(sock, {
            ...(seed === '' ? {} : { seed }),
            // Line mode has no status line to erase, and the erase sequence is the
            // one piece of cursor control the launcher still emitted.
            ...(announce && !lineModeEnabled() ? { announce: true } : {}),
          })
          traceLaunch('relay-end', result.reason)
          return result
        } catch (error) {
          traceLaunch('relay-error', error instanceof Error ? `${error.name}: ${error.message}` : String(error))
          throw error
        }
      },
      quiet: () => { traceLaunch('quiet'); quietTerminalInput() },
      beginCapture: () => { inputCapture = captureTerminalInput() },
      endCapture: () => {
        const capture = inputCapture
        inputCapture = undefined
        return capture?.stop() ?? ''
      },
      inspectLiveHost: async (sessionId) => {
        if (sessionLockDisabled()) return undefined
        const live = await inspectLiveHost(sessionId)
        if (live === undefined) return undefined
        // `attached` is the Host's word for "a relay is connected", and a cut
        // SSH link leaves that relay connected: the launcher sees no hangup
        // until sshd does (TCP keepalive, which can be hours), so the window is
        // gone while the socket still answers. Only the terminal at the far end
        // can settle it, so ask it — through the Host — before calling a session
        // in use. Anything but a definite "detached" keeps the lock's answer,
        // because guessing wrong here takes a session from a live window.
        const state = live.lock.state === 'attached'
          && await queryDisplayAttachment(live.sock) === 'detached'
          ? 'stale'
          : live.lock.state
        return { kind: live.kind, sock: live.sock, pid: live.lock.pid, state }
      },
      spawnHost: (sessionId: string, options?: { ambiguousWide?: boolean }) => spawnDetachedHost(sessionId, process.platform, options ?? {}),
      waitForDisplaySock: async spawned => {
        traceLaunch('wait-display-sock', spawned.sock)
        await waitForDisplaySock(spawned.sock, HOST_START_TIMEOUT_MS, spawned.pid, spawned.errFile, spawned.exitWatch)
      },
      report: message => {
        traceLaunch('report', message)
        process.stderr.write(`${message}\n`)
      },
      exit: exitLauncher,
      messages: {
        connecting: sessionId => t('attach.connecting', { session: sessionId }),
        recovering: sessionId => t('attach.recovering', { session: sessionId }),
        replaced: sessionId => t('attach.replaced', { session: sessionId }),
        flapping: sessionId => t('attach.flapping', { session: sessionId }),
        zombie: (sessionId, pid) => t('attach.zombie', { session: sessionId, pid }),
        attached: (sessionId, pid) => t('attach.attached', { session: sessionId, pid }),
      },
      debug: process.env.DSH_TUI_DEBUG === '1' || (process.env.PROBE_HOME ?? '') !== '',
    })
    const attachExisting = attacher.attachExisting
    const spawnHostAndRelay = attacher.attachOrSpawn

    // An explicit in-process change (/setup or /model) wins over launch-time
    // CLI overrides for every session created or resumed later in this process.
    let liveSelection: ModelSelection | undefined

    /** Build the goodbye hint for the session that actually runs. */
    const goodbyeFor = (sessionId: string): string => {
      const existing = ctx.get('tuiGoodbyeMessage') as string | undefined
      const marker = '--resume='
      const markerIndex = existing?.lastIndexOf(marker) ?? -1
      if (existing !== undefined && markerIndex !== -1) {
        const tail = existing.slice(markerIndex + marker.length)
        if (tail !== '' && !/\s/u.test(tail)) {
          return `${existing.slice(0, markerIndex + marker.length)}${sessionId}`
        }
      }
      return `To resume this session: dsh --profile tui --resume=${sessionId}`
    }

    const start = async (
      sessionId: SessionId,
      resume: boolean,
      options: { historyOnly?: boolean } = {},
    ): Promise<void> => {
      if (!hostProcess) {
        // Measure the real terminal before the first frame: whether `①` and the
        // rest of the ambiguous block advance one cell or two is a property of
        // the font, and this process is the one holding the terminal. The answer
        // goes to this process (the splash and the picker draw here) and to the
        // Host through its environment, because the Host paints every later frame
        // with a socket for stdout and cannot measure anything itself.
        // The measurement does NOT happen here. A raw cursor probe at boot wrote
        // before the screen was ours and left a reply nobody consumed, which the
        // terminal echoed as literal `^[[1;5R` text while the TUI was starting —
        // the display relay measures instead (it owns a pump that swallows
        // replies) and hands the verdict to the painting process as a frame, so a
        // Host that is already running adopts it too.
        writeBootSplash(resume ? (options.historyOnly === true ? t('boot.historyOnly') : t('boot.resume')) : t('boot.host'), config.color !== false)
        await spawnHostAndRelay(String(sessionId), true)
        return
      }
      writeBootSplash(resume ? (options.historyOnly === true ? t('boot.historyOnly') : t('boot.resume')) : t('boot.starting'), config.color !== false)
      await ctx.get('loader')?.await()
      if (disposed) return
      const agents = ctx.get('agents')
      if (agents === undefined) throw new Error('dsh-ssh-tui: agents service is unavailable')
      const defaultModel = ctx.get('agentDefaultModel')
      const serviceSaved = defaultModel?.currentSelection()
      // The settings document / on-disk file is the authoritative source for a
      // default that must survive a restart. The agentDefaultModel service
      // (or a duplicate settings instance) can report a stale in-memory
      // selection, so prefer the file when it carries a user section.
      // `settingsDocument` reads the user layer on both lines: 0.1.7 removed
      // the service's `document` property, and the descriptor's `user` layer is
      // the same view.
      const doc = settingsDocument(ctx)
      const docSection = doc?.['agent-default-model']
      const fileSection = readAgentDefaultFromFile()
      const authoritative = (fileSection ?? docSection) as
        | { provider?: unknown; model?: unknown; reasoningEffort?: unknown }
        | undefined
      const savedSelection: ModelSelection | undefined =
        authoritative !== undefined
          && typeof authoritative.provider === 'string'
          && typeof authoritative.model === 'string'
          ? {
              provider: authoritative.provider,
              model: authoritative.model,
              ...(typeof authoritative.reasoningEffort === 'string'
                ? { reasoningEffort: ReasoningEffortId(authoritative.reasoningEffort) }
                : {}),
            }
          : serviceSaved
      const hasUserDefaultSection = fileSection !== undefined || docSection !== undefined
      const rememberedFallback = !hasUserDefaultSection
        ? latestRememberedRoute(parseRouteMemory(doc?.['ssh-tui-routes']))
        : undefined

      // Which providers this install can still route to. Permissive on purpose:
      // see `providerIsRoutable` — wrongly keeping a record costs the error the
      // harness already reports, wrongly dropping one loses the session's route.
      const listedProviders = (ctx.get('llm')?.listProviders() ?? []).map(entry => entry.id)
      const piAiSection = readSettingsSection(ctx, settingsNamespace('llm-pi-ai')) as { providers?: unknown } | null | undefined
      const configuredProviders = piAiSection?.providers !== null && typeof piAiSection?.providers === 'object'
        ? Object.keys(piAiSection.providers as Record<string, unknown>)
        : []
      const routable = (id: string): boolean =>
        providerIsRoutable({ provider: id, listed: listedProviders, configured: configuredProviders })

      // A resumed session carries its own route: the supplier it was actually
      // spending on, and the subagent route it was running its children on. A
      // new session has no record, and another session's record is never used.
      // A supplier that has since been removed takes its record with it, and the
      // launch falls back to the app-level defaults.
      // A route restored for an earlier session in this process must not leak
      // into this one; only a readable section may replace it.
      releaseSessionSubagentSelection(
        subagentSelection,
        readSettingsSection(ctx, SUBAGENT_SETTINGS_NAMESPACE),
      )
      const sessionPlan = await restoreSessionRoute({
        sessionId: String(sessionId),
        resume,
        subagentSelection,
        routable,
      })
      const sessionRoute = sessionPlan.route
      const launchNotices: { kind: 'system' | 'error'; text: string }[] = []

      // An explicit in-process change (/setup or /model) wins over launch-time
      // CLI overrides for every session created or resumed later in this process.
      const launch = resolveLaunchRoute({
        ...(liveSelection === undefined ? {} : { live: liveSelection }),
        cli: {
          ...(config.provider === undefined ? {} : { provider: config.provider }),
          ...(config.model === undefined ? {} : { model: config.model }),
        },
        ...(sessionRoute === undefined ? {} : { session: sessionRoute }),
        ...(savedSelection === undefined ? {} : { saved: savedSelection }),
        ...(rememberedFallback === undefined ? {} : { remembered: rememberedFallback }),
      })
      const provider = launch.provider
      const model = launch.model
      // Say what the record was worth before anything else can fail: which
      // supplier it fell back from, and — when not even the fallback can be
      // routed to — what is available, so the fix is one command away.
      if (sessionPlan.droppedProvider !== undefined) {
        launchNotices.push({
          kind: 'system',
          text: t('session.routeProviderGone', {
            provider: sessionPlan.droppedProvider,
            route: `${provider}/${model}`,
          }),
        })
      }
      if (sessionPlan.droppedSubagentProvider !== undefined) {
        launchNotices.push({
          kind: 'system',
          text: t('session.subagentProviderGone', { provider: sessionPlan.droppedSubagentProvider }),
        })
      }
      if (!routable(provider)) {
        const available = [...new Set([...BUILTIN_ROUTABLE_PROVIDERS, ...listedProviders, ...configuredProviders])]
        launchNotices.push({
          kind: 'error',
          text: t('session.routeNoneRoutable', {
            provider,
            available: available.join(' · ') || t('session.routeNoProviders'),
          }),
        })
      }
      let reasoningEffort = launch.reasoningEffort === undefined
        ? undefined
        : ReasoningEffortId(launch.reasoningEffort)
      // OpenCode / third-party (llm-pi-ai) routes carry no adapter-level
      // reasoning default, so default a supported effort ourselves when none is
      // selected. Without it the model streams thinking as plain text and the
      // foldable `思考中` block never has data to render.
      if (reasoningEffort === undefined && provider !== 'deepseek-official') {
        const llm = ctx.get('llm')
        if (llm !== undefined) {
          reasoningEffort = await defaultReasoningEffort(llm, provider, model)
        }
      }

      const effectiveSelection: ModelSelection = {
        provider,
        model,
        ...(reasoningEffort === undefined ? {} : { reasoningEffort }),
      }
      // The per-session record: this conversation's supplier and its subagent
      // route. Written when a route settles, and once below so a conversation is
      // recorded from its first turn; a resume that changed nothing rewrites
      // nothing. Best-effort — a missing file only costs the next resume its
      // memory of the route.
      let notedRoute = sessionRoute
      const noteRoute = (route: Omit<SessionRoute, 'updatedAt'>): void => {
        if (sameSessionRoute(notedRoute, route)) return
        notedRoute = { ...route, updatedAt: Date.now() }
        void saveSessionRoute(String(sessionId), route).catch(() => {})
      }
      const selectionRef: ModelSelectionRefLike = {
        current: effectiveSelection,
        assembled: undefined,
      }
      const agentPresets = ctx.get('agentPresets')
      const agentOptions = {
        provider,
        model,
        ...(reasoningEffort === undefined ? {} : { reasoningEffort }),
      }
      const setup = async (agentCtx: Context): Promise<void> => {
        // 0.2.1 installs the two-argument ref listener; 0.2.2 removed that
        // argument and owns selection through Agent.model. Arity is the public
        // distinction between the two tagged packages.
        installModelSelectionCompat(
          installModelSelection as unknown as (...args: unknown[]) => unknown,
          agentCtx,
          selectionRef,
        )
        await agentPresets?.mount(agentCtx)
      }
      await takeSessionLock(String(sessionId))
      let resumeCwdNotice: string | undefined
      try {
        // The frontend always spawns the Host with `--resume=<id>` — including
        // for a brand-new session id it just generated. A missing session must
        // therefore fall back to create (both supported host lines throw
        // `session … not found` instead of creating).
        const missingSession = (error: unknown): boolean => {
          const chain: unknown[] = [error]
          let current = error
          while (current instanceof Error && current.cause !== undefined) {
            current = current.cause
            chain.push(current)
          }
          return chain.some(item => item instanceof Error && /not found/u.test(item.message))
        }
        if (resume) {
          try {
            handle = await agents.resume({ resumeSessionId: sessionId, agentOptions, setup })
          } catch (error: unknown) {
            if (!missingSession(error)) throw error
            handle = await agents.create({ sessionId, meta: { cwd: process.cwd() }, agentOptions, setup })
          }
        } else {
          handle = await agents.create({ sessionId, meta: { cwd: process.cwd() }, agentOptions, setup })
        }
        if (resume) {
          const entered = enterSessionCwd(handle.agent.session.header?.cwd)
          resumeCwdNotice = entered.error !== undefined
            ? entered.error
            : entered.changed
              ? t('cwd.entered', { cwd: entered.cwd })
              : undefined
        }
      } catch (error: unknown) {
        await dropSessionLock()
        throw error
      }
      if (disposed) {
        await handle.dispose()
        await dropSessionLock()
        return
      }
      // On 0.2.2 the Session's durable selection (pending/last used, with the
      // launch options as fallback) is authoritative. Adopt it before mounting
      // the TUI so a resume does not display a stale launch route.
      const hostSelection = currentAgentSelection(handle.agent)
      if (hostSelection !== undefined) selectionRef.current = hostSelection as ModelSelection
      const presetId = agentPresets?.composedPreset(handle.agent.ctx) ?? agentPresets?.defaultId
      // A profile that composes no roster names no preset, and the TUI's own
      // default is the standard composition either way; label it in the active
      // language instead of leaking the raw id.
      let presetName = presetId === undefined ? undefined : presetLabel(presetId)
      let presetTrust: string | undefined
      if (presetId !== undefined) {
        try {
          const preset = await agentPresets?.resolve(presetId)
          presetTrust = preset?.trust
          presetName = presetLabel(presetId, preset?.name, presetTrust)
        } catch {
          // Fall back to the id's own label.
        }
      }
      // Record the route this conversation starts on, before the first turn can
      // spend on it: a resumed session that has no record yet (an older session,
      // or a first run) is remembered from here on.
      const initialRoute = sessionRouteInput({
        provider,
        model,
        ...(reasoningEffort === undefined ? {} : { reasoningEffort: String(reasoningEffort) }),
        subagent: subagentSelection.current,
      })
      if (initialRoute !== undefined) noteRoute(initialRoute)
      controller = mountTui(ctx, {
        ...config,
        headlessDisplay: true,
        sessionId: String(sessionId),
        resume,
        ...(resumeCwdNotice === undefined ? {} : { cwdNotice: resumeCwdNotice }),
        ...(sessionRoute === undefined ? {} : { restoredRoute: sessionRoute }),
        ...(launchNotices.length === 0 ? {} : { launchNotices }),
        provider,
        model,
        selectionRef,
        subagentSelection,
        presetId,
        presetName,
        presetTrust,
        goodbye: goodbyeFor(String(sessionId)),
        // The record of which supplier this conversation ran on lives in
        // `$DSH_HOME`, written here rather than in the TUI: the launcher is the
        // only place that knows the session is real.
        onRouteSettled: (settled) => { noteRoute(settled) },
        onSelectionChanged: (next) => {
          // Only the 0.2.2 Agent has `model.select`; on 0.2.1 the two-argument
          // listener above remains the route authority. Never double-write.
          if (agentModelOf(handle?.agent) !== undefined && !selectAgentModel(handle?.agent, next)) {
            return false
          }
          liveSelection = next
          return true
        },
        onDetach: async () => {
          // The display is gone; the Host has not decided yet whether it stays.
          // The lock stops claiming a window here, so a resume that arrives
          // while the turn is being cancelled is not refused as "another window
          // has it" — and the picker's list stops offering this session as
          // in-use the moment its window dies, not ten seconds later. The agent
          // status goes with the state, so `/diag` never shows the pair from two
          // different moments.
          await patchLock({
            state: handle?.agent.status === 'running' ? 'running-detached' : 'paused',
            agentStatus: handle?.agent.status === 'running' ? 'running' : 'idle',
            tty: undefined,
          })
        },
        onHangup: async () => {
          // Only reached when hangup keeps the Host (busy at drop). Idle hangup
          // exits through dispose + appExit and must drop the lock.
          hostOrphaned = true
          const policy = controller?.disconnectPolicy() ?? 'pause'
          await patchLock({
            state: handle?.agent.status === 'running' ? 'running-detached' : 'paused',
            agentStatus: handle?.agent.status === 'running' ? 'running' : 'idle',
            tty: undefined,
            disconnectPolicy: policy,
          })
        },
        onReattach: async () => {
          hostOrphaned = false
          await patchLock({
            state: 'attached',
            tty: process.env.SSH_TTY ?? process.env.TTY,
            agentStatus: handle?.agent.status === 'running' ? 'running' : 'idle',
          })
        },
      })
    }

    const pickerAbort = new AbortController()
    let bootingSessionId = config.sessionId
    const boot = async (): Promise<void> => {
      if (config.resumePicker === true) {
        traceLaunch('boot-picker-start')
        const picked = await showSessionPicker(ctx, config.color !== false, pickerAbort.signal, {
          // Keep Windows ConPTY stdin raw across picker -> relay handoff: the
          // cooked/raw round trip races libuv's console-read cancellation
          // (`setRawMode EPIPE`). Every continuation restores the terminal on
          // exit; see SessionPickerOptions.keepRawForHandoff.
          keepRawForHandoff: true,
        })
        traceLaunch('picker-resolved', picked === null ? 'null' : JSON.stringify(picked))
        if (disposed) return
        if (picked === null) {
          // Esc from the picker: drain the cursor reply the launcher's probe
          // may still be owed (or the shell echoes `^[[17;1R` over the prompt),
          // then leave through the same hand-back-and-exit path `/exit` uses.
          // `quietTerminalInput` leaves raw mode on, so the restore inside is
          // what actually gives the user their shell back.
          quietTerminalInput()
          exitLauncher(0)
          return
        }
        if (picked.kind === 'attach') {
          bootingSessionId = picked.id
          traceLaunch('attach-existing-start', picked.sock)
          try {
            await attachExisting(picked.id, picked.sock, true, { announce: true })
            traceLaunch('attach-existing-returned')
          } catch (error) {
            traceLaunch('attach-existing-error', error instanceof Error ? `${error.name}: ${error.message}` : String(error))
            throw error
          }
          return
        }
        if (picked.kind === 'resume') {
          bootingSessionId = picked.id
          // The picker's `resume` is the history-only path: the Host is
          // gone, restarted or replaced, so the status says history readback
          // instead of implying a reattach to a live process.
          await start(SessionId(picked.id), true, { historyOnly: true })
        } else {
          // Reuse the startup-minted session identity so the goodbye hint and
          // the launcher-configured `main` identity all describe the session
          // that actually runs.
          const sessionId = config.sessionId === ''
            ? `main-session-${randomUUID()}`
            : config.sessionId
          bootingSessionId = sessionId
          await start(SessionId(sessionId), false)
        }
        return
      }
      await start(SessionId(config.sessionId), config.resume === true)
    }

    void boot().catch(async (error: unknown) => {
      const detail = error instanceof Error && error.name === 'SessionLockHeldError'
        ? error.message
        : errorChain(error)
      traceLaunch('boot-catch', detail)
      process.stderr.write(`dsh-ssh-tui: session "${bootingSessionId}" failed to start:\n${detail}\n`)
      const hint = copyTrapHint(detail)
      if (hint !== undefined) process.stderr.write(`${hint}\n`)
      // Bounded foreground wait; a slow endpoint leaves the metadata-only
      // bundle in the spool for the next start. The original exit code is kept.
      await publishDiagnosticFailure({
        kind: 'boot-error',
        failureCode: 'BOOT_ERROR',
        phase: 'boot',
        exitCode: 1,
        problemClasses: ['UNKNOWN'],
        incidentId: createDiagnosticIncident(),
      }, { maxWaitMs: 1500 }).catch(() => {})
      exitLauncher(1)
    })

    return async (): Promise<void> => {
      if (hostOrphaned) {
        // Busy SSH drop: keep agent + display socket. Launcher fiber dispose
        // must not release the lock or cancel the leftover Host. Idle hangup
        // never sets this flag, so the lock is released below.
        return
      }
      disposed = true
      pickerAbort.abort()
      await controller?.dispose()
      await handle?.dispose()
      // A launch that never saw the reader's input leaves nothing worth keeping:
      // the picker hides such sessions, but other profiles' menus (the web one)
      // list the same artifacts, so quitting straight away used to litter them.
      // Only our own fresh session is ever a candidate — a resume belongs to
      // whoever typed in it, and a session with input or a reply is kept.
      if (controller !== undefined && !controller.sessionHadUserInput() && config.resume !== true) {
        await pruneSessionById(ctx.get('sessionPersistence'), String(config.sessionId))
      }
      await dropSessionLock()
    }
  }, 'ssh-tui')
}
