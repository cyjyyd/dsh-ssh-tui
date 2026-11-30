/**
 * G6/M6 — live/replay and causal pairing through the real TUI routing.
 *
 * These tests drive `SshTui.handleSessionEvent`, `SshTui.handleError` (the
 * `agent/error` listener) and `replayHistory`, then count the real spool
 * entries the production publish path writes. They are not a reproduction of
 * the upstream Host's ordering; they pin the application boundary the Host
 * calls.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { SshTui } from '../lib/tui.js'
import { createDiagnosticsFixture, envFor } from './helpers/diagnostics-fixture.mjs'

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

async function withDiagnostics(fn) {
  const fixture = await createDiagnosticsFixture()
  const env = envFor(fixture)
  const saved = new Map()
  for (const [key, value] of Object.entries(env)) {
    saved.set(key, process.env[key])
    process.env[key] = value
  }
  try {
    await fn(fixture, env)
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    await fixture.cleanup()
  }
}

function createTui(events = []) {
  const ctx = { get: () => undefined, on() { return () => {} } }
  const agent = {
    id: 'main-session',
    options: {},
    status: 'idle',
    session: { id: 'main-session', seq: events.length, eventAt: index => events[index] },
    cancel() {},
  }
  const tui = new SshTui(ctx, agent, { sessionId: 'main-session', color: false, headlessDisplay: true })
  tui.write = () => {}
  tui.displayHost = {
    attached: true,
    pendingBytes: () => 0,
    sendStdout() {},
    sendGoodbye() {},
    close: async () => {},
  }
  return { tui, agent }
}

async function spoolIds(env) {
  const dir = env.DSH_DIAGNOSTICS_SPOOL_DIR
  return (await readdir(dir).catch(() => [])).filter(name => /^[0-9]{8}-[0-9]{6}-[0-9]{3}-[0-9a-f]{16}$/.test(name))
}

async function waitForCount(env, want, timeoutMs = 6_000) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const ids = await spoolIds(env)
    if (ids.length === want) return ids
    if (Date.now() >= deadline) {
      assert.fail(`timed out waiting for ${want} spool entr${want === 1 ? 'y' : 'ies'}, got ${ids.length}: ${ids.join(', ')}`)
    }
    await sleep(25)
  }
}

const event = (type, data, seq) => ({ type, seq, time: Date.now(), data })
const turnStart = turn => event('turn/start', { turn }, turn * 10)
const turnEndError = turn => event('turn/end', {
  turn,
  reason: { kind: 'error', error: { message: `failure-${turn}` } },
}, turn * 10 + 1)

test('replaying one durable failure twice creates no capture and does not seed live pairing', async () => {
  await withDiagnostics(async (_fixture, env) => {
    const events = [turnStart(1), turnEndError(1)]
    const { tui, agent } = createTui(events)

    // The real resume entry point.
    await tui.replayHistory()
    await sleep(700)
    assert.deepEqual(await spoolIds(env), [], 'a historical turn/end error is not a live capture')

    // Reattach/replay again: still history, not a second occurrence.
    await tui.replayHistory()
    await sleep(700)
    assert.deepEqual(await spoolIds(env), [], 'replaying the same durable error twice is still zero captures')

    // A live failure after replay is exactly one capture; live pairing was not
    // poisoned or reset by the historical events.
    tui.handleError({ agent, error: new Error('live failure'), turn: 2 })
    await waitForCount(env, 1)
    await sleep(400)
    assert.equal((await spoolIds(env)).length, 1, 'one live failure is one capture, not one per replay')
  })
})

test('replay does not clear the live pairing token of an agent error', async () => {
  await withDiagnostics(async (_fixture, env) => {
    const history = [turnStart(1), turnEndError(1)]
    const { tui, agent } = createTui(history)

    // Live agent/error for turn 7: occurrence A, published now and waiting for
    // its paired turn/end.
    tui.handleError({ agent, error: new Error('turn 7 failure'), turn: 7 })
    await waitForCount(env, 1)

    // A resume in the middle must not publish history or reset A's token.
    await tui.replayHistory()
    await sleep(500)

    // The real paired turn/end is the same occurrence: no second capture.
    tui.handleSessionEvent({ id: agent.id }, turnEndError(7))
    await sleep(1_200)
    assert.equal((await spoolIds(env)).length, 1, 'the pair stayed one occurrence across replay')
  })
})

test('turn/end first then its agent error is exactly one capture', async () => {
  await withDiagnostics(async (_fixture, env) => {
    const { tui, agent } = createTui()
    tui.handleSessionEvent({ id: agent.id }, turnEndError(5))
    tui.handleError({ agent, error: new Error('paired agent error'), turn: 5 })
    await waitForCount(env, 1)
    await sleep(500)
    assert.equal((await spoolIds(env)).length, 1)
  })
})

test('agent error first then its turn/end is exactly one capture', async () => {
  await withDiagnostics(async (_fixture, env) => {
    const { tui, agent } = createTui()
    tui.handleError({ agent, error: new Error('paired agent error'), turn: 5 })
    tui.handleSessionEvent({ id: agent.id }, turnEndError(5))
    await waitForCount(env, 1)
    await sleep(500)
    assert.equal((await spoolIds(env)).length, 1)
  })
})

test('two independently numbered failures in adjacent turns are two captures', async () => {
  await withDiagnostics(async (_fixture, env) => {
    const { tui, agent } = createTui()
    tui.handleError({ agent, error: new Error('same signature'), turn: 7 })
    await waitForCount(env, 1)
    tui.handleError({ agent, error: new Error('same signature'), turn: 8 })
    await waitForCount(env, 2)
    await sleep(400)
    assert.equal((await spoolIds(env)).length, 2, 'no cross-turn time-window collapse')
  })
})

test('two unnumbered same-signature failures inside the old 10s window are two captures', async () => {
  await withDiagnostics(async (_fixture, env) => {
    const { tui, agent } = createTui()
    tui.handleError({ agent, error: new Error('same signature') })
    await waitForCount(env, 1)
    await sleep(1_100)
    tui.handleError({ agent, error: new Error('same signature') })
    await waitForCount(env, 2)
    await sleep(400)
    assert.equal((await spoolIds(env)).length, 2, 'an unnumbered error has no safe pair and stays independent')
  })
})

test('two failures in the same turn at different steps are two captures', async () => {
  await withDiagnostics(async (_fixture, env) => {
    const { tui, agent } = createTui()
    tui.handleError({ agent, error: new Error('step 1'), turn: 9, step: 1 })
    await waitForCount(env, 1)
    tui.handleError({ agent, error: new Error('step 2'), turn: 9, step: 2 })
    await waitForCount(env, 2)
    await sleep(400)
    assert.equal((await spoolIds(env)).length, 2)
    const receipts = []
    for (const id of await spoolIds(env)) {
      receipts.push(JSON.parse(await readFile(join(env.DSH_DIAGNOSTICS_SPOOL_DIR, id, 'receipt.json'), 'utf8')))
    }
    assert.equal(new Set(receipts.map(receipt => receipt.failureId)).size, 2)
  })
})
