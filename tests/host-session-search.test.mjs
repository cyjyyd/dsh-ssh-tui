import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  authorizeSearchHit,
  canonicalWorkspacePath,
  markSnippetHighlights,
  searchCurrentWorkspace,
  sessionSearchOf,
} from '../lib/host-session-search.js'

function workspace() {
  const root = mkdtempSync(join(tmpdir(), 'dsh-search-'))
  const cwd = join(root, 'proj')
  mkdirSync(cwd)
  return { root, cwd, canonical: realpathSync(cwd) }
}

test('missing sessionSearch is unavailable and does not invent hits', async () => {
  const { cwd } = workspace()
  const outcome = await searchCurrentWorkspace({ ctx: { get: () => undefined }, query: 'alpha', cwd })
  assert.equal(outcome.status, 'unavailable')
  assert.deepEqual(outcome.hits, [])
})

test('unknown cwd fails closed before any Host query', async () => {
  let called = false
  const ctx = {
    get: () => ({
      capabilities: () => ({ enabled: true, indexedFields: ['title'], maxLimit: 20 }),
      stream: async function * () { called = true },
    }),
  }
  const outcome = await searchCurrentWorkspace({ ctx, query: 'alpha', cwd: '' })
  assert.equal(outcome.status, 'invalid')
  assert.equal(called, false)
})

test('workspace search authorizes exact canonical cwd and drops foreign hits', async () => {
  const { cwd, canonical } = workspace()
  const other = mkdtempSync(join(tmpdir(), 'dsh-search-other-'))
  const ctx = {
    get: name => name === 'sessionSearch' ? {
      capabilities: () => ({ enabled: true, indexedFields: ['title', 'prompt', 'response'], maxLimit: 20 }),
      stream: async function * (query) {
        assert.equal(query.scope.kind, 'workspace')
        assert.deepEqual(query.scope.paths, [canonical])
        assert.equal(query.requireCwd, true)
        assert.deepEqual(query.fields, ['title', 'prompt', 'response'])
        yield {
          type: 'matches',
          items: [
            { sessionId: 'keep', cwd, createdAt: 1, match: { field: 'prompt', time: 1, snippet: 'alpha', highlights: [{ start: 0, end: 5 }] } },
            { sessionId: 'drop-cwd', cwd: other, createdAt: 1, match: { field: 'prompt', time: 1, snippet: 'alpha', highlights: [] } },
            { sessionId: 'drop-field', cwd, createdAt: 1, match: { field: 'thinking', time: 1, snippet: 'alpha', highlights: [] } },
            { sessionId: 'drop-unknown', createdAt: 1, match: { field: 'prompt', time: 1, snippet: 'alpha', highlights: [] } },
          ],
        }
        yield { type: 'done', hasMore: false, complete: true }
      },
    } : undefined,
  }
  const outcome = await searchCurrentWorkspace({ ctx, query: 'alpha', cwd })
  assert.equal(outcome.status, 'ok')
  assert.deepEqual(outcome.hits.map(hit => hit.sessionId), ['keep'])
  assert.equal(outcome.complete, true)
})

test('disabled capabilities do not search', async () => {
  const { cwd } = workspace()
  const outcome = await searchCurrentWorkspace({
    ctx: { get: () => ({ capabilities: () => ({ enabled: false, indexedFields: [], maxLimit: 20 }), stream: async function * () {} }) },
    query: 'alpha',
    cwd,
  })
  assert.equal(outcome.status, 'disabled')
})

test('authorizeSearchHit rejects prefix cousins and missing identity', () => {
  const { cwd, canonical } = workspace()
  assert.equal(authorizeSearchHit({ sessionId: 'a', cwd }, canonical), true)
  assert.equal(authorizeSearchHit({ sessionId: 'a', cwd: `${cwd}-extra` }, canonical), false)
  assert.equal(authorizeSearchHit({ sessionId: '', cwd }, canonical), false)
  assert.equal(canonicalWorkspacePath(''), undefined)
  assert.equal(sessionSearchOf({ get: () => undefined }), undefined)
})

test('highlight markers stay on UTF-16 snippet spans', () => {
  assert.equal(markSnippetHighlights('你好世界', [{ start: 2, end: 4 }]), '你好[世界]')
})
