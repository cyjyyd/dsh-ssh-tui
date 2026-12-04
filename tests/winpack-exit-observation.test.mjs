import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SCRIPT = join(REPO, 'scripts', 'tui-setup-probe.mjs')
const HELPER = join(REPO, 'scripts', 'winpack-exit-observation.mjs')

let cached
async function helper() {
  if (cached === undefined) cached = await import(HELPER)
  return cached
}
const tmp = prefix => mkdtempSync(join(tmpdir(), prefix))
const writeChild = (dir, name, body) => {
  const file = join(dir, name)
  writeFileSync(file, body)
  return file
}
const run = (file, timeout = 800) => spawnSync(process.execPath, [file], {
  encoding: 'utf8', timeout, killSignal: 'SIGKILL', windowsHide: true,
})

// RED baseline: the existing boundary evidence is only `status`. These two
// outcomes are indistinguishable in that one field, which is exactly why the
// packed probe logged "exited null" without saying why.
test('RED gap: status-only boundary cannot tell timeout from ENOENT', () => {
  const dir = tmp('exitobs-gap-')
  try {
    const hang = writeChild(dir, 'marker-hang.mjs',
      "process.stdout.write('SUCCESS-MARKER\\n');setInterval(()=>{},1000)\n")
    const timeout = run(hang)
    const missing = spawnSync(join(dir, 'does-not-exist'), [], { encoding: 'utf8', windowsHide: true })
    assert.equal(timeout.status, null)
    assert.equal(missing.status, null)
    assert.equal(timeout.signal, 'SIGKILL')
    assert.equal(timeout.error?.code, 'ETIMEDOUT')
    assert.equal(missing.signal, null)
    assert.equal(missing.error?.code, 'ENOENT')
    assert.equal(String(timeout.stdout).includes('SUCCESS-MARKER'), true)
    assert.ok(timeout.error !== undefined && missing.error !== undefined)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('classifySpawnResult separates marker-hang, blocking exit, ENOENT, and clean 0/7', async () => {
  const { classifySpawnResult } = await helper()
  const dir = tmp('exitobs-classify-')
  try {
    const markerHang = writeChild(dir, 'marker-hang.mjs',
      "process.stdout.write('SUCCESS-MARKER\\n');setInterval(()=>{},1000)\n")
    const blocking = writeChild(dir, 'blocking-exit.mjs',
      "process.stdout.write('SUCCESS-MARKER\\n');process.on('exit',()=>{const end=Date.now()+8000;while(Date.now()<end){}});process.exit(0)\n")
    const clean0 = writeChild(dir, 'clean0.mjs', 'process.exit(0)\n')
    const clean7 = writeChild(dir, 'clean7.mjs', 'process.exit(7)\n')
    const explicit = writeChild(dir, 'explicit.mjs',
      "process.stdout.write('SUCCESS-MARKER\\n');process.exit(0)\n")

    const timeout = classifySpawnResult(run(markerHang))
    assert.deepEqual(timeout, { code: null, signal: 'SIGKILL', errorCategory: 'ETIMEDOUT', observation: 'OBSERVED' })
    const blocked = classifySpawnResult(run(blocking))
    assert.deepEqual(blocked, { code: null, signal: 'SIGKILL', errorCategory: 'ETIMEDOUT', observation: 'OBSERVED' })
    const enoent = classifySpawnResult(spawnSync(join(dir, 'does-not-exist'), [], {
      encoding: 'utf8', windowsHide: true,
    }))
    assert.deepEqual(enoent, { code: null, signal: null, errorCategory: 'ENOENT', observation: 'OBSERVED' })
    assert.deepEqual(classifySpawnResult(run(clean0)),
      { code: 0, signal: null, errorCategory: 'NONE', observation: 'OBSERVED' })
    assert.deepEqual(classifySpawnResult(run(clean7)),
      { code: 7, signal: null, errorCategory: 'NONE', observation: 'OBSERVED' })
    assert.deepEqual(classifySpawnResult(run(explicit)),
      { code: 0, signal: null, errorCategory: 'NONE', observation: 'OBSERVED' })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('success marker without an observed exit is UNKNOWN, never a synthesized order', async () => {
  const { createExitObservation, validateExitObservation } = await helper()
  const clock = () => 1_000
  const observation = createExitObservation({
    producer: 'tui-setup-probe',
    now: () => 1_000 + clock() * 10,
    wallClock: () => new Date('2026-12-02T22:00:00.000Z'),
  })
  observation.record('probe.success.marker')
  observation.requestExit(0)
  const document = observation.document()
  assert.equal(document.observation, 'UNKNOWN')
  assert.equal(document.ordering, 'UNKNOWN')
  assert.equal(document.exit.requested, true)
  assert.equal(document.exit.requestCode, 0)
  assert.equal(document.exit.observed, false)
  assert.equal(document.exit.code, null)
  assert.equal(document.exit.elapsedMs, null)
  assert.equal(document.identity.state, 'NOT_MEASURED')
  validateExitObservation(document)

  observation.observeExit({ code: 0, signal: null, errorCategory: 'NONE' })
  const complete = observation.document()
  assert.equal(complete.observation, 'OBSERVED')
  assert.equal(complete.ordering, 'SAME_PROCESS')
  assert.equal(complete.exit.observed, true)
  assert.equal(complete.exit.code, 0)
  validateExitObservation(complete)
})

test('wrapper spawn/exit/error/cleanup boundaries pair and stay monotonic', async () => {
  const { createExitObservation, classifySpawnResult, validateExitObservation } = await helper()
  const dir = tmp('exitobs-wrapper-')
  try {
    const hang = writeChild(dir, 'marker-hang.mjs',
      "process.stdout.write('SUCCESS-MARKER\\n');setInterval(()=>{},1000)\n")
    let tick = 0
    const observation = createExitObservation({
      producer: 'artifact-smoke',
      now: () => 100 + (tick++),
      wallClock: () => new Date('2026-12-02T22:00:00.000Z'),
    })
    observation.record('wrapper.spawn', { pair: 'wrapper.exit', subject: 'tui-setup-probe' })
    const result = run(hang)
    const classified = classifySpawnResult(result)
    observation.record('wrapper.exit', {
      pair: 'wrapper.spawn', subject: 'tui-setup-probe', ...classified,
    })
    observation.record('wrapper.error', {
      pair: 'wrapper.spawn', subject: 'tui-setup-probe', errorCategory: classified.errorCategory,
    })
    observation.record('wrapper.cleanup')
    const document = observation.document()
    validateExitObservation(document)
    const spawn = document.events.find(event => event.event === 'wrapper.spawn')
    const exit = document.events.find(event => event.event === 'wrapper.exit')
    assert.equal(spawn.pair, 'wrapper.exit')
    assert.equal(exit.pair, 'wrapper.spawn')
    assert.equal(exit.errorCategory, 'ETIMEDOUT')
    assert.equal(exit.code, null)
    assert.equal(exit.signal, 'SIGKILL')
    assert.ok(document.events.every((event, index, all) => index === 0 || event.elapsedMs >= all[index - 1].elapsedMs))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('schema fails closed on missing, unknown, oversize, duplicate, non-monotonic, pair and canary input', async () => {
  const {
    createExitObservation, validateExitObservation, assertNoSecretCanary,
    EXIT_OBSERVATION_MAX_BYTES,
  } = await helper()
  let tick = 0
  const make = () => {
    tick = 0
    const observation = createExitObservation({
      producer: 'artifact-smoke',
      now: () => 10 * tick++,
      wallClock: () => new Date('2026-12-02T22:00:00.000Z'),
    })
    observation.record('wrapper.spawn', { pair: 'wrapper.exit', subject: 'tui-setup-probe' })
    observation.record('wrapper.exit', {
      pair: 'wrapper.spawn', subject: 'tui-setup-probe',
      code: 0, signal: null, errorCategory: 'NONE', observation: 'OBSERVED',
    })
    return observation.document()
  }
  const valid = make()
  validateExitObservation(valid)

  assert.throws(() => validateExitObservation('x'.repeat(EXIT_OBSERVATION_MAX_BYTES + 1)), /oversize/u)

  const unknown = structuredClone(valid)
  unknown.rawPath = 'C:\\Users\\alice\\node-pty\\pty.node'
  assert.throws(() => validateExitObservation(unknown), /unknown-key/u)

  const duplicate = `{"schema":"dup",${JSON.stringify(valid).slice(1)}`
  assert.throws(() => validateExitObservation(duplicate), /duplicate-key/u)

  const badEvent = structuredClone(valid)
  badEvent.events[0].event = 'wrapper.teleport'
  assert.throws(() => validateExitObservation(badEvent), /invalid-event/u)

  const unpaired = structuredClone(valid)
  unpaired.events[1].pair = 'wrapper.cleanup'
  assert.throws(() => validateExitObservation(unpaired), /unpaired/u)

  const nonMonotonic = structuredClone(valid)
  nonMonotonic.events[0].elapsedMs = 5
  nonMonotonic.events[1].elapsedMs = 0
  assert.throws(() => validateExitObservation(nonMonotonic), /non-monotonic/u)

  const falseObservation = structuredClone(valid)
  falseObservation.observation = 'OBSERVED'
  falseObservation.exit.observed = true
  falseObservation.exit.code = 0
  falseObservation.exit.errorCategory = 'NONE'
  falseObservation.ordering = 'SAME_PROCESS'
  falseObservation.events = [valid.events[0]]
  assert.throws(() => validateExitObservation(falseObservation), /exit-state/u)

  assert.throws(() => assertNoSecretCanary('sk-' + 'a'.repeat(24)), /secret-canary/u)
  assert.throws(() => assertNoSecretCanary('-----BEGIN OPENSSH PRIVATE KEY-----'), /secret-canary/u)
})

test('writer/reader use the exact fixed filename and reject symlink, traversal and missing files', async () => {
  const {
    createExitObservation, writeExitObservation, readExitObservationFile,
    EXIT_OBSERVATION_DIR, EXIT_OBSERVATION_FILE,
  } = await helper()
  const base = tmp('exitobs-store-')
  try {
    const observation = createExitObservation({
      producer: 'artifact-smoke',
      now: () => 0,
      wallClock: () => new Date('2026-12-02T22:00:00.000Z'),
    })
    const written = writeExitObservation({ baseDir: base, document: observation.document(), producer: 'artifact-smoke' })
    assert.equal(written.file, join(base, EXIT_OBSERVATION_DIR, 'artifact-smoke', EXIT_OBSERVATION_FILE))
    const read = readExitObservationFile({ baseDir: base, producer: 'artifact-smoke' })
    assert.equal(read.producer, 'artifact-smoke')

    assert.throws(() => readExitObservationFile({ baseDir: base, producer: '../escape' }), /unsafe-producer/u)
    assert.throws(() => readExitObservationFile({ baseDir: base, producer: 'linked' }), /unsafe-producer/u)

    const other = join(base, EXIT_OBSERVATION_DIR, 'tui-setup-probe')
    mkdirSync(other, { recursive: true })
    symlinkSync(written.file, join(other, EXIT_OBSERVATION_FILE))
    assert.throws(() => readExitObservationFile({ baseDir: base, producer: 'tui-setup-probe' }), /symlink/u)
    assert.throws(() => readExitObservationFile({ baseDir: base, producer: 'tui-probe' }), /unsafe-producer/u)
    assert.throws(() => readExitObservationFile({ baseDir: join(base, 'missing'), producer: 'artifact-smoke' }), /missing/u)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('node-pty identity is measured only from an existing load, otherwise NOT_MEASURED', async () => {
  const { measureLoadedNodePtyIdentity } = await helper()
  const base = tmp('exitobs-pty-')
  try {
    const native = join(base, 'node-pty', 'build', 'Release', 'pty.node')
    mkdirSync(dirname(native), { recursive: true })
    writeFileSync(native, 'synthetic-native-bytes')
    writeFileSync(join(base, 'node-pty', 'package.json'),
      `${JSON.stringify({ name: 'node-pty', version: '1.2.0-beta.15' })}\n`)
    const measured = measureLoadedNodePtyIdentity({
      cache: { [native]: { filename: native } },
    })
    assert.equal(measured.state, 'MEASURED')
    assert.equal(measured.version, '1.2.0-beta.15')
    assert.match(measured.sha256, /^[0-9a-f]{64}$/u)

    assert.deepEqual(measureLoadedNodePtyIdentity({ cache: {} }), { state: 'NOT_MEASURED' })
    assert.deepEqual(measureLoadedNodePtyIdentity({
      cache: { [join(base, 'node-pty', 'lib', 'index.js')]: { filename: join(base, 'node-pty', 'lib', 'index.js') } },
    }), { state: 'NOT_MEASURED' })

    const link = join(base, 'node-pty', 'build', 'Release', 'link.node')
    symlinkSync(native, link)
    assert.deepEqual(measureLoadedNodePtyIdentity({ cache: { [link]: { filename: link } } }),
      { state: 'NOT_MEASURED' })
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('success marker and exit request persist even when no exit observation follows', async () => {
  const { readExitObservationFile } = await helper()
  const base = tmp('exitobs-persist-')
  try {
    const helperUrl = JSON.stringify(pathToFileURL(HELPER).href)
    const markerDir = join(base, 'marker')
    const marker = writeChild(base, 'marker-only.mjs', `
      import { createExitObservation, writeExitObservation } from ${helperUrl}
      const observation = createExitObservation({ producer: 'tui-setup-probe' })
      observation.record('probe.success.marker')
      writeExitObservation({ baseDir: process.env.PROBE_DIAG_DIR, document: observation.document(), producer: 'tui-setup-probe' })
      process.stdout.write('SUCCESS-MARKER\\n')
      setInterval(() => {}, 1000)
    `)
    const markerRun = spawnSync(process.execPath, [marker], {
      encoding: 'utf8', timeout: 800, killSignal: 'SIGKILL', windowsHide: true,
      env: { ...process.env, PROBE_DIAG_DIR: markerDir },
    })
    assert.equal(markerRun.status, null)
    assert.equal(String(markerRun.stdout).includes('SUCCESS-MARKER'), true)
    const markerDocument = readExitObservationFile({ baseDir: markerDir, producer: 'tui-setup-probe' })
    assert.equal(markerDocument.observation, 'UNKNOWN')
    assert.equal(markerDocument.ordering, 'UNKNOWN')
    assert.equal(markerDocument.exit.requested, false)
    assert.equal(markerDocument.exit.observed, false)
    assert.equal(markerDocument.events.at(-1).event, 'probe.success.marker')

    const requestDir = join(base, 'request')
    const request = writeChild(base, 'request-blocked.mjs', `
      import { createExitObservation, writeExitObservation } from ${helperUrl}
      const observation = createExitObservation({ producer: 'tui-setup-probe' })
      observation.requestExit(0)
      writeExitObservation({ baseDir: process.env.PROBE_DIAG_DIR, document: observation.document(), producer: 'tui-setup-probe' })
      process.on('exit', () => { const end = Date.now() + 8000; while (Date.now() < end) {} })
      process.exit(0)
    `)
    const requestRun = spawnSync(process.execPath, [request], {
      encoding: 'utf8', timeout: 800, killSignal: 'SIGKILL', windowsHide: true,
      env: { ...process.env, PROBE_DIAG_DIR: requestDir },
    })
    assert.equal(requestRun.status, null)
    const requestDocument = readExitObservationFile({ baseDir: requestDir, producer: 'tui-setup-probe' })
    assert.equal(requestDocument.observation, 'UNKNOWN')
    assert.equal(requestDocument.ordering, 'UNKNOWN')
    assert.equal(requestDocument.exit.requested, true)
    assert.equal(requestDocument.exit.requestCode, 0)
    assert.equal(requestDocument.exit.observed, false)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('duplicate-key scanner decodes keys before comparison and fails closed on bad escapes', async () => {
  const { createExitObservation, validateExitObservation } = await helper()
  let tick = 0
  const observation = createExitObservation({
    producer: 'artifact-smoke',
    now: () => 10 * tick++,
    wallClock: () => new Date('2026-12-02T22:00:00.000Z'),
  })
  observation.record('wrapper.spawn', { pair: 'wrapper.exit', subject: 'tui-setup-probe' })
  observation.record('wrapper.exit', {
    pair: 'wrapper.spawn', subject: 'tui-setup-probe',
    code: 0, signal: null, errorCategory: 'NONE', observation: 'OBSERVED',
  })
  const raw = JSON.stringify(observation.document())

  // Escape-equivalent duplicate at the root: JSON.parse keeps the later member,
  // so the raw scanner must decode before it decides whether the key repeated.
  const escaped = `{"produc\\u0065r":"harmless",${raw.slice(1)}`
  assert.throws(() => validateExitObservation(escaped), /duplicate-key/u)

  // Nested object: the same check must apply at every object depth.
  const nested = raw.replace('"identity":{"state":"NOT_MEASURED"}',
    '"identity":{"st\\u0061te":"NOT_MEASURED","state":"NOT_MEASURED"}')
  assert.notEqual(nested, raw)
  assert.throws(() => validateExitObservation(nested), /duplicate-key/u)

  // Different spellings of the same quoted character are one decoded key.
  assert.throws(() => validateExitObservation('{"a\\"b":1,"a\\u0022b":2}'), /duplicate-key/u)
  assert.throws(() => validateExitObservation('{"bad\\x":1}'), /malformed-json/u)
  assert.throws(() => validateExitObservation('{"bad\\u12":1}'), /malformed-json/u)

  // A literal duplicate is still rejected, and one escaped spelling alone is valid.
  assert.throws(() => validateExitObservation(`{"schema":"dup",${raw.slice(1)}`), /duplicate-key/u)
  validateExitObservation(raw.replace('"producer":', '"produc\\u0065r":'))
})

test('wrapper invocations are ordered and consumed one-to-one', async () => {
  const { createExitObservation, validateExitObservation } = await helper()
  let tick = 0
  const make = records => {
    tick = 0
    const observation = createExitObservation({
      producer: 'artifact-smoke',
      now: () => 10 * tick++,
      wallClock: () => new Date('2026-12-02T22:00:00.000Z'),
    })
    for (const [event, fields] of records) observation.record(event, { ...fields })
    return observation.document()
  }
  const spawn = subject => ['wrapper.spawn', { pair: 'wrapper.exit', subject }]
  const exit = subject => ['wrapper.exit', {
    pair: 'wrapper.spawn', subject,
    code: 0, signal: null, errorCategory: 'NONE', observation: 'OBSERVED',
  }]
  const error = subject => ['wrapper.error', { pair: 'wrapper.spawn', subject, errorCategory: 'OTHER' }]

  validateExitObservation(make([spawn('tui-setup-probe'), exit('tui-setup-probe')]))
  validateExitObservation(make([
    spawn('tui-setup-probe'), exit('tui-setup-probe'),
    spawn('tui-setup-probe'), exit('tui-setup-probe'),
  ]))
  validateExitObservation(make([spawn('tui-setup-probe'), exit('tui-setup-probe'), error('tui-setup-probe')]))
  validateExitObservation(make([spawn('tui-setup-probe'), error('tui-setup-probe')]))
  validateExitObservation(make([
    spawn('tui-setup-probe'), exit('tui-setup-probe'),
    spawn('tui-paste-probe'), exit('tui-paste-probe'),
  ]))

  assert.throws(() => validateExitObservation(make([exit('tui-setup-probe'), spawn('tui-setup-probe')])), /unpaired/u)
  assert.throws(() => validateExitObservation(make([
    spawn('tui-setup-probe'), spawn('tui-setup-probe'), exit('tui-setup-probe'),
  ])), /unpaired/u)
  assert.throws(() => validateExitObservation(make([
    spawn('tui-setup-probe'), exit('tui-setup-probe'), exit('tui-setup-probe'),
  ])), /unpaired/u)
  assert.throws(() => validateExitObservation(make([spawn('tui-setup-probe'), exit('tui-paste-probe')])), /unpaired/u)
  assert.throws(() => validateExitObservation(make([spawn('tui-setup-probe')])), /unpaired/u)
  assert.throws(() => validateExitObservation(make([
    spawn('tui-setup-probe'), error('tui-setup-probe'), exit('tui-setup-probe'),
  ])), /unpaired/u)
  assert.throws(() => validateExitObservation(make([
    spawn('tui-setup-probe'), exit('tui-setup-probe'), error('tui-setup-probe'), error('tui-setup-probe'),
  ])), /unpaired/u)
  assert.throws(() => validateExitObservation(make([
    spawn('tui-setup-probe'), spawn('tui-paste-probe'), exit('tui-paste-probe'),
  ])), /unpaired/u)
})

test('outer request/observed are unique and ordered; partial documents stay UNKNOWN', async () => {
  const { createExitObservation, validateExitObservation } = await helper()
  const make = steps => {
    let tick = 0
    const observation = createExitObservation({
      producer: 'tui-setup-probe',
      now: () => 10 * tick++,
      wallClock: () => new Date('2026-12-02T22:00:00.000Z'),
    })
    for (const step of steps) step(observation)
    return observation.document()
  }
  const request = observation => observation.requestExit(0)
  const observed = observation => observation.observeExit({ code: 0, signal: null, errorCategory: 'NONE' })
  const marker = observation => observation.record('probe.success.marker')

  const normal = make([request, observed])
  validateExitObservation(normal)
  assert.equal(normal.observation, 'OBSERVED')
  assert.equal(normal.ordering, 'SAME_PROCESS')

  const requestOnly = make([request])
  validateExitObservation(requestOnly)
  assert.equal(requestOnly.observation, 'UNKNOWN')
  assert.equal(requestOnly.ordering, 'UNKNOWN')

  const observedOnly = make([observed])
  validateExitObservation(observedOnly)
  assert.equal(observedOnly.observation, 'OBSERVED')
  assert.equal(observedOnly.ordering, 'UNKNOWN')

  const markerOnly = make([marker])
  validateExitObservation(markerOnly)
  assert.equal(markerOnly.observation, 'UNKNOWN')
  assert.equal(markerOnly.ordering, 'UNKNOWN')

  const markerThenRequest = make([marker, request])
  validateExitObservation(markerThenRequest)
  assert.equal(markerThenRequest.ordering, 'UNKNOWN')

  // The builder's label is not evidence: validation must reject the reversal
  // even though document() reported SAME_PROCESS from mere presence.
  const reversed = make([observed, request])
  assert.equal(reversed.ordering, 'SAME_PROCESS')
  assert.throws(() => validateExitObservation(reversed), /exit-state/u)

  assert.throws(() => validateExitObservation(make([request, request, observed])), /exit-state/u)
  assert.throws(() => validateExitObservation(make([request, observed, observed])), /exit-state/u)
  assert.throws(() => validateExitObservation(make([request, request])), /exit-state/u)
})

test('probe hook is default-off and writes only when explicitly enabled', {
  skip: !existsSync(join(REPO, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js'))
    || !existsSync(join(REPO, 'lib', 'platform.js')),
}, () => {
  const base = tmp('exitobs-hook-')
  try {
    const diag = join(base, 'diag')
    const disabled = spawnSync(process.execPath, [SCRIPT, '--help'], {
      encoding: 'utf8', timeout: 20_000, windowsHide: true,
      env: { ...process.env, PROBE_DIAG_DIR: diag, PROBE_WINPACK_EXIT_OBS: '' },
    })
    assert.equal(disabled.status, 0, disabled.stderr)
    assert.equal(existsSync(join(diag, 'winpack-exit-observation')), false)

    const enabled = spawnSync(process.execPath, [SCRIPT, '--help'], {
      encoding: 'utf8', timeout: 20_000, windowsHide: true,
      env: { ...process.env, PROBE_DIAG_DIR: diag, PROBE_WINPACK_EXIT_OBS: '1' },
    })
    assert.equal(enabled.status, 0, enabled.stderr)
    assert.match(String(enabled.stdout), /usage:/u)
    const file = join(diag, 'winpack-exit-observation', 'tui-setup-probe', 'winpack-exit-observation.json')
    assert.equal(existsSync(file), true)
    assert.equal(lstatSync(file).isFile(), true)
    const raw = readFileSync(file, 'utf8')
    for (const forbidden of [REPO, 'node_modules', 'sk-', process.env.HOME ?? '/root']) {
      assert.equal(raw.includes(forbidden), false, `observation leaked ${forbidden}`)
    }
    const document = JSON.parse(raw)
    assert.equal(document.producer, 'tui-setup-probe')
    assert.equal(document.observation, 'OBSERVED')
    assert.equal(document.exit.requested, true)
    assert.equal(document.exit.observed, true)
    assert.equal(document.exit.code, 0)
    assert.deepEqual(document.events.map(event => event.event),
      ['outer.spawn', 'outer.exit.request', 'outer.exit.observed'])
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})
