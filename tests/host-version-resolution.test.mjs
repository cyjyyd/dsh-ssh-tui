import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { resolveHostDshVersion } from '../lib/dsh-compat.js'

function packageDir(root, name) {
  return join(root, 'node_modules', '@deepseek-ai', name)
}

function writePackage(root, { name = 'dsh', version, bin, corrupt = false, fileName = 'package.json' }) {
  const dir = packageDir(root, name)
  mkdirSync(join(dir, 'lib'), { recursive: true })
  const target = join(dir, fileName)
  writeFileSync(target, corrupt ? '{not json' : JSON.stringify({
    name: `@deepseek-ai/${name}`,
    ...(version === undefined ? {} : { version }),
    ...(bin === undefined ? {} : { bin }),
  }))
  return dir
}

function makeCliPackage(root, { version = '0.3.0-rc.5', bin = { dsh: 'lib/bin.js' }, corrupt = false, entry = 'lib/bin.js' } = {}) {
  const dir = writePackage(root, { name: 'dsh', version, bin, corrupt })
  const file = join(dir, entry)
  mkdirSync(join(file, '..'), { recursive: true })
  if (!corrupt) writeFileSync(file, '// official-style declared CLI entry\n')
  return file
}

function makePluginPackage(root, { name = 'dsh', version = '0.3.0-rc.5', corrupt = false, versionType = 'string' } = {}) {
  const dir = packageDir(root, name)
  mkdirSync(join(dir, 'lib'), { recursive: true })
  const payload = corrupt
    ? '{broken'
    : JSON.stringify({
        name: `@deepseek-ai/${name}`,
        version: versionType === 'string' ? version : versionType === 'number' ? 7 : undefined,
      })
  writeFileSync(join(dir, 'package.json'), payload)
  return join(dir, 'lib', 'tui.js')
}

function makePluginPoint(pluginFile) {
  mkdirSync(join(pluginFile, '..'), { recursive: true })
  writeFileSync(pluginFile, '// plugin module\n')
}

function fixture(t, { plugin, cli, argv } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'dsh host version 空间-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const pluginRoot = join(root, 'plugin 目录')
  const cliRoot = join(root, 'cli 目录')
  mkdirSync(pluginRoot, { recursive: true })
  mkdirSync(cliRoot, { recursive: true })
  const pluginFile = join(pluginRoot, 'lib', 'tui.js')
  makePluginPoint(pluginFile)
  if (plugin !== undefined) makePluginPackage(pluginRoot, plugin)
  let cliArgv = argv
  if (cliArgv === undefined && cli !== undefined) cliArgv = makeCliPackage(cliRoot, cli)
  return {
    root,
    pluginRoot,
    cliRoot,
    pluginUrl: pathToFileURL(pluginFile).href,
    pluginFile,
    cliArgv,
  }
}

test('agreeing plugin-tree and trusted CLI versions resolve to that exact version', (t) => {
  const f = fixture(t, { plugin: { version: '0.3.0-rc.5' }, cli: { version: '0.3.0-rc.5' } })
  assert.equal(resolveHostDshVersion(f.pluginUrl, f.cliArgv), '0.3.0-rc.5')
  const old = fixture(t, { plugin: { version: '0.3.0-rc.4' }, cli: { version: '0.3.0-rc.4' } })
  assert.equal(resolveHostDshVersion(old.pluginUrl, old.cliArgv), '0.3.0-rc.4')
})

test('conflicting roots fail closed to unknown instead of choosing one family', (t) => {
  // Unsupported mixed-family install: plugin carries rc.4 while the trusted
  // running CLI is rc.5. Picking rc.4 would miss rc.5 behavior; picking rc.5
  // would guess from a conflicting layout. Neither is safe.
  const pluginOld = fixture(t, { plugin: { version: '0.3.0-rc.4' }, cli: { version: '0.3.0-rc.5' } })
  assert.equal(resolveHostDshVersion(pluginOld.pluginUrl, pluginOld.cliArgv), 'unknown')
  const pluginNew = fixture(t, { plugin: { version: '0.3.0-rc.5' }, cli: { version: '0.3.0-rc.4' } })
  assert.equal(resolveHostDshVersion(pluginNew.pluginUrl, pluginNew.cliArgv), 'unknown')
  const devOld = fixture(t, { plugin: { version: '0.2.2-rc.5' }, cli: { version: '0.3.0-rc.5' } })
  assert.equal(resolveHostDshVersion(devOld.pluginUrl, devOld.cliArgv), 'unknown')
})

test('packed profile layout uses the trusted running CLI entry when the plugin tree has no dsh family', (t) => {
  const rc5 = fixture(t, { cli: { version: '0.3.0-rc.5' } })
  assert.equal(resolveHostDshVersion(rc5.pluginUrl, rc5.cliArgv), '0.3.0-rc.5')
  const rc4 = fixture(t, { cli: { version: '0.3.0-rc.4' } })
  assert.equal(resolveHostDshVersion(rc4.pluginUrl, rc4.cliArgv), '0.3.0-rc.4')
})

test('checkout/dev layout resolves the trusted plugin tree while ignoring a non-CLI argv file', (t) => {
  const f = fixture(t, { plugin: { version: '0.3.0-rc.5' } })
  const testRunner = join(f.root, 'test-runner.mjs')
  writeFileSync(testRunner, '// node --test process.argv[1]\n')
  assert.equal(resolveHostDshVersion(f.pluginUrl, testRunner), '0.3.0-rc.5')
  assert.equal(resolveHostDshVersion(f.pluginUrl, join(f.root, 'missing-script.js')), '0.3.0-rc.5')
  assert.equal(resolveHostDshVersion(f.pluginUrl, undefined), '0.3.0-rc.5')
  // A plugin tree that only carries dsh-agent still resolves its exact family version.
  const agentOnly = fixture(t, { plugin: { name: 'dsh-agent', version: '0.3.0-rc.5' } })
  assert.equal(resolveHostDshVersion(agentOnly.pluginUrl, undefined), '0.3.0-rc.5')
})

test('untrusted argv neighbours are never Host declarations', (t) => {
  // A random script next to node_modules/@deepseek-ai/dsh is not a CLI entry:
  // it is neither inside the package root nor a declared bin file.
  const f = fixture(t, { argv: '', cli: undefined })
  const ambientRoot = join(f.root, 'ambient')
  mkdirSync(ambientRoot, { recursive: true })
  makeCliPackage(ambientRoot, { version: '0.3.0-rc.5' })
  const randomScript = join(ambientRoot, 'other.js')
  writeFileSync(randomScript, '// unrelated argv1\n')
  assert.equal(resolveHostDshVersion(f.pluginUrl, randomScript), 'unknown')

  // A file inside the package root but not declared as bin is still not the CLI.
  const inside = fixture(t, { argv: '' })
  const cliDir = packageDir(inside.cliRoot, 'dsh')
  makeCliPackage(inside.cliRoot, { version: '0.3.0-rc.5' })
  const other = join(cliDir, 'lib', 'other.js')
  writeFileSync(other, '// not the declared CLI entry\n')
  assert.equal(resolveHostDshVersion(inside.pluginUrl, other), 'unknown')

  // And an untrusted argv cannot override a valid trusted dev tree either.
  const dev = fixture(t, { plugin: { version: '0.3.0-rc.5' } })
  assert.equal(resolveHostDshVersion(dev.pluginUrl, randomScript), '0.3.0-rc.5')
})

test('missing, corrupt, or malformed sources fail closed to unknown', (t) => {
  const missing = fixture(t, { argv: '' })
  assert.equal(resolveHostDshVersion(missing.pluginUrl, missing.cliArgv), 'unknown')
  assert.equal(resolveHostDshVersion(missing.pluginUrl, undefined), 'unknown')

  const corruptPluginCliOk = fixture(t, { plugin: { corrupt: true }, cli: { version: '0.3.0-rc.5' } })
  assert.equal(resolveHostDshVersion(corruptPluginCliOk.pluginUrl, corruptPluginCliOk.cliArgv), '0.3.0-rc.5')

  const corruptCliPluginOk = fixture(t, { plugin: { version: '0.3.0-rc.5' }, cli: { corrupt: true } })
  assert.equal(resolveHostDshVersion(corruptCliPluginOk.pluginUrl, corruptCliPluginOk.cliArgv), '0.3.0-rc.5')

  const bothCorrupt = fixture(t, { plugin: { corrupt: true }, cli: { corrupt: true } })
  assert.equal(resolveHostDshVersion(bothCorrupt.pluginUrl, bothCorrupt.cliArgv), 'unknown')

  const badVersion = fixture(t, { plugin: { versionType: 'number' } })
  assert.equal(resolveHostDshVersion(badVersion.pluginUrl, undefined), 'unknown')
  const noVersion = fixture(t, { plugin: { versionType: 'none' } })
  assert.equal(resolveHostDshVersion(noVersion.pluginUrl, undefined), 'unknown')
})

test('paths with spaces, non-ASCII names, and Windows file URLs resolve without string-built URLs', (t) => {
  const f = fixture(t, { plugin: { version: '0.3.0-rc.5' }, cli: { version: '0.3.0-rc.5' } })
  assert.ok(f.pluginUrl.startsWith('file://'), f.pluginUrl)
  assert.ok(f.pluginUrl.includes('%20') || f.pluginUrl.includes('%E7'), f.pluginUrl)
  assert.equal(resolveHostDshVersion(f.pluginUrl, f.cliArgv), '0.3.0-rc.5')
  // An explicit synthetic Windows file URL for the plugin anchor must also be
  // accepted as an anchor (pathToFileURL never concatenates `file://`).
  const windowsUrl = 'file:///C:/Users/%E7%A9%BA%20%E7%99%BD/AppData/Local/dsh/plugin/lib/tui.js'
  assert.equal(resolveHostDshVersion(windowsUrl, f.cliArgv), '0.3.0-rc.5')
})
