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
 * The self-pack and supplied (`--tgz`) branches go through one normalized
 * candidate path. That exact path is hashed, inspected, passed to
 * `dsh plugin add`, and reported; the expected SHA-256 check fails closed.
 * After the install the gate verifies the clean isolated profile did not
 * already contain the target, then proves the target package, its manifest
 * and every packed file were really installed in that profile (not the
 * checkout, not a global link), and composes the profile with `--dump-config`.
 *
 *   node scripts/packed-unmodified-host.mjs --expected-sha256 <hex> [--json]
 *   node scripts/packed-unmodified-host.mjs --tgz <tgz> --expected-sha256 <hex> [--json]
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  lstatSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { inspectTarball, tarEntries } from './artifact-smoke.mjs'

const require = createRequire(import.meta.url)
const REPO = dirname(dirname(fileURLToPath(import.meta.url)))
const CLI = require.resolve('@deepseek-ai/dsh/lib/bin.js')
const HOST_PACKAGE_JSON = require.resolve('@deepseek-ai/dsh/package.json')
const HOST_CORDIS_JSON = require.resolve('@deepseek-ai/cordis/package.json')
const LICENSE_SHA256 = 'b3f6965611adca5d0259a542200cd12ecae6f49902a32ceea4d4e6ba01d2acdc'
// Immutable historical record: the MITNC-1.0 bytes carried by published releases
// and the prior pre-license RC2 candidate. Active gate only accepts LICENSE_SHA256.
export const HISTORICAL_MITNC_10_LICENSE_SHA256 = '3604cc73ccb1f5f316f94df35fef7adb4b4f8b73faa94071f18368139a474101'

/**
 * Immutable published release archive pins kept as explicit historical records.
 * The current branch candidate must bind its own newly built pack SHA-256; these
 * historical identities are never replaced or silently reused for a candidate.
 */
export const PUBLISHED_RELEASE_PINS = Object.freeze({
  '0.9.4-rc.1': Object.freeze({
    version: '0.9.4-rc.1',
    sha256: 'fbeffef04e9c6de3500abc6a6141f7de92c6e6d4c29f3ae6d2c1da1607cdfda5',
    sha1: 'ee0b4aeb5ec5c805bc388e103a30d7a995e9369f',
    integrity: 'sha512-TpB/hNsABeWvN9aiIde91wceNDIKlQ0c5UWaMJyo+UGANxGZ0jTdDWTB/4/uMAaOK1vc41aJl/hiYnGfdMZTDw==',
    files: 320,
    bytes: 1884405,
    verification: 'registry.npmjs.org tarball SHA-256/SRI/fileCount/bytes verified immutable; version 0.9.4-rc.1',
  }),
  '0.9.4-rc.2': Object.freeze({
    version: '0.9.4-rc.2',
    sha256: '34e2b2aedcf91d69d77fd243bc53872a30c07c623e72aade0f060abe961a8734',
    sha1: '7dcce3d9845e1aa11604b182e2a028634266c3ba',
    integrity: 'sha512-evdmGiFybzSmLUYIDvFLwjTG0y/c1Nfzv67ZBzqyy8gfKybPjsUpACk97iyzXUQNpIxOikTRdN1WODdfVURZ2w==',
    files: 320,
    bytes: 1888356,
    verification: 'registry.npmjs.org tarball SHA-256/SRI/fileCount/bytes verified immutable; version 0.9.4-rc.2',
  }),
})

/**
 * Immutable prior compatible candidate archive pins kept as explicit historical
 * records (distinct from published releases and from the active license-aligned
 * candidate). These hashes are never accepted as the current candidate pin.
 */
export const PRIOR_CANDIDATE_RELEASE_PINS = Object.freeze({
  '0.9.4-rc.2-pre-license': Object.freeze({
    version: '0.9.4-rc.2',
    license: 'MITNC-1.0',
    head: 'e08b4166dbafd305098aea4090add0768ddee11d',
    sha256: '8cd08d4cd313075bbcb2b58215298d699a64232bceb12b712f64b7b15afb5a5a',
    sha1: 'f7939819418b43a9261d237af7d9d352d284789f',
    integrity: 'sha512-qT0CRuZBegHQ9BmU6lRypWrhZ64Ysr3ZkfR4B7BnvnWW4UD3CyfKCp9GcfUuJCS2+0xfcXP32tAj6fU1IDvzgw==',
    files: 320,
    bytes: 1885019,
    licenseSha256: '3604cc73ccb1f5f316f94df35fef7adb4b4f8b73faa94071f18368139a474101',
    verification: 'pre-license compatible candidate; exact-head CI run 52709846199 15/15; historical only',
  }),
})

/** Reject historical published or prior-candidate pins for the active candidate. */
export function historicalPinProblem(expectedRaw, committedVersion) {
  const expected = String(expectedRaw ?? '').trim()
  const historicalPin = Object.values(PUBLISHED_RELEASE_PINS)
    .find(pin => pin.sha256 === expected)
  if (historicalPin !== undefined && historicalPin.version !== committedVersion) {
    return `expected sha256 is the historical published ${historicalPin.version} archive; candidate ${committedVersion} must bind its own pack sha256`
  }
  const priorCandidatePin = Object.values(PRIOR_CANDIDATE_RELEASE_PINS)
    .find(pin => pin.sha256 === expected)
  if (priorCandidatePin !== undefined) {
    return `expected sha256 is the prior ${priorCandidatePin.license} ${priorCandidatePin.version} candidate archive; candidate ${committedVersion} must bind its own license-aligned pack sha256`
  }
  return null
}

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
    const filename = String(packed.stdout).trim().split('\n').at(-1).trim()
    if (filename === '') throw new Error('npm pack reported no tarball filename')
    const tarball = join(packDir, filename)
    return { packDir, tarball }
  } finally {
    writeFileSync(manifestPath, working)
  }
}

/**
 * Validate a candidate tarball path and normalize it once.
 *
 * Missing/undefined/empty values, symlinks, directories and zero-byte files
 * are rejected. On success `path` is the single absolute normalized path the
 * caller must use for hashing, inspection, installation and reporting.
 */
export function validateCandidatePath(raw, label) {
  const problems = []
  if (typeof raw !== 'string' || raw.trim() === '') {
    problems.push(`${label} candidate tarball path must be a non-empty string (got ${JSON.stringify(raw)})`)
    return { path: null, problems }
  }
  const path = resolve(raw.trim())
  let info
  try {
    info = lstatSync(path)
  } catch (error) {
    problems.push(`${label} candidate tarball ${path} does not exist or is not accessible (${error.code ?? error.message})`)
    return { path: null, problems }
  }
  if (info.isSymbolicLink()) {
    problems.push(`${label} candidate tarball ${path} must be a regular file, not a symlink`)
  } else if (!info.isFile()) {
    problems.push(`${label} candidate tarball ${path} must be a regular file`)
  } else if (info.size === 0) {
    problems.push(`${label} candidate tarball ${path} is empty`)
  }
  return { path: problems.length === 0 ? path : null, problems }
}

/** Strict expected SHA-256 check: missing, malformed or mismatched values fail closed. */
export function expectedShaProblem(actual, expectedRaw) {
  if (typeof expectedRaw !== 'string' || expectedRaw.trim() === '') {
    return 'expected sha256 must be a non-empty 64-character lowercase hex string'
  }
  const expected = expectedRaw.trim()
  if (!/^[0-9a-f]{64}$/u.test(expected)) {
    return `expected sha256 must be 64 lowercase hex characters, got ${JSON.stringify(expectedRaw)}`
  }
  if (actual !== expected) return `candidate tarball sha256 ${actual} != expected ${expected}`
  return null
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

/**
 * Bind every installed file to the tarball's file manifest.
 *
 * Every regular file in the installed package directory must be a packed
 * file with the exact same bytes, and every packed file must be present. Any
 * extra file (for example a link or metadata sibling) is reported rather than
 * silently ignored. Symlinks in the installed package are rejected.
 */
export function verifyInstalledFiles(installedDir, expectedEntries) {
  const problems = []
  const expected = new Map()
  for (const entry of expectedEntries) {
    if (typeof entry?.path !== 'string' || !entry.path.startsWith('package/')) {
      problems.push(`tarball file entry is outside package/: ${JSON.stringify(entry?.path)}`)
      continue
    }
    const rel = entry.path.slice('package/'.length)
    if (rel === '' || rel.split('/').some(part => part === '' || part === '.' || part === '..')) {
      problems.push(`tarball file entry has an unsafe path: ${JSON.stringify(entry.path)}`)
      continue
    }
    expected.set(rel, createHash('sha256').update(entry.data).digest('hex'))
  }

  const actual = new Map()
  let installedFileCount = 0
  if (statSync(installedDir, { throwIfNoEntry: false })?.isDirectory() !== true) {
    problems.push(`installed package directory is absent: ${installedDir}`)
  } else {
    const visit = (dir, prefix) => {
      let names
      try { names = readdirSync(dir) } catch (error) {
        problems.push(`installed package directory ${dir} is unreadable (${error.code ?? error.message})`)
        return
      }
      for (const name of names) {
        const path = join(dir, name)
        const rel = prefix === '' ? name : `${prefix}/${name}`
        let info
        try { info = lstatSync(path) } catch (error) {
          problems.push(`installed package entry ${rel} is inaccessible (${error.code ?? error.message})`)
          continue
        }
        if (info.isSymbolicLink()) {
          problems.push(`installed package carries a symlink: ${rel}`)
          continue
        }
        if (info.isDirectory()) {
          visit(path, rel)
          continue
        }
        if (!info.isFile()) {
          problems.push(`installed package carries a non-regular entry: ${rel}`)
          continue
        }
        installedFileCount += 1
        actual.set(rel, createHash('sha256').update(readFileSync(path)).digest('hex'))
      }
    }
    visit(installedDir, '')
  }

  const missing = []
  const mismatched = []
  const extras = []
  for (const [rel, sha256] of expected) {
    if (!actual.has(rel)) missing.push(rel)
    else if (actual.get(rel) !== sha256) mismatched.push(rel)
  }
  for (const rel of actual.keys()) if (!expected.has(rel)) extras.push(rel)
  if (missing.length > 0) problems.push(`installed package is missing ${missing.length} tarball file(s): ${missing.slice(0, 10).join(', ')}`)
  if (mismatched.length > 0) problems.push(`installed package differs from tarball in ${mismatched.length} file(s): ${mismatched.slice(0, 10).join(', ')}`)
  if (extras.length > 0) problems.push(`installed package carries ${extras.length} extra file(s) not in the tarball: ${extras.slice(0, 10).join(', ')}`)

  return {
    problems,
    expectedFileCount: expected.size,
    installedFileCount,
    verifiedFiles: expected.size - missing.length - mismatched.length,
    missingFiles: missing,
    mismatchedFiles: mismatched,
    extraFiles: extras,
  }
}

/** Compare the installed manifest's identity, peers and compatibility contract. */
export function verifyInstalledManifest(installed, expectedPacked, committed) {
  const problems = []
  if (typeof installed !== 'object' || installed === null) return ['installed package.json is not an object']
  const expectations = [
    ['name', installed.name, expectedPacked.name ?? committed.name],
    ['version', installed.version, expectedPacked.version ?? committed.version],
    ['main', installed.main, expectedPacked.main ?? committed.main],
    ['peerDependencies', installed.peerDependencies, committed.peerDependencies],
    ['dsh', installed.dsh, committed.dsh],
  ]
  for (const [field, actual, expected] of expectations) {
    if (!isDeepStrictEqual(actual, expected)) {
      problems.push(`installed manifest ${field} does not match the committed/packed manifest: ${JSON.stringify(actual)} != ${JSON.stringify(expected)}`)
    }
  }
  if (!isDeepStrictEqual(installed.peerDependencies, expectedPacked.peerDependencies)) {
    problems.push('installed peerDependencies do not match the packed manifest')
  }
  return problems
}

function argValue(argv, name) {
  const index = argv.indexOf(name)
  return index === -1 ? undefined : argv[index + 1]
}

function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

function safeJsonRead(path, problems, label) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    problems.push(`${label} ${path} is missing or not valid JSON (${error.code ?? error.message})`)
    return null
  }
}

function isInside(child, parent) {
  return child === parent || child.startsWith(`${parent}${sep}`)
}

async function main(argv) {
  const json = argv.includes('--json')
  const problems = []
  const check = (condition, message) => { if (!condition) problems.push(message) }
  const tgzFlag = argv.includes('--tgz')
  const tgzArg = argValue(argv, '--tgz')
  const expectedFlag = argv.includes('--expected-sha256')
  const expectedArg = argValue(argv, '--expected-sha256')

  let source = tgzFlag ? 'supplied' : 'pack'
  let candidatePath = null
  let packDir = null
  let report = null
  let tgzSha256 = null
  let committed = null
  let hostVersion = null
  let hostCordis = null
  const hostCliPath = CLI
  const hostPackageJsonPath = HOST_PACKAGE_JSON
  const hostCordisJsonPath = HOST_CORDIS_JSON
  let home = null
  let install = null
  let installText = ''
  let installedSummary = {
    present: false,
    symlink: false,
    realPath: null,
    dir: null,
    spec: null,
    packageName: null,
    packageVersion: null,
    packageJsonSha256: null,
    expectedFileCount: null,
    installedFileCount: null,
    verifiedFiles: 0,
    missingFiles: [],
    mismatchedFiles: [],
    extraFiles: [],
    licenseSha256: null,
    peerDependencies: null,
    dshCompatibility: null,
    dumpConfig: { exitCode: null, hasPluginComment: false, hasPluginName: false, hasPluginId: false },
  }
  let copies = []
  const cleanup = () => {
    if (home !== null) rmSync(home, { recursive: true, force: true, maxRetries: 3 })
    if (packDir !== null) rmSync(packDir, { recursive: true, force: true, maxRetries: 3 })
  }

  try {
    // Resolve the candidate to one normalized path before touching it.
    if (tgzFlag) {
      source = 'supplied'
      const validation = validateCandidatePath(tgzArg, 'supplied')
      problems.push(...validation.problems)
      candidatePath = validation.path
    } else {
      source = 'pack'
      const built = packUnmodified()
      packDir = built.packDir
      const validation = validateCandidatePath(built.tarball, 'self-pack')
      problems.push(...validation.problems)
      candidatePath = validation.path
    }
    if (!expectedFlag) {
      problems.push('--expected-sha256 is required (fail closed on an unpinned candidate tarball)')
    } else if (expectedArg === undefined || String(expectedArg).trim() === '') {
      problems.push('--expected-sha256 requires a 64-character lowercase hex value')
    }
    committed = JSON.parse(committedManifest())
    hostVersion = JSON.parse(readFileSync(HOST_PACKAGE_JSON, 'utf8')).version
    hostCordis = JSON.parse(readFileSync(HOST_CORDIS_JSON, 'utf8')).version
    const targetName = committed.name

    if (candidatePath !== null) {
      tgzSha256 = sha256File(candidatePath)
      report = inspectTarball(candidatePath)
      check(resolve(report.tarball) === candidatePath, `inspected tarball path ${report.tarball} differs from normalized ${candidatePath}`)
      if (expectedFlag) {
        const expectedProblem = expectedShaProblem(tgzSha256, expectedArg)
        if (expectedProblem !== null) problems.push(expectedProblem)
      }
      const historicalProblem = historicalPinProblem(expectedArg, committed.version)
      if (historicalProblem !== null) problems.push(historicalProblem)
      check(report.problems.length === 0, `tarball manifest: ${report.problems.join('; ')}`)
      check(report.packed.name === targetName, `packed name ${report.packed.name} equals committed ${targetName}`)
      check(report.packed.version === committed.version, `packed version ${report.packed.version} equals committed ${committed.version}`)
      check(isDeepStrictEqual(report.packed.peerDependencies, committed.peerDependencies),
        'packed peerDependencies equal the committed manifest')
      check(isDeepStrictEqual(report.packed.dsh, committed.dsh),
        'packed dsh metadata equals the committed manifest')
      check(
        report.packed.peerDependencies?.['@deepseek-ai/cordis'] === committed.peerDependencies['@deepseek-ai/cordis'],
        `packed Cordis peer ${report.packed.peerDependencies?.['@deepseek-ai/cordis']} matches the committed manifest`,
      )
      check(report.licenseSha256 === LICENSE_SHA256, `packed LICENSE raw bytes hash ${report.licenseSha256}`)
      check(report.licenseSha256 !== HISTORICAL_MITNC_10_LICENSE_SHA256, 'packed LICENSE is not the historical MITNC-1.0 digest')
      check(report.licenseHasCr !== true, 'packed LICENSE must keep the repository LF bytes')

      if (problems.length === 0) {
        home = mkdtempSync(join(tmpdir(), 'dsh-unmodified-home-'))
        const env = { ...process.env, DSH_HOME: home, DSH_TUI_NO_UPDATE_CHECK: '1' }
        const runHost = (args) => spawnSync(process.execPath, [CLI, ...args], {
          env, encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024,
        })
        const profileDir = join(home, 'profiles', 'tui')
        const scaffold = runHost(['--profile', 'tui', '--from-default-profile', 'headless', '--help'])
        check(scaffold.status === 0, `the host could not scaffold a profile (exit ${scaffold.status})`)
        const preManifest = safeJsonRead(join(profileDir, 'package.json'), problems, 'clean profile manifest')
        const preEntry = join(profileDir, 'node_modules', targetName)
        check(preManifest?.dependencies?.[targetName] === undefined,
          `clean isolated profile must not already depend on ${targetName}: ${JSON.stringify(preManifest?.dependencies?.[targetName])}`)
        check(statSync(preEntry, { throwIfNoEntry: false }) === undefined,
          `clean isolated profile must not already have ${preEntry}`)
        check(preManifest?.dsh?.profile?.bundles?.includes(targetName) !== true,
          `clean isolated profile must not already include ${targetName} in bundles`)

        install = runHost(['plugin', '--profile', 'tui', 'add', candidatePath])
        installText = `${install.stdout ?? ''}${install.stderr ?? ''}`
        check(install.status === 0, `strict install exited ${install.status}\n${installText}`)
        check(!/--force|--legacy-peer-deps/u.test(installText), 'the install log must not record a peer bypass')

        const manifestPath = join(profileDir, 'package.json')
        const manifest = safeJsonRead(manifestPath, problems, 'installed profile manifest')
        const installedDir = join(profileDir, 'node_modules', targetName)
        let entryInfo = null
        try { entryInfo = lstatSync(installedDir) } catch { /* reported below */ }
        const present = entryInfo !== null
        const symlink = entryInfo?.isSymbolicLink() === true
        let realPath = null
        try { realPath = realpathSync(installedDir) } catch { /* absent */ }
        check(present, `the target package ${targetName} was not installed into the isolated profile: ${installedDir}`)
        check(!symlink, `the installed target ${installedDir} must be a real directory, not a symlink`)
        check(entryInfo?.isDirectory() === true, `the installed target ${installedDir} must be a directory`)
        if (manifest !== null) {
          const spec = String(manifest.dependencies?.[targetName] ?? '')
          const expectedSpec = `file:${candidatePath.split('\\').join('/')}`
          check(spec.startsWith('file:'), `the profile depends on ${JSON.stringify(spec)} — a tarball install records \`file:\``)
          check(spec.split('\\').join('/') === expectedSpec,
            `the recorded spec ${JSON.stringify(spec)} is the same normalized tarball that was hashed and installed (${expectedSpec})`)
          check(manifest.dsh?.profile?.bundles?.includes(targetName) === true,
            `the profile composes the plugin (bundles: ${JSON.stringify(manifest.dsh?.profile?.bundles ?? [])})`)
        }
        if (realPath !== null) {
          const profileReal = realpathSync(profileDir)
          const repoReal = realpathSync(REPO)
          check(isInside(realPath, profileReal), `the installed target ${realPath} lives inside the isolated profile (${profileReal})`)
          check(!isInside(realPath, repoReal) && realPath !== repoReal, `the installed target ${realPath} must not resolve into the checkout (${repoReal})`)
        }

        let installedPackageJsonSha256 = null
        if (present && entryInfo?.isDirectory() === true && !symlink) {
          const installedManifestPath = join(installedDir, 'package.json')
          const installedManifest = safeJsonRead(installedManifestPath, problems, 'installed package manifest')
          if (installedManifest !== null && report !== null) {
            problems.push(...verifyInstalledManifest(installedManifest, report.packed, committed))
          }
          try { installedPackageJsonSha256 = sha256File(installedManifestPath) } catch { /* reported by file gate */ }
          const fileCheck = verifyInstalledFiles(installedDir, tarEntries(candidatePath))
          problems.push(...fileCheck.problems)
          let licenseSha256 = null
          try { licenseSha256 = sha256File(join(installedDir, 'LICENSE')) } catch { /* reported by file gate */ }
          check(licenseSha256 === LICENSE_SHA256, `installed LICENSE sha256 ${licenseSha256} equals ${LICENSE_SHA256}`)
          installedSummary = {
            present,
            symlink,
            realPath,
            dir: installedDir,
            spec: manifest?.dependencies?.[targetName] ?? null,
            packageName: installedManifest?.name ?? null,
            packageVersion: installedManifest?.version ?? null,
            packageJsonSha256: installedPackageJsonSha256,
            expectedFileCount: fileCheck.expectedFileCount,
            installedFileCount: fileCheck.installedFileCount,
            verifiedFiles: fileCheck.verifiedFiles,
            missingFiles: fileCheck.missingFiles,
            mismatchedFiles: fileCheck.mismatchedFiles,
            extraFiles: fileCheck.extraFiles,
            licenseSha256,
            peerDependencies: installedManifest?.peerDependencies ?? null,
            dshCompatibility: installedManifest?.dsh?.compatibility ?? null,
            dumpConfig: { exitCode: null, hasPluginComment: false, hasPluginName: false, hasPluginId: false },
          }
        }

        const dump = runHost(['--profile', 'tui', '--dump-config'])
        const dumpText = `${dump.stdout ?? ''}${dump.stderr ?? ''}`
        check(dump.status === 0, `the installed profile composes (--dump-config exited ${dump.status})`)
        const hasPluginComment = dumpText.includes(`# == ${targetName}`)
        const hasPluginName = /name:\s*(?:'|")?dsh-ssh-tui(?:'|")?\s*$/mu.test(dumpText)
        const hasPluginId = /-\s+id:\s*ssh-tui\s*$/mu.test(dumpText)
        check(hasPluginComment && hasPluginName && hasPluginId,
          `--dump-config must compose the installed plugin (comment=${hasPluginComment}, name=${hasPluginName}, id=${hasPluginId})`)
        installedSummary.dumpConfig = { exitCode: dump.status, hasPluginComment, hasPluginName, hasPluginId }

        copies = [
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
        if (hostVersion === '0.4.0-rc.1' || hostVersion === '0.4.0-rc.2') {
          check(hostCordis === '4.3.0', `${hostVersion} must resolve Cordis 4.3.0, got ${hostCordis}`)
          check(
            String(committed.peerDependencies['@deepseek-ai/cordis']).split('||').map(part => part.trim()).includes('4.3.0'),
            'the committed peer must admit Cordis 4.3.0',
          )
        }
      }
    }

    const summary = {
      hostVersion,
      hostCordis,
      hostCliPath,
      hostPackageJsonPath,
      hostCordisPath: hostCordisJsonPath,
      tgz: candidatePath,
      tgzSource: source,
      tgzSha256,
      expectedTgzSha256: expectedFlag ? (expectedArg ?? null) : null,
      committedName: committed?.name ?? null,
      committedVersion: committed?.version ?? null,
      packedFiles: report?.files?.length ?? null,
      packedPeer: report?.packed?.peerDependencies?.['@deepseek-ai/cordis'] ?? null,
      packedLicenseSha256: report?.licenseSha256 ?? null,
      installExitCode: install?.status ?? null,
      installLog: installText,
      installed: installedSummary,
      cordisCopies: copies,
      problems,
    }
    if (json) console.log(JSON.stringify(summary, null, 2))
    else {
      console.log(`host ${hostVersion} resolved Cordis ${hostCordis} at ${hostCordisJsonPath}`)
      console.log(`host CLI ${hostCliPath} (package ${hostPackageJsonPath})`)
      console.log(`tgz ${source} sha256 ${tgzSha256} ${candidatePath}`)
      console.log(`installed ${installedSummary.packageName}@${installedSummary.packageVersion} at ${installedSummary.realPath}`)
      console.log(`installed files verified ${installedSummary.verifiedFiles}/${installedSummary.expectedFileCount} (installed ${installedSummary.installedFileCount}, extra ${installedSummary.extraFiles.length})`)
      console.log(`installed LICENSE sha256 ${installedSummary.licenseSha256}`)
      console.log(`dump-config ${JSON.stringify(installedSummary.dumpConfig)}`)
      console.log(`packed peer ${summary.packedPeer}`)
      console.log(`packed LICENSE sha256 ${summary.packedLicenseSha256}`)
      console.log(`Cordis copies ${copies.length}: ${copies.map(copy => `${copy.version} ${copy.path}`).join('; ')}`)
      console.log('--- strict install log ---')
      process.stdout.write(installText.endsWith('\n') || installText === '' ? installText : `${installText}\n`)
      console.log('--- end strict install log ---')
    }
    if (problems.length > 0) {
      console.error('FAIL')
      for (const problem of problems) console.error(`  - ${problem}`)
      return 1
    }
    if (!json) console.log('OK: the unmodified candidate installs into a clean Host without a second Cordis copy')
    return 0
  } finally {
    cleanup()
  }
}

if (process.argv[1] !== undefined && pathToFileURL(process.argv[1]).href === import.meta.url) {
  process.exit(await main(process.argv.slice(2)))
}
