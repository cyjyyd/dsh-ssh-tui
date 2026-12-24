/**
 * Dual-stack shims for the dsh 0.1.5-rc and 0.1.7-rc lines (including the
 * 0.1.5-alpha handle API that landed with the former).
 *
 * 0.1.5 resolves settings through `SettingsProvider.get`/`installSection` and
 * exposes session persistence as snapshot `list` plus per-session `open`
 * handles; live tokens arrive on the process-local `agent/assistant-stream`.
 * 0.1.7 replaced the settings service with schema-projected forms. Every shim
 * here picks the API that is actually present so one build runs on either
 * host line.
 */
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Context } from '@deepseek-ai/cordis'
import type { ContextFormed, TokenUsage } from '@deepseek-ai/dsh-llm'
import type { SessionId, SessionEvent } from '@deepseek-ai/dsh-session'
import type { SettingsNamespace } from '@deepseek-ai/dsh-settings'
import type z from '@deepseek-ai/schemastery'
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, isAbsolute, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

/**
 * The source kind this plugin declares for the messages it commits itself: the
 * plan-close nudge and the approval-denied steering notice.
 *
 * These used to ride the released catch-all wrapper —
 * `<kind: 'plugin', plugin: 'dsh-ssh-tui'>` — which 0.1.5 shipped as a member and
 * 0.1.7 deleted ("each producer declares its own `kind` in its own module; there
 * is no shared catch-all `plugin` kind"). Worse than missing on 0.1.7: its V4
 * native admission *refuses* the wrapper outright, so an append under that
 * spelling throws "format v4 message requires a producer-owned source kind" and
 * takes the whole turn down with it — which is what the plan nudge and the
 * approval-denied notice did to any turn they fired in on a V4 session.
 *
 * The producer-owned spelling is the one shape both supported lines admit: the
 * wrapper was only ever mandatory for `system/message` (`SystemMessage['source']`
 * is the `plugin` member on 0.1.5), while user-role messages have always carried
 * a producer's own kind — the 0.1.5 line's own `goal`, `webhook`, and
 * `agent-instructions` producers all commit `kind: '<their name>'`.
 */
export const TUI_SOURCE_KIND = 'dsh-ssh-tui'

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'dsh-ssh-tui': { kind: 'dsh-ssh-tui' } & ContextFormed
  }
}

/**
 * The kind the V3-to-V4 lane gives the same messages in a converted log.
 *
 * The conversion lifts a released plugin wrapper to the producer's kind when it
 * knows the plugin, and falls back to `plugin:<name>` when it does not — which is
 * this plugin's case, so a resumed V3 session carries the prefixed spelling.
 */
export const TUI_CONVERTED_SOURCE_KIND = `plugin:${TUI_SOURCE_KIND}`

/**
 * Whether a durable message source came from this plugin.
 *
 * Three spellings reach a reader: the producer-owned kind written now, the
 * `plugin:`-prefixed compatibility kind the V3-to-V4 conversion assigns, and the
 * original wrapper (`kind: 'plugin'` + `plugin: 'dsh-ssh-tui'`) that a log
 * committed before this change — or an unconverted V3 file read on the 0.1.5
 * line — still carries.
 *
 * @param kind - the source's `kind`, when it has one.
 * @param plugin - the source's legacy `plugin` field, when it carries the wrapper.
 * @returns whether this plugin produced the message.
 */
export function isTuiMessageSource(kind: unknown, plugin?: unknown): boolean {
  if (kind === TUI_SOURCE_KIND || kind === TUI_CONVERTED_SOURCE_KIND) return true
  return kind === 'plugin' && plugin === TUI_SOURCE_KIND
}

/**
 * Settings namespaces are branded strings at the type level on both supported
 * lines; this cast supplies the brand from a plain literal.
 */
export function settingsNamespace(value: string): SettingsNamespace {
  return value as SettingsNamespace
}

/**
 * Hooks a settings consumer hands to {@link installSettingsSection}.
 *
 * Spelled out locally instead of imported: 0.1.7 deleted the
 * `SettingsSectionHooks` export, and this shape is the whole contract the three
 * call sites use.
 */
export interface SettingsSectionHooks<T> {
  /**
   * Receive the active configuration source: the resolved settings value while
   * a section is attached. Called at attach and again after every change.
   * @param current - thunk returning the currently authoritative value.
   */
  setSource(current: () => T): void
  /**
   * Re-judge anything derived from the source — registration-level facts,
   * memoized resolutions — after an attach or a committed change.
   */
  onChange(): void
  /** Reject a resolved section this consumer could not act on. */
  validate?(value: T): void
}

/** One `describe()` row: a profile entry's id and its live form values. */
interface SettingsDescriptorLike {
  ns: SettingsNamespace
  value: unknown
  /** The user's own layer for this entry; absent when nothing was overridden. */
  user?: unknown
}

/**
 * The settings service as the lines we support expose it.
 *
 * 0.1.5 publishes `get` plus `installSection`, so a consumer reads a namespace
 * and registers its own section. 0.1.7 removed both: a form is projected out of
 * the loader entry's own `Config` schema (`describe()`), and a write addresses
 * that entry id. Feature detection, not a version check, picks the paths.
 */
interface SettingsServiceLike {
  get?: (ns: SettingsNamespace) => unknown
  describe?: (options?: { redactSecrets?: boolean }) => readonly SettingsDescriptorLike[]
  installSection?: (...args: unknown[]) => void
  /** The raw user document, published by 0.1.5 providers. */
  document?: unknown
  /** Context the service emits `settings/document-updated` on. */
  ctx?: Context
}

function settingsService(ctx: Context): SettingsServiceLike | undefined {
  return ctx.get('settings') as unknown as SettingsServiceLike | undefined
}

/** Which settings protocol the running host speaks. */
export type SettingsGeneration = 'legacy' | 'forms'

/** Generations already seen for a context, so an early caller cannot misread. */
const generationCache = new WeakMap<object, SettingsGeneration>()

/** Whether the 0.1.5 preset-roster package is installed beside this plugin. */
function presetRosterInstalled(): boolean {
  try {
    return typeof import.meta.resolve === 'function'
      && import.meta.resolve('@deepseek-ai/dsh-agent-presets') !== undefined
  } catch {
    // Not installed (0.1.7 dropped it) or resolution unavailable.
    return false
  }
}

/**
 * The host's settings generation, as feature detection rather than a version.
 *
 * `legacy` (0.1.5) resolves a namespace through `settings.get`; `forms` (0.1.7)
 * has no `get` and projects a form per loader entry. Callers that differ by
 * generation — which profile rows a terminal profile must mount, for one — read
 * it here instead of sniffing package versions.
 *
 * Before the service exists (a plugin applies before it is mounted) the same
 * split shows up as the roster package's absence, and the answer is memoized as
 * soon as the service is seen so a later call cannot disagree with an earlier
 * one.
 */
export function hostSettingsGeneration(ctx: Context): SettingsGeneration {
  const cached = generationCache.get(ctx)
  if (cached !== undefined) return cached
  const service = settingsService(ctx)
  if (service !== undefined) {
    const generation: SettingsGeneration = typeof service.get === 'function' ? 'legacy' : 'forms'
    generationCache.set(ctx, generation)
    return generation
  }
  return presetRosterInstalled() ? 'legacy' : 'forms'
}

/** `describe()` re-projects every entry's schema, so one frame shares a walk. */
const DESCRIPTORS_TTL_MS = 250
const descriptorCache = new WeakMap<object, { at: number; rows: readonly SettingsDescriptorLike[] }>()

function descriptorsOf(service: SettingsServiceLike & object): readonly SettingsDescriptorLike[] | undefined {
  if (typeof service.describe !== 'function') return undefined
  const now = Date.now()
  const cached = descriptorCache.get(service)
  if (cached !== undefined && now - cached.at < DESCRIPTORS_TTL_MS) return cached.rows
  const rows = service.describe()
  descriptorCache.set(service, { at: now, rows })
  return rows
}

/** Forget the memoized descriptors so the next read re-walks the forms. */
export function invalidateSettingsCache(ctx: Context): void {
  const service = settingsService(ctx)
  if (service !== undefined) descriptorCache.delete(service)
}

/**
 * Read one settings section.
 *
 * 0.1.5 resolves it through `get(ns)`. 0.1.7 has no `get`, so the value comes
 * from the entry's descriptor, which projects the live config — volatile fields
 * only, i.e. exactly the fields its form exposes — and returns `undefined` when
 * no entry carries that id.
 */
export function readSettingsSection(ctx: Context, ns: SettingsNamespace): unknown {
  const service = settingsService(ctx)
  if (service === undefined) return undefined
  if (typeof service.get === 'function') return service.get(ns)
  return descriptorsOf(service)?.find(row => row.ns === ns)?.value
}

/**
 * The user's own settings document, keyed by namespace, on either line.
 *
 * 0.1.5 publishes it as `settings.document`. 0.1.7 dropped the property — the
 * document is the profile patch now — but each descriptor still carries the
 * user layer it was built from, so the same view is reconstructible. Callers
 * that ask "did the user configure this?" must use this, not
 * {@link readSettingsSection}: a resolved read also carries the composition
 * base and schema defaults, which is exactly what such a caller must not
 * mistake for a user choice.
 */
export function settingsDocument(ctx: Context): Record<string, unknown> | undefined {
  const service = settingsService(ctx)
  if (service === undefined) return undefined
  const raw = service.document
  if (raw !== null && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>
  }
  const rows = descriptorsOf(service)
  if (rows === undefined) return undefined
  return Object.fromEntries(
    rows.filter(row => row.user !== undefined).map(row => [row.ns, row.user]),
  )
}

/**
 * Mark one schema field as form-writable on the 0.1.7 line.
 *
 * 0.1.7 projects only fields whose schema node carries the `volatile` meta, and
 * refuses a settings write to any other path. The 0.1.5 schemastery (3.18.2)
 * has no such builder, so the call is feature-detected rather than typed: on
 * that line the marker means nothing and the schema is returned untouched.
 */
export function liveField<T>(schema: z<T>): z<T> {
  const builder = schema as unknown as { volatile?: () => z<T> }
  return typeof builder.volatile === 'function' ? builder.volatile() : schema
}

/**
 * Register a settings section.
 *
 * 0.1.5 publishes the `settings` service with `installSection`, callable only
 * once that service is injected (plugins apply before it, so `ctx.inject` must
 * defer — same pattern the harness's own packages use).
 *
 * 0.1.7 removed it. The section is now the loader entry's own `Config`
 * schema — this plugin's is `ssh-tui`, and the two auxiliary namespaces are
 * carried by the `dsh-ssh-tui/settings-*` rows in `cordis.patch.yml` — so the
 * only thing left for a consumer to wire is the live read (`setSource`) and the
 * change notification (`onChange`).
 */
export function installSettingsSection<T>(
  ctx: Context,
  ns: SettingsNamespace,
  schema: z<T>,
  entry: T,
  hooks: SettingsSectionHooks<T>,
): void {
  const host = ctx as {
    inject?: (services: readonly string[], callback: (injected: unknown) => void) => void
  }
  if (typeof host.inject !== 'function') {
    throw new Error('dsh-settings: ctx.inject is unavailable')
  }
  host.inject(['settings'], (injected) => {
    const holder = injected as { settings?: unknown }
    const service = (holder.settings ?? injected) as unknown as SettingsServiceLike
    if (typeof service.installSection === 'function') {
      service.installSection(ctx, ns, schema, entry, hooks)
      return
    }
    if (typeof service.describe !== 'function') {
      throw new Error('dsh-settings: settings service has no installSection')
    }
    hooks.setSource(() => readSettingsSection(ctx, ns) as T)
    // 0.1.7 emits `settings/document-updated` on the service's own context,
    // which is where a consumer outside the root fiber has to listen. A host
    // that does not expose it still gets the attach read below.
    const owner = service.ctx as unknown as {
      on?: (name: string, listener: (changed: unknown) => void) => (() => void) | undefined
    } | undefined
    if (typeof owner?.on === 'function') {
      const off = owner.on('settings/document-updated', (changed) => {
        if (changed !== ns) return
        invalidateSettingsCache(ctx)
        hooks.onChange()
      })
      if (typeof off === 'function') ctx.effect(() => off)
    }
    hooks.onChange()
  })
}

/**
 * Whether a tool result reports failure.
 *
 * 0.1.5 carries `isError` on the `tool-result` content block; 0.1.7 removed
 * that block from `ContentBlockMap` and moved the flag onto the message
 * itself. Both are read, so one build understands either host.
 */
export function toolResultFailed(message: unknown): boolean {
  if (message === null || typeof message !== 'object') return false
  if ((message as { isError?: unknown }).isError === true) return true
  const first = (message as { content?: readonly unknown[] }).content?.[0]
  return first !== null && typeof first === 'object'
    && (first as { isError?: unknown }).isError === true
}

/**
 * Read the full durable event log. Both supported lines read it on demand
 * through `snapshotEvents()`.
 */
export function sessionEvents(session: object): readonly SessionEvent[] {
  const host = session as {
    snapshotEvents?: (fromSeq?: number, toSeqExclusive?: number) => readonly SessionEvent[]
  }
  return typeof host.snapshotEvents === 'function' ? host.snapshotEvents() : []
}

/** Minimal structural view of the Host title service; no title-package peer is required. */
export interface SessionTitleSnapshotLike {
  readonly title: string
  readonly eventSeq?: number
  readonly source?: { readonly kind?: string }
}

/** The one Host-owned title-domain operation G1 uses. */
export interface SessionTitleServiceLike {
  rename(session: object, title: string): SessionTitleSnapshotLike
}

/**
 * Feature-detect the Host title service without importing its package.
 * A missing/raising service is unavailable, never a reason to write storage.
 */
export function sessionTitleService(ctx: object): SessionTitleServiceLike | undefined {
  try {
    const get = (ctx as { get?: (name: string) => unknown }).get
    if (typeof get !== 'function') return undefined
    const service = get.call(ctx, 'sessionTitle')
    if (service === null || typeof service !== 'object') return undefined
    const rename = (service as { rename?: unknown }).rename
    if (typeof rename !== 'function') return undefined
    return service as SessionTitleServiceLike
  } catch {
    return undefined
  }
}

/**
 * Walk the durable log without copying it. Prefer `eventAt` so resume does
 * not materialize a second array of every chunk.
 */
export function forEachSessionEvent(
  session: object,
  visit: (event: SessionEvent) => void,
): void {
  const host = session as {
    seq?: number
    eventAt?: (seq: number) => SessionEvent | undefined
    snapshotEvents?: (fromSeq?: number, toSeqExclusive?: number) => readonly SessionEvent[]
  }
  if (typeof host.eventAt === 'function' && typeof host.seq === 'number') {
    const length = host.seq
    for (let seq = 0; seq < length; seq += 1) {
      const event = host.eventAt(seq)
      if (event !== undefined) visit(event)
    }
    return
  }
  for (const event of sessionEvents(host)) visit(event)
}

/** Events folded between event-loop turns while a long log is replayed. */
export const REPLAY_YIELD_EVERY = 200

function yieldToEventLoop(): Promise<void> {
  return new Promise(resolve => { setImmediate(resolve) })
}

/**
 * {@link forEachSessionEvent} for the resume replay. A synchronous walk of a
 * large log blocks the loop for its whole duration, which freezes the TUI on
 * the pre-replay frame: the relay's RTT frame and the render timer cannot run,
 * so the footer keeps painting `SSH ○○○○` and the transcript never fills in
 * until the walk ends. Yielding every few hundred events keeps both flowing.
 *
 * @param halt - stop early when the TUI was disposed mid-replay.
 */
export async function forEachSessionEventAsync(
  session: object,
  visit: (event: SessionEvent) => void,
  yieldEvery = REPLAY_YIELD_EVERY,
  halt: () => boolean = () => false,
): Promise<void> {
  const host = session as {
    seq?: number
    eventAt?: (seq: number) => SessionEvent | undefined
    snapshotEvents?: (fromSeq?: number, toSeqExclusive?: number) => readonly SessionEvent[]
  }
  if (typeof host.eventAt === 'function' && typeof host.seq === 'number') {
    const length = host.seq
    for (let seq = 0; seq < length; seq += 1) {
      if (halt()) return
      const event = host.eventAt(seq)
      if (event !== undefined) visit(event)
      if ((seq + 1) % yieldEvery === 0) await yieldToEventLoop()
    }
    return
  }
  let seen = 0
  for (const event of sessionEvents(host)) {
    if (halt()) return
    visit(event)
    seen += 1
    if (seen % yieldEvery === 0) await yieldToEventLoop()
  }
}

/** Header fields the picker and resume path actually read. */
export interface SessionHeaderLike {
  id: string
  createdAt: number
  cwd?: string
  origin?: string
  delegationDepth?: number
}

/** Logical log plus the header it belongs to. */
export interface SessionInspectionLike {
  events: readonly unknown[]
  header?: SessionHeaderLike
  /**
   * Backend state for the slice. `detached` means the backend never
   * materialized a physical artifact (the writer is in this process and has
   * not flushed yet), so `events: []` says nothing about whether the session
   * is blank. Callers must not delete artifacts on a `detached` read.
   */
  eventState?: string
}

/** The `header` of one `list()` snapshot, when it carries a plausible one. */
function asHeader(value: unknown): SessionHeaderLike | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  const header = (value as { header?: unknown }).header
  if (header === null || typeof header !== 'object' || Array.isArray(header)) return undefined
  const record = header as Record<string, unknown>
  if (typeof record.id !== 'string' || typeof record.createdAt !== 'number') return undefined
  return record as unknown as SessionHeaderLike
}

/**
 * Both supported lines return `{ header, revision, … }` snapshots from
 * `list()`; normalize to the header so the picker does not care which host
 * it is talking to.
 */
export async function listPersistenceHeaders(persistence: object): Promise<SessionHeaderLike[]> {
  const host = persistence as { list?: (arg?: unknown) => Promise<unknown> }
  if (typeof host.list !== 'function') return []
  const listed = await host.list()
  if (!Array.isArray(listed)) return []
  const headers: SessionHeaderLike[] = []
  for (const item of listed) {
    const header = asHeader(item)
    if (header !== undefined) headers.push(header)
  }
  return headers
}

/**
 * Read one session through `open(id, 'read')` + `handle.read()`, the access
 * both supported lines expose. Close the handle so a listing pass does not pin
 * write ownership.
 */
export async function inspectPersistenceSession(
  persistence: object,
  id: unknown,
): Promise<SessionInspectionLike> {
  const host = persistence as {
    open?: (id: unknown, access: string, options?: unknown) => Promise<unknown>
  }
  if (typeof host.open !== 'function') {
    throw new Error('dsh-session-persistence: open is not available')
  }
  const handle = await host.open(id, 'read') as {
    header?: SessionHeaderLike
    read?: (offset?: number, length?: number) => Promise<{ events?: readonly unknown[]; eventState?: string }>
    close?: () => Promise<void>
  }
  try {
    if (typeof handle.read !== 'function') {
      // Reporting an absent log as an empty one used to look like a blank
      // session, and the picker deleted the session's artifacts on that
      // verdict. An unreadable log stays visible instead.
      throw new Error('dsh-session-persistence: read handle exposes no read(); refusing to report an empty log')
    }
    const slice = await handle.read()
    if (slice === null || typeof slice !== 'object' || !Array.isArray(slice.events)) {
      throw new Error('dsh-session-persistence: read handle returned no readable event log')
    }
    return {
      events: slice.events,
      header: handle.header,
      ...(typeof slice.eventState === 'string' ? { eventState: slice.eventState } : {}),
    }
  } finally {
    if (typeof handle.close === 'function') {
      try {
        await handle.close()
      } catch {
        // Listing must not fail because a read handle's teardown raced.
      }
    }
  }
}

/**
 * A session's artifact path from its header. Both supported lines still
 * implement `locate()` on the JSONL backend, but their typings keep it
 * private, so the call stays feature-detected.
 */
export function persistenceLocate(
  persistence: object,
  meta: object,
): { path?: string } | undefined {
  const locate = (persistence as {
    locate?: (header: object) => { path?: string } | undefined
  }).locate
  if (typeof locate !== 'function') return undefined
  return locate(meta)
}

/** Whether a command's input admits the composer's attachments. */
export function commandAcceptsAttachments(input: unknown): boolean {
  if (input === null || typeof input !== 'object') return false
  return (input as { attachments?: unknown }).attachments === true
}

/** One chunk from a live `agent/assistant-stream` frame. */
export interface StreamChunkLike {
  type: string
  text?: string
  /** `tool-call-delta` argument fragment. */
  argumentsDelta?: string
  /** `tool-call-delta` tool name, present on the first fragment. */
  name?: string
  usage?: { inputTokens?: number; outputTokens?: number }
}

/**
 * Whether one chunk carries the model's first output token, matching the host's
 * own `isTokenDelta`: a non-empty text/reasoning fragment, or a tool-call
 * fragment (name-bearing deltas included). Thinking-first models therefore
 * start the latency clock on their first reasoning token, not on the first
 * visible answer token.
 */
export function isTokenDeltaChunk(chunk: unknown): boolean {
  if (chunk === null || typeof chunk !== 'object') return false
  const record = chunk as { type?: unknown; text?: unknown; argumentsDelta?: unknown; name?: unknown }
  if (record.type === 'text-delta' || record.type === 'reasoning-delta') {
    return typeof record.text === 'string' && record.text !== ''
  }
  if (record.type === 'tool-call-delta') {
    return (typeof record.argumentsDelta === 'string' && record.argumentsDelta !== '') || record.name !== undefined
  }
  return false
}

/**
 * Turn/step of a live `agent/assistant-stream` `start` frame. The chunk frames
 * this opens carry no turn/step at all, so callers must remember them or every
 * live chunk is attributed to step 0 (which silently disabled TTFT, decode
 * speed, and usage de-duplication).
 */
export function streamFrameOwner(frame: unknown): { attemptId: unknown; turn: number; step: number } | undefined {
  if (frame === null || typeof frame !== 'object') return undefined
  const record = frame as { type?: unknown; attemptId?: unknown; turn?: unknown; step?: unknown }
  if (record.type !== 'start') return undefined
  return {
    attemptId: record.attemptId,
    turn: typeof record.turn === 'number' ? record.turn : 0,
    step: typeof record.step === 'number' ? record.step : 0,
  }
}

/** Attempt id of a live chunk/end frame, used to match it to its `start`. */
export function streamFrameAttemptId(frame: unknown): unknown {
  if (frame === null || typeof frame !== 'object') return undefined
  const record = frame as { type?: unknown; attemptId?: unknown }
  if (record.type !== 'chunk' && record.type !== 'end') return undefined
  return record.attemptId
}

/**
 * First token time inside a durable compact assistant stream
 * (`assistant/message.stream`). Mirrors the host's
 * `assistantStreamFirstTokenTime`: packed delta runs place member `i` at
 * `time0 + dt[0..i-1]`, raw chunk records carry their own time.
 */
export function streamFirstTokenTime(stream: unknown): number | undefined {
  if (!Array.isArray(stream)) return undefined
  for (const entry of stream) {
    if (entry === null || typeof entry !== 'object') continue
    const record = entry as {
      type?: unknown
      time?: unknown
      chunk?: unknown
      time0?: unknown
      dt?: unknown
      texts?: unknown
      args?: unknown
      name?: unknown
    }
    if (record.type === 'chunk') {
      if (typeof record.time === 'number' && Number.isFinite(record.time) && isTokenDeltaChunk(record.chunk)) {
        return record.time
      }
      continue
    }
    if (record.type !== 'text-chunks' && record.type !== 'reasoning-chunks' && record.type !== 'tool-call-chunks') continue
    if (typeof record.time0 !== 'number' || !Number.isFinite(record.time0)) continue
    // A name-bearing tool-call run starts at its first member.
    if (record.type === 'tool-call-chunks' && record.name !== undefined) return record.time0
    const fragments = record.type === 'tool-call-chunks' ? record.args : record.texts
    if (!Array.isArray(fragments)) continue
    const dt = Array.isArray(record.dt) ? record.dt : []
    let time = record.time0
    for (let index = 0; index < fragments.length; index++) {
      if (index > 0 && typeof dt[index - 1] === 'number' && Number.isFinite(dt[index - 1])) {
        time += dt[index - 1] as number
      }
      if (fragments[index] !== '') return Number.isFinite(time) ? time : undefined
    }
  }
  return undefined
}

/**
 * The final usage sample inside a durable packed assistant stream
 * (`assistant/attempt.stream` or `assistant/message.stream`).
 *
 * rc.4 emits a usage chunk immediately before a `CONTENT_REFUSED` error, and
 * the agent loop persists that chunk in `assistant/attempt` because a failed
 * attempt never gets an `assistant/message` settlement. A replay that ignores
 * the attempt therefore loses tokens the provider already billed, while the
 * live path recorded them. Only samples whose required counters and present
 * optional counters are nonnegative safe integers are accepted; a malformed
 * sample is skipped whole rather than being sanitized or zero-filled, so the
 * last valid sample still wins and matches `recordUsage`'s replacement rule.
 *
 * @param stream - a durable `stream` array from the Session log.
 * @returns the last valid usage sample, or undefined when the stream carries none.
 */
export function streamUsage(stream: unknown): TokenUsage | undefined {
  if (!Array.isArray(stream)) return undefined
  let found: TokenUsage | undefined
  for (const entry of stream) {
    if (entry === null || typeof entry !== 'object') continue
    const record = entry as { type?: unknown; chunk?: unknown }
    if (record.type !== 'chunk') continue
    const chunk = record.chunk as { type?: unknown; usage?: unknown } | undefined
    if (chunk === null || typeof chunk !== 'object' || chunk.type !== 'usage') continue
    const usage = chunk.usage as Partial<TokenUsage> | undefined
    if (usage === null || typeof usage !== 'object') continue
    const input = usage.inputTokens
    const output = usage.outputTokens
    if (!isTokenCount(input) || !isTokenCount(output)) continue
    const total = usage.totalTokens
    const cacheRead = usage.cacheReadTokens
    const cacheWrite = usage.cacheWriteTokens
    const reasoning = usage.reasoningTokens
    if (total !== undefined && !isTokenCount(total)) continue
    if (cacheRead !== undefined && !isTokenCount(cacheRead)) continue
    if (cacheWrite !== undefined && !isTokenCount(cacheWrite)) continue
    if (reasoning !== undefined && !isTokenCount(reasoning)) continue
    found = {
      inputTokens: input,
      outputTokens: output,
      ...(total === undefined ? {} : { totalTokens: total }),
      ...(cacheRead === undefined ? {} : { cacheReadTokens: cacheRead }),
      ...(cacheWrite === undefined ? {} : { cacheWriteTokens: cacheWrite }),
      ...(reasoning === undefined ? {} : { reasoningTokens: reasoning }),
    }
  }
  return found
}

/** A token counter is a nonnegative safe integer; anything else is malformed. */
function isTokenCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

/**
 * A live `agent/assistant-stream` chunk frame's inner chunk plus its framing.
 *
 * `fallback` supplies the turn/step, which chunk frames do not carry (see
 * {@link streamFrameOwner}).
 */
export function streamChunkOf(frame: unknown, fallback?: { turn: number; step: number }): {
  chunk: StreamChunkLike
  turn: number
  step: number
  time: number
  /**
   * False when neither the frame nor a fallback carried a real turn/step.
   * Usage folded under such a chunk would be filed under a bogus key (0:0)
   * that `step/end` never clears, inflating the session totals forever.
   */
  stepKnown: boolean
} | undefined {
  if (frame === null || typeof frame !== 'object') return undefined
  const record = frame as {
    type?: unknown
    time?: unknown
    chunk?: StreamChunkLike
    turn?: unknown
    step?: unknown
  }
  if (record.type !== 'chunk') return undefined
  const chunk = record.chunk
  if (chunk === undefined || typeof chunk.type !== 'string') return undefined
  const turn = record.turn
  const step = record.step
  const time = record.time
  const explicit = typeof turn === 'number' && typeof step === 'number'
  return {
    chunk,
    turn: explicit ? turn as number : fallback?.turn ?? 0,
    step: explicit ? step as number : fallback?.step ?? 0,
    time: typeof time === 'number' && Number.isFinite(time) ? time : 0,
    stepKnown: explicit || fallback !== undefined,
  }
}

/**
 * Subscribe to a host event whose scoped payload type does not match this
 * build's `Events` map. Both supported lines emit `agent/assistant-stream`,
 * and Cordis accepts the plain event name at runtime.
 */
export function listenHostEvent(
  ctx: { on: (event: never, handler: never) => unknown },
  event: string,
  handler: (...args: unknown[]) => unknown,
): () => void {
  return (ctx.on as (name: string, listener: (...args: unknown[]) => unknown) => () => void)(event, handler)
}

/**
 * Wind down the selected direct children of one parent, under both names the
 * subagent service has shipped.
 *
 * 0.2.1-rc.2 renamed `drainContinuableChildren(parent, childIds)` to
 * `drainChildren(parent, childIds)` — same contract (release the selected
 * resident direct children of one exact live parent, leaving its other children
 * admitted). Both 0.2.0 rcs and 0.2.1-rc.2 are declared, so the call site asks
 * for whichever spelling the host has instead of pinning one and failing to
 * compile on the other. A composition without the service at all resolves: the
 * caller has already handled "no service", and this keeps the helper total.
 *
 * @param subagents - the host's subagent service.
 * @param parent - the exact live parent whose children are being released.
 * @param childIds - durable direct-child ids to release when resident.
 * @returns once every selected activation released its execution handle.
 */
export function drainChildSubagents(
  subagents: Context['subagents'],
  parent: Agent,
  childIds: readonly SessionId[],
): Promise<void> {
  const runtime = subagents as unknown as {
    drainChildren?: (parent: Agent, childIds: readonly SessionId[]) => Promise<void>
    drainContinuableChildren?: (parent: Agent, childIds: readonly SessionId[]) => Promise<void>
  }
  const drain = runtime.drainChildren ?? runtime.drainContinuableChildren
  return drain === undefined ? Promise.resolve() : drain.call(subagents, parent, childIds)
}

/**
 * The 0.2.2 Agent-owned model selector, described structurally.
 *
 * 0.2.1-rc.2 exposes a mutable `ModelSelectionRef`; 0.2.2 removed the second
 * `installModelSelection` argument and made `Agent.model` the authority. The
 * Relay must run against both without importing either type package as a new
 * peer.
 */
export interface ModelSelectionLike {
  readonly provider: string
  readonly model: string
  readonly reasoningEffort?: string
}

export interface AgentModelLike {
  current?: () => ModelSelectionLike | null | undefined
  select?: (selection: ModelSelectionLike) => void
}

/** The 0.2.1 mutable selection ref; 0.2.2 removed the type and the argument. */
export interface ModelSelectionRefLike {
  current: ModelSelectionLike | undefined
  assembled: ModelSelectionLike | undefined
}

/** Return the host model selector when this Agent has one. */
export function agentModelOf(agent: object | undefined): AgentModelLike | undefined {
  if (agent === null || typeof agent !== 'object') return undefined
  const model = (agent as { model?: unknown }).model
  if (model === null || typeof model !== 'object') return undefined
  return model as AgentModelLike
}

/** Read the Host's durable/current selection, if the 0.2.2 API is present. */
export function currentAgentSelection(agent: object | undefined): ModelSelectionLike | undefined {
  const model = agentModelOf(agent)
  if (model === undefined || typeof model.current !== 'function') return undefined
  try {
    const current = model.current()
    if (current === null || typeof current !== 'object'
      || typeof current.provider !== 'string' || current.provider === ''
      || typeof current.model !== 'string' || current.model === '') return undefined
    return {
      provider: current.provider,
      model: current.model,
      ...(typeof current.reasoningEffort === 'string' && current.reasoningEffort !== ''
        ? { reasoningEffort: current.reasoningEffort }
        : {}),
    }
  } catch {
    return undefined
  }
}

/**
 * Write one selection through the 0.2.2 Host API. Returns false on the legacy
 * line or when the Host rejects the selection; callers keep the UI cache as
 * the fallback rather than claiming a route the Host did not accept.
 */
export function selectAgentModel(agent: object | undefined, selection: ModelSelectionLike): boolean {
  const model = agentModelOf(agent)
  if (model === undefined || typeof model.select !== 'function') return false
  try {
    model.select(selection)
    return true
  } catch {
    return false
  }
}

/**
 * Install the model-switch notice listener on either host line.
 *
 * 0.2.1-rc.2's function has two parameters (ctx, selectionRef); 0.2.2's has one
 * (ctx) and reads the Agent's durable selection instead. Function arity is the
 * public distinction the two tagged packages expose. Any other shape is unknown
 * and must fail closed: calling it with a guessed argument list could install a
 * listener that silently ignores the Relay's selection on a future Host line.
 */
export function installModelSelectionCompat(
  install: (...args: unknown[]) => unknown,
  ctx: object,
  selectionRef: object,
): void {
  if (typeof install !== 'function') {
    throw new Error('dsh-ssh-tui: installModelSelection is not a function')
  }
  if (install.length === 2) {
    install(ctx, selectionRef)
    return
  }
  if (install.length === 1) {
    install(ctx)
    return
  }
  throw new Error(`dsh-ssh-tui: unsupported installModelSelection arity ${install.length}`)
}


function readPackageRecord(file: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'))
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : undefined
  } catch {
    return undefined
  }
}

function resolvedPackageVersion(anchorUrl: string, id: string): string | undefined {
  try {
    const requireFrom = createRequire(anchorUrl)
    const packageFile = requireFrom.resolve(`${id}/package.json`)
    const parsed = readPackageRecord(packageFile)
    if (parsed?.['name'] !== id) return undefined
    const version = parsed['version']
    return typeof version === 'string' && version !== '' ? version : undefined
  } catch {
    return undefined
  }
}

/** The plugin tree first, preserving the checkout/dev lookup exactly. */
function pluginTreeDshVersion(anchorUrl: string): string | undefined {
  for (const id of ['@deepseek-ai/dsh-agent', '@deepseek-ai/dsh']) {
    const version = resolvedPackageVersion(anchorUrl, id)
    if (version !== undefined) return version
  }
  return undefined
}

function canonicalPath(file: string): string {
  try {
    return realpathSync(file)
  } catch {
    return resolve(file)
  }
}

function declaredBinEntries(bin: unknown): string[] {
  if (typeof bin === 'string') return [bin]
  if (typeof bin !== 'object' || bin === null || Array.isArray(bin)) return []
  return Object.values(bin).filter((value): value is string => typeof value === 'string')
}

/**
 * Resolve a version only when `argv[1]` is the actual CLI entry of the
 * running `@deepseek-ai/dsh` package. An arbitrary script that merely sits
 * near a package declaration is not an authority for the Host version.
 * Paths are turned into file URLs with `pathToFileURL` so spaces, non-ASCII
 * names, and Windows drive paths resolve through Node's own URL handling.
 */
function trustedCliDshVersion(hostArgv1: unknown): string | undefined {
  if (typeof hostArgv1 !== 'string' || hostArgv1.trim() === '') return undefined
  let entry: string
  let packageFile: string
  try {
    entry = resolve(hostArgv1)
    if (!existsSync(entry) || !statSync(entry).isFile()) return undefined
    packageFile = createRequire(pathToFileURL(entry).href).resolve('@deepseek-ai/dsh/package.json')
  } catch {
    return undefined
  }
  const parsed = readPackageRecord(packageFile)
  if (parsed?.['name'] !== '@deepseek-ai/dsh') return undefined
  const version = parsed['version']
  if (typeof version !== 'string' || version === '') return undefined
  const packageRoot = dirname(packageFile)
  const canonicalRoot = canonicalPath(packageRoot)
  const canonicalEntry = canonicalPath(entry)
  const rel = relative(canonicalRoot, canonicalEntry)
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) return undefined
  const matchesBin = declaredBinEntries(parsed['bin']).some((bin) => {
    const target = resolve(packageRoot, bin)
    return canonicalPath(target) === canonicalEntry
  })
  return matchesBin ? version : undefined
}

/**
 * Resolve the running Host's exact version.
 *
 * Supported layouts:
 * - checkout/dev: the plugin's own tree carries the dsh family; `argv[1]` is a
 *   test runner or another non-CLI script and is ignored, preserving the
 *   existing lookup.
 * - packed profile: the plugin lives in the profile's `node_modules` and has
 *   no dsh family; the running Host's declared CLI entry
 *   (`.../@deepseek-ai/dsh/lib/bin.js`) supplies the exact version.
 * - both roots present: they must agree. Two different versions mean an
 *   unsupported mixed-family install, so resolution fails closed to `unknown`
 *   instead of activating a version-specific presentation on a guess.
 * - untrusted/missing/corrupt sources: ignored; nothing trustworthy yields
 *   `unknown`.
 *
 * Never modify Host boot sequencing or treat a random `argv[1]` neighbour as
 * a Host declaration: only a file that is the declared CLI bin inside the
 * resolved `@deepseek-ai/dsh` package can prove the running instance.
 */
export function resolveHostDshVersion(
  anchorUrl: string = import.meta.url,
  hostArgv1: string | undefined = process.argv[1],
): string {
  const pluginVersion = pluginTreeDshVersion(anchorUrl)
  const cliVersion = trustedCliDshVersion(hostArgv1)
  if (pluginVersion !== undefined && cliVersion !== undefined) {
    return pluginVersion === cliVersion ? pluginVersion : 'unknown'
  }
  return cliVersion ?? pluginVersion ?? 'unknown'
}
