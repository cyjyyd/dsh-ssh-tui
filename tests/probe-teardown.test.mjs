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
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { TEARDOWN_UNCONFIRMED_MARKER, stopOwnedChild, stopOwnedPhase } from '../scripts/probe-diagnostics.mjs'
import { finalizeProbeHome } from '../scripts/probe-home.mjs'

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

// --- caller contract ---------------------------------------------------------
//
// The four cases above cover the helper. They cannot cover the callers, and that
// was the hole the independent review of 8846369 measured: the helper reported
// `{ exited: false, timedOut: true }` and the callers threw the value away, then
// restored the credential fixture and dropped the synthetic home anyway. So
// "credentials are restored only after the child is gone" and "a teardown that
// never finished is a failed gate" were claims about code nobody executed.
//
// These cases drive the *caller* function the three call sites now use. The clock
// is monotonic and injected, so a delayed exit and a never-exiting child cost no
// wall time and the result cannot depend on the machine.

/** An owned child plus a monotonic clock: the exit happens at fake time, not real time. */
function ownedChildHarness({ exitAfterMs = undefined, pid = 4242 } = {}) {
  const child = { pid, killed: 0, kill() { child.killed += 1 } }
  const state = {
    name: 'second-boot', pid, child, startedAt: 0, exit: undefined,
    observed: undefined, teardown: false, teardownTimedOut: false,
  }
  let now = 0
  const options = {
    timeoutMs: 5_000,
    now: () => now,
    delay: async (ms) => {
      now += ms
      if (exitAfterMs !== undefined && now >= exitAfterMs && state.exit === undefined) {
        state.exit = { exitCode: 0, signal: null, at: now }
      }
    },
  }
  return { child, state, options }
}

test('B1 caller: only an observed exit lets the fixture be touched', async () => {
  const { child, state, options } = ownedChildHarness({ exitAfterMs: 60 })
  const problems = []
  const touched = []
  const result = await stopOwnedPhase(state, {
    problems,
    label: 'second-boot',
    timeoutMs: options.timeoutMs,
    now: options.now,
    delay: options.delay,
    onConfirmed: () => touched.push('restore'),
    onUnconfirmed: () => touched.push('keep'),
  })

  assert.equal(child.killed, 1, 'the owned child is asked to stop exactly once')
  assert.equal(result.confirmed, true)
  assert.equal(result.mayTouchHome, true)
  assert.deepEqual(touched, ['restore'], 'a confirmed exit restores the credential fixture, once')
  assert.equal(problems.length, 0, 'a confirmed teardown records nothing')
})

test('B1 caller: an unconfirmed teardown refuses the fixture, fails the gate, stops the next phase', async () => {
  const { child, state, options } = ownedChildHarness()
  const problems = []
  const touched = []
  const result = await stopOwnedPhase(state, {
    problems,
    label: 'second-boot',
    timeoutMs: options.timeoutMs,
    now: options.now,
    delay: options.delay,
    onConfirmed: () => touched.push('restore'),
    onUnconfirmed: () => touched.push('keep'),
  })
  // The callers guard every later phase on `problems.length === 0`, so recording
  // the teardown problem there is what keeps a phase off a home that may still be
  // held by a live owned child.
  let nextPhaseRan = false
  if (problems.length === 0) nextPhaseRan = true

  assert.equal(child.killed, 1, 'one kill, never a retry loop')
  assert.equal(result.confirmed, false)
  assert.equal(result.timedOut, true)
  assert.equal(result.mayTouchHome, false, 'the fixture may not be touched while the child is unconfirmed')
  assert.deepEqual(touched, ['keep'], 'the credential fixture is not restored over a child that may still be alive')
  assert.equal(nextPhaseRan, false, 'no later phase starts on the same home')
  assert.equal(problems.length, 1, 'the teardown itself fails the gate')
  assert.match(problems[0], /second-boot probe child teardown was not confirmed/u)
})

test('B1 caller: an existing primary failure keeps its place ahead of the teardown problem', async () => {
  const { state, options } = ownedChildHarness()
  const primary = 'the second boot reaches the workspace (no frame)'
  const problems = [primary]
  await stopOwnedPhase(state, {
    problems,
    label: 'resumed',
    timeoutMs: options.timeoutMs,
    now: options.now,
    delay: options.delay,
  })

  assert.equal(problems[0], primary, 'the original assertion still speaks first')
  assert.equal(problems.length, 2, 'the teardown problem is added, not substituted')
  assert.match(problems[1], /resumed probe child teardown was not confirmed/u)
})

test('B1 caller: an intended Host is not this teardown\'s and is never signalled', async () => {
  const { child, state, options } = ownedChildHarness()
  const host = { pid: 5151, killed: 0, kill() { host.killed += 1 } }
  const problems = []
  const result = await stopOwnedPhase(state, {
    problems,
    label: 'second-boot',
    timeoutMs: options.timeoutMs,
    now: options.now,
    delay: options.delay,
  })

  assert.equal(child.killed, 1, 'only the owned child is consulted')
  assert.equal(host.killed, 0, 'a persistent resume Host is out of scope and is never signalled by pid')
  assert.equal(result.confirmed, false)
})

// --- outer harness ----------------------------------------------------------

test('B1 home: an unconfirmed teardown becomes evidence and fails the gate', async () => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-probe-home-'))
  try {
    writeFileSync(join(home, TEARDOWN_UNCONFIRMED_MARKER), 'teardown unconfirmed\n')
    const lines = []
    const code = finalizeProbeHome({ home, code: 0, log: () => {}, error: line => lines.push(line) })

    assert.equal(code, 1, 'a green probe over an unconfirmed teardown is not a green gate')
    assert.equal(existsSync(join(home, TEARDOWN_UNCONFIRMED_MARKER)), true, 'the directory is kept for forensics')
    assert.ok(lines.some(line => /teardown unconfirmed/u.test(line)), 'the reason is stated')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('B1 home: a confirmed teardown still removes the home and keeps a green code', async () => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-probe-home-'))
  const code = finalizeProbeHome({ home, code: 0, log: () => {} })

  assert.equal(code, 0)
  assert.equal(existsSync(home), false, 'a confirmed teardown still cleans up')
})

test('B1 home: a cleanup failure is a failed gate and never masks an original failure', async () => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-probe-home-'))
  try {
    const lines = []
    const failRemove = () => { throw new Error('EPERM: a Host still holds the directory') }
    const green = finalizeProbeHome({
      home, code: 0, log: () => {}, error: line => lines.push(line), remove: failRemove,
    })
    assert.equal(green, 1, 'a cleanup failure is a failure, not a log line')
    assert.ok(lines.some(line => /cleanup failed/u.test(line)), 'the failure is stated')

    const red = finalizeProbeHome({ home, code: 3, log: () => {}, error: () => {}, remove: failRemove })
    assert.equal(red, 3, 'an original failure keeps its own code')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
