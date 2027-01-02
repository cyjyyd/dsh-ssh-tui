import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * The workflow file is code that only GitHub parses.
 *
 * A bad edit there does not fail a step — it produces a run named after the
 * *file path* with zero jobs, which reads as an infrastructure hiccup rather
 * than "your YAML is wrong". That happened here: inserting a step before an
 * existing step's `run:` line left that step with two `run:` keys. PyYAML
 * accepts the duplicate and keeps the last one, so a local parse looked fine.
 * This test parses the way GitHub does not forgive: duplicates are fatal.
 */
const WORKFLOW = join(dirname(fileURLToPath(import.meta.url)), '..', '.github', 'workflows', 'ci.yml')

/**
 * The file as GitHub sees it, whatever this checkout's line endings are.
 *
 * A Windows checkout is CRLF (`core.autocrlf`), and every check below is
 * line-based, so an un-normalized read finds no jobs at all — which is exactly
 * how this test failed on the Windows leg the first time it ran there.
 */
function readWorkflow() {
  return readFileSync(WORKFLOW, 'utf8').replaceAll('\r\n', '\n')
}

/** Parse YAML, refusing duplicate mapping keys (which GitHub rejects outright). */
function parseStrict(text) {
  // A hand-rolled reader for the subset this file uses would hide the very
  // indentation mistakes being checked for, so this uses the same parser the
  // rest of the toolchain does and adds the duplicate check on top.
  return import('yaml').then(mod => mod.parse(text, {
    uniqueKeys: true,
    prettyErrors: true,
  })).catch(error => {
    // `yaml` is not a dependency; fall back to a structural check that needs none.
    if (error?.code !== 'ERR_MODULE_NOT_FOUND') throw error
    return undefined
  })
}

/** The job names the workflow defines (everything under its `jobs:` key). */
function jobNames(text) {
  const lines = text.split('\n')
  const jobsAt = lines.findIndex(line => line === 'jobs:')
  if (jobsAt === -1) return []
  const names = []
  for (let index = jobsAt + 1; index < lines.length; index += 1) {
    const match = /^ {2}([a-z][a-z0-9-]*):$/u.exec(lines[index])
    if (match !== null) names.push(match[1])
  }
  return names
}

/** Steps of one job, from the indentation, without needing a YAML parser. */
function jobStepBlocks(text, job) {
  const lines = text.split('\n')
  const start = lines.findIndex(line => line === `  ${job}:`)
  if (start === -1) return []
  const blocks = []
  let current
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index]
    if (/^ {2}\S/u.test(line)) break
    if (/^ {6}- /u.test(line)) {
      if (current !== undefined) blocks.push(current)
      current = [line]
      continue
    }
    if (current !== undefined) current.push(line)
  }
  if (current !== undefined) blocks.push(current)
  return blocks.map(block => block.join('\n'))
}

test('every workflow step has exactly one run/uses, so GitHub can parse it', () => {
  const text = readWorkflow()
  const jobs = jobNames(text)
  assert.ok(jobs.length > 0, 'the workflow must define jobs')
  for (const job of jobs) {
    const blocks = jobStepBlocks(text, job)
    assert.ok(blocks.length > 0, `job ${job} must have steps`)
    for (const block of blocks) {
      // `- uses: …` puts the key on the bullet line; continuation keys are indented.
      const runs = (block.match(/^\s*(?:- )?run:/gmu) ?? []).length
      const uses = (block.match(/^\s*(?:- )?uses:/gmu) ?? []).length
      const name = /^\s+- name:\s*(.+)$/mu.exec(block)?.[1] ?? block.split('\n')[0].trim()
      assert.ok(
        runs + uses === 1,
        `step ${JSON.stringify(name)} in job ${job} must have exactly one run/uses, `
        + `got run=${runs} uses=${uses} — a second one means a step lost its body:\n${block}`,
      )
    }
  }
})

test('the Windows leg drives the real TUI, not just the unit suite', () => {
  // The three Windows bugs this repo shipped were all in code no Windows run
  // ever executed. Losing this step would quietly restore that gap.
  const text = readWorkflow()
  const windows = jobStepBlocks(text, 'test-windows').join('\n')
  assert.match(windows, /probe-home\.mjs --probe/u, 'the boot probe must run on Windows')
  assert.match(windows, /tui-drop-probe\.mjs/u, 'and the drop/reattach probe')
  // "The Host outlives a closed window" was hand-verified on one desktop before
  // this step existed; a ConPTY teardown mid-turn is the only place a Windows
  // run can still falsify it.
  assert.match(
    windows,
    /tui-mock-probe\.mjs --busy/u,
    'and the busy-drop probe, which is where the Host surviving a closed window is asserted',
  )
})

test('the drop probe witnesses durable history and busy reattach asserts the same Host pid', () => {
  const scripts = join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts')
  const drop = readFileSync(join(scripts, 'tui-drop-probe.mjs'), 'utf8').replaceAll('\r\n', '\n')
  // `/status` is a display-only report Screen since B2.1: its session id can
  // never stand in for durable history. The probe must complete a real
  // loopback mock turn carrying a unique witness, prove the decoded session
  // artifact holds it before the drop, re-read it after idle exit, and then
  // assert the resumed viewport and composer.
  assert.match(drop, /startMockLlmServer/u, 'the drop probe must drive a real mock-model turn')
  assert.match(drop, /WITNESS-/u, 'the turn must carry a unique witness marker')
  assert.match(drop, /waitForHistory/u, 'the witness must be confirmed in the session history on disk')
  assert.match(drop, /zstdDecompressSync/u, 'the durable artifact must be decoded, not merely printed')
  assert.match(drop, /historyStillHasWitnessAfterDrop/u, 'idle Host exit must not lose the witnessed turn')
  assert.match(drop, /bWitnessInViewport/u, 'window B must render the witnessed row in its viewport')
  assert.match(drop, /bSameSessionIdInStatus/u, 'window B must report the same session id')
  assert.match(drop, /bComposerTypedVisible/u, 'the resumed composer must remain operable')
  assert.match(drop, /raw stream \$\{window\.label\}/u, 'raw streams must stay in the evidence output')

  const busy = readFileSync(join(scripts, 'tui-mock-probe.mjs'), 'utf8').replaceAll('\r\n', '\n')
  assert.match(busy, /reattachedPid === lockPid/u, 'busy reattach must assert the same surviving Host pid')
})

test('the host matrices cover all seven declared Hosts on both Linux and Windows', () => {
  // The metadata in package.json is only meaningful if every declared line gets
  // a real install. This 0.9.4-rc.2 candidate retains 0.3.0-rc.1..rc.5 and
  // 0.4.0-rc.1/rc.2 and retires 0.2.2-rc.1..rc.5: five 0.3.0 Linux legs and
  // five Windows ConPTY legs, plus the retained characterization job and the
  // two-OS exact 0.4.0-rc.1 and 0.4.0-rc.2 targets = 5 + 5 + 1 + 2 + 2 = 15
  // legs. The Windows matrix covers the whole declared 0.3.0 window rather than
  // a narrower subset — the delegate carries teardown and frame facts there.
  const text = readWorkflow()
  const matrices = [...text.matchAll(/^ {8}dsh: \[([^\]]*)\]$/gmu)].map(match =>
    match[1].split(',').map(entry => entry.trim().replaceAll('"', '')).filter(Boolean))
  assert.equal(matrices.length, 2, 'the workflow must keep exactly the Linux and Windows matrices')
  assert.deepEqual(matrices[0], [
    '0.3.0-rc.1', '0.3.0-rc.2', '0.3.0-rc.3', '0.3.0-rc.4', '0.3.0-rc.5',
  ], 'five Linux legs, one per retained 0.3.0 Host, newest last')
  assert.deepEqual(matrices[1], [
    '0.3.0-rc.1', '0.3.0-rc.2', '0.3.0-rc.3', '0.3.0-rc.4', '0.3.0-rc.5',
  ], 'five Windows ConPTY legs, one per retained 0.3.0 Host')
  assert.equal(
    matrices[0].length + matrices[1].length + 1 + 2 + 2,
    15,
    '5 Linux + 5 Windows + rc5-characterization + rc1-target/rc2-target Linux/Windows = 15 equivalent gates',
  )
})

test('npm download caches are keyed per OS, Node, Host and manifest, never node_modules', () => {
  const text = readWorkflow()
  assert.equal(
    (text.match(/NPM_CONFIG_CACHE: \$\{\{ github\.workspace \}\}\/\.npm-cache-tmp/gu) ?? []).length,
    5,
    'the Linux, characterization, Windows, RC1 target and RC2 target jobs must all point npm at the workspace cache dir',
  )
  for (const job of ['test', 'test-windows', 'rc5-characterization', 'rc1-target', 'rc2-target']) {
    const blocks = jobStepBlocks(text, job)
    const cache = blocks.find(block => block.includes('uses: actions/cache@v4'))
    assert.ok(cache !== undefined, `${job} must restore an npm download cache`)
    assert.match(cache, /path: \.npm-cache-tmp\/_cacache/u)
    assert.equal(/node_modules/u.test(cache), false, `${job}: node_modules must never be cached`)
    assert.match(cache, /runner\.os/u, `${job}: cache key must include the OS`)
    assert.match(cache, /steps\.node\.outputs\.node-version/u, `${job}: cache key must include the Node version`)
    assert.match(cache, /hashFiles\('package\.json', 'package-lock\.json'\)/u, `${job}: key must include the Host manifest/lockfile hash`)
    if (job === 'rc1-target') {
      assert.match(cache, /dsh-0\.4\.0-rc\.1/u, `${job}: cache key must name the exact RC1 line`)
      assert.match(cache, /EXPECTED_CANDIDATE_SHA256/u, `${job}: cache key must include the candidate hash`)
    } else if (job === 'rc2-target') {
      assert.match(cache, /dsh-0\.4\.0-rc\.2/u, `${job}: cache key must name the exact RC2 line`)
      assert.match(cache, /EXPECTED_CANDIDATE_SHA256/u, `${job}: cache key must include the candidate hash`)
    } else if (job !== 'rc5-characterization') {
      assert.match(cache, /matrix\.dsh/u, `${job}: cache key must include the Host line`)
    } else {
      assert.match(cache, /0\.3\.0-rc\.5\+0\.3\.0-rc\.4/u, 'characterization cache names both retained exact probe trees')
    }
    assert.doesNotMatch(cache, /restore-keys/u, `${job}: no cross-family restore fallback`)
    const setup = blocks.find(block => block.includes('actions/setup-node@v4'))
    assert.match(setup ?? '', /id: node/u, `${job}: setup-node must expose the resolved Node version to the key`)
  }
})

test('packed gates reuse the current SHA build, and independent probes run in isolated lanes', () => {
  const text = readWorkflow()
  for (const job of ['test', 'test-windows']) {
    const blocks = jobStepBlocks(text, job)
    for (const script of ['artifact-smoke.mjs', 'packed-unmodified-host.mjs']) {
      const block = blocks.find(candidate => candidate.includes(script))
      assert.ok(block !== undefined, `${job} must keep ${script}`)
      assert.match(block, /DSH_REUSE_JOB_BUILD: "1"/u, `${job}: ${script} must reuse the exact-SHA build after install`)
      if (script === 'packed-unmodified-host.mjs') {
        assert.match(
          block,
          /--expected-sha256 cb82dedbd07627dcd6456a52e828f80febdeaa2e5c3100ccaf94707087b0a483/u,
          `${job}: the unmodified-pack gate must pin the exact candidate SHA fail closed`,
        )
      }
    }
    const lanes = blocks.find(block => block.includes('Isolated PTY probes'))
    assert.ok(lanes !== undefined, `${job} must run the independent probes in the isolated lane step`)
    assert.match(lanes, /shell: bash/u)
    assert.match(lanes, /LOG_DIR="\.ci-diagnostics\/parallel-probes"/u)
    assert.match(lanes, /lane_b & pid_b=\$!/u)
    assert.match(lanes, /lane_c & pid_c=\$!/u)
    assert.match(lanes, /wait "\$pid_b"/u)
    assert.match(lanes, /wait "\$pid_c"/u)
    assert.match(lanes, /cat "\$log"/u, 'lane logs must be replayed into the step log')
  }
  // Windows timing-sensitive serial groups stay serial and untouched.
  const windows = jobStepBlocks(text, 'test-windows')
  const identity = windows.find(block => block.includes('Identity-probe group (Windows 0.3.0-rc.4, serial)'))
  const slowWrite = windows.find(block => block.includes('Slow-write group (Windows, serial)'))
  const otherLines = windows.find(block => block.includes('Unit suite (Windows other lines, parallel batch without slow-write file)'))
  const rc4Batch = windows.find(block => block.includes('Unit suite (Windows 0.3.0-rc.4, parallel batch without identity-probe group)'))
  assert.ok(identity !== undefined && identity.includes('--test-concurrency=1'))
  assert.ok(slowWrite !== undefined && slowWrite.includes('--test-concurrency=1'))
  assert.ok(identity.includes("matrix.dsh == '0.3.0-rc.4'"))
  assert.equal(slowWrite.includes('matrix.dsh'), false)
  assert.match(identity, /session-recovery\.test\.mjs tests\/session-lock\.test\.mjs/u)
  assert.match(slowWrite, /diagnostics-spool-bounds\.test\.mjs/u)
  assert.ok(otherLines !== undefined && otherLines.includes("diagnostics-spool-bounds.test.mjs"))
  assert.ok(rc4Batch !== undefined && rc4Batch.includes("diagnostics-spool-bounds.test.mjs"))
  // tui-mock-probe owns a fixed pid file, so every invocation stays sequential.
  const linuxLanes = jobStepBlocks(text, 'test').find(block => block.includes('Isolated PTY probes'))
  const linuxBusy = linuxLanes?.indexOf('run_probe busy-drop') ?? -1
  const linuxPickerEnter = linuxLanes?.indexOf('run_probe picker-enter') ?? -1
  const linuxCopy = linuxLanes?.indexOf('run_probe reply-copy') ?? -1
  assert.ok(linuxBusy >= 0 && linuxCopy > linuxBusy, 'Linux tui-mock probes run sequentially in lane B')
  assert.ok(linuxPickerEnter > linuxBusy && linuxCopy > linuxPickerEnter,
    'Linux runs the picker-enter real Enter probe sequentially in lane B before reply-copy')
  // Each Windows probe is still present exactly once after moving into a lane.
  const windowsText = windows.join('\n')
  for (const script of [
    'tui-probe', 'tui-term-probe', 'tui-setup-probe', 'tui-drop-probe',
    'tui-paste-probe', 'tui-stdio-probe', 'tui-unmeasured-probe',
  ]) {
    const needle = `script ${script}.mjs`
    const count = script === 'tui-probe'
      ? (windowsText.match(/node scripts\/probe-home\.mjs --probe$/gmu) ?? []).length
      : (windowsText.split(needle).length - 1)
    assert.ok(count >= 1, `Windows must still run ${script}`)
  }
  assert.equal((windowsText.match(/tui-mock-probe\.mjs --busy/gu) ?? []).length, 1)
  assert.equal((windowsText.match(/tui-mock-probe\.mjs --picker-enter/gu) ?? []).length, 1,
    'Windows ConPTY must run the independent real Picker Enter scenario once')
  assert.equal((windowsText.match(/artifact-smoke\.mjs/gu) ?? []).length, 1)
  assert.equal((windowsText.match(/packed-unmodified-host\.mjs/gu) ?? []).length, 1)
})

test('the rc.5 characterization has its own isolated, synthetic-only job', () => {
  // rc.5 is the default development line since 0.9.1-rc.3 (declared compatible and
  // installed by the default leg); this dedicated job keeps its independent
  // characterization evidence: the dedicated job installs the exact
  // single-family trees outside the repository graph, and the tests replace
  // `fetch` with a tripwire for the default endpoint. Losing the job would let
  // the two suites skip on every leg and call the result green.
  const text = readWorkflow()
  const jobs = jobNames(text)
  for (const job of ['test', 'test-windows', 'rc5-characterization']) {
    assert.ok(jobs.includes(job), `the workflow must keep the ${job} job`)
  }
  const rc5 = jobStepBlocks(text, 'rc5-characterization').join('\n')
  assert.match(rc5, /0\.3\.0-rc\.5/u, 'the exact retained 0.3.0 rc.5 family is installed')
  assert.match(rc5, /0\.3\.0-rc\.4/u, '0.3.0-rc.4 is installed as the differential baseline')
  assert.match(rc5, /DSH_030_RC5_ROOT/u)
  assert.match(rc5, /DSH_030_RC4_ROOT/u)
  assert.match(rc5, /rc5-030-compat-characterization\.test\.mjs/u)
  assert.match(rc5, /rc5-030-rc4-differential\.test\.mjs/u)
  assert.doesNotMatch(rc5, /0\.2\.2-rc/u, 'retired 0.2.2 Hosts must not be positively installed by CI')
  assert.doesNotMatch(rc5, /rc5-compat-characterization\.test\.mjs/u, 'retired 0.2.2 characterization must not run as a positive gate')
  assert.doesNotMatch(rc5, /rc5-rc4-differential\.test\.mjs/u, 'retired 0.2.2 differential must not run as a positive gate')
  assert.doesNotMatch(rc5, /allow-version|legacy-peer-deps/u, 'strict peers stay on')
  // The packed-artifact smoke is the one step that runs the default
  // `dsh plugin add`; the default line (now rc.5) and the newest lines (0.3.0-rc.4,
  // with rc.1 / rc.2 / rc.3 retained) must be exercised there without a version exemption.
  const smoke = jobStepBlocks(text, 'test').find(block => block.includes('artifact-smoke.mjs'))
  assert.ok(smoke !== undefined, 'the Linux job must keep the packed-artifact smoke')
  assert.match(smoke, /matrix\.dsh == '0\.3\.0-rc\.5'/u)
  assert.match(smoke, /matrix\.dsh == '0\.3\.0-rc\.1'/u)
  assert.match(smoke, /matrix\.dsh == '0\.3\.0-rc\.2'/u)
  assert.match(smoke, /matrix\.dsh == '0\.3\.0-rc\.3'/u)
  assert.match(smoke, /matrix\.dsh == '0\.3\.0-rc\.4'/u)
  assert.match(smoke, /matrix\.dsh == '0\.3\.0-rc\.5'/u)
  assert.doesNotMatch(smoke, /allow-version/u)
  const unmodified = jobStepBlocks(text, 'test')
    .find(block => block.includes('packed-unmodified-host.mjs'))
  assert.ok(unmodified !== undefined, 'the Linux job must keep the unmodified-pack gate')
  assert.match(unmodified, /matrix\.dsh == '0\.3\.0-rc\.4'/u)
  assert.match(unmodified, /matrix\.dsh == '0\.3\.0-rc\.5'/u)
  assert.match(unmodified, /matrix\.dsh == '0\.3\.0-rc\.1'/u)
  assert.match(unmodified, /matrix\.dsh == '0\.3\.0-rc\.2'/u)
})

test('only the non-default legs rewrite the manifest, and the default one is declared', async () => {
  // `package.json` commits one host line, and exactly the legs that are *not*
  // that line rewrite it before installing. Losing the guard (or leaving the
  // committed manifest on a line no leg installs unchanged) would make a green
  // run mean nothing: the suite would be verifying a tree nobody ships.
  const text = readWorkflow()
  const lines = /dsh: \[([^\]]*)\]/u.exec(text)?.[1]
    ?.split(',').map(entry => entry.trim().replaceAll('"', '')).filter(entry => entry !== '')
  assert.ok(lines !== undefined && lines.length >= 2, 'the matrix must keep more than one leg')
  const pinStep = jobStepBlocks(text, 'test')
    .find(block => /^\s*(?:- )?run:/mu.test(block) && block.includes('ci-pin-line.mjs'))
  assert.ok(pinStep !== undefined, 'the workflow must rewrite the manifest through the script')
  const guard = /if: matrix\.dsh != '([^']+)'/u.exec(pinStep)?.[1]
  assert.ok(guard !== undefined, 'the pin step must exclude exactly the default line')
  assert.equal(lines.filter(line => line === guard).length, 1, 'exactly one leg installs the manifest unchanged')
  const { DEFAULT_LINE } = await import('../scripts/ci-pin-line.mjs')
  assert.equal(guard, DEFAULT_LINE, 'the leg the guard exempts is the line package.json commits')
  assert.ok(lines.includes(DEFAULT_LINE), 'and it has a leg of its own')
})

test('the rc1-target job covers Linux and Windows with the exact SHA-bound candidate and strict RC1 Host', () => {
  const text = readWorkflow()
  assert.ok(jobNames(text).includes('rc1-target'), 'the workflow must keep the targeted RC1 job')
  const start = text.indexOf('\n  rc1-target:\n')
  assert.ok(start !== -1, 'the rc1-target job body must exist')
  const remainder = text.slice(start + 1)
  const end = remainder.search(/\n  [a-z][a-z0-9-]*:/u)
  const header = end === -1 ? remainder : remainder.slice(0, end)
  const blocks = jobStepBlocks(text, 'rc1-target')
  const job = blocks.join('\n')
  assert.match(header, /os: \[ubuntu-latest, windows-latest\]/u, 'the RC1 target must use the existing runners')
  assert.match(header, /EXPECTED_CANDIDATE_SHA256: cb82dedbd07627dcd6456a52e828f80febdeaa2e5c3100ccaf94707087b0a483/u,
    'the exact candidate tarball hash must be pinned')
  assert.match(header, /matrix\.os/u, 'the target job must actually run both OS legs')
  assert.doesNotMatch(job, /--force|--legacy-peer-deps/u, 'the target must never bypass strict peers')
  const pack = job.indexOf('npm pack --json --pack-destination .rc1-candidate')
  const pin = job.indexOf('ci-pin-line.mjs 0.4.0-rc.1')
  assert.ok(pack >= 0 && pin > pack,
    'the exact candidate must be packed before the matrix overlay rewrites the manifest')
  assert.match(job, /rm -rf node_modules/u, 'the pinned tree must install from scratch')
  assert.match(job, /packed-unmodified-host\.mjs --tgz "\$CANDIDATE_TGZ" --expected-sha256 "\$EXPECTED_CANDIDATE_SHA256"/u)
  assert.match(job, /probe-home\.mjs --probe --tarball "\$CANDIDATE_TGZ"/u)
  assert.match(job, /probe-home\.mjs --probe --script tui-drop-probe\.mjs --tarball "\$CANDIDATE_TGZ"/u)
})

test('the rc2-target job covers Linux and Windows with the exact SHA-bound candidate and strict RC2 Host', () => {
  const text = readWorkflow()
  assert.ok(jobNames(text).includes('rc2-target'), 'the workflow must add the targeted RC2 job')
  const start = text.indexOf('\n  rc2-target:\n')
  assert.ok(start !== -1, 'the rc2-target job body must exist')
  const remainder = text.slice(start + 1)
  const end = remainder.search(/\n  [a-z][a-z0-9-]*:/u)
  const header = end === -1 ? remainder : remainder.slice(0, end)
  const blocks = jobStepBlocks(text, 'rc2-target')
  const job = blocks.join('\n')
  assert.match(header, /os: \[ubuntu-latest, windows-latest\]/u, 'the RC2 target must use the existing runners')
  assert.match(header, /EXPECTED_CANDIDATE_SHA256: cb82dedbd07627dcd6456a52e828f80febdeaa2e5c3100ccaf94707087b0a483/u,
    'the exact candidate tarball hash must be pinned')
  assert.match(header, /matrix\.os/u, 'the target job must actually run both OS legs')
  assert.doesNotMatch(job, /--force|--legacy-peer-deps/u, 'the target must never bypass strict peers')
  const pack = job.indexOf('npm pack --json --pack-destination .rc2-candidate')
  const pin = job.indexOf('ci-pin-line.mjs 0.4.0-rc.2')
  assert.ok(pack >= 0 && pin > pack,
    'the exact candidate must be packed before the matrix overlay rewrites the manifest')
  assert.match(job, /rm -rf node_modules/u, 'the pinned tree must install from scratch')
  assert.match(job, /packed-unmodified-host\.mjs --tgz "\$CANDIDATE_TGZ" --expected-sha256 "\$EXPECTED_CANDIDATE_SHA256"/u)
  assert.match(job, /probe-home\.mjs --probe --tarball "\$CANDIDATE_TGZ"/u)
  assert.match(job, /probe-home\.mjs --probe --script tui-drop-probe\.mjs --tarball "\$CANDIDATE_TGZ"/u)
})

test('workflow keeps historical published and prior-candidate hashes as explicit records, never as the active pin', () => {
  const text = readWorkflow()
  assert.match(text, /0\.9\.4-rc\.1 published: fbeffef04e9c6de3500abc6a6141f7de92c6e6d4c29f3ae6d2c1da1607cdfda5/u)
  assert.match(text, /0\.9\.4-rc\.2 pre-license compatible candidate: 8cd08d4cd313075bbcb2b58215298d699a64232bceb12b712f64b7b15afb5a5a/u)
  assert.match(text, /0\.9\.4-rc\.2 published: 34e2b2aedcf91d69d77fd243bc53872a30c07c623e72aade0f060abe961a8734/u)
  assert.doesNotMatch(text, /--expected-sha256 8cd08d4cd313075bbcb2b58215298d699a64232bceb12b712f64b7b15afb5a5a/u)
  assert.doesNotMatch(text, /EXPECTED_CANDIDATE_SHA256: 8cd08d4cd313075bbcb2b58215298d699a64232bceb12b712f64b7b15afb5a5a/u)
  assert.doesNotMatch(text, /EXPECTED_CANDIDATE_SHA256: fbeffef04e9c6de3500abc6a6141f7de92c6e6d4c29f3ae6d2c1da1607cdfda5/u)
  assert.doesNotMatch(text, /EXPECTED_CANDIDATE_SHA256: 34e2b2aedcf91d69d77fd243bc53872a30c07c623e72aade0f060abe961a8734/u)
  assert.match(text, /node --import \.\/tests\/helpers\/test-isolation\.mjs --test/u)
  assert.doesNotMatch(text, /run: node --test/u)
})

test('a CRLF checkout parses the same as an LF one', () => {
  // Pinned because this is how the test itself broke on Windows: the checks are
  // line-based, and `readWorkflow` is what keeps a CRLF checkout from finding
  // zero jobs. Build the CRLF form from the normalized text — converting a file
  // that is *already* CRLF doubles the carriage returns instead.
  const lf = readWorkflow()
  const crlf = lf.replaceAll('\n', '\r\n')
  assert.equal(jobNames(crlf).length, 0, 'an un-normalized CRLF read finds no jobs, which is the bug')
  assert.deepEqual(jobNames(crlf.replaceAll('\r\n', '\n')), jobNames(lf))
  assert.ok(jobStepBlocks(crlf.replaceAll('\r\n', '\n'), 'test-windows').length > 0)
})

test('the workflow is valid YAML when a parser is available', async () => {
  const text = readWorkflow()
  const parsed = await parseStrict(text)
  if (parsed === undefined) return // no yaml dependency in this checkout
  assert.ok(parsed.jobs !== undefined, 'the workflow must keep its jobs')
})
