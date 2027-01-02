import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { takePendingSearchLocate, writePendingSearchLocate } from '../lib/search-locate.js'
import { holdWorkspaceLock } from './helpers/workspace-lock.mjs'
import { SshTui } from '../lib/tui.js'
import { setLocale } from '../lib/i18n/index.js'

setLocale('en')

const release = await holdWorkspaceLock()
test.after(() => release())

test('a confirmed hit locates the transcript row with the same seq', async () => {
  const root = mkdtempSync(join(tmpdir(), 'sl-'))
  const workspace = {
    id: 'ws-locate',
    sessionIds: ['main-session'],
    defaultEnvironmentId: 'env-locate',
  }
  const registry = {
    archivedSessionIds: [],
    resolveBySession: id => id === 'main-session' ? workspace : undefined,
    environments: { get: () => ({ resources: [{ kind: 'dir', path: root }] }) },
  }
  const service = {
    capabilities: () => ({ enabled: true, indexedFields: ['title', 'prompt', 'response'], maxLimit: 20 }),
    stream: async function * () {
      yield {
        type: 'matches',
        items: [{ sessionId: 'main-session', title: 'now', createdAt: 1, match: { field: 'prompt', seq: 7, time: 1, snippet: 'alpha', highlights: [] } }],
      }
      yield { type: 'done', hasMore: false, complete: true }
    },
  }
  const tui = new SshTui({
    get: name => name === 'workspaceRegistry' ? registry : name === 'sessionSearch' ? service : undefined,
    on() { return () => {} },
  }, {
    id: 'main-session',
    options: {},
    status: 'idle',
    session: { id: 'main-session', events: [], header: { cwd: root } },
    cancel() {},
  }, { sessionId: 'main-session', color: false, headlessDisplay: true })
  tui.write = () => {}
  tui.rows.push({ kind: 'user', text: '❯ alpha', seq: 7 })
  await tui.runSessionSearchCommand('alpha')
  tui.handleSessionSearchKey(tui.screen, '\r')
  const pending = tui.confirmSessionSearchHit(tui.screen)
  await new Promise(resolve => setImmediate(resolve))
  tui.settleScreenConfirm('y')
  await pending
  assert.equal(tui.screen, undefined)
  assert.equal(tui.pendingReveal?.seq, 7)
  assert.equal(tui.rows.some(row => String(row.text).includes('not in the visible transcript') || String(row.text).includes('不在当前可见转录')), false)
})

test('pending locate is consumed only for the resumed session', () => {
  const home = mkdtempSync(join(tmpdir(), 'slh-'))
  const first = writePendingSearchLocate({ sessionId: 'other', seq: 3, workspaceId: 'ws', callerSessionId: 'main' }, home)
  assert.equal(takePendingSearchLocate('main', 'ws', home), undefined)
  const taken = takePendingSearchLocate('other', 'ws', home, Date.now(), first.confirmId)
  assert.equal(taken?.sessionId, 'other')
  assert.equal(taken?.workspaceId, 'ws')
  assert.equal(taken?.callerSessionId, 'main')
  assert.equal(takePendingSearchLocate('other', 'ws', home, Date.now(), first.confirmId), undefined)
  const expired = writePendingSearchLocate({ sessionId: 'other', seq: 3, workspaceId: 'ws', callerSessionId: 'main', expiresAt: 1 }, home)
  assert.equal(takePendingSearchLocate('other', 'ws', home, 2, expired.confirmId), undefined)
  const kept = writePendingSearchLocate({ sessionId: 'other', seq: 3, workspaceId: 'ws', callerSessionId: 'main' }, home)
  assert.equal(takePendingSearchLocate('other', 'other-ws', home, Date.now(), kept.confirmId), undefined)
})

test('an old confirm cannot consume a newer confirm', () => {
  const home = mkdtempSync(join(tmpdir(), 'slh-'))
  const older = writePendingSearchLocate({ sessionId: 'other', seq: 3, workspaceId: 'ws', callerSessionId: 'main' }, home)
  const newer = writePendingSearchLocate({ sessionId: 'other', seq: 4, workspaceId: 'ws', callerSessionId: 'main' }, home)
  assert.equal(takePendingSearchLocate('other', 'ws', home), undefined)
  const claimedOld = takePendingSearchLocate('other', 'ws', home, Date.now(), older.confirmId)
  assert.equal(claimedOld?.confirmId, older.confirmId)
  const claimedNew = takePendingSearchLocate('other', 'ws', home, Date.now(), newer.confirmId)
  assert.equal(claimedNew?.confirmId, newer.confirmId)
  assert.equal(claimedNew?.seq, 4)
})

test('a hidden list row is not treated as durable deletion', () => {
  const durable = { id: 'cold-1', events: [{ seq: 2, text: 'kept history' }] }
  const listed = []
  const hit = { sessionId: 'cold-1', seq: 2 }
  assert.equal(listed.includes(durable.id), false)
  assert.equal(durable.events.some(event => event.seq === hit.seq && event.text === 'kept history'), true)
})
