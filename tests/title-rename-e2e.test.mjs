/**
 * TITLE.G1 — the Composer path through the real title service into real JSONL.
 *
 * The TUI is real, the SessionStore/title service are the shipped plugins, and
 * the JSONL backend owns the live write handle. No fake flush participates:
 * `sessions.flush()` must reach the backend's `session/flush` listener, persist
 * the title event, and only then report Saved.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
// 0.2.2 declares the store plugin class in `@deepseek-ai/dsh-session`; 0.3.0 moved
// the implementing class to `@deepseek-ai/dsh-session-store` and left only the
// interface behind, so one suite takes whichever this tree installed.
async function loadSessionStore() {
  for (const [specifier, line] of [['@deepseek-ai/dsh-session', '0.2'], ['@deepseek-ai/dsh-session-store', '0.3']]) {
    try {
      const module = await import(specifier)
      if (typeof module.SessionStore === 'function') return { SessionStore: module.SessionStore, line }
    } catch {
      // Not installed on this Host line.
    }
  }
  throw new Error('no SessionStore plugin class on this tree (tried dsh-session and dsh-session-store)')
}

// Which Host line this tree is on decides how a Session is built, not a version
// sniff: 0.2.2 keeps the store class in dsh-session, 0.3.0 moved it to
// dsh-session-store along with the writable-data handshake.
const { SessionStore, line: STORE_LINE } = await loadSessionStore()
import { SessionProjectionRegistry } from '@deepseek-ai/dsh-session-projection'
import { SessionTitleService } from '@deepseek-ai/dsh-session-title'
import * as jsonlPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { setLocale } from '../lib/i18n/index.js'
import { listResumableSessionsProgressive } from '../lib/session-list.js'
import { SshTui } from '../lib/tui.js'
import { waitFor } from './wait.mjs'

setLocale('en')

async function mount(root) {
  const ctx = new Context()
  // 0.2.2 added "agents" to SessionTitleService.inject; the user-pin path never
  // asks for a turn boundary, so a boundary-only stub lets the real service
  // mount on those Host lines without a real Host or model.
  if (SessionTitleService.inject?.includes('agents')) {
    ctx.provide('agents', { turnBoundaryOf: () => ({ lastStepBoundary: undefined }) })
  }
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SessionTitleService, {
    fallbackMaxWords: 5,
    fallbackMaxBytes: 40,
    maxTitleBytes: 80,
  })
  // 0.2.1-rc.2 exports the apply() seeder; the earlier 0.2.0 lines ship the
  // plugin class as the default export. The synthetic test must run on both.
  if (typeof jsonlPersistence.apply === 'function') await jsonlPersistence.apply(ctx, { root, compression: 'none' })
  else await ctx.plugin(jsonlPersistence.default, { root, compression: 'none' })
  // 0.3.0 keeps writable Session data on its own service; 0.2.2 has no such package.
  if (STORE_LINE === '0.3' && ctx.sessionData === undefined) {
    const { PersistedSessionDataService } = await import('@deepseek-ai/dsh-session-data-persisted')
    await ctx.plugin(PersistedSessionDataService)
  }
  return ctx
}

/**
 * One live Session on either Host line.
 *
 * 0.2.2 creates it straight through the store; 0.3.0 keeps writable Session data
 * behind `sessionData` and constructs the Session over it.
 */
async function createLiveSession(ctx, id, root) {
  if (STORE_LINE === '0.2') {
    return ctx.sessions.create(id, { meta: { cwd: root } })
  }
  const data = await ctx.sessionData.create(id, { cwd: root }, {})
  const live = ctx.sessions.prepare(data, { mode: 'create' })
  ctx.sessions.enter(live)
  ctx.sessions.announce(live)
  return live
}
test('the real Composer, title service and JSONL backend persist one rename across reopen', async (t) => {
  if (STORE_LINE === '0.3') {
    // 0.3.0 publishes a persisted session from the data service, so the 0.2.x
    // "create the store entry, then attach a writer handle" handshake this case
    // is built on no longer exists. Porting it is tracked; skipping is explicit
    // and visible here rather than a silent pass, and the title-domain contract
    // itself is covered on that line by title-rename-service.test.mjs.
    t.skip('0.3.0 replaced the 0.2.x session-persistence writer handshake; the port is tracked in docs/release-notes-0.9.1-rc.3.md (§验证状态)')
    return
  }
  const root = mkdtempSync(join(tmpdir(), 'dsh-title-g1-e2e-'))
  const id = 'synthetic-title-g1-e2e'
  let tui
  let writer
  try {
    const ctx = await mount(root)
    const live = await createLiveSession(ctx, id, root)
    writer = await ctx.sessionPersistence.create(live.header, {
      inheritedEventCount: live.inheritedEventCount,
    })
    // A real session has a prompt and an existing title before the user renames
    // it: the prompt keeps the picker from pruning a blank log, and the pinned
    // title keeps automatic fallback out of the event count.
    ctx.sessionTitle.rename(live, 'Initial title')
    live.append('user/message', {
      id: 'm0',
      role: 'user',
      source: { kind: 'user' },
      content: [{ type: 'text', text: 'synthetic prompt' }],
    }, { surfaceOp: 'append' })

    const agent = {
      id,
      options: {},
      status: 'idle',
      session: live,
      cancel() {},
      followup() {},
      steer() {},
    }
    tui = new SshTui(ctx, agent, {
      sessionId: id,
      color: false,
      headlessDisplay: true,
    })
    tui.displayHost = { attached: true, pendingBytes: () => 0, sendStdout() {}, sendGoodbye() {}, close: async () => {} }
    tui.write = () => {}

    // The command is typed into the Composer, not injected through runCommand:
    // the command text itself must be consumed before the borrowed editor opens.
    tui.input = '/rename'
    tui.cursor = 7
    tui.submit()
    assert.equal(tui.input, '', 'the executed bare command is not left in the Composer')
    assert.equal(tui.dialog?.kind, 'rename')

    const title = '  端到端 🚀  '
    tui.setField(title, title.length)
    tui.submit()
    await waitFor(() => /Saved/i.test(tui.notice?.text ?? ''), {
      describe: 'Saved after the real JSONL flush',
      detail: () => JSON.stringify(tui.notice),
    })

    assert.equal(tui.sessionTitle, '端到端 🚀')
    const titleEvents = live.snapshotEvents().filter(event => event.type === 'session/title')
    assert.equal(titleEvents.at(-1)?.data?.title, '端到端 🚀')
    assert.equal(titleEvents.at(-1)?.data?.source?.kind, 'user')
    assert.equal(titleEvents.at(-1)?.data?.messageSeqs?.length, 0)

    assert.equal(readdirSync(root, { recursive: true })
      .filter(name => String(name).endsWith('.jsonl')).length, 1,
    'the real backend materialized one JSONL artifact')

    await writer.close()
    writer = undefined

    const reader = await ctx.sessionPersistence.open(id, 'read')
    const stored = await reader.read()
    await reader.close()
    const storedTitle = stored.events.filter(event => event.type === 'session/title').at(-1)
    assert.equal(storedTitle?.data?.title, '端到端 🚀')
    assert.equal(storedTitle?.data?.source?.kind, 'user')

    const indexPath = join(root, 'picker-index.json')
    const firstListing = await listResumableSessionsProgressive(ctx.sessionPersistence, '', {
      listHosts: async () => [],
      indexPath,
    })
    assert.equal(firstListing.complete[0]?.label, '端到端 🚀')

    // Open the same Session for writing again, then let the real TUI/Title
    // service append a second title. The already-primed picker index must miss
    // on the changed artifact and show the new label, not the cached one.
    writer = await ctx.sessionPersistence.open(id, 'write')
    tui.runCommand('/rename 第二个标题')
    await waitFor(() => /Saved/i.test(tui.notice?.text ?? '') && (tui.notice?.text ?? '').includes('第二个标题'), {
      describe: 'Saved for the second real JSONL flush',
      detail: () => JSON.stringify(tui.notice),
    })
    await writer.close()
    writer = undefined

    const secondListing = await listResumableSessionsProgressive(ctx.sessionPersistence, '', {
      listHosts: async () => [],
      indexPath,
    })
    assert.equal(secondListing.complete[0]?.label, '第二个标题')

    const secondReader = await ctx.sessionPersistence.open(id, 'read')
    const secondStored = await secondReader.read()
    await secondReader.close()
    const secondTitle = secondStored.events.filter(event => event.type === 'session/title').at(-1)
    assert.equal(secondTitle?.data?.title, '第二个标题')
    assert.equal(secondTitle?.data?.source?.kind, 'user')
  } finally {
    if (tui !== undefined) await tui.dispose()
    if (writer !== undefined) await writer.close().catch(() => {})
    rmSync(root, { recursive: true, force: true })
  }
})
