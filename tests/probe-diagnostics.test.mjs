/**
 * Diagnostics for the real-PTY probes.
 *
 * The 0.9.0 main-push red (run 45735121259 attempt 1) was a setup probe that printed
 * `resumed first run: … workspace back` and then `FAIL` on the same run. Two things
 * were wrong with the evidence rather than with the product:
 *
 *   - the success line was emitted before the assertions were known to pass;
 *   - the failure left no screen, no child exit status and no versions behind.
 *
 * These cases pin the diagnostics contract: readiness is read from the current
 * terminal grid (not the accumulated stream), the sanitiser runs before any tail,
 * a child's liveness is frozen before intentional teardown, and the reporter never
 * prints a success line on failure.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { screen } from './screen.mjs'
import {
  assertDiagnosticSafe,
  markTeardown,
  observeChild,
  reportOutcome,
  safeDetail,
  safeExcerpt,
  sanitizeText,
  workspaceFrameReady,
  writeDiagnosticBundle,
} from '../scripts/probe-diagnostics.mjs'

const REPO = dirname(dirname(fileURLToPath(import.meta.url)))

/** Replay bytes through the same terminal grid the probe uses. */
async function replay(stream, cols = 100, rows = 30) {
  const grid = await screen(cols, rows)
  await grid.write(stream)
  return grid.grid()
}

test('a cleared dialog frame is not ready even when a later footer is on screen', async () => {
  // The exact review counterexample: stale dialog, clear, then a confirmation and
  // footer in the final frame, but no composer. The accumulated ANSI-stripped text
  // still holds `╭` and `目录:`, so the old text-level test accepted it.
  const stream = [
    '\x1b[2J',
    '\x1b[1;1H',
    '╭── stale dialog ──╮',
    '\x1b[2J',
    '\x1b[29;1H',
    '配置完成',
    '\x1b[30;1H',
    '目录:synthetic',
  ].join('')
  const rows = await replay(stream)
  assert.equal(rows.some(row => row.includes('stale dialog')), false,
    'the clear removed the dialog from the visible frame')
  assert.equal(workspaceFrameReady(rows), false,
    'a footer on a cleared frame is not a workspace')
})

test('a stale transcript prompt without a composer is not ready', async () => {
  const stream = [
    '\x1b[2J',
    '\x1b[4;1H',
    '❯ an old transcript row',
    '\x1b[30;1H',
    '目录:repo',
  ].join('')
  const rows = await replay(stream)
  assert.equal(workspaceFrameReady(rows), false)
})

test('a current-frame composer and footer are ready', async () => {
  const stream = [
    '\x1b[2J',
    '\x1b[25;1H',
    '╭────────────────────────────────────────',
    '\x1b[26;1H',
    '❯ draft',
    '\x1b[28;1H',
    '本地 80ms │ 空闲',
    '\x1b[29;1H',
    '目录:repo · sub:model',
  ].join('')
  const rows = await replay(stream)
  assert.equal(workspaceFrameReady(rows), true)
  assert.equal(rows.at(-2).includes('目录:repo'), true, 'the footer is the last painted row')
  assert.equal(rows.at(-1).trim(), '', 'the row below it is empty')
})

test('the composer check needs the boundary, the prompt and the bottom footer together', () => {
  const base = Array.from({ length: 30 }, () => '')
  base[26] = '╭────────────────────────'
  base[27] = '❯ '
  base[29] = '目录:repo'
  assert.equal(workspaceFrameReady(base), true)
  assert.equal(workspaceFrameReady(base.map((row, index) => (index === 29 ? '' : row))), false,
    'no footer')
  assert.equal(workspaceFrameReady(base.map((row, index) => (index === 26 ? '' : row))), false,
    'no composer boundary')
  assert.equal(workspaceFrameReady(base.map((row, index) => (index === 27 ? '' : row))), false,
    'no prompt')
  const monochrome = base.map((row, index) => (index === 27 ? '> ' : row))
  assert.equal(workspaceFrameReady(monochrome), true, 'the no-colour prompt is still a composer')
  const highFooter = base.map((row, index) => (index === 29 ? '' : row))
  highFooter[20] = '目录:repo'
  assert.equal(workspaceFrameReady(highFooter), false, 'a footer outside the bottom rows is not current')
  assert.equal(workspaceFrameReady(['\x1b[32m╭────\x1b[0m', '\x1b[32m❯\x1b[0m ', '', '目录:repo']), true,
    'ANSI colour runs do not hide the rows')
})

test('sanitisation drops keys, bearer tokens, homes and session ids', () => {
  const raw = [
    'home: /home/alice/project',
    'probe: /tmp/dsh-artifact-home-4BBDnN',
    'key=sk-live-1234567890',
    'Authorization: Bearer abc.def.ghi',
    'DEEPSEEK_API_KEY=sk-xyz-987654321',
    'resume=session-123e4567-e89b-12d3-a456-426614174000',
  ].join('\n')
  const safe = sanitizeText(raw, { home: '/home/alice/project' })
  assert.ok(!safe.includes('/home/alice'), safe)
  assert.ok(!safe.includes('dsh-artifact-home-4BBDnN'), safe)
  assert.ok(!safe.includes('sk-live-1234567890'), safe)
  assert.ok(!safe.includes('sk-xyz-987654321'), safe)
  assert.ok(!safe.includes('abc.def.ghi'), safe)
  assert.ok(!safe.includes('123e4567-e89b-12d3-a456-426614174000'), safe)
  assert.match(safe, /<home>/u)
  assert.match(safe, /<probe-home>/u)
  assert.match(safe, /<redacted-key>/u)
  assert.match(safe, /<redacted-token>/u)
  assert.match(safe, /<session-id>/u)
})

test('a value split by an ANSI run is still one supported pattern', () => {
  const raw = [
    'key sk-\x1b[31mSYNTHETIC-ONLY-123456\x1b[0m',
    'Authorization: Bearer\x1b[0m SYNTHETIC-ONLY-TOKEN',
  ].join('\n')
  const safe = sanitizeText(raw)
  assert.ok(!safe.includes('SYNTHETIC-ONLY'), safe)
  assert.match(safe, /<redacted-key>/u)
  assert.match(safe, /Bearer <redacted-token>/u)
})

test('the outcome reporter never prints success lines for a failed run', () => {
  const success = []
  const errors = []
  const code = reportOutcome({
    problems: ['the workspace never came back'],
    successLines: ['resumed first run: workspace back'],
    log: line => success.push(line),
    error: line => errors.push(line),
  })
  assert.equal(code, 1)
  assert.deepEqual(success, [], 'no success line on failure')
  assert.match(errors.join('\n'), /FAIL/u)
  assert.match(errors.join('\n'), /the workspace never came back/u)

  const ok = []
  const codeOk = reportOutcome({
    problems: [],
    successLines: ['resumed first run: workspace back'],
    log: line => ok.push(line),
    error: () => assert.fail('no error output on success'),
  })
  assert.equal(codeOk, 0)
  assert.deepEqual(ok, ['resumed first run: workspace back'])
})

test('the failure bundle sanitises the whole value before tailing at 65536/32768 bytes', () => {
  const base = mkdtempSync(join(tmpdir(), 'dsh-probe-diag-test-'))
  try {
    const key = 'sk-SYNTHETIC-ONLY-1234567890'
    // Old order was clean(tail(value)): a 65,539-character transcript dropped
    // exactly `sk-`, leaving the payload intact. The bundle must clean first.
    const transcript = `xx/home/synthetic-user\n${key}\n${'x'.repeat(65_539 - 'xx/home/synthetic-user\n'.length - key.length - 1)}`
    assert.equal(transcript.length, 65_539)
    const bearerLine = 'Bearer SYNTHETIC-ONLY-TOKEN\n'
    const screenText = `${bearerLine}${'y'.repeat(32_771 - bearerLine.length)}`
    assert.equal(screenText.length, 32_771)
    const result = writeDiagnosticBundle({
      dir: base,
      phase: 'resumed-save',
      problems: ['timed out waiting for workspace', `raw ${key}`],
      output: transcript,
      screen: screenText,
      child: { name: 'resumed', pid: 4242, exit: { exitCode: 1, signal: null } },
      elapsedMs: 30_123,
      runtime: { node: 'v24.20.0', npm: '11.19.0', pnpm: 'unavailable', os: 'linux 6.8 x64' },
      now: new Date('2026-11-26T02:30:00Z'),
      home: '/home/synthetic-user',
    })
    assert.ok(existsSync(join(result.dir, 'diagnostics.json')))
    assert.ok(existsSync(join(result.dir, 'screen.txt')))
    assert.ok(existsSync(join(result.dir, 'transcript.txt')))
    assert.ok(existsSync(join(result.dir, 'versions.txt')))
    const json = JSON.parse(readFileSync(join(result.dir, 'diagnostics.json'), 'utf8'))
    assert.equal(json.schema, 'dsh-ssh-tui/probe-diagnostics/v1')
    assert.equal(json.phase, 'resumed-save')
    assert.equal(json.elapsedMs, 30_123)
    assert.equal(json.child.name, 'resumed')
    assert.equal(json.child.exit.exitCode, 1)
    assert.equal(json.runtime.pnpm, 'unavailable')
    assert.deepEqual(json.problems, ['timed out waiting for workspace', 'raw <redacted-key>'])
    for (const name of ['diagnostics.json', 'screen.txt', 'transcript.txt', 'versions.txt']) {
      const text = readFileSync(join(result.dir, name), 'utf8')
      assert.ok(!text.includes('SYNTHETIC-ONLY'), `${name} leaked the synthetic payload`)
      assert.ok(!text.includes('synthetic-user'), `${name} leaked the home`)
      assert.ok(!text.includes('\x1b'), `${name} kept an escape sequence`)
    }
    assert.match(readFileSync(join(result.dir, 'versions.txt'), 'utf8'), /node/u)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('a log excerpt sanitises the whole value too', () => {
  const key = 'sk-SYNTHETIC-ONLY-1234567890'
  const raw = `xx/home/synthetic-user\n${key}\n${'z'.repeat(100)}`
  const excerpt = safeExcerpt(raw, 1_600, { home: '/home/synthetic-user' })
  assert.ok(!excerpt.includes('SYNTHETIC-ONLY'), excerpt)
  assert.ok(!excerpt.includes('synthetic-user'), excerpt)
  assert.match(excerpt, /<redacted-key>/u)

  // The same boundary as the old `clean(raw.slice(-1600))`: the cut lands just
  // after `sk-`, so a slice-first sanitiser sees only the payload.
  const straddling = `${'q'.repeat(1_000)} ${key}${'q'.repeat(1_575)}`
  assert.equal(straddling.length, 2_604)
  const boundary = safeExcerpt(straddling, 1_600, { home: '/home/synthetic-user' })
  assert.ok(!boundary.includes('SYNTHETIC-ONLY'), boundary)
  assert.match(boundary, /<redacted-key>/u)
})

test('an unverifiable key prefix fails closed and writes no file', () => {
  const base = mkdtempSync(join(tmpdir(), 'dsh-probe-diag-unsafe-'))
  try {
    assert.throws(() => writeDiagnosticBundle({
      dir: base,
      problems: ['unsafe'],
      output: 'sk-\u200bSYNTHETIC-ONLY-UNVERIFIABLE',
      screen: '',
    }), /unsafe/u)
    assert.deepEqual(readdirSync(base), [], 'no diagnostic file is written when safety is unproven')
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('a captured failure detail sanitises the whole input before the 1200-character cut', () => {
  const home = '/home/synthetic-user'
  const marker = 'SYNTHETIC-ONLY-TAIL-MARKER'
  // The prefix sits before the cut: slice(-1200) drops `sk-` and keeps the body.
  const key = `sk-SYNTHETICONLY${'A'.repeat(100)}${marker}${'B'.repeat(1_100)}`
  const raw = `${'q'.repeat(20)} ${key}`
  assert.ok(raw.length > 1_200)
  const detail = safeDetail(raw, 1_200, { home })
  assert.ok(!detail.includes(marker), 'the cut cannot leave key body behind')
  assert.ok(!detail.includes('sk-'), 'no key prefix is left in the detail')
  assert.match(detail, /<redacted-key>/u)

  const problem = `timed out waiting for the workspace\n--- captured ---\n${detail}`
  const base = mkdtempSync(join(tmpdir(), 'dsh-probe-diag-detail-'))
  try {
    const bundle = writeDiagnosticBundle({
      dir: base,
      phase: 'red-a-green',
      problems: [problem],
      output: 'safe synthetic transcript',
      screen: 'safe synthetic screen',
      now: new Date('2026-11-26T02:30:00Z'),
      home,
    })
    for (const name of readdirSync(bundle.dir)) {
      const text = readFileSync(join(bundle.dir, name), 'utf8')
      assert.ok(!text.includes(marker), `${name} leaked the surviving key body`)
      assert.ok(!text.includes('SYNTHETIC-ONLY'), `${name} leaked the synthetic key`)
    }
    const logs = []
    const code = reportOutcome({
      problems: [problem],
      successLines: [],
      log: line => logs.push(line),
      error: line => logs.push(line),
      home,
    })
    assert.equal(code, 1)
    assert.ok(!logs.join('\n').includes(marker), 'the reporter emitted the surviving key body')
    assert.ok(!logs.join('\n').includes('SYNTHETIC-ONLY'), 'the reporter emitted the synthetic key')
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('the reporter fails closed on an unverifiable split-prefix key', () => {
  const body = 'SYNTHETIC-ONLY-SPLIT-KEY-123456'
  const split = `sk-\u200b${body}`
  assert.throws(() => assertDiagnosticSafe(sanitizeText(split)), /unsafe/u)
  const logs = []
  const code = reportOutcome({
    problems: [split],
    successLines: [],
    log: line => logs.push(line),
    error: line => logs.push(line),
  })
  const text = logs.join('\n')
  assert.equal(code, 1)
  assert.ok(!text.includes(body), 'the reporter emitted the split key body')
  assert.ok(!text.includes('sk-'), 'the reporter emitted the key prefix')
  assert.match(text, /withheld/u, 'the reporter substituted fixed class-only metadata')
})

test('an unverifiable problem in an otherwise safe packet becomes class-only metadata', () => {
  const body = 'SYNTHETIC-ONLY-PACKET-KEY-123456'
  const split = `sk-\u200b${body}`
  const base = mkdtempSync(join(tmpdir(), 'dsh-probe-diag-problem-'))
  try {
    const bundle = writeDiagnosticBundle({
      dir: base,
      problems: [split],
      output: 'safe synthetic transcript',
      screen: 'safe synthetic screen',
      now: new Date('2026-11-26T02:30:00Z'),
    })
    for (const name of readdirSync(bundle.dir)) {
      const text = readFileSync(join(bundle.dir, name), 'utf8')
      assert.ok(!text.includes(body), `${name} leaked the split key body`)
      assert.ok(!text.includes('sk-'), `${name} leaked the key prefix`)
    }
    const json = JSON.parse(readFileSync(join(bundle.dir, 'diagnostics.json'), 'utf8'))
    assert.match(json.problems[0], /withheld/u)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('a rejected packet does not emit the unsafe value through the reporter', () => {
  const body = 'SYNTHETIC-ONLY-REJECTED-KEY-123456'
  const split = `sk-\u200b${body}`
  const base = mkdtempSync(join(tmpdir(), 'dsh-probe-diag-rejected-'))
  try {
    assert.throws(() => writeDiagnosticBundle({
      dir: base,
      problems: [split],
      output: split,
      screen: '',
      home: '/home/synthetic-user',
    }), /unsafe/u)
    assert.deepEqual(readdirSync(base), [], 'a rejected packet leaves no file behind')
    const logs = []
    const code = reportOutcome({
      problems: [split],
      successLines: [],
      log: line => logs.push(line),
      error: line => logs.push(line),
      home: '/home/synthetic-user',
    })
    const text = logs.join('\n')
    assert.equal(code, 1)
    assert.ok(!text.includes(body), 'the reporter emitted the rejected key body')
    assert.ok(!text.includes('sk-'), 'the reporter emitted the rejected key prefix')
    assert.match(text, /withheld/u)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('a format control inside diagnostic text is unverifiable', () => {
  assert.throws(
    () => assertDiagnosticSafe(sanitizeText('before\u200bafter')),
    /format control/u,
  )
  assert.throws(
    () => assertDiagnosticSafe(sanitizeText('sk-SYNTHETIC\u200bONLY-123456')),
    /unsafe/u,
  )
})

test('a spontaneous child exit is frozen before teardown', () => {
  const spontaneous = {
    name: 'spontaneous',
    pid: 7,
    startedAt: 1_000,
    exit: { exitCode: 7, signal: null, at: 2_000 },
  }
  const observed = observeChild(spontaneous, 3_000)
  assert.equal(observed.alive, false)
  assert.equal(observed.teardown, false)
  assert.equal(observed.exit.exitCode, 7)
  assert.equal(observed.elapsedMs, 2_000)

  const live = { name: 'live', pid: 8, startedAt: 1_000 }
  const before = observeChild(live, 2_000)
  assert.equal(before.alive, true)
  assert.equal(before.teardown, false)
  markTeardown(live, 2_100)
  live.exit = { exitCode: null, signal: 'SIGTERM', at: 2_200 }
  const after = observeChild(live, 2_300)
  assert.equal(after.alive, false)
  assert.equal(after.teardown, true)
  assert.equal(after.exit.signal, 'SIGTERM')

  const base = mkdtempSync(join(tmpdir(), 'dsh-probe-diag-child-'))
  try {
    const bundle = writeDiagnosticBundle({
      dir: base,
      problems: ['child state'],
      child: { ...live, observed: before },
      now: new Date('2026-11-26T02:30:00Z'),
    })
    const json = JSON.parse(readFileSync(join(bundle.dir, 'diagnostics.json'), 'utf8'))
    assert.equal(json.child.alive, true, 'the pre-teardown observation is what the packet reports')
    assert.equal(json.child.spontaneous, false)
    assert.equal(json.child.teardown, true, 'the probe stopped a child that was alive at the observation')
    assert.equal(json.child.exit, undefined, 'the later SIGTERM must not be attributed to the run')
    assert.equal(json.child.exitAfterTeardown.signal, 'SIGTERM')
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('the packet keeps the PTY launcher distinct from the Host (the Windows packed RED shape)', () => {
  const base = mkdtempSync(join(tmpdir(), 'dsh-probe-diag-role-'))
  try {
    // The Windows packed RED shape: the launcher exits 0 while no workspace frame is
    // ready and the Host was never identified. The packet used to carry one anonymous
    // `child` and a `spontaneous` exit, which read as "the TUI exited"; the launcher's
    // exit says nothing about the Host.
    const bundle = writeDiagnosticBundle({
      dir: base,
      phase: 'resumed-save',
      problems: ['the launcher exited before the workspace frame was ready'],
      child: { name: 'resumed-save', pid: 4242, exit: { exitCode: 0, signal: null }, teardown: false },
      timeline: {
        name: 'resumed-save',
        stages: [
          { stage: 'spawn', elapsedMs: 0 },
          { stage: 'save-request', elapsedMs: 4_200 },
          { stage: 'launcher-exit', elapsedMs: 4_310 },
        ],
      },
      host: { role: 'host', identity: 'UNKNOWN', alive: 'UNKNOWN', reason: 'missing' },
      patch: {
        firstSave: true,
        configuredBootBeforeSave: false,
        before: { exists: true, rowCount: 3, toolAskUserCount: 0, presentCount: 0, agentDefaultModelRow: true, backupCount: 0 },
        after: { exists: true, rowCount: 5, toolAskUserCount: 1, presentCount: 1, agentDefaultModelRow: true, backupCount: 1 },
        delta: { rowCount: 2, toolAskUserCount: 1, presentCount: 1, backupCount: 1 },
      },
      outcome: 'launcher-exited-host-unknown',
      now: new Date('2026-11-26T02:30:00Z'),
    })
    const json = JSON.parse(readFileSync(join(bundle.dir, 'diagnostics.json'), 'utf8'))
    assert.equal(json.child.role, 'pty-launcher', 'the PTY child is labelled by its role')
    assert.equal(json.host.role, 'host')
    assert.equal(json.host.identity, 'UNKNOWN', 'a launcher-only observation cannot identify the Host')
    assert.equal(json.host.alive, 'UNKNOWN', 'and cannot claim Host liveness')
    assert.equal(json.host.pid, undefined, 'no Host pid is published without verified identity')
    assert.equal(json.outcome, 'launcher-exited-host-unknown', 'the outcome names the launcher, not the TUI')
    assert.deepEqual(json.timeline.stages.map(stage => stage.stage), ['spawn', 'save-request', 'launcher-exit'])
    assert.equal(json.patch.firstSave, true)
    assert.equal(json.patch.before.toolAskUserCount, 0)
    assert.equal(json.patch.after.toolAskUserCount, 1)
    assert.equal(json.patch.delta.backupCount, 1)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('a Host is UNKNOWN unless its lock identity is independently verified', async () => {
  const { hostObservation } = await import('../scripts/probe-diagnostics.mjs')
  // A missing lock is not a dead Host: lock disappearance is not an exit observation.
  const missing = hostObservation({ expectedSessionId: 'session-synthetic' })
  assert.equal(missing.identity, 'UNKNOWN')
  assert.equal(missing.alive, 'UNKNOWN')
  assert.equal(missing.pid, undefined)

  // A live pid with a mismatched/stale identity is a recycled-pid control, not a Host.
  const stale = hostObservation({
    lock: { pid: 99, sessionId: 'session-synthetic' },
    expectedSessionId: 'session-synthetic',
    identityVerified: false,
    alive: true,
  })
  assert.equal(stale.identity, 'STALE')
  assert.equal(stale.alive, 'UNKNOWN')
  assert.equal(stale.pid, undefined, 'a stale pid is never published as the Host')

  const unverifiable = hostObservation({
    lock: { pid: 99, sessionId: 'session-synthetic' },
    expectedSessionId: 'session-synthetic',
    identityVerified: undefined,
    alive: true,
  })
  assert.equal(unverifiable.identity, 'UNKNOWN')
  assert.equal(unverifiable.alive, 'UNKNOWN')

  const verified = hostObservation({
    lock: { pid: 99, sessionId: 'session-synthetic' },
    expectedSessionId: 'session-synthetic',
    identityVerified: true,
    alive: true,
  })
  assert.equal(verified.identity, 'VERIFIED')
  assert.equal(verified.alive, true)
  assert.equal(verified.pid, 99)

  const gone = hostObservation({
    lock: { pid: 99, sessionId: 'session-synthetic' },
    expectedSessionId: 'session-synthetic',
    identityVerified: undefined,
    alive: false,
    pidGone: true,
  })
  assert.equal(gone.identity, 'UNKNOWN', 'a gone pid without identity is not a verified Host exit')
  assert.equal(gone.alive, 'UNKNOWN')
  assert.equal(gone.pidState, 'gone')
  assert.equal(gone.exit, undefined)

  // Lock-only fields (tty/sock/session id) must never reach the packet.
  const privateLock = hostObservation({
    lock: { pid: 99, sessionId: 'session-synthetic', tty: '/dev/pts/7', sock: '/home/alice/secret.sock' },
    expectedSessionId: 'session-synthetic',
    identityVerified: true,
    alive: true,
  })
  assert.ok(!JSON.stringify(privateLock).includes('/home/alice'))
  assert.ok(!JSON.stringify(privateLock).includes('/dev/pts'))
  assert.ok(!JSON.stringify(privateLock).includes('session-synthetic'))
})

test('the outcome classifier never turns a launcher exit into a TUI exit', async () => {
  const { classifyOutcome } = await import('../scripts/probe-diagnostics.mjs')
  const unknown = { identity: 'UNKNOWN', alive: 'UNKNOWN' }
  assert.equal(classifyOutcome({ frameReady: false, launcherAlive: false, host: unknown }), 'launcher-exited-host-unknown')
  assert.equal(classifyOutcome({ frameReady: false, launcherAlive: false, host: { identity: 'VERIFIED', alive: true } }), 'launcher-exited-host-alive')
  assert.equal(classifyOutcome({ frameReady: false, launcherAlive: false, host: { identity: 'VERIFIED', alive: false } }), 'host-exited')
  assert.equal(classifyOutcome({ frameReady: false, launcherAlive: true, host: unknown }), 'launcher-alive-frame-missing')
  // The review counterexample: a retained ready frame, an exited launcher and a
  // verified live Host. The frame must not override the disconnection.
  assert.equal(classifyOutcome({ frameReady: true, launcherAlive: false, host: { identity: 'VERIFIED', alive: true } }), 'launcher-exited-host-alive')
  assert.equal(classifyOutcome({ frameReady: true, launcherAlive: false, host: unknown }), 'launcher-exited-host-unknown')
  assert.equal(classifyOutcome({ frameReady: true, launcherAlive: false, host: { identity: 'VERIFIED', alive: false } }), 'host-exited')
  // Missing connection evidence cannot be workspace-ready either.
  assert.equal(classifyOutcome({ frameReady: true }), 'indeterminate')
  // The normal attached control still succeeds.
  assert.equal(classifyOutcome({ frameReady: true, launcherAlive: true, host: unknown }), 'workspace-ready')
})

test('the FI1 verdict is the attached launcher, not a retained frame or a surviving Host', async () => {
  const { resumedSaveVerdict } = await import('../scripts/probe-diagnostics.mjs')
  const exitedCleanly = { alive: false, exit: { exitCode: 0, signal: null }, teardown: false }
  const attached = { alive: true, exit: undefined, teardown: false }
  const liveHost = { identity: 'VERIFIED', alive: true }
  const unknownHost = { identity: 'UNKNOWN', alive: 'UNKNOWN' }
  const deadHost = { identity: 'VERIFIED', alive: false }

  // The review counterexample: an already-painted workspace and confirmation are
  // on screen, the launcher exited 0, and the Host is verified alive. The retained
  // frame and the Host must not waive the launcher exit.
  const retained = resumedSaveVerdict({ frameReady: true, observed: exitedCleanly, host: liveHost })
  assert.equal(retained.frameReady, true)
  assert.equal(retained.launcherAlive, false)
  assert.equal(retained.hostNotDead, true)
  assert.equal(retained.outcome, 'launcher-exited-host-alive')
  assert.notEqual(retained.outcome, 'host-exited', 'a launcher exit is not relabelled as a Host crash')

  // Normal attached control.
  const green = resumedSaveVerdict({ frameReady: true, observed: attached, host: liveHost })
  assert.equal(green.launcherAlive, true)
  assert.equal(green.hostNotDead, true)
  assert.equal(green.outcome, 'workspace-ready')

  // A verified-dead Host and an unobservable Host stay distinct; only the former
  // fails the separate Host-not-dead observation.
  const dead = resumedSaveVerdict({ frameReady: true, observed: exitedCleanly, host: deadHost })
  assert.equal(dead.hostNotDead, false)
  assert.equal(dead.outcome, 'host-exited')
  const unknown = resumedSaveVerdict({ frameReady: true, observed: exitedCleanly, host: unknownHost })
  assert.equal(unknown.hostNotDead, true)
  assert.equal(unknown.outcome, 'launcher-exited-host-unknown')

  // Missing frame or missing connection evidence cannot yield workspace-ready.
  const heldFrame = resumedSaveVerdict({ frameReady: false, observed: attached, host: liveHost })
  assert.equal(heldFrame.outcome, 'launcher-alive-frame-missing')
  const missingConnection = resumedSaveVerdict({ frameReady: true, observed: undefined, host: liveHost })
  assert.equal(missingConnection.launcherAlive, 'UNKNOWN')
  assert.equal(missingConnection.outcome, 'indeterminate')
})

test('the stage timeline is allowlisted, monotonic and first-occurrence only', async () => {
  const { createTimeline, recordStage, timelineDocument, TIMELINE_STAGES } = await import('../scripts/probe-diagnostics.mjs')
  assert.deepEqual([...TIMELINE_STAGES], [
    'spawn', 'attach', 'save-request', 'row-insert', 'backup', 'confirmation', 'current-frame', 'relay-settle', 'recovery', 'host-dispose', 'launcher-exit',
  ])
  const timeline = createTimeline('resumed-save', 1_000)
  assert.equal(recordStage(timeline, 'spawn', 1_000).elapsedMs, 0)
  assert.equal(recordStage(timeline, 'attach', 1_250).elapsedMs, 250)
  // A wall clock that goes backwards must not reorder the timeline.
  assert.equal(recordStage(timeline, 'save-request', 1_200).elapsedMs, 250)
  // A repeated observation keeps the first elapsed time.
  assert.equal(recordStage(timeline, 'attach', 1_400).elapsedMs, 250)
  assert.throws(() => recordStage(timeline, 'raw-transcript', 1_500), /allowlist/u,
    'a stage that is not allowlisted cannot be added to a public packet')
  const document = timelineDocument(timeline)
  assert.deepEqual(document.stages, [
    { stage: 'spawn', elapsedMs: 0 },
    { stage: 'attach', elapsedMs: 250 },
    { stage: 'save-request', elapsedMs: 250 },
  ])
})

test('patch facts are counts and existence only, never the patch value', async () => {
  const { patchFacts, patchDelta } = await import('../scripts/probe-diagnostics.mjs')
  const canary = 'sk-SYNTHETIC-ONLY-PATCH-1234567890'
  const text = [
    '- id: tool-ask-user',
    "  name: '@deepseek-ai/dsh-tool-ask-user'",
    '- id: present',
    "  name: '@deepseek-ai/dsh-tool-present'",
    '- id: agent-default-model',
    `# ${canary} /home/synthetic-user/project`,
  ].join('\n')
  const before = patchFacts({ exists: false })
  const after = patchFacts({ exists: true, text, backupCount: 1 })
  assert.deepEqual(after, {
    exists: true,
    rowCount: 3,
    toolAskUserCount: 1,
    presentCount: 1,
    agentDefaultModelRow: true,
    backupCount: 1,
  })
  assert.deepEqual(patchDelta(before, after), {
    rowCount: 3,
    toolAskUserCount: 1,
    presentCount: 1,
    backupCount: 1,
  })
  const serialized = JSON.stringify(after)
  assert.ok(!serialized.includes('SYNTHETIC-ONLY'), 'patch facts leaked the canary')
  assert.ok(!serialized.includes('/home/'), 'patch facts leaked a path')

  const duplicate = patchFacts({ exists: true, text: `${text}\n- id: present\n`, backupCount: 2 })
  assert.equal(duplicate.presentCount, 2, 'a duplicate row is counted, not hidden')
})

test('the new structured fields fail closed instead of publishing an unsafe value', () => {
  const base = mkdtempSync(join(tmpdir(), 'dsh-probe-diag-field-safe-'))
  try {
    assert.throws(() => writeDiagnosticBundle({
      dir: base,
      problems: ['unsafe timeline name'],
      output: 'safe synthetic transcript',
      screen: 'safe synthetic screen',
      timeline: { name: 'sk-SYNTHETIC-ONLY-TIMELINE', stages: [] },
    }), /unsafe/u)
    assert.deepEqual(readdirSync(base), [], 'a rejected packet leaves no file behind')
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('the synthetic failure packet is written sanitised and exits nonzero', () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-probe-diag-e2e-'))
  const home = join(root, 'synthetic-home')
  const diag = join(home, 'nested-output', 'diagnostics')
  try {
    const env = { ...process.env, PROBE_DIAG_SELFTEST: '1', PROBE_DIAG_DIR: diag, HOME: home }
    delete env.USERPROFILE
    const result = spawnSync(process.execPath, [join(REPO, 'scripts/tui-setup-probe.mjs')], {
      cwd: REPO,
      env,
      encoding: 'utf8',
      timeout: 120_000,
    })
    assert.equal(result.status, 1, 'expected the self-test to exit nonzero')
    assert.ok(/FAIL/u.test(result.stderr), 'stderr reports FAIL')
    assert.ok(/<redacted-key>/u.test(result.stderr), 'stderr shows the redacted key class')
    assert.ok(!result.stderr.includes('SYNTHETIC-ONLY'), 'stderr leaked the synthetic payload')
    assert.ok(!result.stderr.includes('/home/synthetic-user'), 'stderr leaked the fixed synthetic home')
    assert.ok(!result.stdout.includes(home), 'stdout printed the synthetic home')
    assert.ok(!result.stderr.includes(home), 'stderr printed the synthetic home')
    assert.ok(!result.stdout.includes(diag), 'stdout printed the diagnostic destination')
    assert.ok(!result.stderr.includes(diag), 'stderr printed the diagnostic destination')
    assert.match(result.stderr, /diagnostics: tui-setup-probe-\S+ written under the configured diagnostic destination/u,
      'the log names the generated packet and the configured location category, not the path')
    const runs = readdirSync(diag)
    assert.equal(runs.length, 1, `one packet: ${runs.join(', ')}`)
    const dir = join(diag, runs[0])
    for (const name of readdirSync(dir)) {
      const text = readFileSync(join(dir, name), 'utf8')
      assert.ok(!text.includes('SYNTHETIC-ONLY'), `${name} leaked the synthetic payload`)
      assert.ok(!text.includes('/home/synthetic-user'), `${name} leaked the home`)
      assert.ok(!text.includes(home), `${name} leaked the synthetic run home`)
      assert.ok(!text.includes(diag), `${name} leaked the diagnostic destination`)
      assert.ok(!text.includes('\x1b'), `${name} kept an escape sequence`)
    }
    const json = JSON.parse(readFileSync(join(dir, 'diagnostics.json'), 'utf8'))
    assert.equal(json.phase, 'self-test')
    assert.equal(json.child.role, 'pty-launcher')
    assert.equal(json.child.alive, false)
    assert.equal(json.child.teardown, false)
    assert.equal(json.child.exit.exitCode, 0)
    assert.equal(json.timeline.stages[0].stage, 'spawn')
    assert.equal(json.host.identity, 'UNKNOWN')
    assert.equal(json.host.alive, 'UNKNOWN')
    assert.equal(json.patch.firstSave, true)
    assert.equal(json.patch.before.toolAskUserCount, 0)
    assert.equal(json.patch.after.toolAskUserCount, 1)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('a self-test bundle write failure is path-free and still exits nonzero', () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-probe-diag-e2e-fail-'))
  const home = join(root, 'synthetic-home')
  const blocker = join(home, 'blocker')
  const diag = join(blocker, 'diagnostics')
  try {
    mkdirSync(home, { recursive: true })
    writeFileSync(blocker, 'not a directory')
    const env = { ...process.env, PROBE_DIAG_SELFTEST: '1', PROBE_DIAG_DIR: diag, HOME: home }
    delete env.USERPROFILE
    const result = spawnSync(process.execPath, [join(REPO, 'scripts/tui-setup-probe.mjs')], {
      cwd: REPO,
      env,
      encoding: 'utf8',
      timeout: 120_000,
    })
    assert.equal(result.status, 1, 'expected the self-test write failure to exit nonzero')
    assert.ok(/could not write the self-test bundle under the configured diagnostic destination/u.test(result.stderr),
      'the write failure is reported by category')
    assert.ok(/ENOTDIR/u.test(result.stderr), 'the path-free errno code is kept')
    assert.ok(!result.stderr.includes(home), 'stderr printed the synthetic home')
    assert.ok(!result.stderr.includes(diag), 'stderr printed the diagnostic destination')
    assert.ok(!/^\s+at .*mkdirSync/mu.test(result.stderr), 'the raw stack reached the log')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('a real failed boot and its --keep notice print no raw path', () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-probe-diag-boot-'))
  const home = join(root, 'synthetic-home')
  const diag = join(home, 'nested-output', 'diagnostics')
  const fakeCli = join(root, 'fake-tui.mjs')
  try {
    mkdirSync(home, { recursive: true })
    // A real PTY child that settles into the workspace: with PROBE_REQUIRE_WIZARD the
    // probe fails fast (after its three-second settle window) and reaches the same
    // bundle/reporter boundary as a red setup run, without a provider or real home.
    writeFileSync(fakeCli, "process.stdout.write('目录:fake\\n'); setInterval(() => {}, 1000)\\n")
    const env = {
      ...process.env,
      HOME: home,
      PROBE_HOME: home,
      PROBE_CLI: fakeCli,
      PROBE_DIAG_DIR: diag,
      PROBE_REQUIRE_WIZARD: '1',
    }
    delete env.USERPROFILE
    const result = spawnSync(process.execPath, [join(REPO, 'scripts/tui-setup-probe.mjs'), '--keep'], {
      cwd: REPO,
      env,
      encoding: 'utf8',
      timeout: 60_000,
    })
    if (/node-pty is unavailable/u.test(result.stdout ?? '')) {
      // The probe's own documented skip: this host cannot exercise a PTY. Not a pass
      // for the path check, but the self-test above still covers the writer/reporter.
      assert.equal(result.status, 0)
      return
    }
    assert.equal(result.status, 1, 'expected the failing boot to exit nonzero')
    assert.ok(/FAIL/u.test(result.stderr), 'stderr reports FAIL')
    assert.ok(/diagnostics: tui-setup-probe-\S+ written under the configured diagnostic destination/u.test(result.stderr),
      'the bundle log names the packet and the location category')
    assert.ok(/probe home kept: the configured probe home \(PROBE_HOME or DSH_HOME\); its path is not printed/u.test(result.stdout),
      'the keep notice is path-free')
    assert.ok(!result.stdout.includes(home), 'stdout printed the synthetic home')
    assert.ok(!result.stderr.includes(home), 'stderr printed the synthetic home')
    assert.ok(!result.stdout.includes(diag), 'stdout printed the diagnostic destination')
    assert.ok(!result.stderr.includes(diag), 'stderr printed the diagnostic destination')
    const runs = readdirSync(diag)
    assert.equal(runs.length, 1, `one packet: ${runs.join(', ')}`)
    const dir = join(diag, runs[0])
    assert.ok(existsSync(join(dir, 'diagnostics.json')), 'the intended packet exists')
    for (const name of readdirSync(dir)) {
      const text = readFileSync(join(dir, name), 'utf8')
      assert.ok(!text.includes(home), `${name} leaked the synthetic run home`)
      assert.ok(!text.includes(diag), `${name} leaked the diagnostic destination`)
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
