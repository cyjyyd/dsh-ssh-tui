import test, { before } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { shellResultMode } from '../lib/tool-present.js'

/**
 * 0.3.0-rc.5 characterization against the exact installed Host family.
 *
 * Everything here is synthetic. The Host tree is installed outside this
 * repository and pointed at by DSH_030_RC5_ROOT; the suite skips when absent.
 * It exercises the real published `dsh-tool-pwsh` module with a stubbed shell
 * executor (no PowerShell process, no network, no credential) and the Relay's
 * shell-result presentation on the exact rendered Host output.
 */
const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(HERE, '..')
const RC5_ROOT = process.env.DSH_030_RC5_ROOT
  ? resolve(process.env.DSH_030_RC5_ROOT)
  : join(REPO, '.probe-tree', 'dsh-0.3.0-rc.5')
const INSTALLED = existsSync(join(RC5_ROOT, 'node_modules', '@deepseek-ai', 'dsh', 'package.json'))
const SKIP = INSTALLED ? false : `0.3.0-rc.5 single-family artifact is not installed at ${RC5_ROOT}`

let rc5

before(async () => {
  if (!INSTALLED) return
  const require = createRequire(join(RC5_ROOT, 'package.json'))
  const load = name => import(pathToFileURL(require.resolve(name)).href)
  const [pwsh, cordis] = await Promise.all([
    load('@deepseek-ai/dsh-tool-pwsh'),
    load('@deepseek-ai/cordis'),
  ])
  const hostVersion = JSON.parse(require('node:fs').readFileSync(require.resolve('@deepseek-ai/dsh/package.json'), 'utf8')).version
  const cordisVersion = JSON.parse(require('node:fs').readFileSync(require.resolve('@deepseek-ai/cordis/package.json'), 'utf8')).version
  const pwshVersion = JSON.parse(require('node:fs').readFileSync(require.resolve('@deepseek-ai/dsh-tool-pwsh/package.json'), 'utf8')).version
  rc5 = { pwsh, cordis, hostVersion, cordisVersion, pwshVersion }
})

/** Register the real rc.5 pwsh tool with a stubbed foreground executor. */
function makePwshHarness() {
  const state = { definition: undefined }
  const calls = []
  const ctx = {
    get() { return undefined },
    shell: {
      sandboxMode: undefined,
      resolve(request) {
        return { ...request, workdir: request.workdir ?? '/work', timeoutMs: request.timeoutMs ?? 500 }
      },
      async execute(spec) {
        calls.push(spec)
        return {
          async result() {
            return {
              status: 'exited',
              exitCode: 0,
              signal: null,
              timedOut: false,
              aborted: false,
              timeoutMs: spec.timeoutMs ?? 500,
              stdout: 'synthetic output\n',
              stderr: '',
            }
          },
        }
      },
    },
    shellEnv: { collect() { return {} } },
    systemPrompt: { section() {}, getSectionOrder() { return 0 } },
    tools: {
      register(definition) {
        state.definition = definition
        return () => {}
      },
    },
    logger: { warn() {} },
    fiber: { state: 1 },
  }
  rc5.pwsh.apply(ctx, { enableRunInBackground: false })
  return { state, ctx, calls }
}

test('the strict 0.3.0-rc.5 tree is the exact single Cordis family', { skip: SKIP }, () => {
  assert.equal(rc5.hostVersion, '0.3.0-rc.5')
  assert.equal(rc5.cordisVersion, '4.2.1')
  assert.equal(rc5.pwshVersion, '0.3.0-rc.5')
  assert.equal(typeof rc5.cordis.Context, 'function')
})

test('rc.5 pwsh schema still requires description for the model but execution accepts its omission', { skip: SKIP }, async () => {
  const { state } = makePwshHarness()
  const definition = state.definition
  assert.equal(definition.name, 'pwsh')
  // The model-facing schema keeps `description` required (unchanged promise).
  assert.deepEqual(definition.parameters.required, ['description', 'command'])
  // 0.3.0-rc.5 execution accepts the omitted description and runs it as a
  // normal foreground shell result with an absolute cwd.
  const value = await definition.execute(
    { command: 'Get-ChildItem', workdir: '/work' },
    { signal: new AbortController().signal },
  )
  assert.equal(value.kind, 'foreground')
  assert.equal(value.cwd, '/work')
  assert.equal(value.exitCode, 0)
  // And the presentation metadata for that omitted argument no longer invents
  // a content block carrying `undefined`.
  const call = definition.presentCall({ command: 'Get-ChildItem', workdir: '/work' })
  assert.equal(call.card, 'terminal')
  assert.equal(call.title, 'Get-ChildItem')
  assert.equal(Object.hasOwn(call, 'description'), false)
  assert.equal(Object.hasOwn(call, 'content'), false)
})

test('Relay admits the rc.5 pwsh one-shot result path only for the exact rc.5 Host', { skip: SKIP }, () => {
  const omitted = JSON.stringify({ command: 'Get-ChildItem' })
  assert.deepEqual(
    shellResultMode('pwsh', omitted, { cwd: '/work' }, { hostVersion: '0.3.0-rc.5' }),
    { mode: 'shell', cwd: '/work' },
  )
  // The nine previously admitted Hosts keep the exact rc.4-era behavior.
  assert.equal(
    shellResultMode('pwsh', omitted, { cwd: '/work' }, { hostVersion: '0.3.0-rc.4' }).mode,
    'generic',
  )
  assert.equal(shellResultMode('pwsh', omitted, { cwd: 'relative' }, { hostVersion: '0.3.0-rc.5' }).mode, 'generic')
})

test('rc.5 foreground timeout promotion renders the job marker and Relay reads it as background', { skip: SKIP }, () => {
  const { state } = makePwshHarness()
  const promoted = {
    kind: 'promoted',
    cwd: '/work',
    jobId: 'pwsh-1',
    timeoutMs: 500,
    output: 'partial output\n',
  }
  const text = state.definition.output.render({ command: 'sleep', description: 'Wait' }, promoted)[0].text
  assert.equal(text, 'partial output\n[still running after 500ms; moved to background job pwsh-1]')
  const card = state.definition.presentResult(
    { command: 'sleep', description: 'Wait' },
    { content: [{ type: 'text', text }], value: promoted, isError: false },
  )
  assert.equal(card.card, 'generic')

  const described = JSON.stringify({ command: 'sleep', description: 'Wait' })
  // Marker text alone is unverified: no matching durable job registration.
  assert.deepEqual(
    shellResultMode('pwsh', described, { cwd: '/work' }, { output: text, hostVersion: '0.3.0-rc.5' }),
    { mode: 'generic' },
  )
  assert.deepEqual(
    shellResultMode('pwsh', described, { cwd: '/work' }, {
      output: text, hostVersion: '0.3.0-rc.5', activeJobId: 'pwsh-1',
    }),
    { mode: 'background', cwd: '/work' },
  )
  // Omitted description + promotion on rc.5 is also a background job, not a
  // generic card.
  assert.deepEqual(
    shellResultMode('pwsh', JSON.stringify({ command: 'sleep' }), { cwd: '/work' }, {
      output: text, hostVersion: '0.3.0-rc.5', activeJobId: 'pwsh-1',
    }),
    { mode: 'background', cwd: '/work' },
  )
  // rc.4 keeps its prior presentation (the promotion marker is not re-read).
  assert.equal(
    shellResultMode('pwsh', described, { cwd: '/work' }, { output: text, hostVersion: '0.3.0-rc.4' }).mode,
    'shell',
  )
})

test('rc.5 normal exit-0 output with the marker text is a terminal card; Relay stays generic without a durable job match', { skip: SKIP }, () => {
  const { state } = makePwshHarness()
  const marker = '[still running after 500ms; moved to background job pwsh-1]'
  const value = {
    kind: 'foreground',
    cwd: '/work',
    exitCode: 0,
    signal: null,
    timedOut: false,
    aborted: false,
    timeoutMs: 500,
    stdout: { text: marker, truncated: false },
    stderr: { text: '', truncated: false },
  }
  const args = { command: 'Write-Output marker', description: 'Emit marker' }
  const text = state.definition.output.render(args, value)[0].text
  assert.equal(text, marker)
  assert.deepEqual(state.definition.output.presentationMeta(args, value), { cwd: '/work' })
  const card = state.definition.presentResult(args, {
    content: [{ type: 'text', text }],
    value,
    isError: false,
  })
  assert.equal(card.card, 'terminal')
  assert.equal(card.exitCode, 0)
  // The Host says terminal/exit 0; Relay cannot treat command-authored text
  // as a background-job acknowledgement.
  assert.deepEqual(
    shellResultMode('pwsh', JSON.stringify(args), { cwd: '/work' }, {
      output: text, hostVersion: '0.3.0-rc.5',
    }),
    { mode: 'generic' },
  )
})
