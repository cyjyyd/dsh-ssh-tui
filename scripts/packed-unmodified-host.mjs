#!/usr/bin/env node
/**
 * Pack the committed candidate and install it into a clean Host.
 *
 * CI rewrites `package.json` on every non-default leg before `npm install`.
 * That rewrite is not the published peer contract. This gate restores the
 * committed manifest, packs that tree, and installs the tarball into a fresh
 * `DSH_HOME` with the already-installed Host. It never passes `--force`,
 * `--legacy-peer-deps`, or a peer override, and it fails if a second Cordis
 * copy appears.
 *
 *   node scripts/packed-unmodified-host.mjs
 *   node scripts/packed-unmodified-host.mjs --json
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { inspectTarball } from './artifact-smoke.mjs'

const require = createRequire(import.meta.url)
const REPO = dirname(dirname(fileURLToPath(import.meta.url)))
const CLI = require.resolve('@deepseek-ai/dsh/lib/bin.js')
const LICENSE_SHA256 = '3604cc73ccb1f5f316f94df35fef7adb4b4f8b73faa94071f18368139a474101'

function committedManifest() {
  const shown = spawnSync('git', ['show', 'HEAD:package.json'], {
    cwd: REPO, encoding: 'utf8', windowsHide: true,
  })
  if (shown.status === 0 && shown.stdout.trim() !== '') return shown.stdout.endsWith('\n') ? shown.stdout : `${shown.stdout}\n`
  return readFileSync(join(REPO, 'package.json'), 'utf8')
}

function packUnmodified() {
  const manifestPath = join(REPO, 'package.json')
  const working = readFileSync(manifestPath)
  const reuseBuild = process.env.DSH_REUSE_JOB_BUILD === '1'
  if (reuseBuild) {
    for (const name of ['index.js', 'tui.js']) {
      if (statSync(join(REPO, 'lib', name), { throwIfNoEntry: false }) === undefined) {
        throw new Error(`DSH_REUSE_JOB_BUILD=1 but lib/${name} is missing; build the exact SHA before packing`)
      }
    }
  }
  writeFileSync(manifestPath, committedManifest())
  const packDir = mkdtempSync(join(tmpdir(), 'dsh-unmodified-pack-'))
  try {
    const packed = spawnSync('npm', [
      'pack',
      '--pack-destination', packDir,
      '--cache', join(REPO, '.npm-cache-tmp'),
      ...(reuseBuild ? ['--ignore-scripts'] : []),
    ], {
      cwd: REPO, encoding: 'utf8', windowsHide: true, shell: process.platform === 'win32',
    })
    if (packed.status !== 0) {
      throw new Error(`npm pack exited ${packed.status}\n${packed.stdout ?? ''}${packed.stderr ?? ''}`)
    }
    const tarball = join(packDir, String(packed.stdout).trim().split('\n').at(-1).trim())
    return { packDir, tarball, report: inspectTarball(tarball) }
  } finally {
    writeFileSync(manifestPath, working)
  }
}

export function findCordisCopies(root) {
  const found = []
  const seen = new Set()
  const walk = (dir) => {
    let real
    try { real = realpathSync(dir) } catch { return }
    if (seen.has(real)) return
    seen.add(real)
    let names
    try { names = readdirSync(dir) } catch { return }
    for (const name of names) {
      const path = join(dir, name)
      let info
      try { info = statSync(path) } catch { continue }
      if (!info.isDirectory()) continue
      if (name === '@deepseek-ai') {
        const cordis = join(path, 'cordis', 'package.json')
        try {
          const pkg = JSON.parse(readFileSync(cordis, 'utf8'))
          found.push({ path: realpathSync(join(path, 'cordis')), version: pkg.version })
        } catch {
          // No cordis package in this scope.
        }
      }
      // Recurse through every directory under the search root. A scoped Host
      // package such as `@deepseek-ai/dsh-hmr` can nest its own
      // `node_modules/@deepseek-ai/cordis`; stopping at the scope folder would
      // hide that second copy from the one-copy gate.
      walk(path)
    }
  }
  walk(root)
  const unique = new Map()
  for (const entry of found) unique.set(entry.path, entry)
  return [...unique.values()]
}

function argValue(argv, name) {
  const index = argv.indexOf(name)
  return index === -1 ? undefined : argv[index + 1]
}

async function main(argv) {
  const json = argv.includes('--json')
  const problems = []
  const check = (condition, message) => { if (!condition) problems.push(message) }
  const tgzArg = argValue(argv, '--tgz')
  const expectedSha = argValue(argv, '--expected-sha256')
  const packed = tgzArg === undefined
    ? (() => {
        const built = packUnmodified()
        return { tgz: built.tarball, packDir: built.packDir, report: built.report, source: 'pack' }
      })()
    : { tgz: resolve(tgzArg), packDir: null, report: inspectTarball(resolve(tgzArg)), source: 'supplied' }
  const committed = JSON.parse(committedManifest())
  const hostVersion = JSON.parse(readFileSync(require.resolve('@deepseek-ai/dsh/package.json'), 'utf8')).version
  const hostCordis = JSON.parse(readFileSync(require.resolve('@deepseek-ai/cordis/package.json'), 'utf8')).version
  const tgzSha256 = createHash('sha256').update(readFileSync(packed.tgz)).digest('hex')
  check(
    expectedSha === undefined || tgzSha256 === expectedSha,
    `candidate tarball sha256 ${tgzSha256} != expected ${expectedSha ?? '(not supplied)'}`,
  )

  check(packed.report.problems.length === 0, `tarball manifest: ${packed.report.problems.join('; ')}`)
  check(
    packed.report.packed.peerDependencies?.['@deepseek-ai/cordis'] === committed.peerDependencies['@deepseek-ai/cordis'],
    `packed Cordis peer ${packed.report.packed.peerDependencies?.['@deepseek-ai/cordis']} matches the committed manifest`,
  )
  check(
    packed.report.licenseSha256 === LICENSE_SHA256,
    `packed LICENSE raw bytes hash ${packed.report.licenseSha256}`,
  )
  check(packed.report.licenseHasCr !== true, 'packed LICENSE must keep the repository LF bytes')

  const home = mkdtempSync(join(tmpdir(), 'dsh-unmodified-home-'))
  const env = { ...process.env, DSH_HOME: home, DSH_TUI_NO_UPDATE_CHECK: '1' }
  const runHost = (args) => spawnSync(process.execPath, [CLI, ...args], {
    env, encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024,
  })
  try {
    const scaffold = runHost(['--profile', 'tui', '--from-default-profile', 'headless', '--help'])
    check(scaffold.status === 0, `the host could not scaffold a profile (exit ${scaffold.status})`)
    const install = runHost(['plugin', '--profile', 'tui', 'add', packed.tarball])
    const installText = `${install.stdout ?? ''}${install.stderr ?? ''}`
    check(install.status === 0, `unmodified pack install exited ${install.status}\n${installText}`)
    check(!/--force|--legacy-peer-deps/u.test(installText), 'the install log must not record a peer bypass')

    const copies = [
      ...findCordisCopies(join(REPO, 'node_modules')),
      ...findCordisCopies(join(home, 'profiles', 'tui', 'node_modules')),
    ]
    const versions = [...new Set(copies.map(copy => copy.version))]
    check(copies.length === 1, `expected one Cordis copy, found ${copies.length}: ${JSON.stringify(copies)}`)
    check(versions.length === 1 && versions[0] === hostCordis,
      `Cordis copies: ${JSON.stringify(copies)} (host ${hostCordis})`)
    if (hostVersion === '0.3.0-rc.3' || hostVersion === '0.3.0-rc.4' || hostVersion === '0.3.0-rc.5') {
      check(hostCordis === '4.2.1', `${hostVersion} must resolve Cordis 4.2.1, got ${hostCordis}`)
      check(
        String(committed.peerDependencies['@deepseek-ai/cordis']).split('||').map(part => part.trim()).includes('4.2.1'),
        'the committed peer must admit Cordis 4.2.1',
      )
    }
    if (hostVersion === '0.4.0-rc.1') {
      check(hostCordis === '4.3.0', `${hostVersion} must resolve Cordis 4.3.0, got ${hostCordis}`)
      check(
        String(committed.peerDependencies['@deepseek-ai/cordis']).split('||').map(part => part.trim()).includes('4.3.0'),
        'the committed peer must admit Cordis 4.3.0',
      )
    }

    const summary = {
      hostVersion,
      hostCordis,
      tgz: packed.tgz,
      tgzSource: packed.source,
      tgzSha256,
      expectedTgzSha256: expectedSha ?? null,
      packedFiles: packed.report.files?.length ?? null,
      packedPeer: packed.report.packed.peerDependencies?.['@deepseek-ai/cordis'] ?? null,
      packedLicenseSha256: packed.report.licenseSha256 ?? null,
      cordisCopies: copies,
      problems,
    }
    if (json) console.log(JSON.stringify(summary, null, 2))
    else {
      console.log(`host ${hostVersion} resolved Cordis ${hostCordis}`)
      console.log(`packed peer ${summary.packedPeer}`)
      console.log(`packed LICENSE sha256 ${summary.packedLicenseSha256}`)
      console.log(`Cordis copies ${copies.length}: ${copies.map(copy => `${copy.version} ${copy.path}`).join('; ')}`)
    }
  } finally {
    rmSync(home, { recursive: true, force: true, maxRetries: 3 })
    if (packed.packDir !== null) rmSync(packed.packDir, { recursive: true, force: true, maxRetries: 3 })
  }

  if (problems.length > 0) {
    console.error('FAIL')
    for (const problem of problems) console.error(`  - ${problem}`)
    return 1
  }
  if (!json) console.log('OK: the unmodified candidate installs into a clean Host without a second Cordis copy')
  return 0
}

if (process.argv[1] !== undefined && pathToFileURL(process.argv[1]).href === import.meta.url) {
  process.exit(await main(process.argv.slice(2)))
}
