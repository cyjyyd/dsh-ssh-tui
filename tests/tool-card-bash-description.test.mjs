/**
 * 0.3.0-rc.4 made Bash's `description` optional.
 *
 * These assertions pin both halves of that change without weakening the
 * existing shell-card behavior:
 *  - a valid shell call without `description` still presents as the terminal
 *    card (`$ command`), and malformed arguments fall back to the generic card;
 *  - a settled Bash result without `description` is a one-shot command only
 *    when its recorded result `cwd` is absolute. Without that it stays generic
 *    so no exit status is inferred for a persistent shell; a background shell
 *    settles as a job acknowledgement (no exit status).
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import { setLocale } from '../lib/i18n/index.js'
import {
  presentToolCall,
  recordedAbsolutePath,
  shellCallArgs,
  shellResultMode,
} from '../lib/tool-present.js'
import { SshTui } from '../lib/tui.js'

setLocale('zh')

function fixture(hostVersion = '0.3.0-rc.4') {
  const ctx = { get: () => undefined, on() { return () => {} } }
  const agent = {
    id: 'main-session',
    options: {},
    status: 'idle',
    session: { id: 'main-session', events: [] },
    cancel() {},
  }
  const tui = new SshTui(ctx, agent, { sessionId: 'main-session', color: false, hostVersion })
  tui.rows.length = 0
  return { tui, agent }
}

function call(tui, agent, callId, name, args) {
  tui.handleSessionEvent(agent.session, {
    type: 'tool/call',
    time: 1,
    data: { callId, name, arguments: JSON.stringify(args) },
  })
}

function result(tui, agent, callId, text, meta, isError = false) {
  tui.handleSessionEvent(agent.session, {
    type: 'tool/result',
    time: 2,
    data: {
      message: {
        role: 'tool',
        source: { callId },
        content: [{ type: 'text', text }],
        isError,
      },
      ...(meta === undefined ? {} : { meta }),
    },
  })
  return tui.rows.findLast(row => row.kind === 'tool' && row.callId === callId)
}

function jobEvent(tui, agent, type, callId, jobId, time) {
  tui.handleSessionEvent(agent.session, {
    type,
    time,
    data: {
      jobId,
      owner: 'main-session',
      kind: callId.startsWith('p') ? 'pwsh' : 'bash',
      label: 'test',
      startedAt: 0,
      toolCall: { callId, rootCallId: callId },
    },
  })
}

test('shell argument structure accepts an omitted description and rejects malformed fields', () => {
  assert.deepEqual(shellCallArgs('bash', JSON.stringify({ command: 'ls -la' })), {
    command: 'ls -la',
    description: undefined,
    workdir: undefined,
    background: false,
  })
  assert.deepEqual(shellCallArgs('pwsh', JSON.stringify({
    command: 'Get-ChildItem',
    description: 'List files',
    workdir: '/work',
    run_in_background: true,
  })), {
    command: 'Get-ChildItem',
    description: 'List files',
    workdir: '/work',
    background: true,
  })
  for (const malformed of [
    { command: 'ls', description: '   ' },
    { command: 'ls', description: null },
    { command: 'ls', description: 7 },
    { command: '' },
    { command: 'ls', timeoutMs: 0 },
    { command: 'ls', timeoutMs: '1000' },
    { command: 'ls', workdir: 7 },
    { command: 'ls', run_in_background: 'yes' },
  ]) {
    assert.equal(shellCallArgs('bash', JSON.stringify(malformed)), null, JSON.stringify(malformed))
  }
  assert.equal(shellCallArgs('read', JSON.stringify({ path: '/work/a.ts' })), null)

  // Presentation keeps the command summary with or without a description; a
  // malformed description must not fabricate a shell card.
  const omitted = presentToolCall('bash', JSON.stringify({ command: 'ls -la' }))
  assert.equal(omitted.title, '终端')
  assert.equal(omitted.summary, '$ ls -la')
  assert.equal(omitted.command, 'ls -la')
  const described = presentToolCall('bash', JSON.stringify({ command: 'ls -la', description: 'List files' }))
  assert.equal(described.summary, '$ ls -la')
  assert.equal(described.command, 'ls -la')
  const background = presentToolCall('bash', JSON.stringify({ command: 'sleep 1', run_in_background: true }))
  assert.equal(background.background, true)
  const malformed = presentToolCall('bash', JSON.stringify({ command: 'ls -la', description: ' ' }))
  assert.equal(malformed.command, undefined)
  assert.equal(malformed.background, undefined)
  assert.notEqual(malformed.summary, '$ ls -la')
})

test('recorded result cwd is absolute only for real POSIX or Windows paths', () => {
  assert.equal(recordedAbsolutePath({ cwd: '/work' }), '/work')
  assert.equal(recordedAbsolutePath({ cwd: 'C:\\work' }), 'C:\\work')
  assert.equal(recordedAbsolutePath({ cwd: 'C:/work' }), 'C:/work')
  assert.equal(recordedAbsolutePath({ cwd: 'relative/path' }), undefined)
  assert.equal(recordedAbsolutePath({ cwd: '' }), undefined)
  assert.equal(recordedAbsolutePath({ cwd: 7 }), undefined)
  assert.equal(recordedAbsolutePath(null), undefined)
  assert.equal(recordedAbsolutePath([]), undefined)
})

test('result mode separates one-shot Bash, persistent shell, and background jobs', () => {
  const oneShotArgs = JSON.stringify({ command: 'exit 3' })
  assert.deepEqual(shellResultMode('bash', oneShotArgs, { cwd: '/work' }), { mode: 'shell', cwd: '/work' })
  assert.equal(shellResultMode('bash', oneShotArgs, undefined).mode, 'generic')
  assert.equal(shellResultMode('bash', oneShotArgs, { cwd: 'relative' }).mode, 'generic')
  // Only Bash records a one-shot cwd for this compatibility promise.
  assert.equal(shellResultMode('pwsh', oneShotArgs, { cwd: '/work' }).mode, 'generic')

  const described = JSON.stringify({ command: 'ls', description: 'List files' })
  assert.deepEqual(shellResultMode('bash', described, { cwd: '/work' }), { mode: 'shell', cwd: '/work' })
  assert.deepEqual(shellResultMode('bash', JSON.stringify({
    command: 'ls', description: 'List files', workdir: '/root',
  }), undefined), { mode: 'shell', cwd: '/root' })
  assert.equal(shellResultMode('bash', JSON.stringify({
    command: 'pwd', description: 'Show cwd', run_in_background: true,
  }), undefined).mode, 'background')
  assert.deepEqual(shellResultMode('bash', JSON.stringify({
    command: 'pwd', run_in_background: true,
  }), { cwd: '/work' }), { mode: 'background', cwd: '/work' })
  assert.equal(shellResultMode('bash', JSON.stringify({
    command: 'pwd', description: ' ',
  }), { cwd: '/work' }).mode, 'generic')
})

test('a one-shot Bash card without description renders cwd and exit code from the result', () => {
  const { tui, agent } = fixture()
  call(tui, agent, 'b1', 'bash', { command: 'exit 3' })
  const running = tui.rows.find(row => row.kind === 'tool')
  assert.equal(running.title, '终端')
  assert.equal(running.summary, '$ exit 3')
  assert.equal(running.command, 'exit 3')
  assert.equal(running.status, 'running')

  const settled = result(tui, agent, 'b1', 'failed\n[exit code: 3]', { cwd: '/work' })
  assert.equal(settled.title, '终端')
  assert.equal(settled.summary, '$ exit 3')
  assert.equal(settled.command, 'exit 3')
  assert.equal(settled.cwd, '/work')
  assert.equal(settled.exitCode, 3)
  assert.equal(settled.status, 'error')
  assert.equal(settled.output, 'failed')
  const frame = tui.captureFrame(88, 20).join('\n')
  assert.ok(frame.includes('$ exit 3'), frame)
  assert.ok(frame.includes('退出码 3'), frame)
})

test('a persistent Bash result without description stays generic and infers no exit status', () => {
  const { tui, agent } = fixture()
  call(tui, agent, 'b2', 'bash', { command: 'pwd' })
  const settled = result(tui, agent, 'b2', 'literal\n[exit code: 7]', undefined)
  assert.equal(settled.name, 'bash')
  assert.equal(settled.title, '终端')
  assert.equal(settled.summary, '$ pwd')
  assert.equal(settled.command, undefined, 'persistent results take the generic body path')
  assert.equal(settled.cwd, undefined)
  assert.equal(settled.exitCode, undefined, 'a persistent shell has no single exit status')
  assert.equal(settled.signal, undefined)
  assert.equal(settled.status, 'ok', 'the recorded marker is not inferred as this shell exit')
  assert.equal(settled.output, 'literal\n[exit code: 7]', 'generic output keeps the recorded bytes')
  settled.expanded = true
  const frame = tui.captureFrame(100, 24).join('\n')
  assert.ok(frame.includes('literal'), frame)
  assert.equal(frame.includes('退出码 7'), false, frame)
})

test('a background Bash result without description is a job acknowledgement', () => {
  const { tui, agent } = fixture()
  call(tui, agent, 'b3', 'bash', { command: 'sleep 5', run_in_background: true })
  const running = tui.rows.find(row => row.kind === 'tool')
  assert.equal(running.background, true)
  const settled = result(tui, agent, 'b3', 'started background job bash-1', { cwd: '/work' })
  assert.equal(settled.background, true)
  assert.equal(settled.cwd, '/work')
  assert.equal(settled.status, 'ok')
  assert.equal(settled.exitCode, undefined)
  assert.equal(settled.signal, undefined)
  assert.equal(settled.output, 'started background job bash-1')
  const frame = tui.captureFrame(100, 20).join('\n')
  assert.equal(frame.includes('退出码'), false, frame)
})

test('a described Bash result keeps the existing shell-card parsing and workdir fallback', () => {
  const { tui, agent } = fixture()
  call(tui, agent, 'b4', 'bash', { command: 'ls', description: 'List files', workdir: '/root' })
  const settled = result(tui, agent, 'b4', 'boom\n[exit code: 2]', undefined)
  assert.equal(settled.command, 'ls')
  assert.equal(settled.cwd, '/root')
  assert.equal(settled.exitCode, 2)
  assert.equal(settled.status, 'error')
  assert.equal(settled.output, 'boom')
})

test('normal successes, failures, and signals keep their shell semantics on rc.5', () => {
  const normal = fixture('0.3.0-rc.5')
  call(normal.tui, normal.agent, 'ok-normal', 'bash', { command: 'true', description: 'Succeed' })
  jobEvent(normal.tui, normal.agent, 'job/registered', 'ok-normal', 'bash-ok', 1.5)
  jobEvent(normal.tui, normal.agent, 'job/settled', 'ok-normal', 'bash-ok', 1.6)
  const ok = result(normal.tui, normal.agent, 'ok-normal', 'plain output', { cwd: '/work' })
  assert.equal(ok.background, undefined)
  assert.equal(ok.exitCode, 0)
  assert.equal(ok.status, 'ok')
  assert.equal(ok.output, 'plain output')

  // Exit and signal markers after the promotion-shaped stdout stay visible:
  // a failing command must never be turned into a background acknowledgement
  // or an ok row by the shape of its output.
  const failed = fixture('0.3.0-rc.5')
  call(failed.tui, failed.agent, 'fail-marker', 'bash', {
    command: 'printf marker; exit 2', description: 'Print then fail',
  })
  jobEvent(failed.tui, failed.agent, 'job/registered', 'fail-marker', 'bash-fail', 1.5)
  jobEvent(failed.tui, failed.agent, 'job/settled', 'fail-marker', 'bash-fail', 1.6)
  const marker = '[still running after 800ms; moved to background job bash-example]'
  const failedRow = result(
    failed.tui,
    failed.agent,
    'fail-marker',
    `${marker}\n[exit code: 2]`,
    { cwd: '/work' },
  )
  assert.equal(failedRow.background, undefined)
  assert.equal(failedRow.exitCode, 2)
  assert.equal(failedRow.status, 'error')
  assert.equal(failedRow.output, marker)

  const signaled = fixture('0.3.0-rc.5')
  call(signaled.tui, signaled.agent, 'signal-marker', 'bash', {
    command: 'printf marker', description: 'Print then kill',
  })
  jobEvent(signaled.tui, signaled.agent, 'job/registered', 'signal-marker', 'bash-sig', 1.5)
  jobEvent(signaled.tui, signaled.agent, 'job/settled', 'signal-marker', 'bash-sig', 1.6)
  const signalRow = result(
    signaled.tui,
    signaled.agent,
    'signal-marker',
    `${marker}\n[killed by signal: SIGTERM]`,
    { cwd: '/work' },
  )
  assert.equal(signalRow.background, undefined)
  assert.equal(signalRow.signal, 'SIGTERM')
  assert.equal(signalRow.exitCode, undefined)
  assert.equal(signalRow.status, 'error')
  assert.equal(signalRow.output, marker)
})

test('job/registered + job/settled fold yields the same promotion state on live and replay order', () => {
  const promotedText = 'partial output\n[still running after 500ms; moved to background job bash-1]'
  const apply = (spoof) => {
    const { tui, agent } = fixture('0.3.0-rc.5')
    call(tui, agent, 'b-replay', 'bash', { command: 'sleep 30', description: 'Wait' })
    jobEvent(tui, agent, 'job/registered', 'b-replay', 'bash-1', 1.5)
    if (spoof) jobEvent(tui, agent, 'job/settled', 'b-replay', 'bash-1', 1.6)
    return result(tui, agent, 'b-replay', promotedText, { cwd: '/work' })
  }
  // The same event order is walked by live folding and chunked replay.
  for (const row of [apply(false), apply(false)]) {
    assert.equal(row.background, true)
    assert.equal(row.exitCode, undefined)
    assert.equal(row.output, promotedText)
  }
  for (const row of [apply(true), apply(true)]) {
    assert.equal(row.background, undefined)
    assert.equal(row.exitCode, undefined)
    assert.equal(row.output, promotedText)
  }
})


test('0.3.0-rc.5 pwsh omitted description and foreground promotion are background-aware only on rc.5', () => {
  const omitted = JSON.stringify({ command: 'Get-ChildItem' })
  // rc.5: PowerShell may omit description; a one-shot result with absolute cwd
  // is a shell card.
  assert.deepEqual(
    shellResultMode('pwsh', omitted, { cwd: '/work' }, { hostVersion: '0.3.0-rc.5' }),
    { mode: 'shell', cwd: '/work' },
  )
  const promotedText = 'partial output\n[still running after 500ms; moved to background job pwsh-1]'
  // The promotion marker alone is not authority: an ordinary command can
  // print the same text. Without a still-open durable job registration for
  // this call, present a generic card and infer no background job or exit.
  assert.deepEqual(
    shellResultMode('pwsh', omitted, { cwd: '/work' }, { output: promotedText, hostVersion: '0.3.0-rc.5' }),
    { mode: 'generic' },
  )
  assert.deepEqual(
    shellResultMode('pwsh', omitted, { cwd: '/work' }, {
      output: promotedText, hostVersion: '0.3.0-rc.5', activeJobId: 'pwsh-2',
    }),
    { mode: 'generic' },
  )
  // A matching durable job id confirms the real promoted result.
  assert.deepEqual(
    shellResultMode('pwsh', omitted, { cwd: '/work' }, {
      output: promotedText, hostVersion: '0.3.0-rc.5', activeJobId: 'pwsh-1',
    }),
    { mode: 'background', cwd: '/work' },
  )
  // rc.4 keeps its prior behavior exactly (generic for pwsh omission, shell for
  // a described result that is not marked promoted by the rc.5 bridge).
  assert.equal(
    shellResultMode('pwsh', omitted, { cwd: '/work' }, { hostVersion: '0.3.0-rc.4' }).mode,
    'generic',
  )
  assert.equal(
    shellResultMode('pwsh', JSON.stringify({ command: 'Get-ChildItem', description: 'List' }), { cwd: '/work' }, { output: promotedText, hostVersion: '0.3.0-rc.4' }).mode,
    'shell',
  )

  // TUI row: rc.5 promoted foreground pwsh settles as background (no exit code)
  // only while its durable registration is still open for the same call.
  const { tui, agent } = fixture('0.3.0-rc.5')
  call(tui, agent, 'p1', 'pwsh', { command: 'sleep 30' })
  jobEvent(tui, agent, 'job/registered', 'p1', 'pwsh-1', 1.5)
  const settled = result(tui, agent, 'p1', promotedText, { cwd: '/work' })
  assert.equal(settled.background, true)
  assert.equal(settled.cwd, '/work')
  assert.equal(settled.exitCode, undefined)
  assert.equal(settled.status, 'ok')
  assert.equal(settled.output, promotedText)
  // A later settlement cannot rewrite the already-settled card.
  jobEvent(tui, agent, 'job/settled', 'p1', 'pwsh-1', 3)
  assert.equal(settled.background, true)

  // Ordinary success with the exact same marker text, whose job settled
  // before the tool result, is not promoted and does not fabricate a job or
  // a shell exit status.
  const spoof = fixture('0.3.0-rc.5')
  call(spoof.tui, spoof.agent, 'b-spoof', 'bash', { command: 'printf marker', description: 'Print marker' })
  jobEvent(spoof.tui, spoof.agent, 'job/registered', 'b-spoof', 'bash-example', 1.5)
  jobEvent(spoof.tui, spoof.agent, 'job/settled', 'b-spoof', 'bash-example', 1.6)
  const fake = result(spoof.tui, spoof.agent, 'b-spoof', promotedText.replace('pwsh-1', 'bash-example'), { cwd: '/work' })
  assert.equal(fake.background, undefined)
  assert.equal(fake.exitCode, undefined)
  assert.equal(fake.signal, undefined)
  assert.equal(fake.status, 'ok')
  assert.equal(fake.output, promotedText.replace('pwsh-1', 'bash-example'))
  fake.expanded = true
  const fakeFrame = spoof.tui.captureFrame(100, 24).join('\n')
  assert.equal(fakeFrame.includes('退出码'), false, fakeFrame)

  // Even a command that somehow typed its own job id stays generic once the
  // durable registration has settled: text never overrides event ordering.
  const settledBefore = fixture('0.3.0-rc.5')
  call(settledBefore.tui, settledBefore.agent, 'b-race', 'bash', { command: 'printf marker', description: 'Print marker' })
  jobEvent(settledBefore.tui, settledBefore.agent, 'job/registered', 'b-race', 'bash-example', 1.5)
  jobEvent(settledBefore.tui, settledBefore.agent, 'job/settled', 'b-race', 'bash-example', 1.6)
  const raced = result(settledBefore.tui, settledBefore.agent, 'b-race', promotedText.replace('pwsh-1', 'bash-example'), { cwd: '/work' })
  assert.equal(raced.background, undefined)
  assert.equal(raced.exitCode, undefined)
  assert.equal(raced.output, promotedText.replace('pwsh-1', 'bash-example'))

  // rc.4 TUI keeps the legacy shell card (no background flag) for the same text.
  const rc4 = fixture('0.3.0-rc.4')
  call(rc4.tui, rc4.agent, 'p2', 'pwsh', { command: 'sleep 30', description: 'Wait' })
  const legacy = result(rc4.tui, rc4.agent, 'p2', promotedText, { cwd: '/work' })
  assert.equal(legacy.background, undefined)
  assert.equal(legacy.cwd, '/work')
  assert.equal(legacy.output, promotedText)
})
