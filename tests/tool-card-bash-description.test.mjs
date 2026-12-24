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


test('0.3.0-rc.5 pwsh omitted description and foreground promotion are background-aware only on rc.5', () => {
  const omitted = JSON.stringify({ command: 'Get-ChildItem' })
  // rc.5: PowerShell may omit description; a one-shot result with absolute cwd
  // is a shell card, and a promoted foreground result is a background job.
  assert.deepEqual(
    shellResultMode('pwsh', omitted, { cwd: '/work' }, { hostVersion: '0.3.0-rc.5' }),
    { mode: 'shell', cwd: '/work' },
  )
  const promotedText = 'partial output\n[still running after 500ms; moved to background job pwsh-1]'
  assert.deepEqual(
    shellResultMode('pwsh', omitted, { cwd: '/work' }, { output: promotedText, hostVersion: '0.3.0-rc.5' }),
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

  // TUI row: rc.5 promoted foreground pwsh settles as background (no exit code).
  const { tui, agent } = fixture('0.3.0-rc.5')
  call(tui, agent, 'p1', 'pwsh', { command: 'sleep 30' })
  const settled = result(tui, agent, 'p1', promotedText, { cwd: '/work' })
  assert.equal(settled.background, true)
  assert.equal(settled.cwd, '/work')
  assert.equal(settled.exitCode, undefined)
  assert.equal(settled.status, 'ok')
  assert.equal(settled.output, promotedText)

  // rc.4 TUI keeps the legacy shell card (no background flag) for the same text.
  const rc4 = fixture('0.3.0-rc.4')
  call(rc4.tui, rc4.agent, 'p2', 'pwsh', { command: 'sleep 30', description: 'Wait' })
  const legacy = result(rc4.tui, rc4.agent, 'p2', promotedText, { cwd: '/work' })
  assert.equal(legacy.background, undefined)
  assert.equal(legacy.cwd, '/work')
  assert.equal(legacy.output, promotedText)
})
