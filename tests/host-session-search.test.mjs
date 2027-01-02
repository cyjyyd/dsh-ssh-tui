import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  authorizeSearchHit,
  canonicalWorkspacePath,
  markSnippetHighlights,
  reauthorizeSearchHit,
  resolveWorkspaceSearchScope,
  searchCurrentWorkspace,
  sessionSearchOf,
} from '../lib/host-session-search.js'
import { holdWorkspaceLock } from './helpers/workspace-lock.mjs'

const releaseWorkspaceLock = await holdWorkspaceLock()
test.after(() => releaseWorkspaceLock())

function dir(name) {
  const root = mkdtempSync(join(tmpdir(), `dsh-search-${name}-`))
  mkdirSync(join(root, 'a'), { recursive: true })
  return { root, path: join(root, 'a'), canonical: realpathSync(join(root, 'a')) }
}

function registryOf(workspaces, archived = []) {
  const bySession = new Map()
  for (const workspace of workspaces) {
    for (const id of workspace.sessionIds) bySession.set(id, workspace)
  }
  return {
    archivedSessionIds: archived,
    resolveBySession: id => bySession.get(id),
    environments: {
      get: id => workspaces.find(workspace => workspace.defaultEnvironmentId === id)?.environment,
    },
  }
}

function searchService(stream) {
  return {
    capabilities: () => ({ enabled: true, indexedFields: ['title', 'prompt', 'response'], maxLimit: 20 }),
    stream,
  }
}

function ctxOf(registry, service) {
  return {
    get: name => name === 'workspaceRegistry' ? registry : name === 'sessionSearch' ? service : undefined,
  }
}

test('missing sessionSearch is unavailable and does not invent hits', async () => {
  const outcome = await searchCurrentWorkspace({
    ctx: { get: () => undefined },
    query: 'alpha',
    sessionId: 's1',
  })
  assert.equal(outcome.status, 'unavailable')
  assert.deepEqual(outcome.hits, [])
})

test('an unlocked workspace registry refuses search and does not query globally', async () => {
  const { releaseWorkspaceLock, defaultWorkspaceStorageRoot } = await import('../lib/workspace-lock.js')
  const { resolveDshHome } = await import('../lib/display-sock.js')
  const home = resolveDshHome()
  await releaseWorkspaceLock(defaultWorkspaceStorageRoot(home))
  const root = dir('unlocked')
  const workspace = {
    id: 'ws-u',
    sessionIds: ['u1'],
    defaultEnvironmentId: 'env-u',
    environment: { resources: [{ kind: 'dir', path: root.path }] },
  }
  let called = false
  const outcome = await searchCurrentWorkspace({
    ctx: ctxOf(registryOf([workspace]), searchService(async function * () { called = true })),
    query: 'alpha',
    sessionId: 'u1',
  })
  assert.equal(outcome.status, 'unavailable')
  assert.equal(outcome.message, 'unlocked')
  assert.equal(called, false)
  await holdWorkspaceLock()
})

test('missing workspace registry refuses search and does not query by cwd', async () => {
  let called = false
  const cwd = dir('cwd')
  const outcome = await searchCurrentWorkspace({
    ctx: {
      get: name => name === 'sessionSearch' ? searchService(async function * () { called = true }) : undefined,
    },
    query: 'alpha',
    sessionId: 's1',
    cwd: cwd.path,
  })
  assert.equal(outcome.status, 'invalid')
  assert.equal(outcome.message, 'workspace')
  assert.equal(called, false)
})

test('two workspaces sharing a cwd stay separated by workspace id', async () => {
  const shared = dir('shared')
  const wsA = {
    id: 'ws-a',
    sessionIds: ['a1'],
    defaultEnvironmentId: 'env-a',
    environment: { resources: [{ kind: 'dir', path: shared.path }] },
  }
  const wsB = {
    id: 'ws-b',
    sessionIds: ['b1'],
    defaultEnvironmentId: 'env-b',
    environment: { resources: [{ kind: 'dir', path: shared.path }] },
  }
  const registry = registryOf([wsA, wsB])
  let seen
  const service = searchService(async function * (query) {
    seen = query
    yield {
      type: 'matches',
      items: [
        { sessionId: 'a1', cwd: shared.path, createdAt: 1, match: { field: 'prompt', seq: 2, time: 1, snippet: 'alpha', highlights: [{ start: 0, end: 5 }] } },
        { sessionId: 'b1', cwd: shared.path, createdAt: 1, match: { field: 'prompt', seq: 3, time: 1, snippet: 'alpha', highlights: [] } },
      ],
    }
    yield { type: 'done', hasMore: false, complete: true }
  })
  const outcome = await searchCurrentWorkspace({
    ctx: ctxOf(registry, service),
    query: 'alpha',
    sessionId: 'a1',
  })
  assert.equal(outcome.status, 'ok')
  assert.deepEqual(seen.includeSessionIds, ['a1'])
  assert.equal(seen.scope.kind, 'workspace')
  assert.deepEqual(outcome.hits.map(hit => hit.sessionId), ['a1'])
})

test('one workspace with two roots queries both verified paths', async () => {
  const first = dir('root1')
  const second = dir('root2')
  const workspace = {
    id: 'ws-multi',
    sessionIds: ['m1', 'm2'],
    defaultEnvironmentId: 'env-m',
    environment: { resources: [{ kind: 'dir', path: first.path }, { kind: 'dir', path: second.path }] },
  }
  let seen
  const outcome = await searchCurrentWorkspace({
    ctx: ctxOf(registryOf([workspace]), searchService(async function * (query) {
      seen = query
      yield {
        type: 'matches',
        items: [
          { sessionId: 'm2', cwd: second.path, createdAt: 1, match: { field: 'response', seq: null, time: 1, snippet: '你好', highlights: [{ start: 0, end: 2 }] } },
        ],
      }
      yield { type: 'done', hasMore: false, complete: true }
    })),
    query: '你好',
    sessionId: 'm1',
  })
  assert.equal(outcome.status, 'ok')
  assert.deepEqual(seen.scope.paths, [first.canonical, second.canonical])
  assert.equal(outcome.hits[0].seq, null)
  assert.equal(outcome.hits[0].snippet, '你好')
})

test('unknown field, null match, parent session, and foreign membership are dropped', async () => {
  const root = dir('filter')
  const workspace = {
    id: 'ws-f',
    sessionIds: ['keep', 'child'],
    defaultEnvironmentId: 'env-f',
    environment: { resources: [{ kind: 'dir', path: root.path }] },
  }
  const outcome = await searchCurrentWorkspace({
    ctx: ctxOf(registryOf([workspace], ['archived']), searchService(async function * () {
      yield {
        type: 'matches',
        items: [
          { sessionId: 'keep', createdAt: 1, match: { field: 'prompt', seq: 1, time: 1, snippet: 'alpha', highlights: [] } },
          { sessionId: 'keep', createdAt: 1, match: { seq: 1, time: 1, snippet: 'alpha', highlights: [] } },
          { sessionId: 'keep', createdAt: 1, match: null },
          { sessionId: 'child', parentSession: 'keep', createdAt: 1, match: { field: 'prompt', seq: 1, time: 1, snippet: 'alpha', highlights: [] } },
          { sessionId: 'foreign', createdAt: 1, match: { field: 'prompt', seq: 1, time: 1, snippet: 'alpha', highlights: [] } },
          { sessionId: 'archived', createdAt: 1, match: { field: 'prompt', seq: 1, time: 1, snippet: 'alpha', highlights: [] } },
        ],
      }
      yield { type: 'done', hasMore: false, complete: true }
    })),
    query: 'alpha',
    sessionId: 'keep',
  })
  assert.equal(outcome.status, 'ok')
  assert.deepEqual(outcome.hits.map(hit => hit.sessionId), ['keep'])
})

test('limit bounds local hits even when the provider returns more', async () => {
  const root = dir('limit')
  const workspace = {
    id: 'ws-l',
    sessionIds: ['l1', 'l2', 'l3', 'l4'],
    defaultEnvironmentId: 'env-l',
    environment: { resources: [{ kind: 'dir', path: root.path }] },
  }
  const outcome = await searchCurrentWorkspace({
    ctx: ctxOf(registryOf([workspace]), searchService(async function * () {
      yield {
        type: 'matches',
        items: ['l1', 'l2', 'l3', 'l4'].map(sessionId => ({
          sessionId, createdAt: 1, match: { field: 'title', seq: null, time: 1, snippet: 'alpha', highlights: [] },
        })),
      }
      yield { type: 'done', hasMore: true, complete: true }
    })),
    query: 'alpha',
    sessionId: 'l1',
    limit: 1,
  })
  assert.equal(outcome.status, 'ok')
  assert.equal(outcome.hits.length, 1)
})

test('a stream without done is not treated as complete', async () => {
  const root = dir('nodone')
  const workspace = {
    id: 'ws-n',
    sessionIds: ['n1'],
    defaultEnvironmentId: 'env-n',
    environment: { resources: [{ kind: 'dir', path: root.path }] },
  }
  const outcome = await searchCurrentWorkspace({
    ctx: ctxOf(registryOf([workspace]), searchService(async function * () {
      yield {
        type: 'matches',
        items: [{ sessionId: 'n1', createdAt: 1, match: { field: 'prompt', seq: 1, time: 1, snippet: 'alpha', highlights: [] } }],
      }
    })),
    query: 'alpha',
    sessionId: 'n1',
  })
  assert.equal(outcome.status, 'failed')
  assert.equal(outcome.message, 'incomplete')
  assert.deepEqual(outcome.hits, [])
  assert.equal(outcome.complete, false)
})

test('control characters are stripped and invalid highlights are dropped', async () => {
  const root = dir('clean')
  const workspace = {
    id: 'ws-c',
    sessionIds: ['c1'],
    defaultEnvironmentId: 'env-c',
    environment: { resources: [{ kind: 'dir', path: root.path }] },
  }
  const outcome = await searchCurrentWorkspace({
    ctx: ctxOf(registryOf([workspace]), searchService(async function * () {
      yield {
        type: 'matches',
        items: [{
          sessionId: 'c1',
          title: 'ok\u0007title',
          createdAt: 1,
          match: { field: 'prompt', seq: 4, time: 1, snippet: 'al\u0000pha', highlights: [{ start: 0, end: 99 }, { start: 0, end: 2 }] },
        }],
      }
      yield { type: 'done', hasMore: false, complete: true }
    })),
    query: 'alpha',
    sessionId: 'c1',
  })
  assert.equal(outcome.hits[0].title, 'ok title')
  assert.equal(outcome.hits[0].snippet, 'al pha')
  assert.deepEqual(outcome.hits[0].highlights, [{ start: 0, end: 2 }])
})

test('a hit accepted before done is dropped if membership changes before presentation', async () => {
  const root = dir('late')
  const workspace = {
    id: 'ws-late',
    sessionIds: ['late-1'],
    defaultEnvironmentId: 'env-late',
    environment: { resources: [{ kind: 'dir', path: root.path }] },
  }
  const registry = registryOf([workspace])
  const outcome = await searchCurrentWorkspace({
    ctx: ctxOf(registry, searchService(async function * () {
      yield {
        type: 'matches',
        items: [{ sessionId: 'late-1', createdAt: 1, match: { field: 'prompt', seq: 1, time: 1, snippet: 'alpha', highlights: [] } }],
      }
      workspace.sessionIds = []
      yield { type: 'done', hasMore: false, complete: true }
    })),
    query: 'alpha',
    sessionId: 'late-1',
  })
  assert.equal(outcome.status, 'invalid')
  assert.deepEqual(outcome.hits, [])
})

test('reauthorize refuses a hit after membership changes', () => {
  const root = dir('reauth')
  const workspace = {
    id: 'ws-r',
    sessionIds: ['r1'],
    defaultEnvironmentId: 'env-r',
    environment: { resources: [{ kind: 'dir', path: root.path }] },
  }
  const registry = registryOf([workspace])
  const ctx = ctxOf(registry, undefined)
  assert.equal(reauthorizeSearchHit(ctx, 'r1', { sessionId: 'r1' }), true)
  workspace.sessionIds = []
  assert.equal(reauthorizeSearchHit(ctx, 'r1', { sessionId: 'r1' }), false)
})

test('prefix cousins and missing identity stay rejected', () => {
  const root = dir('canon')
  assert.equal(canonicalWorkspacePath(root.path), root.canonical)
  assert.equal(canonicalWorkspacePath(''), undefined)
  assert.equal(sessionSearchOf({ get: () => undefined }), undefined)
  const scope = resolveWorkspaceSearchScope({ get: () => undefined }, 'x')
  assert.equal(scope.ok, false)
})

test('highlight markers stay on UTF-16 snippet spans', () => {
  assert.equal(markSnippetHighlights('你好世界', [{ start: 2, end: 4 }]), '你好[世界]')
})

test('authorizeSearchHit no longer treats cwd as workspace identity', () => {
  const root = dir('id')
  const workspace = {
    id: 'ws-i',
    sessionIds: ['i1'],
    defaultEnvironmentId: 'env-i',
    environment: { resources: [{ kind: 'dir', path: root.path }] },
  }
  const registry = registryOf([workspace])
  const scope = resolveWorkspaceSearchScope(ctxOf(registry, undefined), 'i1')
  assert.equal(scope.ok, true)
  assert.equal(authorizeSearchHit({ sessionId: 'i1' }, scope.scope, registry), true)
  assert.equal(authorizeSearchHit({ sessionId: 'other' }, scope.scope, registry), false)
})
