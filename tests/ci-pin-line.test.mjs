/**
 * The manifest rewrite that gives every CI leg its own host line.
 *
 * `package.json` commits one line; the others are derived by
 * `scripts/ci-pin-line.mjs` before `npm install`. A mistake here is not a
 * cosmetic one — it is a red leg twenty minutes into a run, or worse, a green
 * leg that installed a mixed family. The rewrite is therefore a pure function
 * and this file pins it:
 *  - the tree's manifest must be exactly what the rewrite produces for the line
 *    it is on, so a hand-edited pin the table does not know is caught;
 *  - a legacy rewrite must undo the default line completely — every family
 *    devDep on one version, the presets package the line actually has, the
 *    family's own root pins, and no `overrides` left over from the default line;
 *  - the declared peer window is never touched: the launcher reads each declared
 *    peer range when it decides whether a plugin may load, so narrowing one for
 *    a leg would veto the plugin on the other line.
 *
 * The suite runs on every leg, so nothing here may assume which line this
 * checkout is on: the leg's own rewrite has already run by the time it does.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { DEFAULT_LINE, isFamilyPackage, LINES, pinManifest } from '../scripts/ci-pin-line.mjs'

const REPO = join(import.meta.dirname, '..')
/** This tree's manifest: the committed one on the default leg, the rewrite on others. */
const tree = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8'))
const copy = () => JSON.parse(JSON.stringify(tree))
/** The line this tree is on, read from the manifest rather than assumed. */
const TREE_LINE = tree.devDependencies['@deepseek-ai/dsh']
/** The default line's manifest, whatever line this tree is on. */
const defaultManifest = pinManifest(copy(), DEFAULT_LINE)

const familyDevDeps = manifest => Object.keys(manifest.devDependencies ?? {})
  .filter(isFamilyPackage)

test('the manifest is exactly the rewrite for its own line, whatever line that is', () => {
  assert.ok(LINES[TREE_LINE] !== undefined, `unknown dsh line ${TREE_LINE}`)
  assert.deepEqual(pinManifest(copy(), TREE_LINE), tree)
  // Idempotent: a leg's own rewrite must not drift, which is what makes "the
  // default leg installs the committed manifest unchanged" true.
  assert.deepEqual(pinManifest(pinManifest(copy(), TREE_LINE), TREE_LINE), tree)
  // The default line is the one the guard names; the tree is on it only when CI
  // did not rewrite this checkout.
  assert.equal(typeof DEFAULT_LINE, 'string')
  assert.ok(LINES[DEFAULT_LINE] !== undefined)
})

test('every line moves the whole family at once, and nothing else', () => {
  for (const line of Object.keys(LINES)) {
    const pinned = pinManifest(copy(), line)
    const family = familyDevDeps(pinned)
    assert.ok(family.length > 20, `${line}: the family must be pinned as one block`)
    const exceptions = LINES[line].devPins ?? {}
    // A devDep the line never published keeps a pin of its own (`dsh-invariants`
    // on 0.2.1-rc.2): everything else in the family moves together.
    assert.ok(Object.keys(exceptions).length <= 1, `${line}: at most one such exception, by hand`)
    for (const name of family) {
      const wanted = exceptions[name] ?? line
      assert.equal(pinned.devDependencies[name], wanted, `${name} must be pinned to ${wanted}`)
    }
    // The CLI itself is in the family: missing it left a leg on a caret
    // prerelease range that resolved through the `latest` tag to another line.
    assert.equal(pinned.devDependencies['@deepseek-ai/dsh'], line)
    // Non-family devDeps are none of this script's business.
    for (const name of ['typescript', 'semver', '@types/node', '@xterm/headless']) {
      assert.equal(pinned.devDependencies[name], tree.devDependencies[name], name)
    }
    assert.deepEqual(pinned.devDependencies, Object.fromEntries(
      Object.entries(pinned.devDependencies).sort(([a], [b]) => (a < b ? -1 : 1)),
    ))
  }
})

test('the family root pins follow the line, including the launcher-only one', () => {
  // These are not imported by the plugin: they are pinned so npm cannot pick a
  // version whose peer range fights the pinned cordis. Each generation moves all
  // five together, and the values come from that line's published `dsh-app-boot`
  // / `dsh-hmr` peers rather than from a guess. 0.9.1-rc.3 dropped the 0.2.0 and
  // 0.2.1 lines and added 0.3.0-rc.1 / rc.2, which moved cordis to 4.2, the
  // plugins to 1.2 and the timer to 1.3. rc.3 moved the patch floors again
  // (cordis 4.2.1, plugins 1.2.1, timer 1.3.1), read from its own peers; rc.4
  // keeps those floors, confirmed from rc.4's own published metadata.
  const roots = {
    '0.2.2-rc.1': {
      '@deepseek-ai/cordis': '4.1.0',
      '@deepseek-ai/cordis-plugin-include': '1.1.0',
      '@deepseek-ai/cordis-plugin-loader': '1.1.0',
      '@deepseek-ai/cordis-plugin-timer': '1.2.0',
      '@deepseek-ai/cordis-plugin-group': '1.1.0',
    },
    '0.2.2-rc.2': {
      '@deepseek-ai/cordis': '4.1.0',
      '@deepseek-ai/cordis-plugin-include': '1.1.0',
      '@deepseek-ai/cordis-plugin-loader': '1.1.0',
      '@deepseek-ai/cordis-plugin-timer': '1.2.0',
      '@deepseek-ai/cordis-plugin-group': '1.1.0',
    },
    '0.2.2-rc.3': {
      '@deepseek-ai/cordis': '4.1.0',
      '@deepseek-ai/cordis-plugin-include': '1.1.0',
      '@deepseek-ai/cordis-plugin-loader': '1.1.0',
      '@deepseek-ai/cordis-plugin-timer': '1.2.0',
      '@deepseek-ai/cordis-plugin-group': '1.1.0',
    },
    // rc.4 (#76) and rc.5 (#74) share the same exact strict-install roots as
    // rc.1/rc.2/rc.3: each was checked against its published `dsh-app-boot`
    // peers and the resulting single-family tree, not copied by generation.
    '0.2.2-rc.4': {
      '@deepseek-ai/cordis': '4.1.0',
      '@deepseek-ai/cordis-plugin-include': '1.1.0',
      '@deepseek-ai/cordis-plugin-loader': '1.1.0',
      '@deepseek-ai/cordis-plugin-timer': '1.2.0',
      '@deepseek-ai/cordis-plugin-group': '1.1.0',
    },
    '0.2.2-rc.5': {
      '@deepseek-ai/cordis': '4.1.0',
      '@deepseek-ai/cordis-plugin-include': '1.1.0',
      '@deepseek-ai/cordis-plugin-loader': '1.1.0',
      '@deepseek-ai/cordis-plugin-timer': '1.2.0',
      '@deepseek-ai/cordis-plugin-group': '1.1.0',
    },
    '0.3.0-rc.1': {
      '@deepseek-ai/cordis': '4.2.0',
      '@deepseek-ai/cordis-plugin-include': '1.2.0',
      '@deepseek-ai/cordis-plugin-loader': '1.2.0',
      '@deepseek-ai/cordis-plugin-timer': '1.3.0',
      '@deepseek-ai/cordis-plugin-group': '1.2.0',
    },
    '0.3.0-rc.2': {
      '@deepseek-ai/cordis': '4.2.0',
      '@deepseek-ai/cordis-plugin-include': '1.2.0',
      '@deepseek-ai/cordis-plugin-loader': '1.2.0',
      '@deepseek-ai/cordis-plugin-timer': '1.3.0',
      '@deepseek-ai/cordis-plugin-group': '1.2.0',
    },
    '0.3.0-rc.3': {
      '@deepseek-ai/cordis': '4.2.1',
      '@deepseek-ai/cordis-plugin-include': '1.2.1',
      '@deepseek-ai/cordis-plugin-loader': '1.2.1',
      '@deepseek-ai/cordis-plugin-timer': '1.3.1',
      '@deepseek-ai/cordis-plugin-group': '1.2.1',
    },
    '0.3.0-rc.4': {
      '@deepseek-ai/cordis': '4.2.1',
      '@deepseek-ai/cordis-plugin-include': '1.2.1',
      '@deepseek-ai/cordis-plugin-loader': '1.2.1',
      '@deepseek-ai/cordis-plugin-timer': '1.3.1',
      '@deepseek-ai/cordis-plugin-group': '1.2.1',
    },
    '0.3.0-rc.5': {
      '@deepseek-ai/cordis': '4.2.1',
      '@deepseek-ai/cordis-plugin-include': '1.2.1',
      '@deepseek-ai/cordis-plugin-loader': '1.2.1',
      '@deepseek-ai/cordis-plugin-timer': '1.3.1',
      '@deepseek-ai/cordis-plugin-group': '1.2.1',
    },
    '0.4.0-rc.1': {
      '@deepseek-ai/cordis': '4.3.0',
      '@deepseek-ai/cordis-plugin-include': '1.3.0',
      '@deepseek-ai/cordis-plugin-loader': '1.3.0',
      '@deepseek-ai/cordis-plugin-timer': '1.4.0',
      '@deepseek-ai/cordis-plugin-group': '1.3.0',
    },
  }
  const pinnedRoots = manifest => Object.fromEntries(Object.entries(manifest.devDependencies)
    .filter(([name]) => name.startsWith('@deepseek-ai/cordis'))
    .filter(([name]) => name !== '@deepseek-ai/cordis-plugin-hmr'))
  assert.deepEqual(pinnedRoots(defaultManifest), roots[DEFAULT_LINE])
  assert.deepEqual(Object.keys(roots).sort(), Object.keys(LINES).sort(),
    'every declared line states its roots here, so a new line cannot skip this table')
  for (const line of Object.keys(LINES)) {
    assert.deepEqual(pinnedRoots(pinManifest(copy(), line)), roots[line], line)
  }
  // hmr is line-independent and not part of the per-line table.
  assert.equal(defaultManifest.devDependencies['@deepseek-ai/cordis-plugin-hmr'], '1.0.17')
})

test('the default line keeps the override map that holds the family together', () => {
  // `tree`, read with `readFileSync` at the top of this file — not a dynamic
  // `import(join(REPO, 'package.json'))`, which Windows rejects: `D:\…` is a
  // path, not an ESM URL, and the runner answers ERR_UNSUPPORTED_ESM_URL_SCHEME.
  const manifest = tree
  const overridden = Object.keys(defaultManifest.overrides ?? {})
  // Every family devDep the default line publishes is held on that line. A
  // `devPins` exception is the opposite case — a package the line never
  // published, pinned by hand to the newest version that exists — and an
  // override demanding the line's version for it is an EOVERRIDE, so it is
  // deliberately absent from the map.
  const exceptions = LINES[DEFAULT_LINE].devPins ?? {}
  assert.deepEqual(
    overridden,
    familyDevDeps(defaultManifest).filter(name => exceptions[name] === undefined).sort(),
  )
  for (const name of Object.keys(exceptions)) {
    assert.equal(overridden.includes(name), false, `${name} is a hand pin, not an override`)
    assert.equal(defaultManifest.devDependencies[name], exceptions[name])
  }
  for (const name of overridden) assert.equal(defaultManifest.overrides[name], DEFAULT_LINE)
  // The map is built from the roots this manifest *installs* (devDeps and
  // dependencies) and from family names only. A non-family root dependency is
  // resolved by the host's own copy, and overriding it here is what an
  // EOVERRIDE — npm rejecting an override that contradicts a root spec — would
  // answer for. `schemastery` is exactly that case: the plugin ships it, the
  // host provides it, and it must not be dragged onto the dsh line.
  assert.equal(overridden.includes('@deepseek-ai/schemastery'), false)
  for (const name of Object.keys(manifest.dependencies ?? {})) {
    if (name.startsWith('@deepseek-ai/dsh')) continue
    assert.equal(overridden.includes(name), false, name)
  }
})

test('the declared peer window is the same on every line', () => {
  // The window covers every verified line at once. If a rewrite narrowed it,
  // the other line's launcher would refuse to load the plugin.
  const peers = manifest => ({
    dsh: manifest.dsh.compatibility.dsh,
    peer: manifest.peerDependencies,
  })
  for (const line of Object.keys(LINES)) {
    assert.deepEqual(peers(pinManifest(copy(), line)), peers(tree), line)
  }
})

test('an unknown line is refused instead of silently leaving the default in place', () => {
  assert.throws(() => pinManifest(copy(), '0.1.6-alpha.1'), /unknown dsh line/u)
  assert.throws(() => pinManifest(copy(), undefined), /unknown dsh line/u)
})

test('the command-line entry point rewrites the manifest on this platform', () => {
  // The pure function above can be right while the entry guard is wrong: the
  // first Windows run of this workflow proved it, installing the default
  // 0.2.1-rc.2 tree under every matrix label because `file://${argv[1]}` is not
  // the URL form of a Windows path. Run the real CLI so the guard is covered on
  // Windows too, not only the function it calls. The target line is deliberately
  // not this tree's line, so a guard that silently does nothing cannot pass.
  const target = Object.keys(LINES).find(line => line !== TREE_LINE)
  assert.ok(target !== undefined, 'at least one other line must be declared')
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pin-entry-'))
  try {
    copyFileSync(join(REPO, 'package.json'), join(dir, 'package.json'))
    const result = spawnSync(process.execPath, [join(REPO, 'scripts', 'ci-pin-line.mjs'), target], {
      cwd: dir,
      encoding: 'utf8',
    })
    assert.equal(result.status, 0, result.stderr)
    assert.ok(result.stdout.includes(`package.json pinned to the dsh ${target} line`), result.stdout)
    const pinned = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
    assert.notDeepEqual(pinned, tree, 'the entry point must actually rewrite the manifest')
    assert.deepEqual(pinned, pinManifest(copy(), target))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
