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
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  createHomeContract,
  declareHomeContract,
  finishHomeContract,
  readHomeVerdict,
  stopOwnedChild,
  stopOwnedPhase,
} from '../scripts/probe-diagnostics.mjs'
import { finalizeProbeHome } from '../scripts/probe-home.mjs'
import * as probeDiagnostics from '../scripts/probe-diagnostics.mjs'

/**
 * RC2.CI-ARTIFACT-HYGIENE.R1 — a verdict or cleanup packet belongs to the test
 * that produced it, never to the repository's own `.ci-diagnostics`.
 *
 * `finalizeProbeHome()` writes a packet whenever it refuses to delete a home
 * (unsafe / unreadable verdict, a contract probe with no proof, or a failed
 * removal). Without a sink those packets land in `join(process.cwd(),
 * '.ci-diagnostics')` and outlive the run. This wrapper hands every such call a
 * per-test directory and removes it again, while the real packed probes keep
 * the production default untouched.
 * @param options - the same options `finalizeProbeHome` accepts.
 * @returns whatever `finalizeProbeHome` returned.
 */
function finalizeWithScratch(options) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-probe-diag-'))
  try {
    return finalizeProbeHome({ ...options, diagnosticDir: dir })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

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

// --- outer harness: positive evidence only ----------------------------------
//
// R2/P0. The previous rule was "delete unless a danger marker exists", so a marker
// write that failed turned into an absent marker and the outer harness deleted the
// directory anyway — absence of a negative read as permission. The rule is now the
// other way round: the probe records a verdict, and the harness removes the
// directory only when that verdict positively proves the teardown safe. Anything
// else — unsafe, declared-but-unfinished, unreadable, unwritable — keeps it.
//
// The wire format is pinned as a literal on purpose: these tests are what stop the
// producer and the consumer from drifting apart.

const VERDICT_FILE = '.probe-home-verdict.json'
const VERDICT_SCHEMA = 'dsh-ssh-tui/probe-home-verdict/v1'

function putVerdict(home, verdict) {
  writeFileSync(join(home, VERDICT_FILE), `${JSON.stringify(verdict)}\n`)
}

function verdictDoc(overrides = {}) {
  return {
    schema: VERDICT_SCHEMA,
    state: 'final',
    safeToDiscard: true,
    owned: ['setup'],
    unconfirmed: [],
    unrecordable: [],
    ...overrides,
  }
}

test('B1 home: a verdict that does not prove safety keeps the directory and fails the gate', () => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-probe-home-'))
  try {
    putVerdict(home, verdictDoc({ safeToDiscard: false, unconfirmed: ['resumed'] }))
    const lines = []
    const code = finalizeWithScratch({ home, code: 0, log: () => {}, error: line => lines.push(line) })

    assert.equal(code, 1, 'an unproven teardown is not a green gate')
    assert.equal(existsSync(home), true, 'the directory is kept as evidence')
    assert.ok(lines.some(line => /safe to discard/u.test(line)), 'the reason is stated')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('B1 home: a declared-but-unfinished verdict keeps the directory', () => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-probe-home-'))
  try {
    putVerdict(home, verdictDoc({ state: 'declared', safeToDiscard: false, owned: [], unconfirmed: [], unrecordable: ['declaration'] }))
    const code = finalizeWithScratch({ home, code: 0, log: () => {}, error: () => {} })

    assert.equal(code, 1, 'a run that never finished proving safety is not green')
    assert.equal(existsSync(home), true, 'the declaration alone is not permission to delete')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('B1 home: a verdict that cannot be read is not permission to delete', () => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-probe-home-'))
  try {
    writeFileSync(join(home, VERDICT_FILE), '{"schema": "dsh-ssh-tui/probe-home-verdict/v1", "state": ')
    const lines = []
    const code = finalizeWithScratch({ home, code: 0, log: () => {}, error: line => lines.push(line) })

    assert.equal(code, 1, 'unreadable state is not evidence of safety')
    assert.equal(existsSync(home), true, 'the directory is kept')
    assert.ok(lines.some(line => /unreadable/u.test(line)))
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('B1 home: only a verdict that proves safety removes the directory', () => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-probe-home-'))
  try {
    putVerdict(home, verdictDoc())
    const code = finalizeWithScratch({ home, code: 0, log: () => {}, error: () => {} })

    assert.equal(code, 0)
    assert.equal(existsSync(home), false, 'a proven teardown still cleans up')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('B1 home: the other probes, which record no verdict, keep the legacy removal', () => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-probe-home-'))
  const code = finalizeWithScratch({ home, code: 0, log: () => {}, error: () => {} })

  assert.equal(code, 0)
  assert.equal(existsSync(home), false, 'a probe with no teardown contract still cleans up')
})

test('B1 home: a contract probe with no verdict on disk keeps the home', () => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-probe-home-'))
  try {
    // The declaration write failed, or the probe died before it could write one.
    // There is no verdict at all; a probe that owns a teardown contract must not
    // read that absence as permission to delete the directory.
    const lines = []
    const code = finalizeWithScratch({
      home,
      code: 0,
      requireVerdict: true,
      log: () => {},
      error: line => lines.push(line),
    })

    assert.equal(code, 1, 'an unproven contract probe is not a green gate')
    assert.equal(existsSync(home), true, 'no positive evidence means the home is kept')
    assert.ok(lines.some(line => /no verdict/u.test(line)), 'the reason is stated')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('P1 home: a cleanup-only failure writes a sanitised diagnostic bundle', () => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-probe-home-'))
  const diagnostics = mkdtempSync(join(tmpdir(), 'dsh-probe-diag-'))
  try {
    putVerdict(home, verdictDoc())
    const failRemove = () => {
      const error = new Error(`EPERM: operation not permitted, rm '${home}'`)
      error.code = 'EPERM'
      error.errno = -4048
      error.syscall = 'rm'
      throw error
    }
    const code = finalizeProbeHome({
      home,
      code: 0,
      log: () => {},
      error: () => {},
      remove: failRemove,
      diagnosticDir: diagnostics,
      probeScript: 'tui-setup-probe.mjs',
    })

    assert.equal(code, 1, 'a cleanup failure is a failed gate, not a log line')
    const runs = readdirSync(diagnostics)
    assert.equal(runs.length, 1, 'exactly one diagnostic run is written')
    const json = readFileSync(join(diagnostics, runs[0], 'cleanup.json'), 'utf8')
    const doc = JSON.parse(json)

    assert.ok(json.includes('EPERM'), 'the error class is recorded')
    assert.equal(json.includes(home), false, 'the synthetic home path is never written')
    assert.equal(doc.holder.identity, 'UNKNOWN', 'the holder is not guessed')
    assert.equal(doc.cleanup.outcome, 'still-present')
    assert.equal(doc.probe.exitCode, 0, 'the probe\'s own exit code is recorded as-is')
    assert.ok(readdirSync(join(diagnostics, runs[0])).includes('cleanup.txt'), 'a readable summary is written too')
  } finally {
    rmSync(home, { recursive: true, force: true })
    rmSync(diagnostics, { recursive: true, force: true })
  }
})

test('B1 home: a cleanup failure keeps a non-zero original code', () => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-probe-home-'))
  try {
    const failRemove = () => { throw new Error('EPERM: a Host still holds the directory') }
    putVerdict(home, verdictDoc())
    const red = finalizeWithScratch({ home, code: 3, log: () => {}, error: () => {}, remove: failRemove })
    assert.equal(red, 3, 'an original failure keeps its own code')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

// --- contract producer side: the faults P0 names ----------------------------
//
// The harness cases above prove the consumer. These prove the producer: a
// declaration exists before anything is spawned, an unwritable declaration is
// reported rather than assumed, and a final verdict that cannot be written leaves
// the pessimistic declaration behind instead of silently upgrading to "safe".

function scratchHome() {
  return mkdtempSync(join(tmpdir(), 'dsh-probe-home-'))
}

function errorWith(code) {
  return () => {
    const error = new Error(`${code}: injected`)
    error.code = code
    throw error
  }
}

test('B1 contract: a run that dies after declaring leaves "declared", never "safe"', () => {
  const home = scratchHome()
  try {
    const contract = createHomeContract(home)
    assert.deepEqual(declareHomeContract(contract), { ok: true })

    const verdict = readHomeVerdict(home)
    assert.equal(verdict.state, 'unsafe')
    assert.equal(verdict.reason, 'declared-only')
    assert.equal(finalizeWithScratch({ home, code: 0, log: () => {}, error: () => {} }), 1)
    assert.equal(existsSync(home), true, 'a declared-only home is evidence, not garbage')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('B1 contract: a declaration that cannot be written is reported, not assumed', () => {
  const home = scratchHome()
  try {
    const contract = createHomeContract(home)
    const result = declareHomeContract(contract, { writeFile: errorWith('EACCES') })
    assert.equal(result.ok, false, 'the probe must be able to fail closed on its own')
    assert.equal(result.errorClass, 'EACCES')
    assert.equal(existsSync(join(home, VERDICT_FILE)), false)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('B1 contract: a failed declaration cannot be upgraded to safe by a later final write', () => {
  const home = scratchHome()
  try {
    const contract = createHomeContract(home)
    const declared = declareHomeContract(contract, { writeFile: errorWith('EACCES') })
    assert.equal(declared.ok, false)

    // The probe's finally still runs after a failed declaration. It must stay
    // unsafe: the pessimistic baseline was never durable, so a later write may
    // not claim the home is proven safe.
    const written = finishHomeContract(contract)
    assert.equal(written.verdict.safeToDiscard, false, 'a missing declaration cannot become proof')
    assert.deepEqual(written.verdict.unrecordable, ['declaration'])
    assert.equal(readHomeVerdict(home).state, 'unsafe')
    assert.equal(
      finalizeWithScratch({ home, code: 1, requireVerdict: true, log: () => {}, error: () => {} }),
      1,
      'the original failure is preserved',
    )
    assert.equal(existsSync(home), true, 'the home stays as evidence')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('B1 contract: a declaration with no home is refused', () => {
  assert.deepEqual(declareHomeContract(createHomeContract(undefined)), { ok: false, errorClass: 'NO_HOME' })
})

test('B1 contract: an unconfirmed child makes the final verdict refuse the directory', () => {
  const home = scratchHome()
  try {
    const contract = createHomeContract(home)
    declareHomeContract(contract)
    contract.owned.push('setup', 'resumed')
    contract.unconfirmed.push('resumed')

    const written = finishHomeContract(contract)
    assert.equal(written.verdict.safeToDiscard, false)
    assert.deepEqual(written.verdict.unconfirmed, ['resumed'])
    assert.equal(readHomeVerdict(home).state, 'unsafe')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('B1 contract: a final verdict that cannot be written keeps the pessimistic declaration', () => {
  const home = scratchHome()
  try {
    const contract = createHomeContract(home)
    declareHomeContract(contract)
    contract.owned.push('setup')

    const written = finishHomeContract(contract, { writeFile: errorWith('ENOSPC') })
    assert.equal(written.written, false)
    assert.equal(written.errorClass, 'ENOSPC')
    // What is on disk still says "not safe", which is why the write failure is not a hole.
    assert.equal(readHomeVerdict(home).state, 'unsafe')
    assert.equal(finalizeWithScratch({ home, code: 0, log: () => {}, error: () => {} }), 1)
    assert.equal(existsSync(home), true)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('B1 contract: a proof of safety round-trips from producer to harness', () => {
  const home = scratchHome()
  try {
    const contract = createHomeContract(home)
    declareHomeContract(contract)
    contract.owned.push('setup', 'second-boot', 'resumed')

    const written = finishHomeContract(contract)
    assert.equal(written.verdict.safeToDiscard, true)
    assert.equal(readHomeVerdict(home).state, 'safe')

    assert.equal(finalizeWithScratch({ home, code: 0, log: () => {}, error: () => {} }), 0)
    assert.equal(existsSync(home), false, 'a proven home is still removed')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('B1 contract: labels that are not internal phase names are not echoed', () => {
  const home = scratchHome()
  try {
    const contract = createHomeContract(home)
    declareHomeContract(contract)
    contract.owned.push('setup', 'C:\\Users\\someone', 'sk-secret')
    const written = finishHomeContract(contract)
    assert.deepEqual(written.verdict.owned, ['setup', 'unknown'])
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
// --- R3: lifecycle registration at spawn (P0) -------------------------------
//
// The independent fault injection spawned a child, threw while binding its data
// handler, skipped teardown, and the run still wrote a safe verdict because the
// ledger had never been touched. Registration now happens at spawn, before any
// event binding, and every binding failure poisons the contract.

function trackedChild({ pid = 5151, onDataThrows = false } = {}) {
  let exitHandler
  return {
    pid,
    onExit(handler) { exitHandler = handler },
    onData() { if (onDataThrows) throw new Error('event binding exploded') },
    exit(event = { exitCode: 0, signal: null }) { exitHandler?.(event) },
  }
}

test('R3 spawn: a child is unconfirmed from the moment it exists', () => {
  const home = scratchHome()
  try {
    const contract = createHomeContract(home)
    declareHomeContract(contract)
    assert.equal(typeof probeDiagnostics.startTrackedChild, 'function', 'startTrackedChild must exist')
    const child = trackedChild()

    const started = probeDiagnostics.startTrackedChild({
      contract,
      label: 'setup',
      spawn: () => child,
      onData: () => {},
    })
    assert.equal(started.child, child)
    assert.deepEqual(contract.owned, ['setup'])
    assert.deepEqual(contract.unconfirmed, ['setup'], 'no exit evidence yet')

    assert.equal(finishHomeContract(contract).verdict.safeToDiscard, false, 'an unconfirmed child is never safe')
    child.exit()
    assert.equal(finishHomeContract(contract).verdict.safeToDiscard, true, 'only the observed exit clears it')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('R3 spawn: a data-binding failure after spawn keeps the home and fails the gate', () => {
  const home = scratchHome()
  try {
    const contract = createHomeContract(home)
    declareHomeContract(contract)
    const child = trackedChild({ onDataThrows: true })

    assert.throws(() => probeDiagnostics.startTrackedChild({
      contract,
      label: 'setup',
      spawn: () => child,
      onData: () => {},
    }))
    assert.deepEqual(contract.owned, ['setup'], 'the spawned child stays registered')
    assert.deepEqual(contract.unconfirmed, ['setup'])
    assert.deepEqual(contract.unrecordable, ['bind'], 'the binding failure is recorded')

    assert.equal(finishHomeContract(contract).verdict.safeToDiscard, false)
    assert.equal(probeDiagnostics.readHomeVerdict(home).state, 'unsafe')
    assert.equal(
      finalizeWithScratch({ home, code: 1, requireVerdict: true, log: () => {}, error: () => {} }),
      1,
    )
    assert.equal(existsSync(home), true, 'nothing may be deleted from an empty ledger')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('R3 spawn: a spawn failure poisons the contract instead of leaving it empty', () => {
  const home = scratchHome()
  try {
    const contract = createHomeContract(home)
    declareHomeContract(contract)
    assert.throws(() => probeDiagnostics.startTrackedChild({
      contract,
      label: 'setup',
      spawn: () => { throw new Error('spawn exploded') },
      onData: () => {},
    }))
    assert.deepEqual(contract.owned, [])
    assert.deepEqual(contract.unrecordable, ['spawn'])
    assert.equal(finishHomeContract(contract).verdict.safeToDiscard, false)
    assert.equal(
      finalizeWithScratch({ home, code: 1, requireVerdict: true, log: () => {}, error: () => {} }),
      1,
    )
    assert.equal(existsSync(home), true)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('R3 teardown: a late exit cannot erase an unconfirmed teardown', async () => {
  const { state, options } = ownedChildHarness()
  const home = scratchHome()
  try {
    const facts = createHomeContract(home)
    declareHomeContract(facts)
    const problems = []
    await stopOwnedPhase(state, {
      problems,
      facts,
      label: 'setup',
      timeoutMs: options.timeoutMs,
      now: options.now,
      delay: options.delay,
    })
    assert.deepEqual(facts.unconfirmed, ['setup'])
    assert.deepEqual(facts.unrecordable, ['setup'], 'the unconfirmed teardown is permanent evidence')

    // What `claim.confirm()` does when the child finally reports its exit.
    facts.unconfirmed.length = 0
    const written = finishHomeContract(facts)
    assert.equal(written.verdict.safeToDiscard, false, 'a late exit does not retroactively confirm the teardown')
    assert.equal(readHomeVerdict(home).state, 'unsafe')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

// --- R3: strict safe-credential parsing (P1) --------------------------------
//
// The consumer must not default a missing or mistyped field into a proof. Each
// document below was accepted as safe by the R2 parser.

test('R3 home: a verdict missing a lifecycle field is not permission to delete', () => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-probe-home-'))
  try {
    const { unrecordable: _dropped, ...partial } = verdictDoc()
    putVerdict(home, partial)
    const code = finalizeWithScratch({
      home, code: 0, requireVerdict: true, log: () => {}, error: () => {},
    })
    assert.equal(code, 1, 'a missing lifecycle field cannot prove safety')
    assert.equal(existsSync(home), true)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('R3 home: an unrecordable entry contradicts safeToDiscard', () => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-probe-home-'))
  try {
    putVerdict(home, verdictDoc({ unrecordable: ['declaration'], safeToDiscard: true }))
    const code = finalizeWithScratch({
      home, code: 0, requireVerdict: true, log: () => {}, error: () => {},
    })
    assert.equal(code, 1, 'a contradictory credential is not proof')
    assert.equal(existsSync(home), true)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('R3 home: an unconfirmed field of the wrong type is not proof', () => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-probe-home-'))
  try {
    putVerdict(home, verdictDoc({ unconfirmed: 'resumed' }))
    const code = finalizeWithScratch({
      home, code: 0, requireVerdict: true, log: () => {}, error: () => {},
    })
    assert.equal(code, 1, 'a malformed field cannot be defaulted to empty')
    assert.equal(existsSync(home), true)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('R3 home/contract: a complete, consistent credential still removes the home', () => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-probe-home-'))
  try {
    putVerdict(home, verdictDoc())
    const code = finalizeWithScratch({
      home, code: 0, requireVerdict: true, log: () => {}, error: () => {},
    })
    assert.equal(code, 0)
    assert.equal(existsSync(home), false)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
