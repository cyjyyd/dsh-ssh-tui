/**
 * Fixed-schema observation sideband (DEV091WINOBS1).
 *
 * These are the offline controls the work order requires before any Windows
 * run: default-off is a true no-op, enabled capture is ordered and bounded,
 * malformed input fails closed, and the validator rejects any document that
 * could smuggle a non-schema value into an evidence bundle.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import {
  OBSERVATION_MAX_BYTES,
  OBSERVATION_MAX_EVENTS,
  OBSERVATION_SCHEMA,
  observe,
  observationStateForTests,
  parseObservationText,
  resetObservationForTests,
  summarizeObservation,
} from '../lib/observation.js'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-observation-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function enabledEnv(dir, extra = {}) {
  return { ...process.env, DSH_TUI_OBS: '1', DSH_TUI_OBS_DIR: dir, ...extra }
}

function readLines(file) {
  return readFileSync(file, 'utf8').trimEnd().split('\n').map(line => JSON.parse(line))
}

test('default-off creates no directory and no file', t => {
  const root = tempDir(t)
  const dir = join(root, 'never')
  const saved = {
    obs: process.env.DSH_TUI_OBS,
    dir: process.env.DSH_TUI_OBS_DIR,
    host: process.env.DSH_TUI_HOST,
  }
  try {
    delete process.env.DSH_TUI_OBS
    delete process.env.DSH_TUI_OBS_DIR
    delete process.env.DSH_TUI_HOST
    resetObservationForTests()
    observe('onboard.enter', { hmr: true })
    observe('tui.dispose.enter', { host: true, dialogs: 1 })
    const state = observationStateForTests()
    assert.equal(state.enabled, false)
    assert.equal(state.file, undefined)
    assert.equal(state.events, 0)
    assert.equal(existsSync(dir), false, 'default-off must not create the observation directory')
    assert.throws(() => readFileSync(join(dir, 'x'), 'utf8'))
  } finally {
    for (const [key, value] of [
      ['DSH_TUI_OBS', saved.obs],
      ['DSH_TUI_OBS_DIR', saved.dir],
      ['DSH_TUI_HOST', saved.host],
    ]) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    resetObservationForTests()
  }
})

test('enabled capture is ordered, fixed-schema and summarisable', t => {
  const dir = tempDir(t)
  resetObservationForTests(enabledEnv(dir))
  observe('onboard.enter', { hmr: true })
  observe('onboard.finish.enter')
  observe('onboard.patch.before')
  observe('onboard.patch.after', { outcome: 'written' })
  observe('onboard.paint.before')
  observe('onboard.paint.after')
  observe('onboard.exit', { outcome: 'written' })
  const state = observationStateForTests()
  assert.equal(state.enabled, true)
  assert.equal(state.role, 'launcher')
  assert.equal(state.events, 7)
  assert.ok(state.file)

  const text = readFileSync(state.file, 'utf8')
  const parsed = parseObservationText(text)
  assert.equal(parsed.ok, true)
  assert.equal(parsed.events.length, 7)
  assert.equal(parsed.events[0].schema, OBSERVATION_SCHEMA)
  assert.deepEqual(parsed.events.map(event => event.ev), [
    'onboard.enter',
    'onboard.finish.enter',
    'onboard.patch.before',
    'onboard.patch.after',
    'onboard.paint.before',
    'onboard.paint.after',
    'onboard.exit',
  ])
  assert.deepEqual(parsed.events.map(event => event.seq), [0, 1, 2, 3, 4, 5, 6])
  for (let index = 1; index < parsed.events.length; index += 1) {
    assert.ok(parsed.events[index].t >= parsed.events[index - 1].t, 'monotonic process-local time')
  }
  assert.match(parsed.events[0].proc, /^[0-9a-f]{16}$/u)
  const summary = summarizeObservation(parsed.events)
  assert.deepEqual(summary, {
    events: 7,
    seqStart: 0,
    seqEnd: 6,
    truncated: false,
    counts: {
      'onboard.enter': 1,
      'onboard.finish.enter': 1,
      'onboard.patch.before': 1,
      'onboard.patch.after': 1,
      'onboard.paint.before': 1,
      'onboard.paint.after': 1,
      'onboard.exit': 1,
    },
  })
  // No path, environment, transcript or config text is representable.
  for (const event of parsed.events) {
    assert.deepEqual(Object.keys(event).sort(), ['ev', 'f', 'proc', 'role', 'schema', 'seq', 't'])
    for (const value of Object.values(event.f)) {
      assert.ok(['boolean', 'number', 'string'].includes(typeof value))
      if (typeof value === 'string') assert.match(value, /^[a-z-]+$/u)
    }
  }
})

test('host role is labelled from DSH_TUI_HOST, never inferred from a path', t => {
  const dir = tempDir(t)
  resetObservationForTests(enabledEnv(dir, { DSH_TUI_HOST: '1' }))
  observe('tui.dispose.enter', { host: true, dialogs: 2 })
  const state = observationStateForTests()
  assert.equal(state.role, 'host')
  assert.equal(readLines(state.file)[0].role, 'host')
})

test('an unwritable destination is fail-closed: no throw, no event', t => {
  const root = tempDir(t)
  const blocker = join(root, 'not-a-directory')
  writeFileSync(blocker, 'x')
  resetObservationForTests(enabledEnv(blocker))
  assert.doesNotThrow(() => observe('onboard.enter', { hmr: true }))
  const state = observationStateForTests()
  assert.equal(state.disabled, true)
  assert.equal(state.events, 0)
})

test('the event bound stops at the cap and leaves one truncation marker', t => {
  const dir = tempDir(t)
  resetObservationForTests(enabledEnv(dir))
  for (let index = 0; index < OBSERVATION_MAX_EVENTS + 20; index += 1) {
    observe('onboard.enter', { hmr: index % 2 === 0 })
  }
  const state = observationStateForTests()
  assert.equal(state.truncated, true)
  assert.ok(state.bytes <= OBSERVATION_MAX_BYTES)
  const events = readLines(state.file)
  assert.equal(events.at(-1).ev, 'observation.truncated')
  assert.ok(events.length <= OBSERVATION_MAX_EVENTS + 1)
  assert.equal(events.filter(event => event.ev === 'observation.truncated').length, 1)
  assert.equal(parseObservationText(readFileSync(state.file, 'utf8')).ok, true)
})

test('a field the event does not own drops the event instead of writing it', t => {
  const dir = tempDir(t)
  resetObservationForTests(enabledEnv(dir))
  observe('onboard.enter', { outcome: 'ok' }) // not an allowed field for onboard.enter
  observe('onboard.enter', { hmr: 'yes' }) // wrong primitive
  assert.equal(observationStateForTests().events, 0)
  observe('onboard.enter', { hmr: true })
  const events = readLines(observationStateForTests().file)
  assert.equal(events.length, 1)
  assert.equal(events[0].ev, 'onboard.enter')
})

test('the validator rejects schema, sequence, event and field tampering', () => {
  const good = `${JSON.stringify({
    schema: OBSERVATION_SCHEMA,
    seq: 0,
    t: 1,
    role: 'launcher',
    proc: 'abcdef1234567890',
    ev: 'onboard.enter',
    f: { hmr: true },
  })}\n`
  assert.equal(parseObservationText(good).ok, true)

  const cases = [
    good.replace(OBSERVATION_SCHEMA, 'dsh-ssh-tui/other/v1'),
    good.replace('"seq":0', '"seq":1'),
    good.replace('"ev":"onboard.enter"', '"ev":"onboard.unknown"'),
    good.replace('"f":{"hmr":true}', '"f":{"hmr":true,"path":"C:\\\\secret"}'),
    good.replace('"role":"launcher"', '"role":"other"'),
    good.replace('"proc":"abcdef1234567890"', '"proc":"not-a-nonce"'),
  ]
  for (const value of cases) {
    const result = parseObservationText(value)
    assert.equal(result.ok, false)
    assert.deepEqual(result.events, [])
    assert.match(result.error, /^[a-z-]+$/u)
  }
})


test('only the exact on value and an absolute directory enable capture', t => {
  const root = tempDir(t)
  const relative = `relative-obs-${process.pid}`
  for (const env of [
    { DSH_TUI_OBS: '1', DSH_TUI_OBS_DIR: relative },
    { DSH_TUI_OBS: '0', DSH_TUI_OBS_DIR: join(root, 'off') },
    { DSH_TUI_OBS: 'true', DSH_TUI_OBS_DIR: join(root, 'truthy') },
  ]) {
    resetObservationForTests({ ...process.env, ...env })
    observe('onboard.enter', { hmr: true })
    assert.equal(observationStateForTests().enabled, false)
    assert.equal(existsSync(join(root, 'off')), false)
    assert.equal(existsSync(join(root, 'truthy')), false)
    assert.equal(existsSync(join(process.cwd(), relative)), false)
  }
})

test('a 257th non-marker event and a missing required field are rejected', () => {
  const lines = []
  for (let index = 0; index < 257; index += 1) {
    lines.push(JSON.stringify({
      schema: OBSERVATION_SCHEMA,
      seq: index,
      t: index,
      role: 'host',
      proc: 'abcdef1234567890',
      ev: 'onboard.enter',
      f: { hmr: true },
    }))
  }
  const tooMany = parseObservationText(`${lines.join('\n')}\n`)
  assert.equal(tooMany.ok, false)
  assert.equal(tooMany.error, 'too-many-events')
  const missing = parseObservationText(`${JSON.stringify({
    schema: OBSERVATION_SCHEMA,
    seq: 0,
    t: 1,
    role: 'host',
    proc: 'abcdef1234567890',
    ev: 'relay.exit',
    f: { reason: 'goodbye' },
  })}\n`)
  assert.equal(missing.ok, false)
  assert.equal(missing.error, 'field-required')
})

test('process exit is recorded synchronously in the child process', t => {
  const dir = tempDir(t)
  const script = `
    import { observe } from ${JSON.stringify(pathToFileURL(join(ROOT, 'lib/observation.js')).href)}
    observe('onboard.enter', { hmr: false })
    process.exit(7)
  `
  const child = spawnSync(process.execPath, ['--input-type=module', '--eval', script], {
    encoding: 'utf8',
    env: enabledEnv(dir),
  })
  assert.equal(child.status, 7)
  const name = readdirSync(dir).find(entry => entry.startsWith('obs-launcher-'))
  assert.ok(name)
  const events = parseObservationText(readFileSync(join(dir, name), 'utf8'))
  assert.equal(events.ok, true)
  assert.deepEqual(events.events.map(event => event.ev), ['onboard.enter', 'process.exit'])
  assert.equal(events.events[1].f.code, 7)
})
