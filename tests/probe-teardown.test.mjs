/**
 * Probe-owned child teardown: bounded, awaited, and honest about failure.
 *
 * Phase B1 of DEV091-RC2.WIN.LOCAL.R1. The probes used to observe, mark teardown
 * and call `kill()` without waiting for `onExit`. Two things followed on Windows:
 * the probe process could exit while the pty child still held the synthetic home's
 * handles (CI run 47971006753 attempt 1: `could not remove … EPERM`), and a
 * teardown that never finished was indistinguishable from one that did.
 *
 * These cases drive a fake child so the timing is deterministic: the exit event is
 * delayed by the test, never by the machine.
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import { stopOwnedChild } from '../scripts/probe-diagnostics.mjs'

/** A stand-in for a pty window: only kill/pid/onExit, which is all the helper may use. */
function fakeChild({ exitAfterMs = undefined, killThrows = false, pid = 4242 } = {}) {
  const child = {
    pid,
    killed: 0,
    kill() {
      child.killed += 1
      if (killThrows) throw new Error('already gone')
      if (exitAfterMs !== undefined && state.exit === undefined) {
        setTimeout(() => { state.exit = { exitCode: 0, signal: null, at: Date.now() } }, exitAfterMs)
      }
    },
  }
  const state = { name: 'fake', pid, child, startedAt: Date.now(), exit: undefined, observed: undefined, teardown: false }
  return { child, state }
}

test('B1: teardown waits for the exit event the child reports late', async () => {
  const { child, state } = fakeChild({ exitAfterMs: 220 })
  const started = Date.now()
  const result = await stopOwnedChild(state, { timeoutMs: 3_000 })
  const elapsed = Date.now() - started

  assert.equal(child.killed, 1, 'the owned child is asked to stop exactly once')
  assert.equal(result.exited, true, 'the helper reports the exit, not just the kill')
  assert.equal(result.timedOut, false)
  assert.ok(elapsed >= 180, `it waited for the delayed event instead of returning early (${elapsed} ms)`)
  assert.equal(state.exit.exitCode, 0)
  assert.equal(state.teardown, true, 'the teardown is recorded as ours')
})

test('B1: teardown that never completes is bounded and reported, not hung', async () => {
  const { child, state } = fakeChild({ exitAfterMs: undefined })
  const started = Date.now()
  const result = await stopOwnedChild(state, { timeoutMs: 300 })
  const elapsed = Date.now() - started

  assert.equal(child.killed, 1)
  assert.equal(result.exited, false)
  assert.equal(result.timedOut, true, 'a teardown that never finished must say so')
  assert.equal(state.teardownTimedOut, true)
  assert.ok(elapsed < 2_000, `the bound is real (${elapsed} ms for a 300 ms budget)`)
})

test('B1: a dead pid alone is not evidence; the exit event stays the authority', async () => {
  // The child reports a pid that is certainly not running, and never emits an exit.
  // The helper must not turn `kill(pid, 0)` — which can be recycled — into a pass.
  const { state } = fakeChild({ exitAfterMs: undefined, pid: 2147483646 })
  const result = await stopOwnedChild(state, { timeoutMs: 200 })
  assert.equal(result.exited, false)
  assert.equal(result.timedOut, true)
})

test('B1: a child that is already gone is not re-observed as a spontaneous exit', async () => {
  const { child, state } = fakeChild({ killThrows: true })
  state.exit = { exitCode: 0, signal: null, at: Date.now() }
  state.observed = { name: 'fake', pid: 4242, alive: false, exit: { exitCode: 0, signal: null }, teardown: false, observedAt: new Date().toISOString() }
  const before = JSON.stringify(state.observed)

  const result = await stopOwnedChild(state, { timeoutMs: 200 })
  assert.equal(child.killed, 1, 'a throwing kill is tolerated')
  assert.equal(result.exited, true)
  assert.equal(JSON.stringify(state.observed), before, 'the pre-teardown observation is not rewritten')
  assert.equal(state.teardown, false, 'an exit that was already there stays spontaneous')
})
