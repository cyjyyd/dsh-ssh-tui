import test, { before } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

/**
 * 0.3.0-rc.4 -> 0.3.0-rc.5 differential for the tracked compatibility changes.
 *
 * Both trees are strict single-family installs outside this repository, pointed
 * at by DSH_030_RC4_ROOT / DSH_030_RC5_ROOT. Everything is synthetic: the real
 * published dsh-tool-pwsh modules are driven with a stubbed shell executor, so
 * no PowerShell process, provider request or credential is used.
 */
const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(HERE, '..')
const ROOTS = {
  '0.3.0-rc.4': process.env.DSH_030_RC4_ROOT
    ? resolve(process.env.DSH_030_RC4_ROOT)
    : join(REPO, '.probe-tree', 'dsh-0.3.0-rc.4'),
  '0.3.0-rc.5': process.env.DSH_030_RC5_ROOT
    ? resolve(process.env.DSH_030_RC5_ROOT)
    : join(REPO, '.probe-tree', 'dsh-0.3.0-rc.5'),
}
const AVAILABLE = Object.fromEntries(Object.entries(ROOTS).map(([version, root]) => [
  version,
  existsSync(join(root, 'node_modules', '@deepseek-ai', 'dsh', 'package.json')),
]))
const SKIP = Object.values(AVAILABLE).every(Boolean)
  ? false
  : `strict 0.3.0-rc.4/rc.5 artifacts are required (${Object.entries(AVAILABLE).filter(([, ok]) => !ok).map(([v]) => v).join(', ')} missing)`

const loaded = {}

before(async () => {
  if (SKIP !== false) return
  for (const [version, root] of Object.entries(ROOTS)) {
    if (!AVAILABLE[version]) continue
    const require = createRequire(join(root, 'package.json'))
    const load = name => import(pathToFileURL(require.resolve(name)).href)
    const [pwsh, bash] = await Promise.all([
      load('@deepseek-ai/dsh-tool-pwsh'),
      load('@deepseek-ai/dsh-tool-bash'),
    ])
    const readVersion = name => JSON.parse(require('node:fs').readFileSync(require.resolve(`${name}/package.json`), 'utf8')).version
    loaded[version] = {
      pwsh,
      bash,
      host: readVersion('@deepseek-ai/dsh'),
      pwshVersion: readVersion('@deepseek-ai/dsh-tool-pwsh'),
      bashVersion: readVersion('@deepseek-ai/dsh-tool-bash'),
      cordis: readVersion('@deepseek-ai/cordis'),
    }
  }
})

function pwshDefinition(version, config = { enableRunInBackground: false }) {
  const state = { definition: undefined }
  const ctx = {
    get() { return undefined },
    shell: {
      sandboxMode: undefined,
      resolve(request) {
        return { ...request, workdir: request.workdir ?? '/work', timeoutMs: request.timeoutMs ?? 500 }
      },
      async execute(spec) {
        return {
          async result() {
            return {
              status: 'exited',
              exitCode: 0,
              signal: null,
              timedOut: false,
              aborted: false,
              timeoutMs: spec.timeoutMs ?? 500,
              stdout: 'synthetic\n',
              stderr: '',
            }
          },
        }
      },
    },
    shellEnv: { collect() { return {} } },
    systemPrompt: { section() {}, getSectionOrder() { return 0 } },
    tools: { register(definition) { state.definition = definition; return () => {} } },
    logger: { warn() {} },
    fiber: { state: 1 },
  }
  loaded[version].pwsh.apply(ctx, config)
  return state.definition
}

test('both trees are exact family releases with the same single Cordis line', { skip: SKIP }, () => {
  assert.equal(loaded['0.3.0-rc.4'].host, '0.3.0-rc.4')
  assert.equal(loaded['0.3.0-rc.5'].host, '0.3.0-rc.5')
  assert.equal(loaded['0.3.0-rc.4'].pwshVersion, '0.3.0-rc.4')
  assert.equal(loaded['0.3.0-rc.5'].pwshVersion, '0.3.0-rc.5')
  assert.equal(loaded['0.3.0-rc.4'].bashVersion, '0.3.0-rc.4')
  assert.equal(loaded['0.3.0-rc.5'].bashVersion, '0.3.0-rc.5')
  assert.equal(loaded['0.3.0-rc.4'].cordis, '4.2.1')
  assert.equal(loaded['0.3.0-rc.5'].cordis, '4.2.1')
})

test('RED->GREEN differential: omitted pwsh description is rejected by rc.4 and accepted by rc.5', { skip: SKIP }, async () => {
  const omitted = { command: 'Get-ChildItem', workdir: '/work' }
  const rc4 = pwshDefinition('0.3.0-rc.4')
  const rc5 = pwshDefinition('0.3.0-rc.5')
  // Both advertise the same model-facing required fields.
  assert.deepEqual(rc4.parameters.required, ['description', 'command'])
  assert.deepEqual(rc5.parameters.required, ['description', 'command'])

  await assert.rejects(
    rc4.execute(omitted, { signal: new AbortController().signal }),
    error => error?.code === 'INVALID_ARGS',
    'rc.4 rejects an omitted description as missing required property',
  )
  const value = await rc5.execute(omitted, { signal: new AbortController().signal })
  assert.equal(value.kind, 'foreground')
  assert.equal(value.cwd, '/work')

  // Present-call projection for the omitted description differs too: rc.4's
  // schema validation refuses the omitted description (undefined view), while
  // rc.5 returns the terminal card without inventing a content block.
  assert.equal(rc4.presentCall(omitted), undefined)
  const rc5Call = rc5.presentCall(omitted)
  assert.equal(rc5Call.card, 'terminal')
  assert.equal(Object.hasOwn(rc5Call, 'content'), false)
  assert.equal(Object.hasOwn(rc5Call, 'description'), false)
})

test('foreground timeout promotion is present in both families with the same rendered marker', { skip: SKIP }, () => {
  for (const version of ['0.3.0-rc.4', '0.3.0-rc.5']) {
    const definition = pwshDefinition(version)
    const promoted = { kind: 'promoted', cwd: '/work', jobId: 'pwsh-1', timeoutMs: 500, output: 'partial\n' }
    const text = definition.output.render({ command: 'x', description: 'Run' }, promoted)[0].text
    assert.equal(text, 'partial\n[still running after 500ms; moved to background job pwsh-1]', version)
    const card = definition.presentResult(
      { command: 'x', description: 'Run' },
      { content: [{ type: 'text', text }], value: promoted, isError: false },
    )
    assert.equal(card.card, 'generic', version)
  }
})
