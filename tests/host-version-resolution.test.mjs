import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { resolveHostDshVersion } from '../lib/dsh-compat.js'

test('host version falls back to the running Host argv entry for packed profiles', () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-host-version-'))
  try {
    const binDir = join(root, 'cli', 'node_modules', '@deepseek-ai', 'dsh', 'lib')
    mkdirSync(binDir, { recursive: true })
    writeFileSync(join(root, 'cli', 'node_modules', '@deepseek-ai', 'dsh', 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh', version: '0.3.0-rc.5' }))
    writeFileSync(join(binDir, 'bin.js'), '')
    const isolatedPlugin = join(root, 'plugin', 'lib', 'tui.js')
    mkdirSync(join(root, 'plugin', 'lib'), { recursive: true })
    assert.equal(resolveHostDshVersion(`file://${isolatedPlugin}`, join(binDir, 'bin.js')), '0.3.0-rc.5')
    assert.equal(resolveHostDshVersion(`file://${isolatedPlugin}`, join(root, 'absent', 'bin.js')), 'unknown')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
