import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { setLocale, t } from '../lib/i18n/index.js'
import { SshTui } from '../lib/tui.js'
import { holdWorkspaceLock } from './helpers/workspace-lock.mjs'

const releaseWorkspaceLock = await holdWorkspaceLock()
test.after(() => releaseWorkspaceLock())

setLocale('zh')

function workspaceFixture() {
  const root = mkdtempSync(join(tmpdir(), 'dsh-search-screen-'))
  const cwd = join(root, 'proj')
  mkdirSync(cwd)
  const workspace = {
    id: 'ws-screen',
    sessionIds: ['main-session', 'other-session'],
    defaultEnvironmentId: 'env-screen',
  }
  const registry = {
    archivedSessionIds: [],
    resolveBySession: id => workspace.sessionIds.includes(id) ? workspace : undefined,
    environments: {
      get: () => ({ resources: [{ kind: 'dir', path: cwd }] }),
    },
  }
  const service = {
    capabilities: () => ({ enabled: true, indexedFields: ['title', 'prompt', 'response'], maxLimit: 20 }),
    stream: async function * () {
      yield {
        type: 'matches',
        items: [
          { sessionId: 'other-session', title: '另一会话', createdAt: 1, match: { field: 'prompt', seq: 4, time: 1, snippet: 'alpha', highlights: [{ start: 0, end: 5 }] } },
          { sessionId: 'main-session', title: '当前会话', createdAt: 1, match: { field: 'response', seq: null, time: 2, snippet: 'alpha', highlights: [] } },
        ],
      }
      yield { type: 'done', hasMore: false, complete: true }
    },
  }
  return { registry, service }
}

function makeTui(lineMode = false) {
  const { registry, service } = workspaceFixture()
  const ctx = {
    get: name => name === 'workspaceRegistry' ? registry : name === 'sessionSearch' ? service : undefined,
    on() { return () => {} },
  }
  const agent = {
    id: 'main-session',
    options: {},
    status: 'idle',
    session: { id: 'main-session', events: [], header: { cwd: 'unused' } },
    cancel() {},
  }
  const tui = new SshTui(ctx, agent, {
    sessionId: 'main-session',
    color: false,
    headlessDisplay: true,
    ...(lineMode ? {} : {}),
  })
  tui.write = () => {}
  if (lineMode) tui.lineMode = true
  return tui
}

test('search opens a dedicated selectable screen, not a scroll offset report', async () => {
  const tui = makeTui()
  await tui.runSessionSearchCommand('alpha')
  assert.equal(tui.screen?.kind, 'session-search')
  assert.equal(tui.screen?.sessionSearch?.selected, 0)
  tui.handleSessionSearchKey(tui.screen, '\x1b[B')
  assert.equal(tui.screen?.sessionSearch?.selected, 1)
  tui.handleSessionSearchKey(tui.screen, '\r')
  assert.equal(tui.screen?.sessionSearch?.mode, 'preview')
  tui.handleSessionSearchKey(tui.screen, '\x1b')
  assert.equal(tui.screen?.sessionSearch?.mode, 'list')
  tui.handleSessionSearchKey(tui.screen, '\x1b')
  assert.equal(tui.screen, undefined)
})

test('confirming another session does not attach and names the picker resume path', async () => {
  const tui = makeTui()
  await tui.runSessionSearchCommand('alpha')
  tui.handleSessionSearchKey(tui.screen, '\r')
  const pending = tui.confirmSessionSearchHit(tui.screen)
  await new Promise(resolve => setImmediate(resolve))
  tui.settleScreenConfirm('y')
  await pending
  assert.match(String(tui.screen?.notice), /resume=other-session/u)
  assert.equal(tui.agent.id, 'main-session')
})

test('line mode prints read-only results and opens no screen', async () => {
  const tui = makeTui(true)
  await tui.runSessionSearchCommand('alpha')
  assert.equal(tui.screen, undefined)
  assert.equal(tui.rows.some(row => String(row.text).includes(t('search.lineMode'))), true)
})
