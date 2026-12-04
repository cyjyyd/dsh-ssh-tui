/**
 * Bounded outer-exit observation for the winpack probes. Observation only.
 *
 * This module never decides a probe's verdict, never kills a child and never adds
 * a wait, timer or retry. It records a small fixed-schema document from the
 * wrapper's existing `spawnSync` boundary and from the outer Node process's own
 * `exit` event. A success marker and an observed exit are separate facts: when
 * only one of them exists the document says `UNKNOWN` and does not synthesize an
 * order. The document carries enum IDs, bounded integers, an allowlisted error
 * category and a monotonic process-local duration only.
 *
 * The optional node-pty identity is read from the already-loaded CommonJS module
 * cache. It never resolves or loads native code; when the loaded binary cannot be
 * identified unambiguously the state stays `NOT_MEASURED` rather than guessing
 * from the lockfile.
 */
import { createHash } from 'node:crypto'
import {
  lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, isAbsolute, join, relative } from 'node:path'

export const EXIT_OBSERVATION_SCHEMA = 'dsh-ssh-tui/winpack-exit-observation/v1'
export const EXIT_OBSERVATION_FILE = 'winpack-exit-observation.json'
export const EXIT_OBSERVATION_DIR = 'winpack-exit-observation'
export const EXIT_OBSERVATION_MAX_BYTES = 64 * 1024
export const EXIT_OBSERVATION_MAX_EVENTS = 128
const MAX_ELAPSED_MS = 24 * 60 * 60 * 1000
const MAX_NATIVE_BYTES = 64 * 1024 * 1024
const MAX_PACKAGE_BYTES = 64 * 1024

const PRODUCERS = Object.freeze(['artifact-smoke', 'tui-setup-probe'])
const SUBJECTS = Object.freeze(['artifact-smoke', 'tui-setup-probe', 'tui-probe', 'tui-paste-probe', 'unknown'])
const SIGNALS = Object.freeze([
  'SIGKILL', 'SIGTERM', 'SIGINT', 'SIGHUP', 'SIGQUIT', 'SIGABRT', 'SIGSEGV',
  'SIGBUS', 'SIGFPE', 'SIGILL', 'SIGTRAP', 'SIGPIPE', 'SIGALRM', 'SIGUSR1',
  'SIGUSR2', 'UNKNOWN',
])
const ERROR_CATEGORIES = Object.freeze([
  'NONE', 'ENOENT', 'EACCES', 'EPERM', 'ETIMEDOUT', 'ENOTFOUND', 'EAGAIN',
  'EMFILE', 'ENOMEM', 'SIGNAL', 'OTHER', 'UNKNOWN',
])
const OBSERVATIONS = Object.freeze(['OBSERVED', 'UNKNOWN'])
const ORDERINGS = Object.freeze(['SAME_PROCESS', 'UNKNOWN'])

const LIMITATIONS = Object.freeze([
  'outer-exit-request-is-not-os-termination',
  'exit-listener-io-perturbs-exit-timing',
  'process-local-monotonic-clock-no-cross-process-alignment',
  'spawn-timeout-category-from-node-error-code',
  'node-pty-identity-not-measured-when-load-unavailable',
])
const NOT_MEASURED = Object.freeze([
  'outer.exit.os-termination',
  'host.outer-epoch-alignment',
  'node-pty.loaded-native-identity',
])

const EVENT_SPECS = Object.freeze({
  'outer.spawn': { keys: ['seq', 'event', 'elapsedMs'], pair: null },
  'probe.success.marker': { keys: ['seq', 'event', 'elapsedMs'], pair: null },
  'outer.exit.request': { keys: ['seq', 'event', 'pair', 'elapsedMs', 'code'], pair: 'outer.exit.observed' },
  'outer.exit.observed': {
    keys: ['seq', 'event', 'pair', 'elapsedMs', 'code', 'signal', 'errorCategory', 'observation'],
    pair: 'outer.exit.request',
  },
  'outer.error': { keys: ['seq', 'event', 'elapsedMs', 'errorCategory'], pair: null },
  'wrapper.spawn': { keys: ['seq', 'event', 'pair', 'elapsedMs', 'subject'], pair: 'wrapper.exit' },
  'wrapper.exit': {
    keys: ['seq', 'event', 'pair', 'elapsedMs', 'subject', 'code', 'signal', 'errorCategory', 'observation'],
    pair: 'wrapper.spawn',
  },
  'wrapper.error': { keys: ['seq', 'event', 'pair', 'elapsedMs', 'subject', 'errorCategory'], pair: 'wrapper.spawn' },
  'wrapper.cleanup': { keys: ['seq', 'event', 'elapsedMs'], pair: null },
})

const ROOT_KEYS = Object.freeze([
  'schema', 'createdAt', 'producer', 'observation', 'ordering', 'exit', 'identity',
  'events', 'limitations', 'notMeasured',
])
const EXIT_KEYS = Object.freeze([
  'requested', 'requestCode', 'observed', 'code', 'signal', 'errorCategory', 'elapsedMs',
])

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const isBoundedInt = (value, max) => Number.isInteger(value) && value >= 0 && value <= max
const isCode = value => value === null || (Number.isInteger(value) && value >= 0 && value <= 255)

function exactKeys(value, allowed) {
  if (!isPlainObject(value)) throw new Error('invalid-schema')
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw new Error('unknown-key')
  }
  for (const key of allowed) {
    if (!Object.hasOwn(value, key)) throw new Error('missing-key')
  }
}

function validateIdentity(identity) {
  if (!isPlainObject(identity)) throw new Error('invalid-identity')
  if (identity.state === 'NOT_MEASURED') {
    exactKeys(identity, ['state'])
    return identity
  }
  if (identity.state !== 'MEASURED') throw new Error('invalid-identity')
  exactKeys(identity, ['state', 'version', 'sha256'])
  if (typeof identity.version !== 'string'
    || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u.test(identity.version)
    || identity.version.length > 64) {
    throw new Error('invalid-identity')
  }
  if (typeof identity.sha256 !== 'string' || !/^[0-9a-f]{64}$/u.test(identity.sha256)) {
    throw new Error('invalid-identity')
  }
  return identity
}

function validateEvent(event, spec, expectedSeq, previousElapsed) {
  exactKeys(event, spec.keys)
  if (event.seq !== expectedSeq) throw new Error('invalid-seq')
  if (!isBoundedInt(event.elapsedMs, MAX_ELAPSED_MS)) throw new Error('invalid-elapsed')
  if (event.elapsedMs < previousElapsed) throw new Error('non-monotonic')
  if (event.pair !== undefined) {
    if (event.pair !== spec.pair) throw new Error('unpaired')
    if (typeof event.pair !== 'string' || !Object.hasOwn(EVENT_SPECS, event.pair)) throw new Error('unpaired')
  }
  if (Object.hasOwn(event, 'code') && !isCode(event.code)) throw new Error('invalid-code')
  if (Object.hasOwn(event, 'signal') && event.signal !== null
    && (typeof event.signal !== 'string' || !SIGNALS.includes(event.signal))) throw new Error('invalid-signal')
  if (Object.hasOwn(event, 'errorCategory')
    && (typeof event.errorCategory !== 'string' || !ERROR_CATEGORIES.includes(event.errorCategory))) {
    throw new Error('invalid-category')
  }
  if (Object.hasOwn(event, 'subject')
    && (typeof event.subject !== 'string' || !SUBJECTS.includes(event.subject))) throw new Error('invalid-subject')
  if (Object.hasOwn(event, 'observation')
    && (typeof event.observation !== 'string' || !OBSERVATIONS.includes(event.observation))) {
    throw new Error('invalid-observation')
  }
}

/**
 * Decode one JSON string token so two spellings of the same member name compare
 * equal (for example `a` and `\u0061`). A malformed escape fails closed here
 * rather than falling through to `JSON.parse`, which would accept the last
 * duplicate. `start` is the first character after the opening quote and `end`
 * is the closing quote index.
 */
function decodeJsonKey(text, start, end) {
  let decoded = ''
  for (let index = start; index < end; index += 1) {
    const character = text[index]
    if (character !== '\\') {
      decoded += character
      continue
    }
    index += 1
    if (index >= end) throw new Error('malformed-json')
    switch (text[index]) {
      case '"': decoded += '"'; break
      case '\\': decoded += '\\'; break
      case '/': decoded += '/'; break
      case 'b': decoded += '\b'; break
      case 'f': decoded += '\f'; break
      case 'n': decoded += '\n'; break
      case 'r': decoded += '\r'; break
      case 't': decoded += '\t'; break
      case 'u': {
        const hex = text.slice(index + 1, index + 5)
        if (!/^[0-9a-fA-F]{4}$/u.test(hex)) throw new Error('malformed-json')
        decoded += String.fromCharCode(Number.parseInt(hex, 16))
        index += 4
        break
      }
      default: throw new Error('malformed-json')
    }
  }
  return decoded
}

/**
 * A bounded JSON duplicate-key scanner. `JSON.parse` keeps the last member, so a
 * duplicate must be rejected from the raw text before parsing. Member names are
 * decoded first, so nested objects and escape-equivalent spellings are rejected
 * as the same key. It only tracks member names inside objects; a full parser is
 * not needed and every byte is passed to `JSON.parse` afterwards.
 */
export function assertNoDuplicateKeys(text) {
  if (typeof text !== 'string') throw new Error('invalid-json')
  const stack = []
  let depth = 0
  let index = 0
  while (index < text.length) {
    const character = text[index]
    if (character === '"') {
      const start = index + 1
      index = start
      let closed = false
      while (index < text.length) {
        if (text[index] === '\\') { index += 2; continue }
        if (text[index] === '"') { closed = true; break }
        index += 1
      }
      if (!closed) return
      let lookahead = index + 1
      while (lookahead < text.length && ' \t\n\r'.includes(text[lookahead])) lookahead += 1
      if (text[lookahead] === ':' && stack.length > 0 && stack[stack.length - 1] instanceof Set) {
        const members = stack[stack.length - 1]
        const key = decodeJsonKey(text, start, index)
        if (members.has(key)) throw new Error('duplicate-key')
        members.add(key)
      }
      index += 1
      continue
    }
    if (character === '{') {
      depth += 1
      if (depth > 64) throw new Error('oversize')
      stack.push(new Set())
    } else if (character === '[') {
      depth += 1
      if (depth > 64) throw new Error('oversize')
      stack.push(null)
    } else if (character === '}' || character === ']') {
      depth -= 1
      stack.pop()
    }
    index += 1
  }
}

/** Reject credential-shaped and path-shaped material before parsing. */
export function assertNoSecretCanary(text) {
  if (typeof text !== 'string') throw new Error('invalid-json')
  if (/sk-[A-Za-z0-9_-]{8,}/u.test(text)) throw new Error('secret-canary')
  if (/gh[pousr]_[A-Za-z0-9]{20,}/u.test(text)) throw new Error('secret-canary')
  if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/u.test(text)) throw new Error('secret-canary')
  if (/[A-Za-z]:\\\\/u.test(text)) throw new Error('secret-canary')
  if (/(?:^|[^A-Za-z0-9])\/(?:root|home|Users)\//u.test(text)) throw new Error('secret-canary')
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(text)) throw new Error('secret-canary')
}

function assertSafeDir(baseDir, dir) {
  let base
  try {
    base = lstatSync(baseDir)
  } catch {
    throw new Error('missing')
  }
  if (base.isSymbolicLink() || !base.isDirectory()) throw new Error('symlink')
  let realBase
  try {
    realBase = realpathSync(baseDir)
  } catch {
    throw new Error('missing')
  }
  let current = baseDir
  for (const part of relative(baseDir, dir).split(/[\\/]/u).filter(Boolean)) {
    current = join(current, part)
    let stat
    try {
      stat = lstatSync(current)
    } catch {
      throw new Error('missing')
    }
    if (stat.isSymbolicLink()) throw new Error('symlink')
    if (!stat.isDirectory()) throw new Error('unsafe-type')
    let real
    try {
      real = realpathSync(current)
    } catch {
      throw new Error('missing')
    }
    const inside = relative(realBase, real)
    if (inside.startsWith('..') || isAbsolute(inside)) throw new Error('unsafe-path')
  }
}

function assertSafeFile(baseDir, file) {
  let stat
  try {
    stat = lstatSync(file)
  } catch {
    throw new Error('missing')
  }
  if (stat.isSymbolicLink()) throw new Error('symlink')
  if (!stat.isFile()) throw new Error('unsafe-type')
  if (stat.size > EXIT_OBSERVATION_MAX_BYTES) throw new Error('oversize')
  const realBase = realpathSync(baseDir)
  const realFile = realpathSync(file)
  const inside = relative(realBase, realFile)
  if (inside.startsWith('..') || isAbsolute(inside)) throw new Error('unsafe-path')
  return stat
}

/**
 * Wrapper invocations are sequential and one-to-one. One `wrapper.spawn` opens
 * exactly one invocation; `wrapper.exit` or `wrapper.error` consumes it once.
 * A `wrapper.exit` may be followed immediately by one `wrapper.error` for the
 * same invocation (the producer records the classified error detail after the
 * exit event). Repeated invocations of the same subject are valid only after
 * the previous invocation is fully closed. Adjacency is the documented
 * same-invocation boundary; no synthetic identifier is added.
 */
function assertWrapperInvocations(events) {
  let open
  let closedByExit
  for (const [index, event] of events.entries()) {
    if (event.event === 'wrapper.spawn') {
      if (open !== undefined) throw new Error('unpaired')
      open = { subject: event.subject }
      closedByExit = undefined
      continue
    }
    if (event.event === 'wrapper.exit') {
      if (open === undefined || open.subject !== event.subject) throw new Error('unpaired')
      open = undefined
      closedByExit = { subject: event.subject, index }
      continue
    }
    if (event.event === 'wrapper.error') {
      if (open !== undefined && open.subject === event.subject) {
        open = undefined
        closedByExit = undefined
        continue
      }
      if (closedByExit !== undefined && closedByExit.subject === event.subject
        && closedByExit.index === index - 1) {
        closedByExit = undefined
        continue
      }
      throw new Error('unpaired')
    }
    closedByExit = undefined
  }
  if (open !== undefined) throw new Error('unpaired')
}

/** Validate a document object or raw JSON text. Every failure is a fixed token. */
export function validateExitObservation(input) {
  let value = input
  if (typeof input === 'string') {
    if (Buffer.byteLength(input, 'utf8') > EXIT_OBSERVATION_MAX_BYTES) throw new Error('oversize')
    assertNoDuplicateKeys(input)
    assertNoSecretCanary(input)
    try {
      value = JSON.parse(input)
    } catch {
      throw new Error('malformed-json')
    }
  }
  exactKeys(value, ROOT_KEYS)
  if (value.schema !== EXIT_OBSERVATION_SCHEMA) throw new Error('invalid-schema')
  if (typeof value.createdAt !== 'string' || value.createdAt.length > 32
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value.createdAt)) {
    throw new Error('invalid-created-at')
  }
  if (!PRODUCERS.includes(value.producer)) throw new Error('invalid-producer')
  if (!OBSERVATIONS.includes(value.observation)) throw new Error('invalid-observation')
  if (!ORDERINGS.includes(value.ordering)) throw new Error('invalid-ordering')
  validateIdentity(value.identity)

  if (!Array.isArray(value.events) || value.events.length < 1 || value.events.length > EXIT_OBSERVATION_MAX_EVENTS) {
    throw new Error('invalid-events')
  }
  let previousElapsed = 0
  for (const [index, event] of value.events.entries()) {
    if (!isPlainObject(event)) throw new Error('invalid-event')
    if (typeof event.event !== 'string' || !Object.hasOwn(EVENT_SPECS, event.event)) throw new Error('invalid-event')
    validateEvent(event, EVENT_SPECS[event.event], index + 1, previousElapsed)
    previousElapsed = event.elapsedMs
  }
  if (value.events[0].event !== 'outer.spawn') throw new Error('invalid-events')

  assertWrapperInvocations(value.events)

  const requests = value.events.filter(event => event.event === 'outer.exit.request')
  const observedEvents = value.events.filter(event => event.event === 'outer.exit.observed')
  if (requests.length > 1 || observedEvents.length > 1) throw new Error('exit-state')
  const request = requests[0]
  const observed = observedEvents[0]
  if (request !== undefined && observed !== undefined && observed.seq <= request.seq) {
    throw new Error('exit-state')
  }

  exactKeys(value.exit, EXIT_KEYS)
  if (value.exit.requested !== (request !== undefined)) throw new Error('exit-state')
  if (value.exit.requestCode !== (request?.code ?? null)) throw new Error('exit-state')
  if (value.exit.observed !== (observed !== undefined)) throw new Error('exit-state')
  if (value.exit.code !== (observed?.code ?? null)) throw new Error('exit-state')
  if (value.exit.signal !== (observed?.signal ?? null)) throw new Error('exit-state')
  if (value.exit.errorCategory !== (observed?.errorCategory ?? 'UNKNOWN')) throw new Error('exit-state')
  if (value.exit.elapsedMs !== (observed?.elapsedMs ?? null)) throw new Error('exit-state')
  if (!isCode(value.exit.requestCode) || !isCode(value.exit.code)) throw new Error('exit-state')
  if (value.exit.signal !== null
    && (typeof value.exit.signal !== 'string' || !SIGNALS.includes(value.exit.signal))) throw new Error('exit-state')
  if (typeof value.exit.errorCategory !== 'string' || !ERROR_CATEGORIES.includes(value.exit.errorCategory)) {
    throw new Error('exit-state')
  }
  if (value.exit.elapsedMs !== null && !isBoundedInt(value.exit.elapsedMs, MAX_ELAPSED_MS)) throw new Error('exit-state')

  if (value.observation !== (observed === undefined ? 'UNKNOWN' : 'OBSERVED')) throw new Error('exit-state')
  if (value.ordering !== (request !== undefined && observed !== undefined ? 'SAME_PROCESS' : 'UNKNOWN')) {
    throw new Error('exit-state')
  }

  for (const [name, list] of [['limitations', LIMITATIONS], ['notMeasured', NOT_MEASURED]]) {
    const items = value[name]
    if (!Array.isArray(items) || items.length < 1 || items.length > 8) throw new Error('invalid-list')
    const seen = new Set()
    for (const item of items) {
      if (typeof item !== 'string' || !list.includes(item) || seen.has(item)) throw new Error('invalid-list')
      seen.add(item)
    }
  }
  return value
}

/**
 * Map one `child_process.spawnSync` result to the fixed exit vocabulary. The
 * category is the documented Node error code, not a guess about Windows.
 */
export function classifySpawnResult(result = {}) {
  const code = Number.isInteger(result?.status) ? result.status : null
  const signal = typeof result?.signal === 'string'
    ? (SIGNALS.includes(result.signal) ? result.signal : 'UNKNOWN')
    : null
  const errorCode = typeof result?.error?.code === 'string' ? result.error.code : null
  let errorCategory = 'NONE'
  let observation = 'OBSERVED'
  if (errorCode !== null) {
    errorCategory = ERROR_CATEGORIES.includes(errorCode) ? errorCode : 'OTHER'
    if (errorCode === 'ETIMEDOUT') errorCategory = 'ETIMEDOUT'
  } else if (signal !== null) {
    errorCategory = 'SIGNAL'
  } else if (code === null) {
    errorCategory = 'UNKNOWN'
    observation = 'UNKNOWN'
  }
  return { code, signal, errorCategory, observation }
}

function normalizeIdentity(identity) {
  if (identity === undefined) return { state: 'NOT_MEASURED' }
  validateIdentity(identity)
  return { ...identity }
}

/**
 * Build one observation document. `now` is a monotonic process-local clock;
 * `wallClock` is used only for the document timestamp.
 */
export function createExitObservation({
  producer,
  now = () => performance.now(),
  wallClock = () => new Date(),
  startedAt = now(),
} = {}) {
  if (!PRODUCERS.includes(producer)) throw new Error('invalid-producer')
  const events = []
  let lastElapsed = 0
  let identity = { state: 'NOT_MEASURED' }

  const record = (event, fields = {}) => {
    if (typeof event !== 'string' || !Object.hasOwn(EVENT_SPECS, event)) throw new Error('invalid-event')
    const payload = { ...fields }
    delete payload.elapsedMs
    const elapsedMs = Math.max(lastElapsed, Math.min(MAX_ELAPSED_MS, Math.max(0, Math.round(now() - startedAt))))
    lastElapsed = elapsedMs
    events.push({ seq: events.length + 1, event, elapsedMs, ...payload })
    return events[events.length - 1]
  }

  record('outer.spawn')

  return {
    get events() { return events.map(event => ({ ...event })) },
    record,
    requestExit(code) {
      if (!isCode(code)) throw new Error('invalid-code')
      record('outer.exit.request', { pair: 'outer.exit.observed', code })
    },
    observeExit({ code = null, signal = null, errorCategory = 'NONE', observation = 'OBSERVED' } = {}) {
      record('outer.exit.observed', {
        pair: 'outer.exit.request', code, signal, errorCategory, observation,
      })
    },
    setIdentity(next) {
      identity = normalizeIdentity(next)
    },
    document() {
      const request = events.find(event => event.event === 'outer.exit.request')
      const observed = events.find(event => event.event === 'outer.exit.observed')
      return {
        schema: EXIT_OBSERVATION_SCHEMA,
        createdAt: wallClock().toISOString(),
        producer,
        observation: observed === undefined ? 'UNKNOWN' : 'OBSERVED',
        ordering: request !== undefined && observed !== undefined ? 'SAME_PROCESS' : 'UNKNOWN',
        exit: {
          requested: request !== undefined,
          requestCode: request?.code ?? null,
          observed: observed !== undefined,
          code: observed?.code ?? null,
          signal: observed?.signal ?? null,
          errorCategory: observed?.errorCategory ?? 'UNKNOWN',
          elapsedMs: observed?.elapsedMs ?? null,
        },
        identity: { ...identity },
        events: events.map(event => ({ ...event })),
        limitations: [...LIMITATIONS],
        notMeasured: [...NOT_MEASURED],
      }
    },
  }
}

function readNodePtyVersion(startDir, { readFile, lstat }) {
  let current = startDir
  for (let depth = 0; depth < 8; depth += 1) {
    const packageFile = join(current, 'package.json')
    let stat
    try {
      stat = lstat(packageFile)
    } catch {
      stat = undefined
    }
    if (stat !== undefined && stat.isFile() && !stat.isSymbolicLink() && stat.size <= MAX_PACKAGE_BYTES) {
      try {
        const manifest = JSON.parse(readFile(packageFile, 'utf8'))
        if (manifest?.name === 'node-pty' && typeof manifest.version === 'string'
          && /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u.test(manifest.version)) {
          return manifest.version
        }
      } catch {
        // A malformed package.json is not an identity: keep walking.
      }
    }
    const parent = dirname(current)
    if (parent === current) break
    current = parent
  }
  return undefined
}

/**
 * Identify node-pty only if the native addon is already present in the loaded
 * CommonJS cache. No `require`, no resolution, no lockfile read: an absent,
 * ambiguous or symlinked candidate stays NOT_MEASURED.
 */
export function measureLoadedNodePtyIdentity({
  cache = createRequire(import.meta.url).cache,
  readFile = readFileSync,
  lstat = lstatSync,
} = {}) {
  const candidates = []
  for (const module of Object.values(cache ?? {})) {
    const filename = module?.filename
    if (typeof filename !== 'string' || !filename.endsWith('.node')) continue
    if (!/[\\/]node-pty[\\/]/u.test(filename)) continue
    let stat
    try {
      stat = lstat(filename)
    } catch {
      continue
    }
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size < 1 || stat.size > MAX_NATIVE_BYTES) continue
    const version = readNodePtyVersion(dirname(filename), { readFile, lstat })
    if (version === undefined) continue
    let bytes
    try {
      bytes = readFile(filename)
    } catch {
      continue
    }
    candidates.push({
      version,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    })
  }
  if (candidates.length !== 1) return { state: 'NOT_MEASURED' }
  return { state: 'MEASURED', version: candidates[0].version, sha256: candidates[0].sha256 }
}

/** Write the exact fixed name under the fixed producer directory. */
export function writeExitObservation({ baseDir, document, producer } = {}) {
  if (!PRODUCERS.includes(producer)) throw new Error('unsafe-producer')
  validateExitObservation(document)
  mkdirSync(join(baseDir, EXIT_OBSERVATION_DIR, producer), { recursive: true })
  const dir = join(baseDir, EXIT_OBSERVATION_DIR, producer)
  assertSafeDir(baseDir, dir)
  const file = join(dir, EXIT_OBSERVATION_FILE)
  let existing
  try {
    existing = lstatSync(file)
  } catch {
    existing = undefined
  }
  if (existing?.isSymbolicLink()) throw new Error('symlink')
  const temp = join(dir, `${EXIT_OBSERVATION_FILE}.tmp-${process.pid}-${Date.now()}`)
  writeFileSync(temp, `${JSON.stringify(document, null, 2)}\n`, { mode: 0o600, flag: 'wx' })
  renameSync(temp, file)
  assertSafeFile(baseDir, file)
  return { file, bytes: statSync(file).size }
}

/** Read and fully validate the exact fixed file; never follow a symlink. */
export function readExitObservationFile({ baseDir, producer } = {}) {
  if (!PRODUCERS.includes(producer)) throw new Error('unsafe-producer')
  const dir = join(baseDir, EXIT_OBSERVATION_DIR, producer)
  assertSafeDir(baseDir, dir)
  const file = join(dir, EXIT_OBSERVATION_FILE)
  assertSafeFile(baseDir, file)
  const raw = readFileSync(file, 'utf8')
  if (Buffer.byteLength(raw, 'utf8') > EXIT_OBSERVATION_MAX_BYTES) throw new Error('oversize')
  return validateExitObservation(raw)
}
