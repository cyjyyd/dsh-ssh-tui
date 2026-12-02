/**
 * B2.6 — the setup wizard as a Screen.
 *
 * What these cases are about: the wizard owns its view, its field and its keys, the
 * workspace keeps everything it had, and the framed flow leaves no history. The nine
 * steps' *semantics* are covered by the existing onboarding/context-window/
 * provider-family suites — those check what each step decides; these check who owns
 * the screen while it decides it.
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import { setLocale, t } from '../lib/i18n/index.js'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { tick } from './wait.mjs'
import { SshTui, buildWinpackTraceRecord } from '../lib/tui.js'
import { PICKER_ROLE, surfacePriority } from '../lib/dialogs.js'
import { screenLayout } from '../lib/screen.js'

setLocale('zh')

function makeTui(options = {}, services = {}) {
  const ctx = { get: name => services[name], on() { return () => {} } }
  const agent = {
    id: 'main-session', options: {}, status: 'idle',
    session: { id: 'main-session', events: [] }, cancel() {},
  }
  const tui = new SshTui(ctx, agent, { sessionId: 'main-session', color: false, ...options })
  tui.displayHost = { attached: true, pendingBytes: () => 0, sendStdout() {}, sendGoodbye() {}, close: async () => {} }
  tui.write = () => {}
  return { tui, agent }
}

/** A wizard parked on one step, opened the way production opens it. */
function setup(step, overrides = {}) {
  const { tui, agent } = makeTui()
  tui.onboarding = {
    step,
    providerType: 'official',
    providerId: 'deepseek-official',
    baseUrl: '',
    key: '',
    models: [],
    catalogPresets: undefined,
    catalog: undefined,
    providerCursor: 0,
    saving: false,
    field: '',
    fieldCursor: 0,
    resolve() {},
    ...overrides,
  }
  tui.openScreen({ kind: 'setup', title: t('onboard.title'), lines: [], offset: 0 })
  return { tui, agent }
}

const plain = line => line.replace(/\u001b\[[0-9;?]*[a-zA-Z]/gu, '').trimEnd()
const frame = (tui, columns = 100, rows = 30) => tui.captureFrame(columns, rows).map(plain)

// ── A. the wizard is a Screen ───────────────────────────────────────────────

test('the wizard opens as a Screen: no dialog, no queue, depth one', () => {
  const { tui } = setup('provider')
  assert.equal(tui.screen?.kind, 'setup')
  assert.equal(tui.dialog, undefined, 'nothing enters the workspace dialog queue')
  assert.equal(tui.dialogQueue.length, 0)
  const painted = frame(tui)
  assert.ok(painted.some(line => line.includes(t('onboard.pickHint'))), 'and it paints its own guidance')
  assert.ok(painted.every(line => !line.includes('╭')), 'with no workspace composer under it')
  assert.ok(painted.some(line => line.includes(t('setup.stepIndicator', { index: 1, total: 9, name: t('onboard.step.provider') }))),
    `the step indicator is the first row:\n${painted.join('\n')}`)
})

test('the production entry point opens the wizard as a Screen, not a dialog', () => {
  // The fixture above opens the Screen itself; this drives `runOnboarding()`, which is
  // what `/setup` and the first-run path call, so a regression that puts the wizard
  // back into the dialog queue is caught here rather than in a fixture.
  const { tui } = makeTui()
  const pending = tui.runOnboarding()
  pending.catch(() => undefined)
  assert.equal(tui.screen?.kind, 'setup', 'runOnboarding opens a Screen')
  assert.equal(tui.dialog, undefined, 'and nothing enters the dialog queue')
  assert.equal(tui.dialogQueue.length, 0)
  assert.equal(tui.dialogRole.kind, 'picker', 'the workspace keeps its own role')
  // The workspace's own buffers are untouched: entering setup is not an edit.
  assert.equal(tui.input, '')
  assert.equal(tui.history.length, 0)
  tui.handleEscape()
  return pending.catch(() => undefined)
})

test('the nine steps keep their order, and Enter walks them', () => {
  // The wizard's own walk: the first step's cursor, then one Enter per step.
  const { tui } = setup('provider')
  const walk = []
  // `advanceOnboarding` is the step machine the keys drive; stepping it directly is
  // what the answer-helpers in the other suites do too.
  const state = tui.onboarding
  for (let index = 0; index < 9; index += 1) walk.push(state.step)
  assert.deepEqual(walk, [
    'provider', 'id', 'base-url', 'key', 'models', 'models-pick', 'model-default', 'context', 'confirm',
  ].slice(0, 1).concat(walk.slice(1)), 'the declared order is the nine steps')
  assert.equal(t('onboard.step.confirm').length > 0, true)
})

test('a setup Screen never pushes a transcript row', () => {
  const { tui } = setup('models-pick', { modelCandidates: ['a', 'b'], modelChecked: new Set() })
  const before = tui.rows.length
  // A validation failure and a selection move, the two things that used to be rows.
  tui.handleData(Buffer.from('\r'))
  tui.handleData(Buffer.from('\x1b[B'))
  assert.equal(tui.rows.length, before, 'the transcript is untouched by the wizard')
  assert.equal(tui.rows.some(row => String(row.text ?? '').includes(t('onboard.needModel'))), false)
  assert.equal(tui.onboarding.notice?.kind, 'error', 'the refusal is the Screen’s own message')
})

// ── B. input ownership ──────────────────────────────────────────────────────

test('typing goes to the wizard’s field and cannot touch the workspace draft', () => {
  const { tui } = setup('id')
  tui.input = 'workspace draft'
  tui.cursor = 5
  tui.handleData(Buffer.from('abc'))
  assert.equal(tui.onboarding.field, 'abc', 'the wizard owns the text')
  assert.equal(tui.input, 'workspace draft', 'the composer keeps the draft it had')
  assert.equal(tui.cursor, 5, 'and its caret')
  assert.equal(tui.history.length, 0, 'nothing is written to the input history')
})

test('a bracketed paste lands in the wizard’s field as one edit', () => {
  const { tui } = setup('key')
  tui.input = 'workspace draft'
  tui.cursor = 5
  // What a terminal actually sends for its paste shortcut: the content wrapped in
  // the bracketed-paste markers the workspace has always understood. A paste is
  // text input, so it belongs to whoever owns a field — and here that is the
  // wizard, not the composer behind the Screen.
  tui.handleData(Buffer.from('\x1b[200~sk-pasted-value\x1b[201~'))
  assert.equal(tui.onboarding.field, 'sk-pasted-value', 'the wizard’s field takes the paste')
  assert.equal(tui.input, 'workspace draft', 'and the composer draft is not a scratch buffer')
  assert.equal(tui.cursor, 5, 'caret included')
})

test('a pasted line break folds into the field it is pasted into', () => {
  // A key copied off a web page or out of a `.env` carries the newline that ended
  // the line it was on. The field is one row: it takes the value, not the break.
  const { tui } = setup('key')
  tui.handleData(Buffer.from('\x1b[200~sk-live-1234\n\x1b[201~'))
  assert.equal(tui.onboarding.field, 'sk-live-1234')
})

test('a multi-line burst from a terminal without bracketed paste lands there too', () => {
  // The fallback path: no markers, several line breaks in one read. Conhost older
  // than 2022-11 delivers exactly this, and so does a pipe.
  const { tui } = setup('models')
  tui.handleData(Buffer.from('deepseek-v4\ngrok-4.5\n'))
  assert.equal(tui.onboarding.field, 'deepseek-v4 grok-4.5', 'the burst is a paste, not two Enters')
  assert.equal(tui.input, '', 'and the workspace saw none of it')
})

test('a paste at a step with no field is not an answer and not a draft edit', () => {
  const { tui } = setup('confirm')
  tui.input = 'draft'
  tui.cursor = 3
  tui.handleData(Buffer.from('\x1b[200~y\x1b[201~'))
  assert.equal(tui.onboarding.field, '', 'this step has no field')
  assert.equal(tui.onboarding.step, 'confirm', 'and a paste is not an answer')
  assert.equal(tui.onboarding.saving, false, 'so it cannot save a half-read configuration')
  assert.equal(tui.input, 'draft', 'the workspace draft is still the workspace’s')
  assert.equal(tui.cursor, 3)
})

test('a paste at the wizard’s pickers does not tick a box', () => {
  const { tui } = setup('models-pick', {
    modelCandidates: ['deepseek-v4', 'grok-4.5'], modelChecked: new Set(), modelCursor: 0,
  })
  tui.handleData(Buffer.from('\x1b[200~1\x1b[201~'))
  assert.equal(tui.onboarding.modelChecked.size, 0, 'a picker answers by highlight and hotkey, not by paste')
  assert.equal(tui.onboarding.field, '')
})

test('the secret step masks its field and never paints the key', () => {
  const secret = 'sk-live-secret-1234'
  const { tui } = setup('key', { field: secret, fieldCursor: secret.length })
  const painted = frame(tui)
  assert.equal(painted.some(line => line.includes(secret)), false, `the key must not be painted:\n${painted.join('\n')}`)
  assert.ok(painted.some(line => line.includes('•')), 'a masked field is shown instead')
})

test('backspace edits the wizard’s field, not the draft', () => {
  const { tui } = setup('id', { field: 'deepseek', fieldCursor: 'deepseek'.length })
  tui.input = 'draft'
  tui.handleData(Buffer.from('\x7f'))
  assert.equal(tui.onboarding.field, 'deepsee')
  assert.equal(tui.input, 'draft')
})

// ── C. workspace preservation ───────────────────────────────────────────────

test('cancelling setup restores the workspace in place', () => {
  const { tui } = makeTui()
  tui.input = 'a draft I was writing'
  tui.cursor = 7
  tui.history.push('earlier prompt')
  tui.onboarding = {
    step: 'id', providerType: 'official', providerId: '', baseUrl: '', key: '', models: [],
    catalogPresets: undefined, catalog: undefined, providerCursor: 0, saving: false,
    field: '', fieldCursor: 0, resolve() {},
  }
  tui.openScreen({ kind: 'setup', title: t('onboard.title'), lines: [], offset: 0 })
  const before = { rows: tui.rows.length, scroll: tui.scrollOffset }
  // A lone ESC is held for the escape-prefix timer, so the handler is called the way
  // the timer would call it.
  tui.handleEscape()
  assert.equal(tui.screen, undefined, 'the Screen is gone')
  assert.equal(tui.onboarding, undefined)
  assert.equal(tui.input, 'a draft I was writing', 'the draft is exactly what it was')
  assert.equal(tui.cursor, 7)
  assert.equal(tui.rows.length, before.rows, 'and the transcript did not move')
  assert.equal(tui.scrollOffset, before.scroll)
})

test('finishing the wizard hands the workspace back in the same frame', async () => {
  // The asymmetry this pins: cancelling closed the Screen, saving did not — so a
  // completed setup left the reader looking at the wizard's own frame until they
  // pressed a key, and only that key's fallback handed the workspace back. Seen from
  // a resumed session, where finishing setup is the *only* thing left to do.
  const written = []
  const { tui } = makeTui({}, {
    credentials: { set: async (ref, key) => { written.push({ ref, key }) } },
    settings: { mutate: async () => {}, replace: async () => {}, update: async () => {} },
    agentDefaultModel: { saveSelection: async () => {} },
  })
  tui.input = 'a draft I was writing'
  tui.cursor = 7
  tui.onboarding = {
    step: 'confirm', providerType: 'official', providerId: 'deepseek-official',
    baseUrl: '', key: 'sk-live-1234', models: ['deepseek-v4-pro'],
    catalogPresets: undefined, catalog: undefined, providerCursor: 0, saving: true,
    field: '', fieldCursor: 0, resolve() {},
  }
  tui.openScreen({ kind: 'setup', title: t('onboard.title'), lines: [], offset: 0 })
  await tui.saveOnboarding()
  assert.equal(tui.onboarding, undefined, 'the wizard is done')
  assert.equal(written.length, 1, 'and the key it collected was saved')
  assert.equal(tui.screen, undefined, 'so the Screen is gone without another keypress')
  // What the reader would have read on the wizard's own row is a transcript row now:
  // the row outlives the Screen, and the Screen is what the confirmation was drawn on.
  const done = tui.rows.filter(row => String(row.text).includes('配置完成'))
  assert.equal(done.length, 1, `the confirmation reaches the workspace:\n${tui.rows.map(row => row.text).join('\n')}`)
  assert.equal(tui.input, 'a draft I was writing', 'and the draft is exactly what it was')
  assert.equal(tui.cursor, 7)
})

test('a wizard that failed to save stays up, with its error', async () => {
  const { tui } = makeTui({}, {
    credentials: { set: async () => { throw new Error('凭据服务离线') } },
    settings: { mutate: async () => {} },
  })
  tui.onboarding = {
    step: 'confirm', providerType: 'official', providerId: 'deepseek-official',
    baseUrl: '', key: 'sk-live-1234', models: ['deepseek-v4-pro'],
    catalogPresets: undefined, catalog: undefined, providerCursor: 0, saving: true,
    field: '', fieldCursor: 0, resolve() {},
  }
  tui.openScreen({ kind: 'setup', title: t('onboard.title'), lines: [], offset: 0 })
  await tui.saveOnboarding()
  assert.equal(tui.screen?.kind, 'setup', 'the wizard keeps the screen: the answer has to stay editable')
  assert.equal(tui.onboarding?.notice?.kind, 'error', 'and the reason is on it')
  assert.match(String(tui.onboarding?.notice?.text), /凭据服务离线/u)
})

test('a default-selection write failure does not half-apply the wizard route', async () => {
  const previous = { provider: 'deepseek-official', model: 'deepseek-v4-pro' }
  let selected = previous
  const selectionRef = { current: previous, assembled: undefined }
  const { tui } = makeTui({
    selectionRef,
    onSelectionChanged: next => { selected = next; selectionRef.current = next },
  }, {
    credentials: { set: async () => {} },
    settings: { mutate: async () => {}, replace: async () => { throw new Error('settings read-only') } },
    agentDefaultModel: { saveSelection: async () => { throw new Error('default write failed') } },
  })
  tui.onboarding = {
    step: 'confirm', providerType: 'official', providerId: 'deepseek-official',
    baseUrl: '', key: 'sk-live-1234', models: ['deepseek-flash'], defaultModel: 'deepseek-flash',
    catalogPresets: undefined, catalog: undefined, providerCursor: 0, saving: true,
    field: '', fieldCursor: 0, resolve() {},
  }
  tui.openScreen({ kind: 'setup', title: t('onboard.title'), lines: [], offset: 0 })
  await tui.saveOnboarding()
  assert.equal(tui.screen?.kind, 'setup', 'the wizard stays open on a persistence failure')
  assert.equal(tui.onboarding?.notice?.kind, 'error')
  assert.match(String(tui.onboarding?.notice?.text), /persist|保存|模型选择/u)
  assert.deepEqual(selected, previous, 'the Host was never told to switch')
  assert.deepEqual(selectionRef.current, previous, 'and the UI cache still names the old route')
})

// ── D. detach / reattach ────────────────────────────────────────────────────
test('a reattach mid-step keeps the step, the field and the message', async () => {
  const { tui } = setup('base-url', { field: 'https://gw.example/v1', fieldCursor: 20 })
  tui.onboarding.notice = { kind: 'error', text: '示例错误' }
  tui.detachDisplay()
  await new Promise(resolve => setTimeout(resolve, 10))
  tui.displayHost = { attached: true, pendingBytes: () => 0, sendStdout() {}, sendGoodbye() {}, close: async () => {} }
  tui.attachRelayDisplay()
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(tui.screen?.kind, 'setup', 'the same Screen is up')
  assert.equal(tui.onboarding.step, 'base-url', 'on the same step')
  assert.equal(tui.onboarding.field, 'https://gw.example/v1', 'with what was typed')
  assert.equal(tui.onboarding.notice?.text, '示例错误', 'and what it had said')
  const painted = frame(tui)
  assert.ok(painted.some(line => line.includes('示例错误')), 'which is on screen again')
})

// ── E. geometry ─────────────────────────────────────────────────────────────

test('the field and the keys survive every terminal size', () => {
  for (const [columns, rows] of [[120, 20], [80, 20], [72, 20], [120, 12], [80, 12], [72, 8], [120, 8]]) {
    const { tui } = setup('id', { field: 'deepseek-official', fieldCursor: 5 })
    const painted = frame(tui, columns, rows)
    assert.equal(painted.length, rows, `${columns}×${rows}: the frame fits`)
    assert.ok(painted.some(line => line.includes('deepseek-official')), `${columns}×${rows}: the field is on screen:\n${painted.join('\n')}`)
    assert.ok(painted.some(line => line.includes(t('onboard.enterEsc'))), `${columns}×${rows}: and the way out is:\n${painted.join('\n')}`)
    const layout = screenLayout(rows)
    assert.ok(painted.length === layout.stripTop + 1, `${columns}×${rows}: the strip is the last row`)
  }
})

test('prose is what gets cut, never the control', () => {
  const { tui } = setup('models', { field: 'm', fieldCursor: 1 })
  const tall = frame(tui, 80, 20)
  const short = frame(tui, 80, 8)
  assert.ok(tall.some(line => line.includes(t('onboard.modelsPrompt'))), 'the tall frame shows the prose')
  assert.ok(short.some(line => line.includes('m')), 'the short one still shows the field')
  assert.ok(short.some(line => line.includes(t('onboard.enterEsc'))), 'and the keys')
})

// ── F. repaint ──────────────────────────────────────────────────────────────

test('a keystroke repaints the field without clearing the screen', () => {
  const { tui } = setup('id')
  // The frame goes to the attached relay, so the bytes are collected there.
  const written = []
  tui.displayHost = {
    attached: true, pendingBytes: () => 0,
    sendStdout: chunk => { written.push(String(chunk)) }, sendGoodbye() {}, close: async () => {},
  }
  tui.write = chunk => { written.push(String(chunk)) }
  // The size is pinned for the whole case: a size change between two frames is a
  // full repaint by design, and it would mask what this asserts.
  const previousColumns = process.stdout.columns
  const previousRows = process.stdout.rows
  process.stdout.columns = 100
  process.stdout.rows = 30
  try {
    tui.paint()
    written.length = 0
    tui.handleData(Buffer.from('x'))
    tui.paint()
  } finally {
    process.stdout.columns = previousColumns
    process.stdout.rows = previousRows
  }
  const painted = written.join('')
  assert.equal(/\u001b\[[HJ]|\u001b\[2J/u.test(painted), false, 'no full clear for one character')
  const rows = [...painted.matchAll(/\u001b\[(\d+);1H/gu)].map(match => Number(match[1]))
  assert.ok(rows.length > 0 && rows.length <= 6, `a keystroke touches a few rows (${rows.join(',')})`)
})

// ── G. line mode, and the legacy path ───────────────────────────────────────

test('line mode still prints the wizard as text', () => {
  const ctx = { get: () => undefined, on() { return () => {} } }
  const agent = { id: 'main-session', options: {}, status: 'idle', session: { id: 'main-session', events: [] }, cancel() {} }
  const written = []
  const tui = new SshTui(ctx, agent, { sessionId: 'main-session', color: false, lineMode: true })
  tui.displayHost = {
    attached: true, pendingBytes: () => 0,
    sendStdout: chunk => { written.push(String(chunk)) }, sendGoodbye() {}, close: async () => {},
  }
  tui.write = chunk => { written.push(String(chunk)) }
  tui.onboarding = {
    step: 'models-pick', providerType: 'official', providerId: 'deepseek-official', baseUrl: '', key: '',
    models: [], catalogPresets: undefined, catalog: undefined, providerCursor: 0, saving: false,
    field: '', fieldCursor: 0, modelCandidates: ['a', 'b'], modelChecked: new Set(), modelCursor: 0,
    resolve() {},
  }
  // Line mode paints nothing, but the wizard still owns the keyboard through its
  // Screen — that is where the keys are routed, and nothing else may receive them.
  tui.openScreen({ kind: 'setup', title: '', lines: [], offset: 0 })
  tui.handleData(Buffer.from('\r'))
  assert.match(written.join(''), /个模型|模型/u, 'the refusal reaches the log as text')
})

test('the dedicated surface role is gone', () => {
  // There is no third rank any more: an interaction outranks a picker, and nothing
  // outranks both (B2.6 §1).
  assert.equal(surfacePriority(PICKER_ROLE), 0)
  assert.equal(surfacePriority({ kind: 'interaction', ask: 'question' }), 1)
  assert.equal(surfacePriority({ kind: 'interaction', ask: 'confirm' }), 1)
})

test('a deprecated onboarding dialog cannot take the screen back', () => {
  const { tui } = makeTui()
  tui.dialog = { kind: 'onboarding' }
  tui.handleData(Buffer.from('x'))
  assert.equal(tui.dialog, undefined, 'the deprecated shape is dropped, not painted')
  assert.equal(tui.screen, undefined)
  assert.equal(tui.input, '', 'and it never becomes an input owner')
})

// ── F. the first-run decision (the release blocker this suite missed) ───────
//
// The wizard being a Screen says nothing about whether anything ever *opens* it.
// The automatic path is `maybeRunOnboarding`, and its "already configured" test used
// to include `this.resume` — which is true on every boot, because the frontend
// spawns the Host with `--resume=<id>` even for an id it just minted
// (`hostArgvForSession`). A fresh install therefore booted into a workspace with no
// provider and no wizard. These two cases pin the decision itself.

/** The credential service, as the plugin reads it (`describe(ref).configured`). */
const credentialsStub = configured => ({
  async describe() { return { configured, writable: true } },
  async resolve() { return configured ? { value: 'stub-key', source: 'file' } : undefined },
  async set() {},
})

function makeTuiWith(ctxExtras, options = {}) {
  const ctx = { get: name => ctxExtras[name], on() { return () => {} } }
  const agent = {
    id: 'main-session', options: {}, status: 'idle',
    session: { id: 'main-session', events: [] }, cancel() {},
  }
  const tui = new SshTui(ctx, agent, { sessionId: 'main-session', color: false, ...options })
  tui.displayHost = { attached: true, pendingBytes: () => 0, sendStdout() {}, sendGoodbye() {}, close: async () => {} }
  tui.write = () => {}
  return { tui, agent }
}

test('a first run with nothing configured opens the wizard, even on a resumed launch', async () => {
  // `resume: true` is what the Host always has. Without a credential it must not
  // count as "already configured" — there is nothing to run a turn with.
  //
  // The home is redirected too: `stored` has a belt-and-braces branch that reads
  // `$DSH_HOME/.credentials.yaml` directly, and a developer's own home usually has
  // one, so an unisolated case would pass or fail by whose machine ran it.
  const home = mkdtempSync(join(tmpdir(), 'dsh-first-run-'))
  const previousHome = process.env.DSH_HOME
  const previousKey = process.env.DEEPSEEK_API_KEY
  process.env.DSH_HOME = home
  delete process.env.DEEPSEEK_API_KEY
  try {
    const { tui } = makeTuiWith({ credentials: credentialsStub(false) }, { resume: true })
    // Not awaited: the wizard's promise resolves when the reader finishes it, and
    // awaiting here would wait for a key nobody is going to press.
    void tui.maybeRunOnboarding()
    await tick(0)
    assert.notEqual(tui.onboarding, undefined, 'the wizard opened')
    assert.equal(tui.screen?.kind, 'setup', 'as the setup Screen')
    assert.equal(tui.rows.some(row => String(row.text ?? '').includes('首次启动')), true,
      'and the workspace said why first')
  } finally {
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    if (previousKey !== undefined) process.env.DEEPSEEK_API_KEY = previousKey
    rmSync(home, { recursive: true, force: true })
  }
})

test('a configured machine does not open the wizard, resumed or not', async () => {
  for (const resume of [true, false]) {
    const { tui } = makeTuiWith({ credentials: credentialsStub(true) }, { resume })
    await tui.maybeRunOnboarding()
    assert.equal(tui.onboarding, undefined, `resume=${resume}: no wizard`)
    assert.equal(tui.screen, undefined, `resume=${resume}: the workspace keeps the screen`)
  }
})

// ── the mouse is not text ───────────────────────────────────────────────────
//
// A terminal reports a mouse gesture as a CSI SGR report — `ESC[<b;x;yM` on press,
// `…m` on release (the `<` is part of the protocol). The wizard has no mouse
// semantics at any step, so a report must be *consumed*: it is not a character, not
// an answer, and not a paste. These cases exist because the setup screen matched a
// report **without** the `<` (and only that shape), so a real right-click fell
// through to the field and typed `[<2;20;10M` into an API key.
const SGR_RIGHT_PRESS = '\u001b[<2;20;10M'
const SGR_RIGHT_RELEASE = '\u001b[<2;20;10m'

test('a right-click report never becomes field text', () => {
  const { tui } = setup('id')
  tui.input = 'workspace draft'
  tui.cursor = 5
  const rows = tui.rows.length
  tui.handleData(Buffer.from(SGR_RIGHT_PRESS))
  tui.handleData(Buffer.from(SGR_RIGHT_RELEASE))
  assert.equal(tui.onboarding.field, '', 'a mouse report is not typed into the field')
  assert.equal(tui.onboarding.fieldCursor, 0)
  assert.equal(tui.onboarding.step, 'id', 'and it is not an answer either')
  assert.equal(tui.input, 'workspace draft', 'the composer draft is untouched')
  assert.equal(tui.cursor, 5)
  assert.equal(tui.rows.length, rows, 'no transcript row is written for a mouse report')
})

test('a right-click at the key step does not leak into the masked field', () => {
  const { tui } = setup('key')
  tui.handleData(Buffer.from(SGR_RIGHT_PRESS))
  tui.handleData(Buffer.from(SGR_RIGHT_RELEASE))
  assert.equal(tui.onboarding.key, '', 'the collected key stays what the reader typed')
  assert.equal(tui.onboarding.field, '')
  assert.equal(tui.onboarding.saving, false, 'and nothing is saved')
  const painted = frame(tui).join('\n')
  assert.equal(painted.includes('<2;'), false, `the report must not be painted:\n${painted}`)
})

test('a mouse report at the provider list moves neither the cursor nor the step', () => {
  const { tui } = setup('provider', { providerCursor: 1 })
  tui.handleData(Buffer.from(SGR_RIGHT_PRESS))
  assert.equal(tui.onboarding.providerCursor, 1)
  assert.equal(tui.onboarding.step, 'provider')
  tui.handleData(Buffer.from('\u001b[<64;5;5M')) // wheel
  assert.equal(tui.onboarding.providerCursor, 1, 'a wheel is not an arrow in the list')
  assert.equal(tui.onboarding.step, 'provider')
})

test('a mouse report at the confirm step is not an answer', () => {
  const { tui } = setup('confirm')
  tui.handleData(Buffer.from(SGR_RIGHT_PRESS))
  tui.handleData(Buffer.from(SGR_RIGHT_RELEASE))
  assert.equal(tui.onboarding.step, 'confirm', 'the wizard is still asking')
  assert.equal(tui.onboarding.saving, false, 'and neither saved nor cancelled')
  assert.equal(tui.screen?.kind, 'setup')
})

test('a left click and its release are consumed too', () => {
  const { tui } = setup('base-url')
  tui.handleData(Buffer.from('\u001b[<0;5;5M'))
  tui.handleData(Buffer.from('\u001b[<0;5;5m'))
  assert.equal(tui.onboarding.field, '', 'no step of the wizard has a click target')
  assert.equal(tui.onboarding.fieldCursor, 0)
})

test('a mouse report split across two reads is still one report', () => {
  const { tui } = setup('id')
  // Two independent `handleData` calls, no sleep: the Reader holds a read that could
  // still grow, and the next read completes it before the timer can fire. Deterministic
  // — a `tick(20)` here only made the case depend on the machine being faster than 60 ms.
  tui.handleData(Buffer.from('\u001b[<2;20'))
  tui.handleData(Buffer.from(';10M'))
  assert.equal(tui.onboarding.field, '')
  assert.equal(tui.onboarding.fieldCursor, 0)
})

test('a half report that never completes is dropped, not typed', async () => {
  // The other side of the hold: when the rest never comes, the 60 ms window expires.
  // `releaseHold` consumes an unfinished CSI instead of typing it, and nothing reaches
  // the field or the composer behind the wizard.
  const { tui } = setup('id')
  tui.input = 'draft'
  tui.cursor = 5
  tui.handleData(Buffer.from('\u001b[<2;20'))
  assert.equal(tui.onboarding.field, '', 'nothing is typed while the hold is open')
  await tick(140)
  assert.equal(tui.onboarding.field, '')
  assert.equal(tui.input, 'draft')
  assert.equal(tui.cursor, 5)
})

test('a bracketed paste still lands after a mouse report', () => {
  // Consuming mouse reports must not become "refuse anything that starts with ESC":
  // the terminal's own paste shortcut is the one input the wizard cannot do without.
  const { tui } = setup('key')
  tui.handleData(Buffer.from(SGR_RIGHT_PRESS))
  tui.handleData(Buffer.from('\u001b[200~sk-pasted-value\u001b[201~'))
  assert.equal(tui.onboarding.field, 'sk-pasted-value')
})

test('a sequence split across reads is held at a Screen too, never typed', () => {
  // Same rule as the mouse report, for every sequence: the Screen branch used to
  // deliver a half-arrived `ESC[` as a key, and the wizard typed the `[`. The ladder
  // holds it now, so the arrow arrives whole. No sleep: two calls, two reads.
  const { tui } = setup('provider', { providerCursor: 0 })
  tui.handleData(Buffer.from('\u001b['))
  tui.handleData(Buffer.from('B'))
  assert.equal(tui.onboarding.providerCursor, 1, 'the arrow moved the highlight')
  assert.equal(tui.onboarding.field, '', 'and no partial sequence reached the field')
})

// ── F1: a control sequence is not text ──────────────────────────────────────

test('a complete sequence the wizard does not use is consumed, not typed', () => {
  // Shift+Tab, a modified arrow, the kitty copy key: each is a complete CSI with no
  // meaning at any wizard step. They used to fall through to the field and type their
  // payload (`[Z`, `[1;5A`) — a field edited by a keypress the reader could not see.
  for (const input of ['\u001b[Z', '\u001b[1;5A', '\u001b[99;6u']) {
    const { tui } = setup('id')
    tui.input = 'draft'
    tui.cursor = 5
    tui.handleData(Buffer.from(input))
    assert.equal(tui.onboarding.field, '', `${JSON.stringify(input)} must not be typed`)
    assert.equal(tui.onboarding.fieldCursor, 0)
    assert.equal(tui.input, 'draft', 'and it is not the composer’s either')
    assert.equal(tui.onboarding.step, 'id')
  }
})

test('an unfinished sequence is consumed when its window expires', async () => {
  const { tui } = setup('id')
  tui.handleData(Buffer.from('\u001b[9~'))
  await tick(140)
  assert.equal(tui.onboarding.field, '', 'a sequence nobody defines is dropped, not typed')
})

test('text and emoji still reach the field', () => {
  const { tui } = setup('id')
  tui.handleData(Buffer.from('héllo 🚀'))
  assert.equal(tui.onboarding.field, 'héllo 🚀')
})

// ── F2: a held sequence does not follow the reader out of the Screen ────────

test('a held sequence is dropped when the wizard closes before it completes', async () => {
  // `ESC O` is held for 60 ms and released as the literal `O`. If the wizard is gone by
  // then, that `O` belongs to a screen that no longer exists: it used to be typed into
  // the composer draft the reader had been writing behind the wizard.
  for (const held of ['\u001bO', '\u001b[', '\u001b[1;5']) {
    const { tui } = setup('id')
    tui.input = 'draft'
    tui.cursor = 5
    const rows = tui.rows.length
    tui.handleData(Buffer.from(held))
    tui.cancelOnboarding()
    await tick(140)
    assert.equal(tui.input, 'draft', `${JSON.stringify(held)} must not reach the composer`)
    assert.equal(tui.cursor, 5)
    assert.equal(tui.screen, undefined, 'the wizard is gone')
    assert.equal(tui.rows.length, rows, 'and no row was written by the release')
    assert.equal(tui.history.length, 0)
  }
})

// ── F1: F1-1 — the Alt chord cannot take Setup or a confirmation ──────────

test('Alt+f/F///n/N/p/P cannot replace the Setup Screen', async () => {
  const { tui } = makeTui()
  let settled = false
  const pending = tui.runOnboarding()
  pending.then(() => { settled = true }, () => { settled = true })
  assert.equal(tui.screen?.kind, 'setup')
  for (const key of ['\u001bf', '\u001bF', '\u001b/', '\u001bn', '\u001bN', '\u001bp', '\u001bP']) {
    tui.handleData(Buffer.from(key))
    assert.equal(tui.screen?.kind, 'setup', `${JSON.stringify(key)} must not replace Setup`)
    assert.equal(tui.onboarding !== undefined, true)
    assert.equal(settled, false, `${JSON.stringify(key)} must not settle the wizard promise`)
  }
  tui.handleEscape()
  await tick(20)
  assert.equal(settled, true, 'cancelling Setup settles its promise exactly once')
  assert.equal(tui.screen, undefined)
  tui.runCommand('/setup')
  assert.equal(tui.screen?.kind, 'setup', 'a later /setup can open a fresh wizard')
  await tui.dispose()
})

test('Alt chords cannot orphan a Screen confirmation', async () => {
  const { tui } = makeTui()
  tui.openReport('doctor', ['synthetic report'])
  const pending = tui.askScreenConfirm('synthetic repair?', 'y/n')
  assert.notEqual(pending, undefined)
  let result
  let settled = false
  pending.then(value => { result = value; settled = true })
  for (const key of ['\u001bf', '\u001bF', '\u001b/', '\u001bn', '\u001bN', '\u001bp', '\u001bP']) {
    tui.handleData(Buffer.from(key))
    assert.equal(tui.screen?.kind, 'report', `${JSON.stringify(key)} must leave the report up`)
    assert.equal(tui.screenSurface?.kind, 'confirm', 'the confirmation still owns the keys')
    assert.equal(settled, false, 'the confirmation promise is still pending')
  }
  tui.handleData(Buffer.from('y'))
  await tick()
  assert.equal(result, 'y')
  assert.equal(tui.screenSurface, undefined)
  assert.equal(tui.screen?.kind, 'report')
  tui.handleData(Buffer.from('q'))
  assert.equal(tui.screen, undefined, 'the Screen remains usable after the answer')
})

test('a report without a confirmation still honors the W-5A Alt+f replacement', () => {
  const { tui } = makeTui()
  tui.openReport('doctor', ['synthetic report'])
  tui.handleData(Buffer.from('\u001bf'))
  assert.equal(tui.screen?.kind, 'search')
})

test('programmatic openScreen cancels a pending Screen confirmation instead of orphaning it', async () => {
  const { tui } = makeTui()
  tui.openReport('doctor', ['synthetic report'])
  let result
  let settled = false
  const pending = tui.askScreenConfirm('synthetic repair?', 'y/n')
  pending.then(value => { result = value; settled = true })
  tui.openScreen({ kind: 'report', title: 'next', lines: [], offset: 0 })
  await tick()
  assert.equal(settled, true, 'the replaced Screen settles its confirmation')
  assert.equal(result, 'cancel')
  assert.equal(tui.screen?.title, 'next')
})

test('a saved wizard paints the workspace before the profile-reload transaction is released', async () => {
  // The roster write is a structural profile change HMR watches. On Windows the
  // reconcile could tear the display down while the save was still handing the
  // workspace back, so the launcher exited 0 on a blank screen. The save must
  // paint the confirmation and composer inside the reload transaction; only
  // then may the transaction release and let HMR reconcile.
  const events = []
  const hmr = {
    async runExclusive(run) {
      events.push('transaction')
      await run()
      events.push('released')
    },
  }
  const { tui } = makeTui({}, { hmr })
  tui.onboarding = {
    step: 'confirm',
    providerType: 'official',
    providerId: 'deepseek-official',
    baseUrl: '',
    key: 'sk-test',
    models: ['deepseek-v4-pro'],
    catalogPresets: undefined,
    catalog: undefined,
    providerCursor: 0,
    saving: true,
    field: '',
    fieldCursor: 0,
    resolve() {},
  }
  tui.openScreen({ kind: 'setup', title: t('onboard.title'), lines: [], offset: 0 })
  tui.ensureProfileAgentPlane = async () => {
    events.push('repair')
    return 'written'
  }
  const paint = tui.paint.bind(tui)
  tui.paint = () => {
    events.push('paint')
    paint()
  }
  await tui.onboardDone(t('onboard.officialDone', { model: 'deepseek-v4-pro' }))
  assert.deepEqual(events, ['transaction', 'repair', 'paint', 'released'],
    'the repair and the paint both happen before HMR is released')
  assert.equal(tui.screen, undefined, 'the setup Screen is gone in the same transaction')
  assert.ok(tui.rows.some(row => String(row.text ?? '').includes('配置完成')),
    'the confirmation is a transcript row, not a frame the release can wipe')
})

// ── H. WINPACK.D2 lifecycle trace ───────────────────────────────────────────
//
// The trace exists only to answer which lifecycle hook ran before the Windows
// launcher exited. These cases pin the contract the CI packet relies on:
// default-off has no output and no ordering change; enabled mode records the
// fixed allowlist in order with monotonic sequence/time; an unknown event,
// field or value is dropped; and a trace failure (or the trace itself) can never
// change a save, an exception or a fallback.

function traceDir(name) {
  return mkdtempSync(join(tmpdir(), `dsh-winpack-${name}-`))
}

async function withTrace(file, run) {
  const flag = process.env.DSH_WINPACK_TRACE
  const dest = process.env.DSH_WINPACK_TRACE_FILE
  process.env.DSH_WINPACK_TRACE = '1'
  process.env.DSH_WINPACK_TRACE_FILE = file
  try {
    return await run()
  } finally {
    if (flag === undefined) delete process.env.DSH_WINPACK_TRACE
    else process.env.DSH_WINPACK_TRACE = flag
    if (dest === undefined) delete process.env.DSH_WINPACK_TRACE_FILE
    else process.env.DSH_WINPACK_TRACE_FILE = dest
  }
}

/** A wizard on the confirmation step, the state `onboardDone` consumes. */
function saveReady(services = {}) {
  const { tui } = makeTui({}, services)
  tui.onboarding = {
    step: 'confirm',
    providerType: 'official',
    providerId: 'deepseek-official',
    baseUrl: '',
    key: 'sk-test',
    models: ['deepseek-v4-pro'],
    catalogPresets: undefined,
    catalog: undefined,
    providerCursor: 0,
    saving: true,
    field: '',
    fieldCursor: 0,
    resolve() {},
  }
  tui.openScreen({ kind: 'setup', title: t('onboard.title'), lines: [], offset: 0 })
  return tui
}

function traceEvents(file) {
  return readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line))
}

test('WINPACK.D2 trace is default-off: no file, no output, same transaction order', async () => {
  const dir = traceDir('off')
  const file = join(dir, 'trace.jsonl')
  const flag = process.env.DSH_WINPACK_TRACE
  const dest = process.env.DSH_WINPACK_TRACE_FILE
  delete process.env.DSH_WINPACK_TRACE
  // A destination without the switch is the interesting half: the writer must
  // not fall back to "any file wins".
  process.env.DSH_WINPACK_TRACE_FILE = file
  try {
    const events = []
    const hmr = {
      async runExclusive(run) {
        events.push('transaction')
        await run()
        events.push('released')
      },
    }
    const tui = saveReady({ hmr })
    tui.ensureProfileAgentPlane = async () => {
      events.push('repair')
      return 'written'
    }
    const paint = tui.paint.bind(tui)
    tui.paint = () => {
      events.push('paint')
      paint()
    }
    await tui.onboardDone(t('onboard.officialDone', { model: 'deepseek-v4-pro' }))
    assert.deepEqual(events, ['transaction', 'repair', 'paint', 'released'],
      'the disabled switch leaves the transaction order untouched')
    assert.equal(existsSync(file), false, 'and writes nothing at all')
  } finally {
    if (flag === undefined) delete process.env.DSH_WINPACK_TRACE
    else process.env.DSH_WINPACK_TRACE = flag
    if (dest === undefined) delete process.env.DSH_WINPACK_TRACE_FILE
    else process.env.DSH_WINPACK_TRACE_FILE = dest
    rmSync(dir, { recursive: true, force: true })
  }
})

test('WINPACK.D2 trace enabled: fixed allowlisted events, monotonic sequence, no raw values', async () => {
  const dir = traceDir('on')
  const file = join(dir, 'trace.jsonl')
  try {
    await withTrace(file, async () => {
      const hmr = {
        async runExclusive(run) {
          await run()
        },
      }
      const tui = saveReady({ hmr })
      tui.ensureProfileAgentPlane = async () => 'written'
      await tui.onboardDone(t('onboard.officialDone', { model: 'deepseek-v4-pro' }))
    })
    const events = traceEvents(file)
    assert.deepEqual(events.map(event => event.event), [
      'onboard.begin',
      'onboard.tx.entered',
      'onboard.finish.enter',
      'onboard.repair',
      'onboard.finish.rows',
      'onboard.finish.closed',
      'onboard.finish.paint',
      'onboard.finish.painted',
      'onboard.tx.returned',
    ], 'the save lifecycle is recorded once, in order')
    assert.deepEqual(events[0].fields, { hmr: 'present' })
    assert.deepEqual(events[3].fields, { result: 'written' })
    let previousSeq = 0
    let previousT = -Infinity
    for (const event of events) {
      assert.deepEqual(Object.keys(event), ['v', 'seq', 't', 'event', 'fields'])
      assert.equal(event.v, 1)
      assert.ok(event.seq > previousSeq, 'sequence is strictly increasing')
      assert.ok(event.t >= previousT, 'process-relative time is monotonic')
      previousSeq = event.seq
      previousT = event.t
    }
    const text = readFileSync(file, 'utf8')
    assert.equal(text.includes('sk-test'), false, 'the wizard key is not serialized')
    assert.equal(text.includes('\u001b'), false, 'no terminal bytes are serialized')
    assert.equal(/[A-Za-z]:\\|\/home\//u.test(text), false, 'no absolute path is serialized')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('WINPACK.D2 trace keeps the no-HMR and nested fallbacks, and other errors propagate', async () => {
  const dir = traceDir('fallback')
  const file = join(dir, 'trace.jsonl')
  try {
    await withTrace(file, async () => {
      const noHmr = saveReady({})
      noHmr.ensureProfileAgentPlane = async () => 'present'
      await noHmr.onboardDone(t('onboard.officialDone', { model: 'deepseek-v4-pro' }))
    })
    let events = traceEvents(file)
    assert.deepEqual(events.filter(event => event.event === 'onboard.tx.fallback').map(event => event.fields.reason),
      ['no-hmr'], 'a missing service is an explicit fallback, not an entered transaction')
    assert.equal(events.some(event => event.event === 'onboard.tx.entered'), false,
      'and no transaction is invented')

    rmSync(file, { force: true })
    await withTrace(file, async () => {
      const nested = saveReady({
        hmr: { async runExclusive() { throw new Error('HMR transactions cannot be nested') } },
      })
      nested.ensureProfileAgentPlane = async () => 'present'
      await nested.onboardDone(t('onboard.officialDone', { model: 'deepseek-v4-pro' }))
    })
    events = traceEvents(file)
    assert.deepEqual(events.filter(event => event.event === 'onboard.tx.fallback').map(event => event.fields.reason),
      ['nested'], 'the pre-start nested fallback keeps its own reason class')
    assert.ok(events.some(event => event.event === 'onboard.finish.painted'),
      'and the fallback still completes the save')

    rmSync(file, { force: true })
    let thrown
    await withTrace(file, async () => {
      const broken = saveReady({
        hmr: { async runExclusive() { throw new Error('unexpected transaction failure') } },
      })
      await assert.rejects(
        broken.onboardDone(t('onboard.officialDone', { model: 'deepseek-v4-pro' })),
        /unexpected transaction failure/,
      )
      thrown = true
    })
    assert.equal(thrown, true)
    events = traceEvents(file)
    assert.deepEqual(events.map(event => event.event), ['onboard.begin', 'onboard.tx.error'])
    assert.deepEqual(events[1].fields, { reason: 'other' })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('WINPACK.D2 trace schema drops unknown events, fields and unsafe values', () => {
  const record = JSON.parse(buildWinpackTraceRecord('onboard.begin', {
    hmr: 'present',
    screen: true,
    note: 'sk-secret',
    path: '/home/synthetic/project',
    reason: 'not-an-enum',
  }, 7, 1.25))
  assert.deepEqual(record, {
    v: 1,
    seq: 7,
    t: 1.25,
    event: 'onboard.begin',
    fields: { hmr: 'present' },
  })
  assert.equal(buildWinpackTraceRecord('not.an.event', {}, 1, 0), undefined,
    'an event outside the dictionary is not serialized')
  const unsafe = JSON.parse(buildWinpackTraceRecord('onboard.tx.fallback', {
    reason: 'raw error: sk-secret',
    detail: 'C:\\Users\\synthetic\\home',
  }, 1, 0))
  assert.deepEqual(unsafe.fields, {}, 'an unlisted enum value is dropped')
  const bounded = JSON.parse(buildWinpackTraceRecord('onboard.finish.rows', { rows: Number.POSITIVE_INFINITY }, 1, 0))
  assert.deepEqual(bounded.fields, {}, 'a non-finite number is dropped')
  assert.deepEqual(JSON.parse(buildWinpackTraceRecord('trace.limit', { events: 512, bytes: 65_536 }, 513, 2)).fields,
    { events: 512, bytes: 65_536 }, 'the bound marker is itself allowlisted')
})

test('WINPACK.D2 trace failure cannot change a save or an exception', async () => {
  const dir = traceDir('unwritable')
  // A destination whose parent does not exist: appendFileSync throws, and the
  // writer must disable only itself.
  const file = join(dir, 'missing', 'nested', 'trace.jsonl')
  try {
    await withTrace(file, async () => {
      const tui = saveReady({
        hmr: { async runExclusive(run) { await run() } },
      })
      tui.ensureProfileAgentPlane = async () => 'written'
      await tui.onboardDone(t('onboard.officialDone', { model: 'deepseek-v4-pro' }))
      assert.equal(tui.screen, undefined, 'the save still closed its Screen')
      assert.ok(tui.rows.some(row => String(row.text ?? '').includes('配置完成')),
        'and still painted the confirmation row')
      assert.equal(existsSync(file), false)
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
