/**
 * Host-first cross-session search adapter for `/search`.
 *
 * `/find` stays a local visible-transcript search. This module only talks to
 * `ctx.sessionSearch` when that official service is mounted. It never opens
 * sessionQuery, never scans JSONL/SQLite, and never falls back to a global
 * index. Unknown cwd or identity fails closed.
 */

import { realpathSync } from 'node:fs'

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
  readonly field: SessionSearchField | string
  readonly time: number
  readonly snippet: string
  readonly highlights: readonly SessionSearchHighlightSpan[]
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
    readonly counts?: { readonly indexed: number; readonly total: number }
  }
}

export interface SessionSearchOutcome {
  readonly status: 'ok' | 'unavailable' | 'disabled' | 'invalid' | 'cancelled' | 'failed'
  readonly hits: readonly SessionSearchHit[]
  readonly hasMore: boolean
  readonly complete: boolean
  readonly progress?: SessionSearchDone['progress']
  readonly message?: string
}

interface SessionSearchServiceLike {
  capabilities?: () => SessionSearchCapabilities
  stream?: (query: unknown, options?: { signal?: AbortSignal }) => AsyncIterable<unknown>
}

const DEFAULT_LIMIT = 20

export function sessionSearchOf(ctx: { get?(name: string): unknown } | undefined): SessionSearchServiceLike | undefined {
  const get = ctx?.get
  if (typeof get !== 'function') return undefined
  const service = get.call(ctx, 'sessionSearch')
  if (service === undefined || service === null || typeof service !== 'object') return undefined
  return service as SessionSearchServiceLike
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

export function authorizeSearchHit(
  hit: { sessionId?: unknown; cwd?: unknown },
  allowedCanonical: string,
): boolean {
  if (typeof hit.sessionId !== 'string' || hit.sessionId.trim() === '') return false
  if (typeof hit.cwd !== 'string' || hit.cwd.trim() === '') return false
  const canonical = canonicalWorkspacePath(hit.cwd)
  return canonical !== undefined && canonical === allowedCanonical
}

function asHit(raw: unknown): SessionSearchHit | undefined {
  if (raw === null || typeof raw !== 'object') return undefined
  const item = raw as {
    sessionId?: unknown
    title?: unknown
    cwd?: unknown
    createdAt?: unknown
    parentSession?: unknown
    match?: { field?: unknown; time?: unknown; snippet?: unknown; highlights?: unknown }
  }
  if (typeof item.sessionId !== 'string' || item.match === undefined) return undefined
  const highlights = Array.isArray(item.match.highlights)
    ? item.match.highlights.flatMap((span) => {
      if (span === null || typeof span !== 'object') return []
      const start = (span as { start?: unknown }).start
      const end = (span as { end?: unknown }).end
      return typeof start === 'number' && typeof end === 'number' ? [{ start, end }] : []
    })
    : []
  return {
    sessionId: item.sessionId,
    ...(typeof item.title === 'string' ? { title: item.title } : {}),
    ...(typeof item.cwd === 'string' ? { cwd: item.cwd } : {}),
    createdAt: typeof item.createdAt === 'number' ? item.createdAt : 0,
    ...(typeof item.parentSession === 'string' ? { parentSession: item.parentSession } : {}),
    field: typeof item.match.field === 'string' ? item.match.field : 'prompt',
    time: typeof item.match.time === 'number' ? item.match.time : 0,
    snippet: typeof item.match.snippet === 'string' ? item.match.snippet : '',
    highlights,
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

export async function searchCurrentWorkspace(options: {
  ctx: { get?(name: string): unknown } | undefined
  query: string
  cwd: string | undefined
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
  const allowed = canonicalWorkspacePath(options.cwd)
  if (allowed === undefined) {
    return { status: 'invalid', hits: [], hasMore: false, complete: false, message: 'cwd' }
  }
  const maxLimit = Number.isInteger(caps.maxLimit) && caps.maxLimit > 0 ? caps.maxLimit : DEFAULT_LIMIT
  const limit = Math.min(options.limit ?? DEFAULT_LIMIT, maxLimit)
  const hits: SessionSearchHit[] = []
  let done: SessionSearchDone | undefined
  try {
    const stream = service.stream({
      query,
      scope: { kind: 'workspace', paths: [allowed] },
      requireCwd: true,
      fields: [...SESSION_SEARCH_FIELDS],
      origins: [null],
      parentSessions: [null],
      limit,
    }, { signal: options.signal })
    for await (const frame of stream) {
      if (options.signal?.aborted) {
        return { status: 'cancelled', hits: [], hasMore: false, complete: false, message: 'cancelled' }
      }
      if (frame === null || typeof frame !== 'object') continue
      const typed = frame as { type?: unknown; items?: unknown; hasMore?: unknown; complete?: unknown; progress?: SessionSearchDone['progress'] }
      if (typed.type === 'matches' && Array.isArray(typed.items)) {
        for (const raw of typed.items) {
          const hit = asHit(raw)
          if (hit === undefined) continue
          if (!authorizeSearchHit(hit, allowed)) continue
          if (!SESSION_SEARCH_FIELDS.includes(hit.field as SessionSearchField)) continue
          hits.push(hit)
        }
      }
      if (typed.type === 'done') {
        done = {
          hasMore: typed.hasMore === true,
          complete: typed.complete === true,
          ...(typed.progress === undefined ? {} : { progress: typed.progress }),
        }
      }
    }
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
  return {
    status: 'ok',
    hits,
    hasMore: done?.hasMore === true,
    complete: done?.complete === true,
    ...(done?.progress === undefined ? {} : { progress: done.progress }),
  }
}
