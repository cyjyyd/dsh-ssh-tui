/**
 * The unmodified-pack gate must see every Cordis copy under a Host tree.
 *
 * A scoped package can carry its own nested `node_modules`. If the walker stops
 * at `@deepseek-ai`, a second Cordis install under `@deepseek-ai/dsh-hmr` stays
 * invisible and `copies.length === 1` can pass with a duplicate present.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { findCordisCopies } from '../scripts/packed-unmodified-host.mjs'

async function writeCordis(dir, version) {
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'package.json'), JSON.stringify({ name: '@deepseek-ai/cordis', version }))
}

test('findCordisCopies reports a nested Cordis copy under a scoped package', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-cordis-scan-'))
  try {
    const top = join(root, 'node_modules', '@deepseek-ai', 'cordis')
    const nested = join(root, 'node_modules', '@deepseek-ai', 'dsh-hmr', 'node_modules', '@deepseek-ai', 'cordis')
    await writeCordis(top, '4.2.1')
    await writeCordis(nested, '4.1.0')
    const found = findCordisCopies(join(root, 'node_modules'))
    const versions = found.map(copy => copy.version).sort()
    assert.equal(found.length, 2, `nested Cordis must be visible, found ${JSON.stringify(found)}`)
    assert.deepEqual(versions, ['4.1.0', '4.2.1'])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('findCordisCopies still reports a single top-level Cordis copy', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-cordis-scan-one-'))
  try {
    await writeCordis(join(root, 'node_modules', '@deepseek-ai', 'cordis'), '4.2.1')
    await mkdir(join(root, 'node_modules', '@deepseek-ai', 'dsh-hmr'), { recursive: true })
    const found = findCordisCopies(join(root, 'node_modules'))
    assert.equal(found.length, 1)
    assert.equal(found[0].version, '4.2.1')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
