/**
 * Host-first cross-session search adapter for `/search`.
 *
 * `/find` stays a local visible-transcript search. This module only talks to
 * `ctx.sessionSearch` when that official service is mounted. Workspace identity
 * comes from `workspaceRegistry.resolveBySession`, not from cwd. Missing
 * registry, unknown membership, or unverified roots fail closed. It never
 * opens sessionQuery, never scans JSONL/SQLite, and never falls back to a
 * global index.
 */

import { realpathSync } from 'node:fs'
import {
  canonicalStorageIdentity,
  heldWorkspaceLock,
  probeWorkspaceLock,
  resolveWorkspaceStorageRoot,
  workspaceLockHeldByThisProcess,
} from './workspace-lock.js'

export const SESSION_SEARCH_FIELDS = ['title', 'prompt', 'response'] as const
export type SessionSearchField = typeof SESSION_SEARCH_FIELDS[number]

export interface SessionSearchHighlightSpan {
  readonly start: number
  readonly end: number
}

export interface SessionSearchHit {
  readonly sessionId: string
  readonly title?: string
  readonly cwd?: string
  readonly createdAt: number
  readonly parentSession?: string
  readonly field: SessionSearchField
  readonly seq: number | null
  readonly time: number
  readonly snippet: string
  readonly highlights: readonly SessionSearchHighlightSpan[]
  readonly workspaceId: string
}

export interface SessionSearchCapabilities {
  readonly enabled: boolean
  readonly indexedFields: readonly string[]
  readonly maxLimit: number
}

export interface SessionSearchDone {
  readonly hasMore: boolean
  readonly complete: boolean
  readonly progress?: {
    readonly state: 'indexing' | 'settled' | 'failed'
  }
}

export interface SessionSearchOutcome {
  readonly status: 'ok' | 'unavailable' | 'disabled' | 'invalid' | 'cancelled' | 'failed'
  readonly hits: readonly SessionSearchHit[]
  readonly hasMore: boolean
  readonly complete: boolean
  readonly progress?: SessionSearchDone['progress']
  readonly message?: string
  readonly workspaceId?: string
}

interface SessionSearchServiceLike {
  capabilities?: () => SessionSearchCapabilities
  stream?: (query: unknown, options?: { signal?: AbortSignal }) => AsyncIterable<unknown>
}

interface WorkspaceLike {
  readonly id?: unknown
  readonly sessionIds?: unknown
  readonly defaultEnvironmentId?: unknown
}

interface WorkspaceRegistryLike {
  resolveBySession?: (sessionId: string) => WorkspaceLike | undefined
  archivedSessionIds?: unknown
  environments?: {
    get?: (id: unknown) => { resources?: unknown } | undefined
  }
}

const DEFAULT_LIMIT = 20
const MAX_TEXT = 240
const INDEXING_RETRIES = 3

export function sessionSearchOf(ctx: { get?(name: string): unknown } | undefined): SessionSearchServiceLike | undefined {
  const get = ctx?.get
  if (typeof get !== 'function') return undefined
  const service = get.call(ctx, 'sessionSearch')
  if (service === undefined || service === null || typeof service !== 'object') return undefined
  return service as SessionSearchServiceLike
}

export function workspaceRegistryOf(ctx: { get?(name: string): unknown } | undefined): WorkspaceRegistryLike | undefined {
  const get = ctx?.get
  if (typeof get !== 'function') return undefined
  const registry = get.call(ctx, 'workspaceRegistry')
  if (registry === undefined || registry === null || typeof registry !== 'object') return undefined
  return registry as WorkspaceRegistryLike
}

export function canonicalWorkspacePath(cwd: string | undefined): string | undefined {
  if (typeof cwd !== 'string') return undefined
  const trimmed = cwd.trim()
  if (trimmed === '') return undefined
  try {
    return realpathSync(trimmed)
  } catch {
    return undefined
  }
}

export function sanitizeSearchText(value: string, limit = MAX_TEXT): string {
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/gu, ' ').replace(/\s+/gu, ' ').trim()
  if (cleaned.length <= limit) return cleaned
  return cleaned.slice(0, limit)
}

function archivedIds(registry: WorkspaceRegistryLike): Set<string> {
  const raw = registry.archivedSessionIds
  if (!Array.isArray(raw)) return new Set()
  return new Set(raw.filter((id): id is string => typeof id === 'string' && id.trim() !== ''))
}

function memberIds(workspace: WorkspaceLike): string[] {
  if (!Array.isArray(workspace.sessionIds)) return []
  return workspace.sessionIds.filter((id): id is string => typeof id === 'string' && id.trim() !== '')
}

function verifiedRoots(registry: WorkspaceRegistryLike, workspace: WorkspaceLike): string[] | undefined {
  const environmentId = workspace.defaultEnvironmentId
  const get = registry.environments?.get
  if (environmentId === undefined || typeof get !== 'function') return undefined
  const environment = get.call(registry.environments, environmentId)
  if (environment === undefined || !Array.isArray(environment.resources) || environment.resources.length === 0) {
    return undefined
  }
  const roots: string[] = []
  for (const resource of environment.resources) {
    if (resource === null || typeof resource !== 'object') return undefined
    const path = (resource as { path?: unknown }).path
    const canonical = typeof path === 'string' ? canonicalWorkspacePath(path) : undefined
    if (canonical === undefined) return undefined
    if (!roots.includes(canonical)) roots.push(canonical)
  }
  return roots.length === 0 ? undefined : roots
}

export interface ResolvedSearchScope {
  readonly workspaceId: string
  readonly includeSessionIds: readonly string[]
  readonly paths: readonly string[]
}

export function resolveWorkspaceSearchScope(
  ctx: { get?(name: string): unknown } | undefined,
  sessionId: string | undefined,
): { ok: true; scope: ResolvedSearchScope } | { ok: false; message: string } {
  if (typeof sessionId !== 'string' || sessionId.trim() === '') {
    return { ok: false, message: 'session' }
  }
  const registry = workspaceRegistryOf(ctx)
  if (registry === undefined || typeof registry.resolveBySession !== 'function') {
    return { ok: false, message: 'workspace' }
  }
  let workspace: WorkspaceLike | undefined
  try {
    workspace = registry.resolveBySession(sessionId)
  } catch {
    return { ok: false, message: 'workspace' }
  }
  if (workspace === undefined || typeof workspace.id !== 'string' || workspace.id.trim() === '') {
    return { ok: false, message: 'workspace' }
  }
  const archived = archivedIds(registry)
  if (archived.has(sessionId)) return { ok: false, message: 'archived' }
  const include: string[] = []
  for (const id of memberIds(workspace)) {
    if (archived.has(id)) continue
    let owner: WorkspaceLike | undefined
    try {
      owner = registry.resolveBySession(id)
    } catch {
      continue
    }
    if (owner === undefined || owner.id !== workspace.id) continue
    include.push(id)
  }
  if (include.length === 0) return { ok: false, message: 'members' }
  const paths = verifiedRoots(registry, workspace)
  if (paths === undefined) return { ok: false, message: 'roots' }
  return {
    ok: true,
    scope: { workspaceId: workspace.id, includeSessionIds: include, paths },
  }
}

export function authorizeSearchHit(
  hit: { sessionId?: unknown; parentSession?: unknown },
  scope: ResolvedSearchScope,
  registry: WorkspaceRegistryLike,
): boolean {
  if (typeof hit.sessionId !== 'string' || hit.sessionId.trim() === '') return false
  if (!scope.includeSessionIds.includes(hit.sessionId)) return false
  if (typeof hit.parentSession === 'string' && hit.parentSession.trim() !== '') return false
  if (archivedIds(registry).has(hit.sessionId)) return false
  if (typeof registry.resolveBySession !== 'function') return false
  try {
    const owner = registry.resolveBySession(hit.sessionId)
    return owner !== undefined && owner.id === scope.workspaceId
  } catch {
    return false
  }
}

function validHighlights(snippet: string, raw: unknown): SessionSearchHighlightSpan[] {
  if (!Array.isArray(raw)) return []
  const spans: SessionSearchHighlightSpan[] = []
  for (const span of raw) {
    if (span === null || typeof span !== 'object') continue
    const start = (span as { start?: unknown }).start
    const end = (span as { end?: unknown }).end
    if (typeof start !== 'number' || typeof end !== 'number') continue
    if (!Number.isInteger(start) || !Number.isInteger(end)) continue
    if (start < 0 || end > snippet.length || start >= end) continue
    spans.push({ start, end })
  }
  return spans
}

function asHit(raw: unknown, workspaceId: string): SessionSearchHit | undefined {
  if (raw === null || typeof raw !== 'object') return undefined
  const item = raw as {
    sessionId?: unknown
    title?: unknown
    cwd?: unknown
    createdAt?: unknown
    parentSession?: unknown
    match?: unknown
  }
  if (typeof item.sessionId !== 'string' || item.sessionId.trim() === '') return undefined
  if (item.match === null || typeof item.match !== 'object') return undefined
  const match = item.match as { field?: unknown; seq?: unknown; time?: unknown; snippet?: unknown; highlights?: unknown }
  if (typeof match.field !== 'string' || !SESSION_SEARCH_FIELDS.includes(match.field as SessionSearchField)) {
    return undefined
  }
  const snippet = typeof match.snippet === 'string' ? sanitizeSearchText(match.snippet) : ''
  const seq = match.seq === null || match.seq === undefined
    ? null
    : typeof match.seq === 'number' && Number.isInteger(match.seq) && match.seq >= 0
      ? match.seq
      : undefined
  if (seq === undefined) return undefined
  return {
    sessionId: item.sessionId,
    ...(typeof item.title === 'string' ? { title: sanitizeSearchText(item.title) } : {}),
    ...(typeof item.cwd === 'string' ? { cwd: item.cwd } : {}),
    createdAt: typeof item.createdAt === 'number' ? item.createdAt : 0,
    ...(typeof item.parentSession === 'string' ? { parentSession: item.parentSession } : {}),
    field: match.field as SessionSearchField,
    seq,
    time: typeof match.time === 'number' ? match.time : 0,
    snippet,
    highlights: validHighlights(snippet, match.highlights),
    workspaceId,
  }
}

export function markSnippetHighlights(snippet: string, highlights: readonly SessionSearchHighlightSpan[]): string {
  if (highlights.length === 0) return snippet
  const ordered = [...highlights].sort((a, b) => a.start - b.start)
  let cursor = 0
  let out = ''
  for (const span of ordered) {
    const start = Math.max(0, Math.min(snippet.length, span.start))
    const end = Math.max(start, Math.min(snippet.length, span.end))
    if (start < cursor) continue
    out += snippet.slice(cursor, start)
    out += `[${snippet.slice(start, end)}]`
    cursor = end
  }
  return out + snippet.slice(cursor)
}

async function collectStream(
  service: SessionSearchServiceLike,
  query: unknown,
  signal: AbortSignal | undefined,
  scope: ResolvedSearchScope,
  registry: WorkspaceRegistryLike,
  limit: number,
): Promise<SessionSearchOutcome> {
  const hits: SessionSearchHit[] = []
  let done: SessionSearchDone | undefined
  const stream = service.stream!(query, { signal })
  for await (const frame of stream) {
    if (signal?.aborted) {
      return { status: 'cancelled', hits: [], hasMore: false, complete: false, message: 'cancelled' }
    }
    if (frame === null || typeof frame !== 'object') continue
    const typed = frame as { type?: unknown; items?: unknown; hasMore?: unknown; complete?: unknown; progress?: { state?: unknown } }
    if (typed.type === 'matches' && Array.isArray(typed.items)) {
      for (const raw of typed.items) {
        if (hits.length >= limit) break
        const hit = asHit(raw, scope.workspaceId)
        if (hit === undefined) continue
        if (!authorizeSearchHit(hit, scope, registry)) continue
        hits.push(hit)
      }
    }
    if (typed.type === 'done') {
      if (typeof typed.hasMore !== 'boolean' || typeof typed.complete !== 'boolean') {
        return { status: 'failed', hits: [], hasMore: false, complete: false, message: 'incomplete' }
      }
      const state = typed.progress?.state
      done = {
        hasMore: typed.hasMore,
        complete: typed.complete,
        ...(state === 'indexing' || state === 'settled' || state === 'failed'
          ? { progress: { state } }
          : {}),
      }
    }
  }
  if (done === undefined) {
    return { status: 'failed', hits: [], hasMore: false, complete: false, message: 'incomplete' }
  }
  return {
    status: 'ok',
    hits,
    hasMore: done.hasMore,
    complete: done.complete,
    ...(done.progress === undefined ? {} : { progress: done.progress }),
    workspaceId: scope.workspaceId,
  }
}

export async function revalidateSearchOutcome(
  ctx: { get?(name: string): unknown } | undefined,
  sessionId: string | undefined,
  outcome: SessionSearchOutcome,
): Promise<SessionSearchOutcome> {
  if (outcome.status !== 'ok') return outcome
  const lock = await currentSearchLockState()
  if (lock !== undefined) return lock
  const resolved = resolveWorkspaceSearchScope(ctx, sessionId)
  if (!resolved.ok) {
    return { status: 'invalid', hits: [], hasMore: false, complete: false, message: resolved.message }
  }
  if (outcome.workspaceId !== undefined && outcome.workspaceId !== resolved.scope.workspaceId) {
    return { status: 'invalid', hits: [], hasMore: false, complete: false, message: 'workspace' }
  }
  const registry = workspaceRegistryOf(ctx)
  if (registry === undefined) {
    return { status: 'invalid', hits: [], hasMore: false, complete: false, message: 'workspace' }
  }
  const hits = outcome.hits.filter(hit => authorizeSearchHit(hit, resolved.scope, registry))
  return { ...outcome, hits, workspaceId: resolved.scope.workspaceId }
}

async function currentSearchLockState(): Promise<SessionSearchOutcome | undefined> {
  const storageRoot = resolveWorkspaceStorageRoot()
  const state = await probeWorkspaceLock(storageRoot)
  if (state === 'busy') {
    return { status: 'unavailable', hits: [], hasMore: false, complete: false, message: 'busy' }
  }
  if (state !== 'held' || !workspaceLockHeldByThisProcess()) {
    return { status: 'unavailable', hits: [], hasMore: false, complete: false, message: state === 'unknown' ? 'lock-unknown' : 'unlocked' }
  }
  const held = heldWorkspaceLock()
  if (held === undefined || held.storageIdentity !== canonicalStorageIdentity(storageRoot)) {
    return { status: 'unavailable', hits: [], hasMore: false, complete: false, message: 'lock-unknown' }
  }
  return undefined
}

export async function searchCurrentWorkspace(options: {
  ctx: { get?(name: string): unknown } | undefined
  query: string
  sessionId: string | undefined
  cwd?: string | undefined
  limit?: number
  signal?: AbortSignal
}): Promise<SessionSearchOutcome> {
  const service = sessionSearchOf(options.ctx)
  if (service === undefined || typeof service.capabilities !== 'function' || typeof service.stream !== 'function') {
    return { status: 'unavailable', hits: [], hasMore: false, complete: false, message: 'unavailable' }
  }
  let caps: SessionSearchCapabilities
  try {
    caps = service.capabilities()
  } catch {
    return { status: 'failed', hits: [], hasMore: false, complete: false, message: 'capabilities' }
  }
  if (caps.enabled !== true) {
    return { status: 'disabled', hits: [], hasMore: false, complete: false, message: 'disabled' }
  }
  const query = options.query.trim()
  if (query === '') {
    return { status: 'invalid', hits: [], hasMore: false, complete: false, message: 'empty' }
  }
  const resolved = resolveWorkspaceSearchScope(options.ctx, options.sessionId)
  if (!resolved.ok) {
    return { status: 'invalid', hits: [], hasMore: false, complete: false, message: resolved.message }
  }
  const lock = await currentSearchLockState()
  if (lock !== undefined) return lock
  const registry = workspaceRegistryOf(options.ctx)!
  const maxLimit = Number.isInteger(caps.maxLimit) && caps.maxLimit > 0 ? caps.maxLimit : DEFAULT_LIMIT
  const limit = Math.min(options.limit ?? DEFAULT_LIMIT, maxLimit)
  if (!Number.isInteger(limit) || limit <= 0) {
    return { status: 'invalid', hits: [], hasMore: false, complete: false, message: 'SESSION_SEARCH_INVALID_LIMIT' }
  }
  const request = {
    query,
    scope: { kind: 'workspace' as const, paths: [...resolved.scope.paths] },
    requireCwd: true,
    fields: [...SESSION_SEARCH_FIELDS],
    origins: [null],
    parentSessions: [null],
    includeSessionIds: [...resolved.scope.includeSessionIds],
    limit,
  }
  try {
    let outcome = await collectStream(service, request, options.signal, resolved.scope, registry, limit)
    let retries = 0
    while (
      outcome.status === 'ok'
      && outcome.complete !== true
      && outcome.progress?.state === 'indexing'
      && retries < INDEXING_RETRIES
      && options.signal?.aborted !== true
    ) {
      retries += 1
      outcome = await collectStream(service, request, options.signal, resolved.scope, registry, limit)
    }
    if (outcome.status === 'ok' && outcome.progress?.state === 'failed') {
      return { ...outcome, status: 'failed', message: 'index-failed', hits: [] }
    }
    if (options.signal?.aborted) {
      return { status: 'cancelled', hits: [], hasMore: false, complete: false, message: 'cancelled' }
    }
    return revalidateSearchOutcome(options.ctx, options.sessionId, outcome)
  } catch (error) {
    const code = typeof error === 'object' && error !== null && 'code' in error ? String((error as { code: unknown }).code) : ''
    if (code === 'SESSION_SEARCH_ABORTED' || options.signal?.aborted) {
      return { status: 'cancelled', hits: [], hasMore: false, complete: false, message: 'cancelled' }
    }
    if (code === 'SESSION_SEARCH_DISABLED') {
      return { status: 'disabled', hits: [], hasMore: false, complete: false, message: 'disabled' }
    }
    if (code === 'SESSION_SEARCH_INVALID_QUERY' || code === 'SESSION_SEARCH_INVALID_LIMIT') {
      return { status: 'invalid', hits: [], hasMore: false, complete: false, message: code }
    }
    return { status: 'failed', hits: [], hasMore: false, complete: false, message: code === '' ? 'failed' : code }
  }
}

/** Re-check one hit immediately before navigation. */
export function reauthorizeSearchHit(
  ctx: { get?(name: string): unknown } | undefined,
  callerSessionId: string | undefined,
  hit: { sessionId?: unknown; parentSession?: unknown; workspaceId?: unknown },
): boolean {
  if (!workspaceLockHeldByThisProcess()) return false
  const resolved = resolveWorkspaceSearchScope(ctx, callerSessionId)
  if (!resolved.ok) return false
  if (typeof hit.workspaceId === 'string' && hit.workspaceId !== resolved.scope.workspaceId) return false
  const registry = workspaceRegistryOf(ctx)
  if (registry === undefined) return false
  return authorizeSearchHit(hit, resolved.scope, registry)
}
