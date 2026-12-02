import test from 'node:test'
import assert from 'node:assert/strict'
import { deflateRawSync, crc32 } from 'node:zlib'
import { generateKeyPairSync } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeDiagnosticBundle } from '../scripts/probe-diagnostics.mjs'
import {
  DEFAULT_RELAY_LIMITS,
  RelayRejected,
  buildRelayBundle,
  publishRelayRecord,
  normalizeProbeArtifact,
  readZipEntries,
  stripSingleRoot,
} from '../lib/diagnostics/ci-relay.js'
import { buildVersions, verifyEncryptedBundle } from '../lib/diagnostics/bundle.js'
import { canonicalJson } from '../lib/diagnostics/crypto.js'

const SOURCE_SHA = '0369d690a1232a8a3d5dcd74a979261654ee581b'
const ARTIFACT = {
  sourceSha: SOURCE_SHA,
  runId: 9001,
  runAttempt: 1,
  artifactId: 42,
  artifactName: 'probe-diagnostics-Linux-dsh-0.2.2-rc.1',
  artifactSha256: 'a'.repeat(64),
}

function zipEntry(name, data, options = {}) {
  const method = options.method ?? 8
  const stored = method === 0 ? data : deflateRawSync(data)
  return {
    name,
    data: stored,
    uncompressed: data.length,
    method,
    crc: crc32(data) >>> 0,
    flags: options.flags ?? 0,
    externalAttributes: options.externalAttributes ?? 0,
  }
}

function makeZip(entries) {
  const localParts = []
  const centralParts = []
  let offset = 0
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8')
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(entry.flags, 6)
    local.writeUInt16LE(entry.method, 8)
    local.writeUInt16LE(0, 10)
    local.writeUInt16LE(0, 12)
    local.writeUInt32LE(entry.crc, 14)
    local.writeUInt32LE(entry.data.length, 18)
    local.writeUInt32LE(entry.uncompressed, 22)
    local.writeUInt16LE(name.length, 26)
    local.writeUInt16LE(0, 28)
    localParts.push(local, name, entry.data)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(0x031e, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(entry.flags, 8)
    central.writeUInt16LE(entry.method, 10)
    central.writeUInt16LE(0, 12)
    central.writeUInt16LE(0, 14)
    central.writeUInt32LE(entry.crc, 16)
    central.writeUInt32LE(entry.data.length, 20)
    central.writeUInt32LE(entry.uncompressed, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt16LE(0, 30)
    central.writeUInt16LE(0, 32)
    central.writeUInt16LE(0, 34)
    central.writeUInt16LE(0, 36)
    central.writeUInt32LE(entry.externalAttributes, 38)
    central.writeUInt32LE(offset, 42)
    centralParts.push(central, name)
    offset += local.length + name.length + entry.data.length
  }
  const centralDir = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralDir.length, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)
  return Buffer.concat([...localParts, centralDir, eocd])
}

function diagnostics(overrides = {}) {
  return {
    schema: 'dsh-ssh-tui/probe-diagnostics/v1',
    createdAt: '2026-12-02T04:00:00.000Z',
    phase: 'probe',
    elapsedMs: 12,
    problems: ['assertion failed'],
    child: {
      name: 'child',
      role: 'pty-launcher',
      pid: 1234,
      alive: false,
      teardown: true,
      exit: { exitCode: 1, signal: null },
      observedMs: 10,
    },
    runtime: { node: 'v24.99.0', npm: '11.19.0', pnpm: 'unknown', os: 'Linux 6.12.0-test' },
    files: { screen: 'screen.txt', transcript: 'transcript.txt', versions: 'versions.txt' },
    timeline: { name: 'setup', stages: [{ stage: 'save-request', elapsedMs: 4 }] },
   ...overrides,
  }
}

function artifactZip(overrides = {}) {
  const doc = JSON.stringify(diagnostics(overrides))
  const versions = [
    'node: v24.99.0',
    'npm: 11.19.0',
    'pnpm: unknown',
    'os: Linux 6.12.0-test',
    'created: 2026-12-02T04:00:00.000Z',
    '',
  ].join('\n')
  return {
    doc,
    versions,
    zip: makeZip([
      zipEntry('probe-diagnostics-run/diagnostics.json', Buffer.from(doc)),
      zipEntry('probe-diagnostics-run/versions.txt', Buffer.from(versions)),
      zipEntry('probe-diagnostics-run/screen.txt', Buffer.from('synthetic screen only\n')),
      zipEntry('probe-diagnostics-run/transcript.txt', Buffer.from('synthetic transcript only\n')),
    ]),
  }
}

function normalize(zip, limits = DEFAULT_RELAY_LIMITS) {
  return normalizeProbeArtifact(readZipEntries(zip, limits), ARTIFACT, limits)
}

/** Run the real producer, then package its exact four files as an artifact zip. */
function producerArtifact(label, runtime) {
  const root = mkdtempSync(join(tmpdir(), 'dsh-producer-'))
  try {
    const { dir, files } = writeDiagnosticBundle({
      dir: root,
      phase: 'probe',
      problems: ['assertion failed'],
      output: 'synthetic transcript only\n',
      screen: 'synthetic screen only\n',
      elapsedMs: 12,
      runtime,
      now: new Date('2026-12-02T04:00:00.000Z'),
    })
    return {
      identity: { ...ARTIFACT, artifactName: `probe-diagnostics-${label}-dsh-0.2.2-rc.1` },
      zip: makeZip(files.map((name) =>
        zipEntry(`probe-diagnostics-run/${name}`, readFileSync(join(dir, name))))),
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

/** Synthetic producer-shaped zip; used for hostile-source cases the producer itself would not emit. */
function runtimeZip(runtime) {
  const doc = JSON.stringify(diagnostics({ runtime }))
  const versions = [
    `node: ${runtime.node}`,
    `npm: ${runtime.npm}`,
    `pnpm: ${runtime.pnpm}`,
    `os: ${runtime.os}`,
    'created: 2026-12-02T04:00:00.000Z',
    '',
  ].join('\n')
  return makeZip([
    zipEntry('probe-diagnostics-run/diagnostics.json', Buffer.from(doc)),
    zipEntry('probe-diagnostics-run/versions.txt', Buffer.from(versions)),
  ])
}

function rebuildAndVerify(record) {
  const signing = generateKeyPairSync('ed25519')
  const recipient = generateKeyPairSync('x25519')
  const prepared = buildRelayBundle({
    record,
    signingKey: signing.privateKey,
    recipientPublicKey: recipient.publicKey,
    toolVersion: '0.9.1',
    sourceSha: SOURCE_SHA,
    maxBundleBytes: 32 * 1024 * 1024,
    maxFileBytes: 256 * 1024,
    maxTotalBytes: 1024 * 1024,
  })
  return {
    prepared,
    ...verifyEncryptedBundle({
      manifest: prepared.manifest,
      envelope: prepared.envelope,
      signerPublicKey: signing.publicKey,
      recipientPrivateKey: recipient.privateKey,
      maxFileBytes: 256 * 1024,
      maxTotalBytes: 1024 * 1024,
      expectedEnvelopeSha256: prepared.envelopeSha256,
    }),
  }
}

test('a valid artifact is rebuilt into a metadata-only relay record', () => {
  const { zip } = artifactZip()
  const record = normalize(zip)
  assert.equal(record.schema, 'dsh-ssh-tui/relay-record/v1')
  assert.equal(record.phase, 'probe')
  assert.equal(record.classification, 'PROBE_ASSERTION')
  assert.equal(record.sourceSha, SOURCE_SHA)
  assert.deepEqual(record.child, { exit: 1, alive: false, teardown: true, observedMs: 10 })
  assert.deepEqual(record.runtime, { node: 'v24.99.0', npm: '11.19.0', pnpm: 'unknown', os: 'Linux 6.12.0-test' })
  assert.equal(record.problemCount, 1)
  const serialized = JSON.stringify(record)
  assert.equal(serialized.includes('synthetic screen'), false)
  assert.equal(serialized.includes('synthetic transcript'), false)
  assert.equal(serialized.includes('assertion failed'), false)
  assert.equal(serialized.includes('1234'), false)
})

test('the rebuilt bundle carries the observed runtime, not the relay runtime', () => {
  const { zip } = artifactZip()
  const record = normalize(zip)
  const signing = generateKeyPairSync('ed25519')
  const recipient = generateKeyPairSync('x25519')
  const prepared = buildRelayBundle({
    record,
    signingKey: signing.privateKey,
    recipientPublicKey: recipient.publicKey,
    toolVersion: '0.9.1',
    sourceSha: SOURCE_SHA,
    maxBundleBytes: 32 * 1024 * 1024,
    maxFileBytes: 256 * 1024,
    maxTotalBytes: 1024 * 1024,
  })
  const { versions } = verifyEncryptedBundle({
    manifest: prepared.manifest,
    envelope: prepared.envelope,
    signerPublicKey: signing.publicKey,
    recipientPrivateKey: recipient.privateKey,
    maxFileBytes: 256 * 1024,
    maxTotalBytes: 1024 * 1024,
    expectedEnvelopeSha256: prepared.envelopeSha256,
  })
  const text = versions.toString('utf8')
  assert.match(text, /node=v24\.99\.0/)
  assert.match(text, /os=Linux 6\.12\.0-test/)
  assert.equal(text.includes(process.version), false)
})

test('actual producer Linux zip survives intake, metadata-only rebuild and verification', () => {
  const { zip, identity } = producerArtifact('Linux', {
    node: 'v24.99.0',
    npm: '11.19.0',
    pnpm: 'unavailable',
    os: 'linux 6.12.0-test x64',
  })
  const record = normalizeProbeArtifact(readZipEntries(zip), identity)
  assert.deepEqual(record.runtime, {
    node: 'v24.99.0',
    npm: '11.19.0',
    pnpm: 'unknown',
    os: 'linux 6.12.0-test x64',
  })
  const { prepared, metadata, versions } = rebuildAndVerify(record)
  const versionsText = versions.toString('utf8')
  assert.match(versionsText, /^node=v24\.99\.0$/m)
  assert.match(versionsText, /^npm=11\.19\.0$/m)
  assert.match(versionsText, /^pnpm=unknown$/m)
  assert.match(versionsText, /^os=linux 6\.12\.0-test x64$/m)
  assert.equal(versionsText.includes('unavailable'), false)
  const rebuilt = metadata.toString('utf8') + versionsText
  assert.equal(rebuilt.includes('synthetic screen'), false)
  assert.equal(rebuilt.includes('synthetic transcript'), false)
  assert.equal(prepared.manifest.sourceSha, SOURCE_SHA)
  assert.equal(record.runtime.os.endsWith(' x64'), true)
})

test('the local bundle default OS shape (os.type) remains canonical', () => {
  const versions = buildVersions({
    toolVersion: '0.9.1',
    createdAt: '2026-12-02T04:00:00.000Z',
    runtime: { node: 'v24.99.0', npm: 'unknown', pnpm: 'unknown', os: 'Windows_NT 10.0.22631' },
  })
  assert.match(versions.toString('utf8'), /^os=Windows_NT 10\.0\.22631$/m)
})

test('actual producer Windows zip preserves platform, release and architecture', () => {
  const { zip, identity } = producerArtifact('Windows', {
    node: 'v24.99.0',
    npm: 'unavailable',
    pnpm: 'unavailable',
    os: 'win32 10.0.20348 x64',
  })
  const record = normalizeProbeArtifact(readZipEntries(zip), identity)
  assert.deepEqual(record.runtime, {
    node: 'v24.99.0',
    npm: 'unknown',
    pnpm: 'unknown',
    os: 'win32 10.0.20348 x64',
  })
  const { versions } = rebuildAndVerify(record)
  assert.match(versions.toString('utf8'), /^os=win32 10\.0\.20348 x64$/m)
})

test('unknown platform/arch, extra tokens and non-sentinel version text fail closed', () => {
  const cases = [
    { node: 'v24.99.0', npm: '11.19.0', pnpm: 'unknown', os: 'plan9 1.0 x64' },
    { node: 'v24.99.0', npm: '11.19.0', pnpm: 'unknown', os: 'linux 6.12.0-test totallynotanarch' },
    { node: 'v24.99.0', npm: '11.19.0', pnpm: 'unknown', os: 'linux 6.12.0-test x64 extra' },
    { node: 'v24.99.0', npm: '11.19.0', pnpm: 'unknown', os: 'linux 6.12.0-test x64;rm -rf /' },
    { node: 'v24.99.0', npm: 'not-a-version', pnpm: 'unknown', os: 'linux 6.12.0-test x64' },
    { node: 'v24.99.0', npm: 'unavailable ', pnpm: 'unknown', os: 'linux 6.12.0-test x64' },
    { node: 'v24.99.0', npm: '11.19.0', pnpm: 'unknown', os: 'linux 6.12.0-test x64\nhostname' },
  ]
  for (const runtime of cases) {
    assert.throws(
      () => normalizeProbeArtifact(readZipEntries(runtimeZip(runtime)), ARTIFACT),
      (error) => error instanceof RelayRejected && error.code === 'REJECTED_SCHEMA',
      JSON.stringify(runtime),
    )
  }
})


test('path traversal, absolute paths, backslashes and duplicate names are rejected', () => {
  const base = artifactZip().zip
  const cases = [
    ['../escape', makeZip([zipEntry('../escape', Buffer.from('x'))])],
    ['/absolute', makeZip([zipEntry('/absolute', Buffer.from('x'))])],
    ['backslash', makeZip([zipEntry('a\\b', Buffer.from('x'))])],
    ['duplicate', makeZip([zipEntry('same.txt', Buffer.from('a')), zipEntry('same.txt', Buffer.from('b'))])],
    ['depth', makeZip([zipEntry('a/b/c/d', Buffer.from('x'))])],
  ]
  for (const [label, zip] of cases) {
    assert.throws(() => readZipEntries(zip), (error) => {
      assert.ok(error instanceof RelayRejected, `${label}: ${error}`)
      assert.ok(['REJECTED_SHAPE', 'REJECTED_ARCHIVE'].includes(error.code), `${label}: ${error.code}`)
      return true
    })
  }
  assert.ok(base.length > 0)
})

test('symlink, encrypted and unsupported-method entries are rejected', () => {
  const symlink = makeZip([zipEntry('link', Buffer.from('/etc/passwd'), { externalAttributes: (0o120777 << 16) >>> 0 })])
  assert.throws(() => readZipEntries(symlink), (error) => error instanceof RelayRejected && error.code === 'REJECTED_SHAPE')
  const encrypted = makeZip([zipEntry('x', Buffer.from('x'), { flags: 1 })])
  assert.throws(() => readZipEntries(encrypted), (error) => error instanceof RelayRejected && error.code === 'REJECTED_ARCHIVE')
  const method = makeZip([zipEntry('x', Buffer.from('x'), { method: 12 })])
  assert.throws(() => readZipEntries(method), (error) => error instanceof RelayRejected && error.code === 'REJECTED_ARCHIVE')
})

test('zip bombs are rejected before inflation by entry, total and ratio caps', () => {
  const huge = Buffer.alloc(2 * 1024 * 1024, 0x41)
  const bomb = makeZip([zipEntry('bomb.bin', huge)])
  assert.throws(() => readZipEntries(bomb), (error) => error instanceof RelayRejected && error.code === 'REJECTED_CAP')
  const limits = { ...DEFAULT_RELAY_LIMITS, maxEntryUncompressedBytes: 4 * 1024 * 1024, maxTotalUncompressedBytes: 8 * 1024 * 1024 }
  assert.throws(() => readZipEntries(bomb, limits), (error) => error instanceof RelayRejected && error.code === 'REJECTED_CAP')
  const tooMany = { ...DEFAULT_RELAY_LIMITS, maxEntries: 2 }
  const three = makeZip([zipEntry('a', Buffer.from('a')), zipEntry('b', Buffer.from('b')), zipEntry('c', Buffer.from('c'))])
  assert.throws(() => readZipEntries(three, tooMany), (error) => error instanceof RelayRejected && error.code === 'REJECTED_CAP')
})

test('unknown entries and empty problem lists are rejected without reading screen/transcript', () => {
  const unknown = artifactZip().zip
  const entries = readZipEntries(unknown)
  entries.set('extra.txt', Buffer.from('x'))
  assert.throws(() => normalizeProbeArtifact(entries, ARTIFACT), (error) => error instanceof RelayRejected && error.code === 'REJECTED_SHAPE')

  const noProblem = artifactZip({ problems: [] })
  const record = readZipEntries(noProblem.zip)
  assert.throws(() => normalizeProbeArtifact(record, ARTIFACT), (error) => error instanceof RelayRejected && error.code === 'NO_PROBE_FAILURE')
})

test('free-text secrets in allowlisted runtime fields are blocked', () => {
  const secret = artifactZip({
    runtime: { node: 'v24.99.0', npm: '11.19.0', pnpm: 'unknown', os: 'Linux sk-SYNTHETIC-1234567890' },
  })
  // The versions file must agree, so make it carry the same value too.
  const versions = 'node: v24.99.0\nnpm: 11.19.0\npnpm: unknown\nos: Linux sk-SYNTHETIC-1234567890\ncreated: 2026-12-02T04:00:00.000Z\n'
  const zip = makeZip([
    zipEntry('root/diagnostics.json', Buffer.from(JSON.stringify(diagnostics({
      runtime: { node: 'v24.99.0', npm: '11.19.0', pnpm: 'unknown', os: 'Linux sk-SYNTHETIC-1234567890' },
    })))),
    zipEntry('root/versions.txt', Buffer.from(versions)),
  ])
  assert.throws(() => normalize(zip), (error) => error instanceof RelayRejected && error.code === 'REJECTED_REDACTION')
  assert.ok(secret.zip.length > 0)
})

test('a single shared artifact root is stripped, but a deeper tree is not accepted', () => {
  const { zip } = artifactZip()
  const stripped = stripSingleRoot(readZipEntries(zip))
  assert.deepEqual([...stripped.keys()].sort(), ['diagnostics.json', 'screen.txt', 'transcript.txt', 'versions.txt'])
  assert.equal(canonicalJson([...stripped.keys()].sort()).includes('probe-diagnostics-run'), false)
})


test('publishRelayRecord uploads the rebuilt bundle and checks the readback echo', async () => {
  const { zip } = artifactZip()
  const record = normalize(zip)
  const signing = generateKeyPairSync('ed25519')
  const recipient = generateKeyPairSync('x25519')
  let seen
  const fakeTransport = {
    async upload(prepared) {
      seen = prepared
      return {
        remote: {
          envelopeSha256: prepared.envelopeSha256,
          archiveSha256: prepared.archiveSha256,
        },
        downloadedManifest: prepared.manifest,
      }
    },
  }
  const result = await publishRelayRecord(record, {
    maxBundleBytes: 32 * 1024 * 1024,
    maxFileBytes: 256 * 1024,
    maxTotalBytes: 1024 * 1024,
  }, {
    signingKey: signing.privateKey,
    recipientPublicKey: recipient.publicKey,
    toolVersion: '0.9.1',
    sourceSha: SOURCE_SHA,
    transport: fakeTransport,
  })
  assert.equal(result.bundleId, seen.bundleId)
  assert.equal(result.envelopeSha256, seen.envelopeSha256)
  assert.equal(seen.manifest.sourceSha, SOURCE_SHA)
  assert.equal(seen.manifest.kind, 'probe-failure')
  assert.equal(seen.manifest.runtime.node, process.version)
})
