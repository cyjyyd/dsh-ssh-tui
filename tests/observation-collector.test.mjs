/**
 * Collector admission controls for DEV091-MAIN.WINRC2.OBS.F1 (#94).
 *
 * These exercise the offline observation collector directly (the probe only
 * invokes it with `PROBE_OBS_DIR` set): the four real admission counterexamples
 * from the W1 review, plus the empty/malformed negative controls and a valid
 * complete target bundle. No PTY, provider, credential or production Home is
 * involved.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  collectObservationEvidence,
  OBSERVATION_BUNDLE_SCHEMA,
  REQUIRED_OBSERVATION_COVERAGE,
} from '../scripts/observation-collector.mjs'
import { OBSERVATION_SCHEMA } from '../lib/observation.js'

const A = 'aaaaaaaaaaaaaaaa'
const B = 'bbbbbbbbbbbbbbbb'
const C = 'cccccccccccccccc'
const D = 'dddddddddddddddd'

const HOST_EVENTS = [
  ['onboard.finish.enter', {}],
  ['onboard.patch.before', {}],
  ['onboard.patch.after', { outcome: 'written' }],
  ['onboard.paint.before', {}],
  ['onboard.paint.after', {}],
  ['onboard.exit', { outcome: 'written' }],
  ['tui.dispose.enter', { host: true, dialogs: 0 }],
  ['tui.dispose.exit', {}],
]
const LAUNCHER_EVENTS = [
  ['relay.start', { announce: false }],
  ['relay.exit', { reason: 'goodbye', elapsedMs: 1200, recovered: false }],
  ['launcher.exit.request', { code: 0, reason: 'goodbye' }],
]
const WIZARD_LAUNCHER_EVENTS = [
  ['relay.start', { announce: false }],
  ['launcher.exit.request', { code: 0, reason: 'goodbye' }],
]

function tempDir(t, prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function lines(role, proc, events) {
  return `${events.map(([ev, f], seq) => JSON.stringify({
    schema: OBSERVATION_SCHEMA,
    seq,
    t: seq * 10,
    role,
    proc,
    ev,
    f,
  })).join('\n')}\n`
}

function writeFile(root, phase, name, text) {
  mkdirSync(join(root, phase), { recursive: true })
  writeFileSync(join(root, phase, name), text)
}

/** The four process files the exercised first-run → resumed-save path writes. */
function completeFiles() {
  return [
    ['first-run', `obs-host-${A}.jsonl`, lines('host', A, [['onboard.enter', { hmr: true }]])],
    ['first-run', `obs-launcher-${B}.jsonl`, lines('launcher', B, WIZARD_LAUNCHER_EVENTS)],
    ['resumed-save', `obs-host-${C}.jsonl`, lines('host', C, HOST_EVENTS)],
    ['resumed-save', `obs-launcher-${D}.jsonl`, lines('launcher', D, LAUNCHER_EVENTS)],
  ]
}

async function collect(t, files, options = {}) {
  const root = tempDir(t, 'dsh-obs-collector-root-')
  const bundle = tempDir(t, 'dsh-obs-collector-bundle-')
  for (const [phase, name, text] of files) writeFile(root, phase, name, text)
  if (options.summaryBlocker === true) mkdirSync(join(bundle, 'observation-summary.json'))
  const summary = await collectObservationEvidence(bundle, options.configError === true ? undefined : root, options.configError === true ? 'relative-path' : undefined)
  return { root, bundle, summary }
}

function readSummary(bundle) {
  return JSON.parse(readFileSync(join(bundle, 'observation-summary.json'), 'utf8'))
}

test('required coverage is the exercised first-run and target resumed-save host/launcher pairs', () => {
  assert.deepEqual(REQUIRED_OBSERVATION_COVERAGE, [
    { phase: 'first-run', role: 'host' },
    { phase: 'first-run', role: 'launcher' },
    { phase: 'resumed-save', role: 'host' },
    { phase: 'resumed-save', role: 'launcher' },
  ])
})

test('RED a: first-run host only is PARTIAL, never CAPTURED', async t => {
  const files = [['first-run', `obs-host-${A}.jsonl`, lines('host', A, [['onboard.enter', { hmr: true }]])]]
  const { bundle, summary } = await collect(t, files)
  assert.equal(summary.state, 'PARTIAL')
  assert.notEqual(summary.state, 'CAPTURED')
  assert.ok(summary.missing.includes('resumed-save:host'), `missing target host: ${summary.missing.join(',')}`)
  assert.ok(summary.missing.includes('resumed-save:launcher'), `missing target launcher: ${summary.missing.join(',')}`)
  assert.equal(summary.files.length, 1)
  assert.equal(readSummary(bundle).state, 'PARTIAL')
  assert.ok(existsSync(join(bundle, `observation-first-run-obs-host-${A}.jsonl`)), 'safe earlier evidence is preserved')
})

test('RED b: truncated resumed-save evidence is PARTIAL and still preserved', async t => {
  const events = [
    ['onboard.enter', { hmr: true }],
    ['observation.truncated', { dropped: 4 }],
  ]
  const files = [['resumed-save', `obs-host-${A}.jsonl`, lines('host', A, events)]]
  const { bundle, summary } = await collect(t, files)
  assert.equal(summary.state, 'PARTIAL')
  assert.notEqual(summary.state, 'CAPTURED')
  assert.equal(summary.files.length, 1)
  assert.equal(summary.files[0].truncated, true)
  assert.ok(summary.missing.includes('resumed-save:host'), 'a truncated file cannot satisfy the required pair')
  assert.ok(summary.missing.includes('resumed-save:launcher'))
  const copied = join(bundle, `observation-resumed-save-obs-host-${A}.jsonl`)
  assert.ok(existsSync(copied), 'admissible partial bytes are preserved')
  assert.match(summary.files[0].sha256, /^[0-9a-f]{64}$/u)
})

test('RED c: filename role/nonce must match the parsed record identity', async t => {
  const cases = [
    ['role', `obs-launcher-${C}.jsonl`, lines('host', C, HOST_EVENTS)],
    ['nonce', `obs-host-${C}.jsonl`, lines('host', D, HOST_EVENTS)],
  ]
  for (const [kind, name, text] of cases) {
    const { bundle, summary } = await collect(t, [['resumed-save', name, text]])
    assert.equal(summary.state, 'INVALID', `${kind} mismatch must be INVALID`)
    assert.ok(summary.errors.includes('resumed-save:identity-mismatch'), `${kind} mismatch class: ${summary.errors.join(',')}`)
    assert.equal(summary.files.length, 0)
    assert.equal(readdirSync(bundle).filter(entry => entry.startsWith('observation-resumed-save-')).length, 0,
      'identity-inconsistent bytes are never copied')
  }
})

test('RED d: a summary write failure fails admission despite complete evidence', async t => {
  const { bundle, summary } = await collect(t, completeFiles(), { summaryBlocker: true })
  assert.equal(summary.state, 'INVALID')
  assert.notEqual(summary.state, 'CAPTURED')
  assert.ok(summary.errors.includes('summary-write-failed'), `errors: ${summary.errors.join(',')}`)
  assert.ok(existsSync(join(bundle, 'observation-summary.json')))
  const evidence = readdirSync(bundle).filter(entry => entry.startsWith('observation-') && entry.endsWith('.jsonl'))
  assert.equal(evidence.length, 4, 'safe evidence is copied even when the manifest cannot be written')
})

test('empty and malformed controls are UNKNOWN/INVALID, never CAPTURED', async t => {
  const empty = await collect(t, [])
  assert.equal(empty.summary.state, 'EMPTY')
  assert.equal(empty.summary.missing.length, 4)
  assert.equal(readSummary(empty.bundle).state, 'EMPTY')

  const malformed = await collect(t, [['resumed-save', `obs-host-${A}.jsonl`, '{not json}\n']])
  assert.equal(malformed.summary.state, 'INVALID')
  assert.ok(malformed.summary.errors.includes('resumed-save:invalid-json'))
})

test('valid complete evidence is CAPTURED, with the manifest recording coverage', async t => {
  const { bundle, summary } = await collect(t, completeFiles())
  assert.equal(summary.state, 'CAPTURED')
  assert.deepEqual(summary.missing, [])
  assert.equal(summary.hmrBoundary, 'NOT_MEASURED')
  assert.equal(summary.files.length, 4)
  const roles = summary.files.map(entry => `${entry.phase}:${entry.role}`).sort()
  assert.deepEqual(roles, ['first-run:host', 'first-run:launcher', 'resumed-save:host', 'resumed-save:launcher'])
  for (const entry of summary.files) {
    const bytes = readFileSync(join(bundle, entry.file))
    assert.equal(createHash('sha256').update(bytes).digest('hex'), entry.sha256)
  }
  const written = readSummary(bundle)
  assert.equal(written.schema, OBSERVATION_BUNDLE_SCHEMA)
  assert.equal(written.state, 'CAPTURED')
  assert.deepEqual(written.missing, [])
  assert.deepEqual(written.required, summary.required)
})

test('optional configured-boot phase/role evidence is preserved without being required', async t => {
  const files = [
    ...completeFiles(),
    ['configured-boot', `obs-host-${A}.jsonl`, lines('host', A, HOST_EVENTS)],
    ['configured-boot', `obs-launcher-${B}.jsonl`, lines('launcher', B, LAUNCHER_EVENTS)],
  ]
  const { summary } = await collect(t, files)
  assert.equal(summary.state, 'CAPTURED')
  assert.equal(summary.files.length, 6)
  assert.deepEqual(summary.missing, [])
})

test('a relative observation root is INVALID, not a silent capture', async t => {
  const { summary } = await collect(t, [], { configError: true })
  assert.equal(summary.state, 'INVALID')
  assert.ok(summary.errors.includes('relative-path'))
})
