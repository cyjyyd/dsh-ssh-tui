import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  analyzePatch,
  duplicatePatchRows,
  FORMS_PATCH_BLOCK,
  planDuplicateRepair,
  planRosterRepair,
  ROSTER_PATCH_BLOCK,
  ROSTER_ROWS,
  rosterPatchPath,
  writePatchWithBackup,
} from '../lib/preset-rows.js'
const root = join(import.meta.dirname, '..')

import {
  collectDoctor,
  copyTrapHint,
  doctorChecks,
  findScopeCopies,
  formatDoctorReport,
  rowsToRepair,
} from '../lib/doctor.js'

const WEB_ROW = "- insert:\n    - id: webserver\n      name: '@deepseek-ai/dsh-host-webserver'\n"

/** One synthetic snapshot; individual tests override what they are about. */
function facts(overrides = {}) {
  const patchText = overrides.patchText ?? WEB_ROW
  return {
    pluginVersion: '0.6.4', // synthetic facts: the value is not the point here
    hostVersion: '0.1.5-rc.1',
    nodeVersion: 'v24.0.0',
    profile: 'tui',
    dshHome: '/home/.dsh',
    patchPath: '/home/.dsh/profiles/tui/cordis.patch.yml',
    services: { roster: true, codeRuntime: true },
    patch: { readable: true, text: patchText, analysis: analyzePatch(patchText) },
    bundleRows: [],
    compatibility: {
      range: '>=0.1.3-alpha.2 <0.1.6 || >=0.1.5-alpha.1 <0.1.6 || >=0.1.7-rc.1 <0.1.8',
      releases: { '0.1.5-rc.1': 'compatible' },
    },
    scopeCopies: ['/usr/lib/node_modules/@deepseek-ai/dsh-scope'],
    ...overrides,
  }
}

const checkOf = (checks, id) => checks.find(check => check.id === id)

test('a 0.1.7 host is judged on its own rows, not the deleted roster', () => {
  // 0.1.7 has no `agentPresets` service to probe and no code-runtime row to
  // mount: the base composes the agent process-wide, and a terminal profile adds
  // the two agent-plane tools plus the persona text the standard preset owned.
  const bare = facts({
    generation: 'forms',
    services: { roster: false, codeRuntime: false },
    patchText: WEB_ROW,
  })
  const checks = doctorChecks(bare)
  assert.equal(checkOf(checks, 'roster'), undefined, 'the deleted roster is not reported')
  assert.equal(checkOf(checks, 'code-runtime'), undefined)
  assert.equal(checkOf(checks, 'subagent-settings'), undefined)
  const agentPlane = checkOf(checks, 'agent-plane')
  assert.equal(agentPlane.status, 'warn')
  assert.equal(agentPlane.fixable, true)
  assert.deepEqual(agentPlane.details, ['tool-ask-user', 'present'].map(id => `缺少行：${id}`))

  const mounted = facts({ generation: 'forms', services: { roster: false, codeRuntime: false }, patchText: FORMS_PATCH_BLOCK })
  assert.equal(checkOf(doctorChecks(mounted), 'agent-plane').status, 'ok')
  assert.deepEqual(rowsToRepair(mounted), [])
  assert.deepEqual(rowsToRepair(bare).map(row => row.id), ['tool-ask-user', 'present'])
  // Repairs on that line never write rows 0.1.7 cannot resolve, and never mount
  // the persona plugin the layer rejects.
  const repaired = planRosterRepair(WEB_ROW, rowsToRepair(bare), 'forms')
  assert.ok(repaired !== undefined)
  assert.equal(repaired.text.includes('dsh-agent-presets'), false)
  assert.equal(repaired.text.includes('code-runtime-worker-thread'), false)
  assert.equal(repaired.text.includes("name: '@deepseek-ai/dsh-persona'"), false)
  assert.equal(/^- id: system-prompt/mu.test(repaired.text), false, 'and never a persona override either')
})

test('a 0.1.7 profile whose declared tools did not register is not called ready', () => {
  // The row text is not the runtime. A declared `present` row that failed to
  // activate (or a load error the composition skipped) must fail the check and
  // must not be "repaired" by mounting the same row a second time.
  const active = facts({
    generation: 'forms',
    services: { roster: false, codeRuntime: false, askUserTool: true, presentTool: false },
    patchText: FORMS_PATCH_BLOCK,
  })
  const checks = doctorChecks(active)
  const agentPlane = checkOf(checks, 'agent-plane')
  assert.equal(agentPlane.status, 'fail')
  assert.equal(agentPlane.fixable, undefined, 're-adding a declared row cannot fix a failed registration')
  assert.match(agentPlane.summary, /present/u)
  assert.deepEqual(agentPlane.details, ['已声明但未注册：present'])
  assert.deepEqual(rowsToRepair(active), [], 'the declared row is not mounted again')

  // The same facts with a missing row are repairable, and only that row is
  // planned. A tool the composition already registered is never mounted twice.
  const partial = facts({
    generation: 'forms',
    services: { roster: false, codeRuntime: false, askUserTool: true, presentTool: false },
    patchText: "- insert:\n    - id: tool-ask-user\n      name: '@deepseek-ai/dsh-tool-ask-user'\n",
  })
  assert.deepEqual(rowsToRepair(partial).map(row => row.id), ['present'])
  assert.equal(checkOf(doctorChecks(partial), 'agent-plane').status, 'warn')

  // A bundle may supply one tool while the patch spells neither. Only the
  // genuinely absent one is named and planned; the supplied row is not
  // reported as missing (and would otherwise be warned about forever).
  const suppliedOne = facts({
    generation: 'forms',
    services: { roster: false, codeRuntime: false, askUserTool: true, presentTool: false },
    patchText: WEB_ROW,
  })
  const suppliedOneCheck = checkOf(doctorChecks(suppliedOne), 'agent-plane')
  assert.equal(suppliedOneCheck.status, 'warn')
  assert.deepEqual(suppliedOneCheck.details, ['缺少行：present'])
  assert.deepEqual(rowsToRepair(suppliedOne).map(row => row.id), ['present'])

  // A bundle may supply both tools while the profile patch spells neither. The
  // check is green, and the fix planner must not add duplicate rows.
  const supplied = facts({
    generation: 'forms',
    services: { roster: false, codeRuntime: false, askUserTool: true, presentTool: true },
    patchText: WEB_ROW,
  })
  assert.equal(checkOf(doctorChecks(supplied), 'agent-plane').status, 'ok')
  assert.deepEqual(rowsToRepair(supplied), [])
})

test('a missing roster is named row by row', () => {
  // Bad case 1: the profile composes nothing (0.6.3's regression).
  const snapshot = facts({
    services: { roster: false, codeRuntime: false },
    patchText: '[]\n',
  })
  const checks = doctorChecks(snapshot)
  const roster = checkOf(checks, 'roster')
  assert.equal(roster.status, 'fail')
  assert.equal(roster.fixable, true)
  assert.deepEqual(roster.details, [`缺少行：${ROSTER_ROWS[0].id}`])
  const runtime = checkOf(checks, 'code-runtime')
  assert.equal(runtime.status, 'fail')
  assert.deepEqual(runtime.details, [`缺少行：${ROSTER_ROWS[1].id}`])
  assert.equal(checkOf(checks, 'subagent-settings').status, 'warn')
  assert.deepEqual(rowsToRepair(snapshot), [...ROSTER_ROWS])
})

test('a declared row whose service never registered is reported, not re-added', () => {
  const snapshot = facts({ services: { roster: false, codeRuntime: true }, patchText: ROSTER_PATCH_BLOCK })
  const roster = checkOf(doctorChecks(snapshot), 'roster')
  assert.equal(roster.status, 'fail')
  assert.equal(roster.fixable, false, 'writing the row again would only duplicate it')
  assert.match(roster.details[0], /dsh-scope|模块解析|module resolution/u)
  assert.deepEqual(rowsToRepair(snapshot), [])
})

test('a composed service keeps its row from being mounted again', () => {
  // The web bundle (or a user's own patch) may already mount the roster while
  // this profile patch declares nothing: writing our row then would double-mount
  // it, so the fix must plan no write even though the text lacks the row.
  const snapshot = facts({ services: { roster: true, codeRuntime: true }, patchText: WEB_ROW })
  const checks = doctorChecks(snapshot)
  assert.equal(checkOf(checks, 'roster').status, 'ok')
  assert.equal(checkOf(checks, 'code-runtime').status, 'ok')
  assert.equal(checkOf(checks, 'subagent-settings').status, 'warn')
  assert.deepEqual(rowsToRepair(snapshot).map(row => row.id), [ROSTER_ROWS[2].id])
})

test('a duplicate mount is pointed at its line', () => {
  // Bad case 2: the same block written twice (installer plus in-app repair).
  const doubled = `${ROSTER_PATCH_BLOCK}${ROSTER_PATCH_BLOCK}`
  const snapshot = facts({ patchText: doubled })
  const duplicates = checkOf(doctorChecks(snapshot), 'duplicates')
  assert.equal(duplicates.status, 'fail')
  assert.equal(duplicates.fixable, true)
  // Three rows are repeated; each detail names the row and the line it sits on.
  assert.equal(duplicates.details.length, 3)
  for (const detail of duplicates.details) assert.match(detail, /^第 \d+ 行：/u)
  const firstLine = Number(/(\d+)/u.exec(duplicates.details[0])[1])
  assert.ok(firstLine > ROSTER_PATCH_BLOCK.split('\n').length, `second copy starts later (${firstLine})`)
})

test('two dsh-scope copies are listed with both paths', () => {
  // Bad case 3: the nested-install copy trap.
  const copies = ['/usr/lib/node_modules/@deepseek-ai/dsh-scope', '/srv/app/node_modules/@deepseek-ai/dsh-scope']
  const check = checkOf(doctorChecks(facts({ scopeCopies: copies })), 'scope-copies')
  assert.equal(check.status, 'fail')
  assert.deepEqual(check.details, copies)
  assert.match(check.summary, /2/u)
})

test('a broken patch is reported with the parser error', () => {
  const snapshot = facts({ patchText: '- insert:\n    - id: [unclosed\n' })
  const checks = doctorChecks(snapshot)
  const patch = checkOf(checks, 'patch')
  assert.equal(patch.status, 'fail')
  assert.equal(patch.fixable, undefined, 'a YAML error is the user’s to fix')
  assert.equal(checkOf(checks, 'subagent-settings').status, 'warn')
  assert.deepEqual(rowsToRepair(snapshot), [])
})

test('an unreadable patch is a fixable failure', () => {
  const snapshot = facts({
    patch: { readable: false, text: '', analysis: { parseable: true, rows: [] } },
    services: { roster: false, codeRuntime: false },
  })
  const checks = doctorChecks(snapshot)
  assert.equal(checkOf(checks, 'patch').status, 'fail')
  assert.equal(checkOf(checks, 'patch').fixable, true)
  assert.deepEqual(rowsToRepair(snapshot), [...ROSTER_ROWS])
})

test('the host version is judged against the declared table', () => {
  const compatible = checkOf(doctorChecks(facts()), 'version')
  assert.equal(compatible.status, 'ok')

  const undeclared = checkOf(doctorChecks(facts({ hostVersion: '0.1.9' })), 'version')
  assert.equal(undeclared.status, 'warn')
  assert.match(undeclared.details[0], /0\.1\.5-rc\.1/u)

  const unknown = checkOf(doctorChecks(facts({
    compatibility: { releases: { '0.1.5-rc.1': 'unknown' } },
  })), 'version')
  assert.equal(unknown.status, 'warn')
})

test('routing mismatches are reported per problem', () => {
  const clean = checkOf(doctorChecks(facts({
    routing: { provider: 'deepseek', model: 'deepseek-v4-flash', routes: ['deepseek'], routeModels: ['deepseek-v4-flash'] },
  })), 'routing')
  assert.equal(clean.status, 'ok')

  const messy = checkOf(doctorChecks(facts({
    routing: {
      provider: 'ghost',
      model: 'deepseek-v4-flash',
      routes: ['deepseek'],
      routeModels: ['deepseek-v4-pro'],
      subProvider: 'xai',
      subModel: 'deepseek-v4-flash',
    },
  })), 'routing')
  assert.equal(messy.status, 'warn')
  assert.equal(messy.details.length, 3)
})

test('the report renders every check with its evidence', () => {
  const snapshot = facts({ services: { roster: false, codeRuntime: true }, patchText: '[]\n' })
  const lines = formatDoctorReport(snapshot, doctorChecks(snapshot))
  assert.ok(lines[0].includes('/doctor'))
  assert.ok(lines.some(line => line.startsWith('✖ ') && line.includes('名单')))
  assert.ok(lines.some(line => line.includes('/doctor --fix')))
  assert.ok(lines.some(line => line.includes(snapshot.patchPath)))
})

test('repairing a missing roster equals a hand-written patch', () => {
  // The profile script and the in-app repair produce the same file, so the
  // composed config cannot depend on which path wrote it.
  const template = `${[
    '# Your patch layer for this dsh profile, applied after every bundle layer:',
    '# a top-level YAML array of loader patch entries (id-targeted config',
    '# overrides, disables, and insert lists; `!!js` expressions allowed).',
  ].join('\n')}\n[]\n\n`
  const repair = planRosterRepair(template, ROSTER_ROWS)
  assert.ok(repair !== undefined)
  const handWritten = `${[
    '# Your patch layer for this dsh profile, applied after every bundle layer:',
    '# a top-level YAML array of loader patch entries (id-targeted config',
    '# overrides, disables, and insert lists; `!!js` expressions allowed).',
  ].join('\n')}\n${ROSTER_PATCH_BLOCK}`
  assert.equal(repair.text, handWritten)
  assert.equal(planRosterRepair(repair.text, ROSTER_ROWS), undefined, 'idempotent')
  assert.deepEqual(analyzePatch(repair.text).rows.map(row => row.id), ROSTER_ROWS.map(row => row.id))
})

test('a patch carrying the loader’s !!js expressions still parses', () => {
  // The launcher binds the session it was started with by writing this row into
  // the profile patch, and the file's own header declares `!!js` allowed. Plain
  // `js-yaml` rejects the tag, so such a profile read as "cannot be parsed" and
  // the agent-plane rows were judged unreachable — a working install reported
  // broken. The host parses the same file with a permissive tag of its own.
  const withExpression = [
    WEB_ROW.trimEnd(),
    '',
    '- id: ssh-tui',
    '  name: dsh-ssh-tui',
    '  config:',
    '    sessionId: !!js ctx.sshTuiStartup.sessionId',
    '    resume: !!js ctx.sshTuiStartup.resume',
    '    resumePicker: !!js ctx.sshTuiStartup.resumePicker',
    '',
    FORMS_PATCH_BLOCK.trimEnd(),
    '',
  ].join('\n')
  const analysis = analyzePatch(withExpression)
  assert.equal(analysis.parseable, true, `a patch the loader accepts must parse here: ${analysis.error ?? ''}`)
  assert.deepEqual(
    analysis.rows.map(row => row.id),
    ['webserver', 'ssh-tui', 'tool-ask-user', 'present'],
    'the expression values do not hide the rows around them',
  )
  assert.equal(analysis.rows.find(row => row.id === 'ssh-tui')?.kind, 'override')

  // And the doctor reads it as a healthy 0.1.7 profile rather than as unknown.
  const report = doctorChecks({
    ...facts({ patchText: withExpression }),
    generation: 'forms',
  })
  const agentPlane = report.find(check => check.id === 'agent-plane')
  assert.equal(agentPlane?.status, 'ok', JSON.stringify(report.map(c => [c.id, c.status])))
})

test('a genuinely broken patch is still reported as unparseable', () => {
  // The tolerance above is for one known tag, not for YAML errors.
  const broken = analyzePatch(`${WEB_ROW}  : : nope\n`)
  assert.equal(broken.parseable, false)
  assert.match(String(broken.error), /./u)
})

test('repairing a duplicate equals a hand-written single copy', () => {
  const doubled = `${WEB_ROW}\n${ROSTER_PATCH_BLOCK}${ROSTER_PATCH_BLOCK}`
  const repair = planDuplicateRepair(doubled)
  assert.ok(repair !== undefined)
  assert.deepEqual(repair.removed.map(entry => entry.id), ROSTER_ROWS.map(row => row.id))
  assert.equal(repair.text, `${WEB_ROW}\n${ROSTER_PATCH_BLOCK}`, 'the first copy and the user row stay')
  assert.equal(planDuplicateRepair(repair.text), undefined, 'idempotent')
})

test('a duplicate inside one entry loses only the repeated item', () => {
  const oneEntry = [
    '- insert:',
    "    - id: agent-presets",
    "      name: '@deepseek-ai/dsh-agent-presets'",
    '',
    "    - id: code-runtime",
    "      name: '@deepseek-ai/dsh-code-runtime-worker-thread'",
    '',
    "    - id: code-runtime",
    "      name: '@deepseek-ai/dsh-code-runtime-worker-thread'",
    '',
  ].join('\n')
  const repair = planDuplicateRepair(oneEntry)
  assert.ok(repair !== undefined)
  assert.deepEqual(repair.removed.map(entry => entry.id), ['code-runtime'])
  const parsed = analyzePatch(repair.text)
  assert.deepEqual(parsed.rows.map(row => row.id), ['agent-presets', 'code-runtime'])
  assert.equal(repair.text.includes('\n\n\n'), false, 'no blank run is left behind')
})

test('an override the user wrote is never treated as a duplicate', () => {
  const withOverride = `${ROSTER_PATCH_BLOCK}\n- override:\n    id: agent-presets\n    config:\n      default: minimal\n`
  assert.deepEqual(duplicatePatchRows(analyzePatch(withOverride).rows), [])
  assert.equal(planDuplicateRepair(withOverride), undefined)
  assert.equal(planRosterRepair(withOverride, ROSTER_ROWS), undefined, 'nothing is missing')
})

test('a repaired profile passes the checks that failed before it', () => {
  const before = facts({ services: { roster: false, codeRuntime: false }, patchText: `${WEB_ROW}\n${ROSTER_PATCH_BLOCK}${ROSTER_PATCH_BLOCK}` })
  assert.equal(checkOf(doctorChecks(before), 'duplicates').status, 'fail')
  assert.equal(checkOf(doctorChecks(before), 'roster').status, 'fail')

  let text = before.patch.text
  const duplicates = planDuplicateRepair(text)
  if (duplicates !== undefined) text = duplicates.text
  const roster = planRosterRepair(text, rowsToRepair(before))
  if (roster !== undefined) text = roster.text
  const after = facts({
    services: { roster: true, codeRuntime: true },
    patchText: text,
  })
  const checks = doctorChecks(after)
  assert.equal(checkOf(checks, 'duplicates').status, 'ok')
  assert.equal(checkOf(checks, 'roster').status, 'ok')
  assert.equal(checkOf(checks, 'code-runtime').status, 'ok')
  assert.equal(checkOf(checks, 'subagent-settings').status, 'ok')
  assert.equal(checks.filter(check => check.status === 'fail').length, 0)
})

test('findScopeCopies locates a nested copy and deduplicates', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-doctor-'))
  try {
    const outer = join(home, 'outer')
    const installing = join(outer, 'node_modules', 'dsh-ssh-tui')
    const inner = join(installing, 'node_modules')
    await mkdir(join(outer, 'node_modules', '@deepseek-ai', 'dsh-scope'), { recursive: true })
    await mkdir(join(inner, '@deepseek-ai', 'dsh-scope'), { recursive: true })
    await mkdir(join(installing, 'lib'), { recursive: true })
    await writeFile(join(outer, 'node_modules', '@deepseek-ai', 'dsh-scope', 'package.json'), '{}')
    await writeFile(join(inner, '@deepseek-ai', 'dsh-scope', 'package.json'), '{}')
    await writeFile(join(installing, 'lib', 'index.js'), '')
    // An unrelated ancestor install (like this repository's node_modules when
    // TMPDIR sits inside the checkout) is outside the anchor's install root.
    await mkdir(join(home, 'node_modules', '@deepseek-ai', 'dsh-scope'), { recursive: true })
    await writeFile(join(home, 'node_modules', '@deepseek-ai', 'dsh-scope', 'package.json'), '{}')
    const found = findScopeCopies([installing])
    assert.equal(found.length, 2)
    assert.deepEqual([...new Set(found)].length, found.length, 'deduplicated')
    assert.equal(found.some(path => path.includes(`${join(home, 'node_modules')}`)), false)
    assert.equal(findScopeCopies([join(installing, 'lib', 'index.js')]).length, 2,
      'a file anchor in the package sees the same copies as its directory')
    assert.deepEqual(findScopeCopies([join(home, 'nowhere')]), [])
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('findScopeCopies stops at the project root for source-tree anchors', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-doctor-boundary-'))
  try {
    const workspace = join(home, 'workspace')
    const project = join(workspace, 'app')
    const source = join(project, 'src')
    await mkdir(source, { recursive: true })
    await writeFile(join(project, 'package.json'), '{}')
    await mkdir(join(workspace, 'node_modules', '@deepseek-ai', 'dsh-scope'), { recursive: true })
    await writeFile(join(workspace, 'node_modules', '@deepseek-ai', 'dsh-scope', 'package.json'), '{}')
    await mkdir(join(project, 'node_modules', '@deepseek-ai', 'dsh-scope'), { recursive: true })
    await writeFile(join(project, 'node_modules', '@deepseek-ai', 'dsh-scope', 'package.json'), '{}')
    const anchor = join(source, 'main.js')
    await writeFile(anchor, '')
    const found = findScopeCopies([anchor])
    assert.equal(found.length, 1)
    assert.equal(found[0], join(project, 'node_modules', '@deepseek-ai', 'dsh-scope'))
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('a boot that died on the copy trap gets an actionable hint', () => {
  // The composition fails before the TUI exists, so /doctor cannot answer this
  // one; the launcher's failure report is the only place the hint can land.
  const real = 'agent-presets: refusing to compose an unscoped context; the scope key is what joins an agent to its preset'
  const hint = copyTrapHint(real)
  assert.ok(hint !== undefined, 'the real failure text must be recognized')
  assert.ok(hint.includes('dsh-scope'), hint)
  assert.ok(hint.includes('README'), hint)
  assert.equal(copyTrapHint('some other host failure'), undefined)
  assert.equal(copyTrapHint(''), undefined)
})

test('writePatchWithBackup keeps the previous bytes', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-doctor-'))
  try {
    const path = join(home, 'cordis.patch.yml')
    await writeFile(path, WEB_ROW)
    const backup = await writePatchWithBackup(path, `${WEB_ROW}\n${ROSTER_PATCH_BLOCK}`, 'test-stamp')
    assert.equal(backup, `${path}.bak-test-stamp`)
    assert.equal(await readFile(backup, 'utf8'), WEB_ROW)
    assert.ok((await readFile(path, 'utf8')).includes('agent-presets'))
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('collectDoctor reads the real patch, manifest, and bundle rows', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-doctor-'))
  try {
    const path = rosterPatchPath(home, 'tui')
    await mkdir(join(home, 'profiles', 'tui'), { recursive: true })
    await writeFile(path, '[]\n')
    const snapshot = await collectDoctor({
      profile: 'tui',
      dshHome: home,
      hostVersion: '0.3.0-rc.5',
      // The generation is what the caller detected on the running host (a
      // feature probe, not a version): a supported host composes the agent
      // process-wide, so the fixture has to say so for the agent-plane check to
      // be the one under test.
      generation: 'forms',
      services: { roster: false, codeRuntime: false },
      anchors: [],
    })
    assert.equal(snapshot.patch.readable, true)
    assert.equal(snapshot.patchPath, path)
    // The reported version is the manifest's, so a release bump never breaks
    // this: hard-coding it here made every version bump a failing test.
    assert.equal(snapshot.pluginVersion, JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).version)
    // Dropped lines keep an explicit verdict (a user on one reads "incompatible,
    // upgrade") while the declared window says compatible. 0.9.1-rc.3 dropped
    // 0.2.0/0.2.1 and added 0.3.0-rc.1; 0.9.2 adds 0.3.0-rc.2 / rc.3 and the
    // 0.9.3 development line adds rc.4.
    assert.equal(snapshot.compatibility.releases['0.1.5-rc.1'], 'incompatible')
    assert.equal(snapshot.compatibility.releases['0.2.0-rc.2'], 'incompatible')
    assert.equal(snapshot.compatibility.releases['0.2.1-rc.2'], 'incompatible')
    assert.equal(snapshot.compatibility.releases['0.2.2-rc.5'], 'incompatible')
    assert.equal(snapshot.compatibility.releases['0.3.0-rc.1'], 'compatible')
    assert.equal(snapshot.compatibility.releases['0.3.0-rc.2'], 'compatible')
    assert.equal(snapshot.compatibility.releases['0.3.0-rc.3'], 'compatible')
    assert.equal(snapshot.compatibility.releases['0.3.0-rc.4'], 'compatible')
    assert.equal(snapshot.compatibility.releases['0.3.0-rc.5'], 'compatible')
    // The shipped bundle patch is read from the package root, next to lib/.
    assert.ok(Array.isArray(snapshot.bundleRows))
    const checks = doctorChecks(snapshot)
    // A supported host is a forms host, so the check that matters is the
    // agent-plane one — the legacy `roster` check does not exist on that line at
    // all. The fixture's patch is an empty array, so the rows are missing and the
    // verdict is a warning with the rows listed (never a silent pass).
    assert.equal(checkOf(checks, 'agent-plane')?.status, 'warn')
    assert.equal(checkOf(checks, 'roster'), undefined)
    assert.equal(checkOf(checks, 'version')?.status, 'ok')
    assert.deepEqual(snapshot.scopeCopies, [])
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})
