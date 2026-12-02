/**
 * Trusted-relay intake for CI probe artifacts.
 *
 * The relay never executes or extracts a PR-controlled zip on the filesystem.
 * It reads the archive bytes into a bounded buffer, validates the central
 * directory first, then inflates each entry in memory with explicit per-entry,
 * total, count, depth, duplicate, traversal and symlink limits. Only a small
 * allowlisted subset of `diagnostics.json` is ever converted into a relay
 * record; `screen.txt`/`transcript.txt` are checked for shape only and never
 * read, hashed, logged or forwarded.
 */
import { inflateRawSync, crc32 as zlibCrc32 } from 'node:zlib'
import type { KeyObject } from 'node:crypto'
import { canonicalRuntimeOs, canonicalToolVersion, prepareBundle } from './bundle.js'
import { canonicalJson, sha256Hex } from './crypto.js'
import { assertNoSecrets } from './redact.js'
import { DiagnosticsError, type DiagnosticsConfig, type PreparedBundle } from './types.js'
import { DiagnosticsTransport } from './transport.js'

const ZIP_LOCAL = 0x04034b50
const ZIP_CENTRAL = 0x02014b50
const ZIP_EOCD = 0x06054b50
const MAX_COMMENT = 0xffff

export interface RelayLimits {
  maxArtifacts: number
  maxArchiveBytes: number
  maxEntries: number
  maxDepth: number
  maxEntryUncompressedBytes: number
  maxTotalUncompressedBytes: number
  maxCompressionRatio: number
  maxJsonBytes: number
  maxVersionsBytes: number
  maxScreenBytes: number
  maxTranscriptBytes: number
}

export const DEFAULT_RELAY_LIMITS: RelayLimits = {
  maxArtifacts: 16,
  maxArchiveBytes: 8 * 1024 * 1024,
  maxEntries: 32,
  maxDepth: 3,
  maxEntryUncompressedBytes: 256 * 1024,
  maxTotalUncompressedBytes: 1024 * 1024,
  maxCompressionRatio: 100,
  maxJsonBytes: 64 * 1024,
  maxVersionsBytes: 4 * 1024,
  maxScreenBytes: 64 * 1024,
  maxTranscriptBytes: 128 * 1024,
}

export interface RelayRuntime {
  node: string
  npm: string
  pnpm: string
  os: string
}

export interface RelayRecord {
  schema: 'dsh-ssh-tui/relay-record/v1'
  sourceSha: string
  runId: number
  runAttempt: number
  artifactId: number
  artifactName: string
  artifactSha256: string
  phase: 'probe'
  elapsedMs: number
  child: {
    exit: number | null
    alive: boolean
    teardown: boolean
    observedMs: number
  }
  runtime: RelayRuntime
  createdAt: string
  problemCount: number
  classification: 'PROBE_ASSERTION'
}

export type RelayRejection =
  | 'REJECTED_ARCHIVE'
  | 'REJECTED_CAP'
  | 'REJECTED_SHAPE'
  | 'REJECTED_SCHEMA'
  | 'REJECTED_REDACTION'
  | 'NO_PROBE_FAILURE'

export class RelayRejected extends Error {
  readonly code: RelayRejection
  constructor(code: RelayRejection, message = code) {
    super(message)
    this.name = 'RelayRejected'
    this.code = code
  }
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buffer: Buffer): number {
  if (typeof zlibCrc32 === 'function') return zlibCrc32(buffer) >>> 0
  let crc = 0xffffffff
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function fail(code: RelayRejection): never {
  throw new RelayRejected(code)
}

function safeName(raw: Buffer, limits: RelayLimits): string {
  let name: string
  try {
    name = new TextDecoder('utf-8', { fatal: true }).decode(raw)
  } catch {
    fail('REJECTED_SHAPE')
  }
  if (name.length === 0 || name.length > 256) fail('REJECTED_SHAPE')
  if (name.includes('\0') || name.includes('\\') || name.startsWith('/') || /^[A-Za-z]:/.test(name)) {
    fail('REJECTED_SHAPE')
  }
  const directory = name.endsWith('/')
  const parts = name.replace(/\/+$/, '').split('/')
  if (parts.length === 0 || parts.some((part) => part === '' || part === '.' || part === '..')) {
    fail('REJECTED_SHAPE')
  }
  if (parts.length > limits.maxDepth) fail('REJECTED_SHAPE')
  return directory ? `${parts.join('/')}/` : parts.join('/')
}

/** Validate the central directory and inflate entries in memory with hard caps. */
export function readZipEntries(
  archive: Buffer,
  limits: RelayLimits = DEFAULT_RELAY_LIMITS,
  options: { skipData?: (name: string) => boolean } = {},
): Map<string, Buffer> {
  if (archive.length < 22 || archive.length > limits.maxArchiveBytes) fail('REJECTED_CAP')
  let eocd = -1
  const lowest = Math.max(0, archive.length - 22 - MAX_COMMENT)
  for (let index = archive.length - 22; index >= lowest; index -= 1) {
    if (archive.readUInt32LE(index) === ZIP_EOCD) { eocd = index; break }
  }
  if (eocd < 0) fail('REJECTED_ARCHIVE')
  const disk = archive.readUInt16LE(eocd + 4)
  const cdDisk = archive.readUInt16LE(eocd + 6)
  const entries = archive.readUInt16LE(eocd + 10)
  const cdSize = archive.readUInt32LE(eocd + 12)
  const cdOffset = archive.readUInt32LE(eocd + 16)
  const commentLength = archive.readUInt16LE(eocd + 20)
  if (disk !== 0 || cdDisk !== 0) fail('REJECTED_ARCHIVE')
  if (eocd + 22 + commentLength !== archive.length) fail('REJECTED_ARCHIVE')
  if (entries === 0 || entries > limits.maxEntries) fail('REJECTED_CAP')
  if (cdOffset + cdSize > eocd || cdOffset < 0 || cdSize < 0) fail('REJECTED_ARCHIVE')
  if (entries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) fail('REJECTED_CAP')

  const files = new Map<string, Buffer>()
  let offset = cdOffset
  let total = 0
  for (let index = 0; index < entries; index += 1) {
    if (offset + 46 > cdOffset + cdSize) fail('REJECTED_ARCHIVE')
    if (archive.readUInt32LE(offset) !== ZIP_CENTRAL) fail('REJECTED_ARCHIVE')
    const flags = archive.readUInt16LE(offset + 8)
    const method = archive.readUInt16LE(offset + 10)
    const crc = archive.readUInt32LE(offset + 16)
    const compressed = archive.readUInt32LE(offset + 20)
    const uncompressed = archive.readUInt32LE(offset + 24)
    const nameLength = archive.readUInt16LE(offset + 28)
    const extraLength = archive.readUInt16LE(offset + 30)
    const commentLength = archive.readUInt16LE(offset + 32)
    const externalAttributes = archive.readUInt32LE(offset + 38)
    const localOffset = archive.readUInt32LE(offset + 42)
    const nameStart = offset + 46
    const nameEnd = nameStart + nameLength
    const next = nameEnd + extraLength + commentLength
    if (nameEnd > cdOffset + cdSize || next > cdOffset + cdSize) fail('REJECTED_ARCHIVE')
    const name = safeName(archive.subarray(nameStart, nameEnd), limits)
    offset = next
    if (name.endsWith('/')) continue
    if (files.has(name)) fail('REJECTED_SHAPE')
    if ((flags & 0x0001) !== 0 || (flags & 0x0040) !== 0) fail('REJECTED_ARCHIVE')
    if (method !== 0 && method !== 8) fail('REJECTED_ARCHIVE')
    const fileType = (externalAttributes >>> 16) & 0o170000
    if (fileType === 0o120000) fail('REJECTED_SHAPE')
    if (uncompressed > limits.maxEntryUncompressedBytes) fail('REJECTED_CAP')
    total += uncompressed
    if (total > limits.maxTotalUncompressedBytes) fail('REJECTED_CAP')
    if (compressed > limits.maxArchiveBytes) fail('REJECTED_CAP')
    if (uncompressed > 1024 * 1024 && compressed > 0 && uncompressed / compressed > limits.maxCompressionRatio) {
      fail('REJECTED_CAP')
    }
    if (compressed === 0 && uncompressed !== 0) fail('REJECTED_ARCHIVE')
    if (localOffset + 30 > cdOffset) fail('REJECTED_ARCHIVE')
    if (archive.readUInt32LE(localOffset) !== ZIP_LOCAL) fail('REJECTED_ARCHIVE')
    const localNameLength = archive.readUInt16LE(localOffset + 26)
    const localExtraLength = archive.readUInt16LE(localOffset + 28)
    const localNameStart = localOffset + 30
    const dataStart = localNameStart + localNameLength + localExtraLength
    if (dataStart + compressed > cdOffset) fail('REJECTED_ARCHIVE')
    if (!archive.subarray(localNameStart, localNameStart + localNameLength).equals(archive.subarray(nameStart, nameEnd))) {
      fail('REJECTED_ARCHIVE')
    }
    const compressedBytes = archive.subarray(dataStart, dataStart + compressed)
    if (options.skipData?.(name) === true) {
      // Shape/size only: screen/transcript bytes are never inflated, hashed or
      // forwarded. The central-directory size caps above still apply.
      files.set(name, Buffer.alloc(uncompressed))
      continue
    }
    let data: Buffer
    if (method === 0) {
      if (compressed !== uncompressed) fail('REJECTED_ARCHIVE')
      data = Buffer.from(compressedBytes)
    } else {
      try {
        data = inflateRawSync(compressedBytes, { maxOutputLength: Math.max(1, uncompressed) })
      } catch {
        fail('REJECTED_ARCHIVE')
      }
    }
    if (data.length !== uncompressed || crc32(data) !== crc) fail('REJECTED_ARCHIVE')
    files.set(name, data)
  }
  return files
}

/** Strip one shared top-level directory (GitHub's artifact zip shape). */
export function stripSingleRoot(files: Map<string, Buffer>): Map<string, Buffer> {
  const roots = new Set<string>()
  for (const name of files.keys()) {
    const parts = name.split('/')
    if (parts.length < 2) return files
    roots.add(parts[0])
  }
  if (roots.size !== 1) return files
  const root = [...roots][0]
  const stripped = new Map<string, Buffer>()
  for (const [name, data] of files) {
    const parts = name.split('/')
    if (parts[0] !== root || parts.length < 2) return files
    stripped.set(parts.slice(1).join('/'), data)
  }
  return stripped
}

function rejectPrototypeKeys(value: unknown, depth = 0): void {
  if (depth > 8 || value === null || typeof value !== 'object') return
  if (Array.isArray(value)) {
    for (const item of value) rejectPrototypeKeys(item, depth + 1)
    return
  }
  for (const key of Object.keys(value)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') fail('REJECTED_SCHEMA')
    rejectPrototypeKeys((value as Record<string, unknown>)[key], depth + 1)
  }
}

function isoDate(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) ||
    Number.isNaN(Date.parse(value)) || new Date(value).toISOString() !== value) {
    fail('REJECTED_SCHEMA')
  }
  return value
}

function boundedInt(value: unknown, min: number, max: number): number {
  if (!Number.isSafeInteger(value) || (value as number) < min || (value as number) > max) fail('REJECTED_SCHEMA')
  return value as number
}

/** Map the producer's exact missing-command sentinel to the canonical `unknown`. */
function canonicalTool(value: unknown): string {
  if (value === 'unavailable') return 'unknown'
  const version = canonicalToolVersion(value)
  if (version === null) fail('REJECTED_SCHEMA')
  return version
}

function normalizeRuntime(value: unknown): RelayRuntime {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) fail('REJECTED_SCHEMA')
  const runtime = value as Record<string, unknown>
  const node = typeof runtime.node === 'string' ? runtime.node : ''
  const normalizedNode = /^v\d+\.\d+\.\d+$/.test(node) ? node : (/^\d+\.\d+\.\d+$/.test(node) ? `v${node}` : '')
  if (normalizedNode === '') fail('REJECTED_SCHEMA')
  const os = canonicalRuntimeOs(typeof runtime.os === 'string' ? runtime.os.trim() : '')
  if (os === null) fail('REJECTED_SCHEMA')
  return {
    node: normalizedNode,
    npm: canonicalTool(runtime.npm),
    pnpm: canonicalTool(runtime.pnpm),
    os,
  }
}

function normalizeChild(value: unknown, fallbackElapsed: number): RelayRecord['child'] {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return { exit: null, alive: false, teardown: false, observedMs: fallbackElapsed }
  }
  const child = value as Record<string, unknown>
  const exitRecord = child.exit !== null && typeof child.exit === 'object' && !Array.isArray(child.exit)
    ? child.exit as Record<string, unknown>
    : undefined
  const exitCode = exitRecord?.exitCode
  return {
    exit: exitCode === null || exitCode === undefined ? null : boundedInt(exitCode, 0, 255),
    alive: child.alive === true,
    teardown: child.teardown === true,
    observedMs: Number.isSafeInteger(child.observedMs)
      ? boundedInt(child.observedMs, 0, 86_400_000)
      : fallbackElapsed,
  }
}

function parseVersions(text: string): RelayRuntime {
  const lines = text.split('\n').filter((line) => line !== '')
  if (lines.length !== 5) fail('REJECTED_SCHEMA')
  const values = new Map<string, string>()
  for (const line of lines) {
    const index = line.indexOf(':')
    if (index <= 0) fail('REJECTED_SCHEMA')
    const key = line.slice(0, index).trim()
    const value = line.slice(index + 1).trim()
    if (!['node', 'npm', 'pnpm', 'os', 'created'].includes(key) || values.has(key)) fail('REJECTED_SCHEMA')
    values.set(key, value)
  }
  if (values.size !== 5) fail('REJECTED_SCHEMA')
  return normalizeRuntime({
    node: values.get('node'),
    npm: values.get('npm'),
    pnpm: values.get('pnpm'),
    os: values.get('os'),
  })
}

export interface ArtifactIdentity {
  sourceSha: string
  runId: number
  runAttempt: number
  artifactId: number
  artifactName: string
  artifactSha256: string
}

/** Convert a validated artifact tree into a metadata-only record. */
export function normalizeProbeArtifact(
  files: Map<string, Buffer>,
  identity: ArtifactIdentity,
  limits: RelayLimits = DEFAULT_RELAY_LIMITS,
): RelayRecord {
  const stripped = stripSingleRoot(files)
  const allowed = new Set(['diagnostics.json', 'versions.txt', 'screen.txt', 'transcript.txt'])
  for (const name of stripped.keys()) {
    if (!allowed.has(name)) fail('REJECTED_SHAPE')
  }
  const diagnosticsBytes = stripped.get('diagnostics.json')
  const versionsBytes = stripped.get('versions.txt')
  if (diagnosticsBytes === undefined || versionsBytes === undefined) fail('REJECTED_SHAPE')
  if (diagnosticsBytes.length === 0 || diagnosticsBytes.length > limits.maxJsonBytes) fail('REJECTED_CAP')
  if (versionsBytes.length === 0 || versionsBytes.length > limits.maxVersionsBytes) fail('REJECTED_CAP')
  const screen = stripped.get('screen.txt')
  const transcript = stripped.get('transcript.txt')
  if (screen !== undefined && screen.length > limits.maxScreenBytes) fail('REJECTED_CAP')
  if (transcript !== undefined && transcript.length > limits.maxTranscriptBytes) fail('REJECTED_CAP')
  let parsed: unknown
  try {
    parsed = JSON.parse(diagnosticsBytes.toString('utf8'))
  } catch {
    fail('REJECTED_SCHEMA')
  }
  rejectPrototypeKeys(parsed)
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) fail('REJECTED_SCHEMA')
  const record = parsed as Record<string, unknown>
  if (record.schema !== 'dsh-ssh-tui/probe-diagnostics/v1') fail('REJECTED_SCHEMA')
  const createdAt = isoDate(record.createdAt)
  const phase = typeof record.phase === 'string' ? record.phase : ''
  if (!/^[a-z][a-z0-9-]{0,31}$/.test(phase)) fail('REJECTED_SCHEMA')
  const elapsedMs = boundedInt(record.elapsedMs, 0, 86_400_000)
  if (!Array.isArray(record.problems)) fail('REJECTED_SCHEMA')
  const problemCount = record.problems.length
  if (!Number.isSafeInteger(problemCount) || problemCount < 0 || problemCount > 100) fail('REJECTED_CAP')
  if (problemCount === 0) fail('NO_PROBE_FAILURE')
  const runtime = normalizeRuntime(record.runtime)
  const versionsRuntime = parseVersions(versionsBytes.toString('utf8'))
  if (canonicalJson(runtime) !== canonicalJson(versionsRuntime)) fail('REJECTED_SCHEMA')
  const child = normalizeChild(record.child, elapsedMs)
  const result: RelayRecord = {
    schema: 'dsh-ssh-tui/relay-record/v1',
    sourceSha: /^[0-9a-f]{40}$/.test(identity.sourceSha) ? identity.sourceSha : fail('REJECTED_SCHEMA'),
    runId: boundedInt(identity.runId, 1, Number.MAX_SAFE_INTEGER),
    runAttempt: boundedInt(identity.runAttempt, 1, 1000),
    artifactId: boundedInt(identity.artifactId, 1, Number.MAX_SAFE_INTEGER),
    artifactName: /^probe-diagnostics-(Linux|Windows)-dsh-[0-9A-Za-z._-]{1,80}$/.test(identity.artifactName)
      ? identity.artifactName
      : fail('REJECTED_SHAPE'),
    artifactSha256: /^[0-9a-f]{64}$/.test(identity.artifactSha256) ? identity.artifactSha256 : fail('REJECTED_SCHEMA'),
    phase: 'probe',
    elapsedMs,
    child,
    runtime,
    createdAt,
    problemCount,
    classification: 'PROBE_ASSERTION',
  }
  try {
    assertNoSecrets(canonicalJson(result))
  } catch {
    fail('REJECTED_REDACTION')
  }
  return result
}

export interface BuildBundleOptions {
  record: RelayRecord
  signingKey: KeyObject
  recipientPublicKey: KeyObject
  toolVersion: string
  sourceSha: string
  maxBundleBytes: number
  maxFileBytes: number
  maxTotalBytes: number
}

/** Rebuild a metadata-only bundle from the normalized record (never the artifact). */
export function buildRelayBundle(options: BuildBundleOptions): PreparedBundle {
  const observedAt = Date.parse(options.record.createdAt)
  return prepareBundle({
    context: {
      kind: 'probe-failure',
      failureCode: 'PROBE_ASSERTION',
      phase: 'probe',
      exitCode: 1,
      elapsedMs: options.record.elapsedMs,
      problemClasses: ['ASSERTION'],
      child: options.record.child,
      ci: {
        runId: options.record.runId,
        jobId: options.record.artifactId,
        attempt: options.record.runAttempt,
      },
      observedAt,
    },
    signingKey: options.signingKey,
    recipientPublicKey: options.recipientPublicKey,
    maxBundleBytes: options.maxBundleBytes,
    maxFileBytes: options.maxFileBytes,
    maxTotalBytes: options.maxTotalBytes,
    toolVersion: options.toolVersion,
    sourceSha: options.sourceSha,
    runtime: options.record.runtime,
    now: observedAt,
  })
}

export interface RelayPublishResult {
  record: RelayRecord
  bundleId: string
  envelopeSha256: string
  manifestSha256: string
}

/** Upload one rebuilt bundle and verify the scoped readback. */
export async function publishRelayRecord(
  record: RelayRecord,
  config: DiagnosticsConfig,
  options: {
    signingKey: KeyObject
    recipientPublicKey: KeyObject
    toolVersion: string
    sourceSha: string
    transport?: DiagnosticsTransport
  },
): Promise<RelayPublishResult> {
  const prepared = buildRelayBundle({
    record,
    signingKey: options.signingKey,
    recipientPublicKey: options.recipientPublicKey,
    toolVersion: options.toolVersion,
    sourceSha: options.sourceSha,
    maxBundleBytes: config.maxBundleBytes,
    maxFileBytes: config.maxFileBytes,
    maxTotalBytes: config.maxTotalBytes,
  })
  const transport = options.transport ?? new DiagnosticsTransport(config)
  const uploaded = await transport.upload(prepared)
  if (uploaded.remote.envelopeSha256 !== prepared.envelopeSha256 ||
    uploaded.remote.archiveSha256 !== prepared.archiveSha256) {
    throw new DiagnosticsError('INTEGRITY_FAILED')
  }
  if (canonicalJson(uploaded.downloadedManifest) !== canonicalJson(prepared.manifest)) {
    throw new DiagnosticsError('INTEGRITY_FAILED')
  }
  return {
    record,
    bundleId: prepared.bundleId,
    envelopeSha256: prepared.envelopeSha256,
    manifestSha256: prepared.manifestSha256,
  }
}
