/**
 * The unmodified-pack gate must see every Cordis copy under a Host tree and
 * must bind its normalized candidate path and the installed package to the
 * tarball manifest.
 *
 * A scoped package can carry its own nested `node_modules`. If the walker stops
 * at `@deepseek-ai`, a second Cordis install under `@deepseek-ai/dsh-hmr` stays
 * invisible and `copies.length === 1` can pass with a duplicate present.
 *
 * A CLI that exits 0 without installing the target (the `undefined@0.1.0`
 * false-green failure) must not pass the file/manifest helpers either.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import {
  HISTORICAL_MITNC_10_LICENSE_SHA256,
  PUBLISHED_RELEASE_PINS,
  PRIOR_CANDIDATE_RELEASE_PINS,
  expectedShaProblem,
  findCordisCopies,
  historicalPinProblem,
  validateCandidatePath,
  verifyInstalledFiles,
  verifyInstalledManifest,
} from '../scripts/packed-unmodified-host.mjs'

async function writeCordis(dir, version) {
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'package.json'), JSON.stringify({ name: '@deepseek-ai/cordis', version }))
}

async function writeFiles(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    const path = join(root, rel)
    await mkdir(join(path, '..'), { recursive: true })
    await writeFile(path, content)
  }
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

test('validateCandidatePath normalizes one regular tarball path for both branches', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-candidate-path-'))
  try {
    const file = join(root, 'candidate.tgz')
    await writeFile(file, 'bytes')
    for (const label of ['supplied', 'self-pack']) {
      const result = validateCandidatePath(file, label)
      assert.deepEqual(result.problems, [])
      assert.equal(result.path, resolve(file), `${label} must return the normalized absolute path`)
    }
    for (const [value, label] of [
      [undefined, 'supplied'],
      [null, 'self-pack'],
      ['', 'supplied'],
      ['   ', 'self-pack'],
      [join(root, 'missing.tgz'), 'supplied'],
      [root, 'self-pack'],
    ]) {
      const result = validateCandidatePath(value, label)
      assert.equal(result.path, null, `${JSON.stringify(value)} must be rejected`)
      assert.ok(result.problems.length > 0, `${JSON.stringify(value)} must report a problem`)
    }
    const empty = join(root, 'empty.tgz')
    await writeFile(empty, '')
    const emptyResult = validateCandidatePath(empty, 'supplied')
    assert.equal(emptyResult.path, null)
    assert.match(emptyResult.problems.join('\n'), /empty/u)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('validateCandidatePath rejects a symlink even when it points at a regular file', async (t) => {
  if (process.platform === 'win32') return t.skip('file symlinks need extra privileges on Windows runners')
  const root = await mkdtemp(join(tmpdir(), 'dsh-candidate-link-'))
  try {
    const file = join(root, 'candidate.tgz')
    const link = join(root, 'link.tgz')
    await writeFile(file, 'bytes')
    await symlink(file, link)
    const result = validateCandidatePath(link, 'supplied')
    assert.equal(result.path, null)
    assert.match(result.problems.join('\n'), /symlink/u)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('historical published release pins stay immutable and separate from the candidate pin', () => {
  assert.equal(
    PUBLISHED_RELEASE_PINS['0.9.4-rc.1'].sha256,
    'fbeffef04e9c6de3500abc6a6141f7de92c6e6d4c29f3ae6d2c1da1607cdfda5',
    'the historical published 0.9.4-rc.1 archive SHA-256 must stay recorded unchanged',
  )
  assert.equal(PUBLISHED_RELEASE_PINS['0.9.4-rc.1'].files, 320)
  assert.equal(PUBLISHED_RELEASE_PINS['0.9.4-rc.1'].bytes, 1884405)
  assert.equal(
    PUBLISHED_RELEASE_PINS['0.9.4-rc.2'].sha256,
    '34e2b2aedcf91d69d77fd243bc53872a30c07c623e72aade0f060abe961a8734',
    'the historical published 0.9.4-rc.2 archive SHA-256 must stay recorded unchanged',
  )
  assert.equal(PUBLISHED_RELEASE_PINS['0.9.4-rc.2'].files, 320)
  assert.equal(PUBLISHED_RELEASE_PINS['0.9.4-rc.2'].bytes, 1888356)
  assert.equal(
    PRIOR_CANDIDATE_RELEASE_PINS['0.9.4-rc.2-pre-license'].sha256,
    '8cd08d4cd313075bbcb2b58215298d699a64232bceb12b712f64b7b15afb5a5a',
    'the prior pre-license 0.9.4-rc.2 candidate archive SHA-256 must stay recorded unchanged',
  )
  assert.equal(PRIOR_CANDIDATE_RELEASE_PINS['0.9.4-rc.2-pre-license'].license, 'MITNC-1.0')
  assert.equal(PRIOR_CANDIDATE_RELEASE_PINS['0.9.4-rc.2-pre-license'].licenseSha256, HISTORICAL_MITNC_10_LICENSE_SHA256)
  assert.match(
    historicalPinProblem(PUBLISHED_RELEASE_PINS['0.9.4-rc.1'].sha256, '0.9.4-rc.2') ?? '',
    /historical published 0\.9\.4-rc\.1 archive/u,
  )
  assert.match(
    historicalPinProblem(PRIOR_CANDIDATE_RELEASE_PINS['0.9.4-rc.2-pre-license'].sha256, '0.9.4-rc.2') ?? '',
    /prior MITNC-1\.0 0\.9\.4-rc\.2 candidate archive/u,
  )
  assert.equal(historicalPinProblem('0'.repeat(64), '0.9.4-rc.2'), null)
})

test('expectedShaProblem fails closed on missing, empty, malformed and mismatched SHA-256', () => {
  const good = 'fbeffef04e9c6de3500abc6a6141f7de92c6e6d4c29f3ae6d2c1da1607cdfda5'
  assert.equal(expectedShaProblem(good, good), null)
  assert.match(expectedShaProblem(good, undefined), /non-empty/u)
  assert.match(expectedShaProblem(good, ''), /non-empty/u)
  assert.match(expectedShaProblem(good, '   '), /non-empty/u)
  assert.match(expectedShaProblem(good, 'not-a-hash'), /64 lowercase hex/u)
  assert.match(expectedShaProblem(good, 'A'.repeat(64)), /64 lowercase hex/u)
  assert.match(expectedShaProblem(good, '0'.repeat(64)), /!= expected/u)
})

test('verifyInstalledFiles accepts an exact installed package and rejects fake success', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-installed-files-'))
  try {
    const expected = [
      { path: 'package/package.json', data: Buffer.from('{"name":"dsh-ssh-tui","version":"0.9.4"}') },
      { path: 'package/lib/index.js', data: Buffer.from('console.log("index")') },
      { path: 'package/LICENSE', data: Buffer.from('MITNC') },
    ]
    const installed = join(root, 'installed')
    await writeFiles(installed, {
      'package.json': expected[0].data,
      'lib/index.js': expected[1].data,
      LICENSE: expected[2].data,
    })
    const ok = verifyInstalledFiles(installed, expected)
    assert.deepEqual(ok.problems, [])
    assert.equal(ok.verifiedFiles, 3)
    assert.equal(ok.installedFileCount, 3)

    const absent = verifyInstalledFiles(join(root, 'not-installed'), expected)
    assert.ok(absent.problems.length > 0, 'absent target must fail even if the CLI exited 0')
    assert.equal(absent.verifiedFiles, 0)

    await rm(join(installed, 'lib/index.js'))
    const missing = verifyInstalledFiles(installed, expected)
    assert.deepEqual(missing.missingFiles, ['lib/index.js'])
    assert.ok(missing.problems.join('\n').includes('missing'))

    await writeFiles(installed, { 'lib/index.js': 'tampered' })
    const mismatched = verifyInstalledFiles(installed, expected)
    assert.deepEqual(mismatched.mismatchedFiles, ['lib/index.js'])
    assert.ok(mismatched.problems.join('\n').includes('differs'))

    await writeFiles(installed, { 'lib/index.js': expected[1].data, 'lib/extra.js': 'extra' })
    const extra = verifyInstalledFiles(installed, expected)
    assert.deepEqual(extra.extraFiles, ['lib/extra.js'])
    assert.ok(extra.problems.join('\n').includes('extra'))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('verifyInstalledFiles rejects a symlink in the installed package', async (t) => {
  if (process.platform === 'win32') return t.skip('file symlinks need extra privileges on Windows runners')
  const root = await mkdtemp(join(tmpdir(), 'dsh-installed-link-'))
  try {
    const expected = [
      { path: 'package/package.json', data: Buffer.from('{"name":"dsh-ssh-tui"}') },
      { path: 'package/lib/index.js', data: Buffer.from('index') },
    ]
    const installed = join(root, 'installed')
    await writeFiles(installed, { 'package.json': expected[0].data })
    await mkdir(join(installed, 'lib'), { recursive: true })
    await symlink(join(root, 'elsewhere.js'), join(installed, 'lib/index.js'))
    const result = verifyInstalledFiles(installed, expected)
    assert.ok(result.problems.join('\n').includes('symlink'))
    assert.equal(result.verifiedFiles, 1)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('verifyInstalledManifest rejects wrong version, peer or compatibility contract', () => {
  const committed = {
    name: 'dsh-ssh-tui',
    version: '0.9.4',
    main: 'lib/index.js',
    peerDependencies: { '@deepseek-ai/cordis': '4.1.0 || 4.2.0 || 4.2.1 || 4.3.0' },
    dsh: { compatibility: { dsh: '0.4.0-rc.1', dshReleases: { '0.4.0-rc.1': 'compatible' } } },
  }
  const packed = structuredClone(committed)
  assert.deepEqual(verifyInstalledManifest(structuredClone(committed), packed, committed), [])
  const wrongVersion = { ...structuredClone(committed), version: '0.9.3' }
  assert.ok(verifyInstalledManifest(wrongVersion, packed, committed).join('\n').includes('version'))
  const wrongPeer = structuredClone(committed)
  wrongPeer.peerDependencies['@deepseek-ai/cordis'] = '4.2.1'
  assert.ok(verifyInstalledManifest(wrongPeer, packed, committed).join('\n').includes('peerDependencies'))
  const wrongCompat = structuredClone(committed)
  wrongCompat.dsh.compatibility.dshReleases['0.4.0-rc.1'] = 'incompatible'
  assert.ok(verifyInstalledManifest(wrongCompat, packed, committed).join('\n').includes('dsh'))
})
