#!/usr/bin/env node
/**
 * Re-pin this checkout's manifest to one `@deepseek-ai/dsh` line.
 *
 * `package.json` commits the *default* line — the one CI's default legs and a
 * plain `npm install` resolve. Every other line is derived: CI runs this script
 * before installing, so the same source tree is verified against a host family
 * it is not committed to. Keeping the rewrite here rather than inline in the
 * workflow means it is a pure function with a test (`tests/ci-pin-line.test.mjs`)
 * instead of a shell heredoc nobody can run locally.
 *
 * A line needs more than a version substitution, which is why this is a table:
 *  - the family's own root pins move between lines and are not derivable from the
 *    family version: 0.2.2 shares one set (cordis 4.1, plugins 1.1, timer 1.2)
 *    and 0.3.0 moved to cordis 4.2, plugins 1.2 and timer 1.3 — read from each
 *    line's published `dsh-app-boot` / `dsh-hmr` peers, never guessed;
 *  - every line needs the whole family on one version: a root spec that floats
 *    resolves above the family's exact peer and the install dies with ERESOLVE;
 *  - 0.1.7 additionally needs `overrides`, because the published ranges still
 *    carry prerelease carets (`^0.1.5-rc.3`) and npm resolves those through the
 *    `latest` tag rather than to the highest match — without the map a plain
 *    install drags 0.1.5 packages into a tree pinned to 0.1.7 and the agent
 *    runtime loads two module instances. `--legacy-peer-deps` is not a
 *    substitute: it skips peer resolution entirely, which leaves peer-only
 *    packages (the plural presets among them) missing.
 *
 * Usage: node scripts/ci-pin-line.mjs <line> — rewrites the `package.json` of the
 * *current* directory, so running it from a scratch checkout pins that checkout.
 * CI deletes `package-lock.json` after the rewrite: the committed lock belongs
 * to the default line.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

/**
 * The 0.2.2 rc.1 line's Cordis 4.1 / loader 1.1 / timer 1.2 roots. rc.2 through
 * rc.5 share them: each was checked against its published `dsh-app-boot` peers
 * and the exact single-family tree, not inferred from the generation.
 */
const RC022_LINE_ROOTS = {
  '@deepseek-ai/cordis': '4.1.0',
  '@deepseek-ai/cordis-plugin-include': '1.1.0',
  '@deepseek-ai/cordis-plugin-loader': '1.1.0',
  '@deepseek-ai/cordis-plugin-timer': '1.2.0',
  '@deepseek-ai/cordis-plugin-group': '1.1.0',
}
/**
 * The 0.3.0 rc.1 / rc.2 line's Cordis 4.2 / plugin 1.2 roots, read from the
 * published peers (`dsh-app-boot@0.3.0-rc.1` and rc.2 ask `~4.2.0` / `~1.2.0` for
 * group, loader and include; `dsh-hmr@0.3.0-rc.1` and rc.2 ask `~1.3.0` for the
 * timer). `dsh@0.3.0-rc.1` and rc.2 also moved `schemastery` to `~3.20.0`, so the
 * line carries its own pin below.
 */
const RC030_LINE_ROOTS = {
  '@deepseek-ai/cordis': '4.2.0',
  '@deepseek-ai/cordis-plugin-include': '1.2.0',
  '@deepseek-ai/cordis-plugin-loader': '1.2.0',
  '@deepseek-ai/cordis-plugin-timer': '1.3.0',
  '@deepseek-ai/cordis-plugin-group': '1.2.0',
}
/**
 * rc.3's roots, read from its own published peers rather than copied from rc.2:
 * `dsh-app-boot@0.3.0-rc.3` asks `~4.2.1` / `~1.2.1` for group, loader and
 * include, `dsh-hmr@0.3.0-rc.3` asks `~1.3.1` for the timer, and the CLI moved
 * `schemastery` to `~3.20.1`. The patch-line rewrite has to pin the floor the
 * new Host itself requires; `4.2.0` / `1.2.0` / `1.3.0` would fight its peers.
 */
const RC030_RC3_LINE_ROOTS = {
  '@deepseek-ai/cordis': '4.2.1',
  '@deepseek-ai/cordis-plugin-include': '1.2.1',
  '@deepseek-ai/cordis-plugin-loader': '1.2.1',
  '@deepseek-ai/cordis-plugin-timer': '1.3.1',
  '@deepseek-ai/cordis-plugin-group': '1.2.1',
}
/**
 * rc.4's roots, read from its own published peers rather than copied from rc.3:
 * `dsh-app-boot@0.3.0-rc.4` asks `~4.2.1` / `~1.2.1` for group, loader and
 * include, `dsh-hmr@0.3.0-rc.4` asks `~1.3.1` for the timer, and the CLI keeps
 * `schemastery ~3.20.1`. The patch floors match rc.3 because upstream kept them,
 * not because this table assumes it.
 */
const RC030_RC4_LINE_ROOTS = {
  '@deepseek-ai/cordis': '4.2.1',
  '@deepseek-ai/cordis-plugin-include': '1.2.1',
  '@deepseek-ai/cordis-plugin-loader': '1.2.1',
  '@deepseek-ai/cordis-plugin-timer': '1.3.1',
  '@deepseek-ai/cordis-plugin-group': '1.2.1',
}
/**
 * rc.5's roots, read from its own published peers rather than copied from rc.4:
 * `dsh-app-boot@0.3.0-rc.5` asks `~4.2.1` / `~1.2.1` for group, loader and
 * include, `dsh-hmr@0.3.0-rc.5` asks `~1.3.1` for the timer, and the CLI keeps
 * `schemastery ~3.20.1`. The values happen to match rc.4, but are verified
 * against rc.5's published metadata.
 */
const RC030_RC5_LINE_ROOTS = {
  '@deepseek-ai/cordis': '4.2.1',
  '@deepseek-ai/cordis-plugin-include': '1.2.1',
  '@deepseek-ai/cordis-plugin-loader': '1.2.1',
  '@deepseek-ai/cordis-plugin-timer': '1.3.1',
  '@deepseek-ai/cordis-plugin-group': '1.2.1',
}
/**
 * RC1's published roots: `@deepseek-ai/dsh@0.4.0-rc.1` asks for Cordis `~4.3.0`,
 * plugin include/loader/group `~1.3.0`, timer `~1.4.0`, and schemastery
 * `~3.21.0`. These values are read from the published Host tree, not guessed.
 */
const RC040_LINE_ROOTS = {
  '@deepseek-ai/cordis': '4.3.0',
  '@deepseek-ai/cordis-plugin-include': '1.3.0',
  '@deepseek-ai/cordis-plugin-loader': '1.3.0',
  '@deepseek-ai/cordis-plugin-timer': '1.4.0',
  '@deepseek-ai/cordis-plugin-group': '1.3.0',
}
/** The presets split: the plural has no release on this line at all. */
const NEW_LINE_PRESETS = ['@deepseek-ai/dsh-agent-preset', '@deepseek-ai/dsh-agent-preset-registry']

export const LINES = {
  // The 0.2.2 rc.5 line is what this checkout commits and develops against: it is
  // upstream's `latest`, and it is the line whose full probe set (including the
  // Windows ConPTY legs) the rc.2 candidate proved. The 0.3.0 rc.1 line is
  // declared and has legs of its own, but it is not the default: upstream moved a
  // minor and removed its declarative agent list, so committing the lock to it
  // would hand every `npm install` of this tree a host whose removal paths this
  // plugin only reaches through its own `ctx.agents` calls.
  //
  // The 0.2.0 and 0.2.1 lines are gone from this table (0.9.1-rc.3 dropped them).
  // Their `dshReleases` entries say `incompatible` rather than disappearing, so a
  // user still on them sees a refusal instead of silence — the same shape the
  // 0.1.7 line already had.
  '0.2.2-rc.5': {
    roots: RC022_LINE_ROOTS,
    presets: NEW_LINE_PRESETS,
    overrides: true,
    schemastery: '3.19.0',
    dropDev: ['@deepseek-ai/dsh-invariants'],
  },
  '0.2.2-rc.4': {
    roots: RC022_LINE_ROOTS,
    presets: NEW_LINE_PRESETS,
    overrides: true,
    schemastery: '3.19.0',
    dropDev: ['@deepseek-ai/dsh-invariants'],
  },
  // rc.4 (#76) and rc.5 (#74) share the rc.1/rc.2/rc.3 strict-install roots —
  // each was checked against its published `dsh-app-boot` peers and the exact
  // single-family tree, not inferred from the generation. The separate
  // `rc5-characterization` job covers the rc.5 synthetic search/refusal
  // behaviour; these entries only make the real Host legs installable.
  '0.2.2-rc.3': {
    roots: RC022_LINE_ROOTS,
    presets: NEW_LINE_PRESETS,
    overrides: true,
    schemastery: '3.19.0',
    dropDev: ['@deepseek-ai/dsh-invariants'],
  },
  '0.2.2-rc.2': {
    roots: RC022_LINE_ROOTS,
    presets: NEW_LINE_PRESETS,
    overrides: true,
    schemastery: '3.19.0',
    dropDev: ['@deepseek-ai/dsh-invariants'],
  },
  '0.2.2-rc.1': {
    roots: RC022_LINE_ROOTS,
    presets: NEW_LINE_PRESETS,
    overrides: true,
    schemastery: '3.19.0',
    dropDev: ['@deepseek-ai/dsh-invariants'],
  },
  // The newest upstream line, and the one this candidate adds. It has no
  // `dsh-invariants` release either, and it moved `schemastery` to 3.20.
  '0.3.0-rc.1': {
    roots: RC030_LINE_ROOTS,
    presets: NEW_LINE_PRESETS,
    overrides: true,
    schemastery: '3.20.0',
    dropDev: ['@deepseek-ai/dsh-invariants'],
  },
  // rc.2 keeps the same published peers and root pins as rc.1; checked against
  // its published `dsh-app-boot` / `dsh-hmr` package metadata rather than copied
  // from the previous rc.
  '0.3.0-rc.2': {
    roots: RC030_LINE_ROOTS,
    presets: NEW_LINE_PRESETS,
    overrides: true,
    schemastery: '3.20.0',
    dropDev: ['@deepseek-ai/dsh-invariants'],
  },
  // rc.3 keeps the 0.3.0 family shape but moves every Cordis root patch. Its
  // published `dsh-app-boot` / `dsh-hmr` peers are the source of these values.
  '0.3.0-rc.3': {
    roots: RC030_RC3_LINE_ROOTS,
    presets: NEW_LINE_PRESETS,
    overrides: true,
    schemastery: '3.20.1',
    dropDev: ['@deepseek-ai/dsh-invariants'],
  },
  // rc.4 is upstream's newest 0.3.0 RC. It made Bash's `description` optional
  // and keeps the same published Cordis / plugin / timer / schemastery floors.
  '0.3.0-rc.4': {
    roots: RC030_RC4_LINE_ROOTS,
    presets: NEW_LINE_PRESETS,
    overrides: true,
    schemastery: '3.20.1',
    dropDev: ['@deepseek-ai/dsh-invariants'],
  },
  // rc.5 is the targeted compatibility candidate. It made PowerShell's
  // `description` optional and keeps the same published Cordis / plugin /
  // timer / schemastery floors as rc.4.
  '0.3.0-rc.5': {
    roots: RC030_RC5_LINE_ROOTS,
    presets: NEW_LINE_PRESETS,
    overrides: true,
    schemastery: '3.20.1',
    dropDev: ['@deepseek-ai/dsh-invariants'],
  },
  // 0.4.0-rc.1 is the exact metadata candidate target. It moves the family to
  // Cordis 4.3.0 / plugin include+loader+group 1.3.0 / timer 1.4.0 and
  // schemastery 3.21.0. The test-only pins still resolve from the published
  // family; a matrix overlay must never be packed as the exact candidate.
  '0.4.0-rc.1': {
    roots: RC040_LINE_ROOTS,
    presets: NEW_LINE_PRESETS,
    overrides: true,
    schemastery: '3.21.0',
    dropDev: ['@deepseek-ai/dsh-invariants'],
  },
}

/** Every root name any line pins: the ones this line does not get deleted. */
const ALL_ROOTS = [...new Set(Object.values(LINES).flatMap(line => Object.keys(line.roots)))]
/** Every presets package any line installs; the others are deleted. */
const ALL_PRESETS = [...new Set(Object.values(LINES).flatMap(line => line.presets))]

/**
 * The line `package.json` commits, so the default leg needs no rewrite at all.
 *
 * CI's pin step is guarded by `if: matrix.dsh != '<this>'`, and
 * `tests/workflow.test.mjs` reads that guard back to keep the two in step: a
 * manifest on one line installed by a leg that rewrites to another is how a
 * green run stops meaning anything.
 */
export const DEFAULT_LINE = '0.2.2-rc.5'

/** `@deepseek-ai/dsh` itself, or a package of the family. */
export function isFamilyPackage(name) {
  return name === '@deepseek-ai/dsh' || name.startsWith('@deepseek-ai/dsh-')
}

function sorted(record) {
  return Object.fromEntries(Object.entries(record).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
}

/**
 * The manifest as it must look for `line`.
 *
 * Pure: the committed manifest goes in, the rewritten one comes out, and the
 * caller decides what to do with it. Peer ranges are deliberately untouched —
 * the plugin's declared window covers every line it is verified on, and the
 * launcher reads each declared peer range when it decides whether a plugin may
 * load, so narrowing one here would veto the plugin on the other line.
 */
export function pinManifest(manifest, line) {
  const target = LINES[line]
  if (target === undefined) {
    throw new Error(`unknown dsh line ${JSON.stringify(line)}; known: ${Object.keys(LINES).join(', ')}`)
  }
  const next = structuredClone(manifest)
  const dev = next.devDependencies ?? {}

  for (const name of ALL_ROOTS) {
    const pinned = target.roots[name]
    if (pinned === undefined) delete dev[name]
    else dev[name] = pinned
  }
  for (const name of ALL_PRESETS) {
    if (target.presets.includes(name)) dev[name] = line
    else delete dev[name]
  }
  // Per-line exceptions first, then the family: a devDep that does not exist
  // on this line keeps a pin of its own and must not be overwritten by the
  // family rewrite (see the rc.2 table entry).
  for (const [name, pinned] of Object.entries(target.devPins ?? {})) dev[name] = pinned
  for (const name of target.dropDev ?? []) delete dev[name]
  for (const name of Object.keys(dev)) {
    if (isFamilyPackage(name) && target.devPins?.[name] === undefined) dev[name] = line
  }
  next.devDependencies = sorted(dev)
  if (target.schemastery !== undefined && next.dependencies?.['@deepseek-ai/schemastery'] !== undefined) {
    next.dependencies['@deepseek-ai/schemastery'] = target.schemastery
    next.dependencies = sorted(next.dependencies)
  }

  if (target.overrides) {
    const overrides = {}
    for (const name of new Set([...Object.keys(dev), ...Object.keys(next.dependencies ?? {})])) {
      // A devPin is pinned by hand to a version this line never published; an
      // override demanding the line's version for it is an EOVERRIDE, not a
      // resolution (see the rc.2 table entry).
      if (isFamilyPackage(name) && target.devPins?.[name] === undefined) overrides[name] = line
    }
    next.overrides = sorted(overrides)
  } else {
    // A line that resolves from exact pins of its own: an override left over from
    // the default line would drag that line's siblings into its tree instead.
    delete next.overrides
  }
  return next
}

/** Read, re-pin, and write `package.json` in `cwd`. */
export function pinFile(line, cwd = process.cwd()) {
  const path = join(cwd, 'package.json')
  const manifest = JSON.parse(readFileSync(path, 'utf8'))
  const next = pinManifest(manifest, line)
  writeFileSync(path, `${JSON.stringify(next, null, 2)}\n`)
  return next
}

// `file://${process.argv[1]}` only matches a POSIX path. On Windows argv[1] is
// `D:\a\...` while import.meta.url is `file:///D:/a/...`, so the comparison was
// silently false and CI's pin step did nothing: every Windows leg installed the
// default 0.2.1-rc.2 line under its matrix label. pathToFileURL() is the
// cross-platform spelling of the same identity check.
if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const line = process.argv[2]
  if (line === undefined) {
    process.stderr.write(`usage: node scripts/ci-pin-line.mjs <${Object.keys(LINES).join('|')}>\n`)
    process.exit(2)
  }
  pinFile(line)
  process.stdout.write(`package.json pinned to the dsh ${line} line\n`)
}
