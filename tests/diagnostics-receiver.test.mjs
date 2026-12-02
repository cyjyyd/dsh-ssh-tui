import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer as createNetServer } from 'node:net'
import { createPrivateKey, generateKeyPairSync, X509Certificate } from 'node:crypto'
import { readFile, writeFile, chmod } from 'node:fs/promises'
import { join } from 'node:path'
import {
  ENVELOPE_MAGIC,
  DiagnosticsError,
  MANIFEST_SCHEMA,
} from '../lib/diagnostics/types.js'
import {
  canonicalJson,
  envelopeBindingPayload,
  publicKeyId,
  sha256Hex,
  signEd25519,
  inspectEnvelope,
} from '../lib/diagnostics/crypto.js'
import {
  prepareBundle,
  verifyEncryptedBundle,
} from '../lib/diagnostics/bundle.js'
import { DiagnosticsTransport } from '../lib/diagnostics/transport.js'
import { signSessionRequest, spkiFromCertificate, MAX_CLOCK_SKEW_MS } from '../lib/diagnostics/protocol.js'
import { fetchDiagnosticBundle } from '../lib/diagnostics/index.js'
import { DiagnosticsReceiver } from '../lib/receiver/receiver.js'
import { configFor, createDiagnosticsFixture } from './helpers/diagnostics-fixture.mjs'
import { createCertificate, pemFromBase64 } from './helpers/diagnostics-certgen.mjs'

const NOW = Date.UTC(2026, 11, 2, 4, 0, 0)

function context() {
  return {
    kind: 'probe-failure',
    failureCode: 'PROBE_ASSERTION',
    phase: 'probe',
    exitCode: 1,
    elapsedMs: 12,
    problemClasses: ['ASSERTION'],
    child: { exit: 1, alive: false, teardown: true, observedMs: 10 },
  }
}

async function freePort() {
  const server = createNetServer()
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  await new Promise((resolve) => server.close(resolve))
  return port
}

async function thirdClient(fixture) {
  const caKey = createPrivateKey(await readFile(fixture.paths['ca.key'], 'utf8'))
  const keys = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const certPem = pemFromBase64(createCertificate({
    subject: 'dsh-diag-reviewer',
    issuer: 'DSH Diagnostics Test CA',
    publicKey: keys.publicKey,
    signingKey: caKey,
    isCa: false,
    server: false,
    serial: 9,
    notBefore: '260101000000Z',
    notAfter: '490101000000Z',
  }), 'CERTIFICATE')
  const ed = generateKeyPairSync('ed25519')
  const certPath = join(fixture.dir, 'reviewer.crt')
  const keyPath = join(fixture.dir, 'reviewer.key')
  const edPath = join(fixture.dir, 'reviewer-ed25519.key')
  await writeFile(certPath, certPem, { mode: 0o600 })
  await writeFile(keyPath, keys.privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 })
  await writeFile(edPath, ed.privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 })
  await chmod(certPath, 0o600).catch(() => {})
  await chmod(keyPath, 0o600).catch(() => {})
  await chmod(edPath, 0o600).catch(() => {})
  return {
    certPem,
    keyPem: keys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    certPath,
    keyPath,
    edPath,
    ed,
    spki: spkiFromCertificate(new X509Certificate(certPem)),
  }
}

function preparedFor(fixture, seed, signingKey = fixture.ed.privateKey) {
  return prepareBundle({
    context: context(),
    signingKey,
    recipientPublicKey: fixture.x.publicKey,
    maxBundleBytes: 32 * 1024 * 1024,
    maxFileBytes: 256 * 1024,
    maxTotalBytes: 1024 * 1024,
    toolVersion: '0.9.1',
    sourceSha: '0369d690a1232a8a3d5dcd74a979261654ee581b',
    now: NOW + seed,
    random: Buffer.alloc(8, seed),
  })
}

function receiverFor(fixture, clients, port, dataDir, options = {}) {
  return new DiagnosticsReceiver({
    dataDir,
    port,
    host: '127.0.0.1',
    caPem: fixture.caPem,
    serverCertPem: fixture.serverCertPem,
    serverKeyPem: fixture.serverKeyPem,
    clients,
    recipientPrivateKey: fixture.x.privateKey,
    serverEd25519PrivateKey: fixture.serverEd.privateKey,
    ...options,
  })
}

async function uploadConfig(fixture, port, overrides = {}) {
  return await configFor(fixture, { DSH_DIAGNOSTICS_PORT: String(port), ...overrides })
}

test('upload A reads back only A; A cannot read B or list; clean reviewer can fetch', async () => {
  const fixture = await createDiagnosticsFixture()
  const reviewer = await thirdClient(fixture)
  const port = await freePort()
  const receiver = receiverFor(fixture, [
    { label: 'a', spkiSha256: fixture.clientSpki, ed25519PublicKey: fixture.edPublicRaw, role: 'upload' },
    { label: 'b', spkiSha256: fixture.secondClientSpki, ed25519PublicKey: fixture.readerEdPublicRaw, role: 'upload' },
    { label: 'r', spkiSha256: reviewer.spki, ed25519PublicKey: reviewer.ed.publicKey.export({ type: 'spki', format: 'der' }).subarray(12).toString('base64'), role: 'download' },
  ], port, join(fixture.dir, 'receiver'))
  await receiver.start()
  try {
    const aConfig = await uploadConfig(fixture, port)
    const aTransport = new DiagnosticsTransport(aConfig, { sleep: async () => {} })
    const a = preparedFor(fixture, 1)
    const uploadedA = await aTransport.upload(a)
    assert.equal(uploadedA.remote.envelopeSha256, a.envelopeSha256)

    const bConfig = await uploadConfig(fixture, port, {
      DSH_DIAGNOSTICS_CERT_FILE: fixture.paths['second-client.crt'],
      DSH_DIAGNOSTICS_KEY_FILE: fixture.paths['second-client.key'],
      DSH_DIAGNOSTICS_CLIENT_ED25519_KEY_FILE: fixture.readerEdPath,
    })
    const bTransport = new DiagnosticsTransport(bConfig, { sleep: async () => {} })
    const b = preparedFor(fixture, 2, fixture.readerEd.privateKey)
    await bTransport.upload(b)

    await assert.rejects(
      () => aTransport.fetchManifest(b.bundleId),
      (error) => error instanceof DiagnosticsError && error.code === 'AUTH_FAILED',
    )
    await assert.rejects(
      () => aTransport.fetchEnvelope(b.bundleId),
      (error) => error instanceof DiagnosticsError && error.code === 'AUTH_FAILED',
    )

    const reviewerConfig = await uploadConfig(fixture, port, {
      DSH_DIAGNOSTICS_CERT_FILE: reviewer.certPath,
      DSH_DIAGNOSTICS_KEY_FILE: reviewer.keyPath,
      DSH_DIAGNOSTICS_CLIENT_ED25519_KEY_FILE: reviewer.edPath,
      DSH_DIAGNOSTICS_CLIENT_ED25519_PUBLIC_KEY: fixture.edPublicRaw,
      DSH_DIAGNOSTICS_RECIPIENT_X25519_PRIVATE_KEY_FILE: fixture.xPath,
    })
    const fetched = await fetchDiagnosticBundle(a.bundleId, {
      config: reviewerConfig,
      expectedEnvelopeSha256: a.envelopeSha256,
      expectedManifestSha256: a.manifestSha256,
    })
    assert.equal(fetched.state, 'verified')
    assert.equal(fetched.manifest.schema, MANIFEST_SCHEMA)
    assert.equal(fetched.manifest.bundleId, a.bundleId)
    assert.equal(fetched.manifest.exitCode, 1)

    // A download-role client cannot upload, even with a valid certificate.
    await assert.rejects(
      () => new DiagnosticsTransport(reviewerConfig).upload(a),
      (error) => error instanceof DiagnosticsError && error.code === 'AUTH_FAILED',
    )

    // There is no list/read-any endpoint for an upload identity.
    const response = await rawRequest(fixture, port, 'GET', '/v1/diagnostics', fixture.clientCertPem, fixture.clientKeyPem)
    assert.equal(response.status, 404)
  } finally {
    await receiver.stop()
    await fixture.cleanup()
  }
})

test('receiver restart keeps finalize idempotent and readback available', async () => {
  const fixture = await createDiagnosticsFixture()
  const port = await freePort()
  const dataDir = join(fixture.dir, 'receiver-restart')
  const clients = [
    { label: 'a', spkiSha256: fixture.clientSpki, ed25519PublicKey: fixture.edPublicRaw, role: 'upload' },
  ]
  let receiver = receiverFor(fixture, clients, port, dataDir)
  await receiver.start()
  const config = await uploadConfig(fixture, port)
  const prepared = preparedFor(fixture, 3)
  try {
    await new DiagnosticsTransport(config, { sleep: async () => {} }).upload(prepared)
  } finally {
    await receiver.stop()
  }
  receiver = receiverFor(fixture, clients, port, dataDir)
  await receiver.start()
  try {
    const again = await new DiagnosticsTransport(config, { sleep: async () => {} }).upload(prepared)
    assert.equal(again.remote.envelopeSha256, prepared.envelopeSha256)
    const manifest = await new DiagnosticsTransport(config).fetchManifest(prepared.bundleId)
    assert.equal(manifest.bundleId, prepared.bundleId)
  } finally {
    await receiver.stop()
    await fixture.cleanup()
  }
})

test('a session nonce survives a receiver restart and cannot be replayed', async () => {
  const fixture = await createDiagnosticsFixture()
  const port = await freePort()
  const dataDir = join(fixture.dir, 'receiver-nonce')
  const clients = [
    { label: 'a', spkiSha256: fixture.clientSpki, ed25519PublicKey: fixture.edPublicRaw, role: 'upload' },
  ]
  const request = {
    operation: 'upload',
    bundleId: preparedFor(fixture, 5).bundleId,
    clientNonce: 'persistent-replay-nonce-0001',
    timestamp: Date.now(),
    clientSpkiSha256: fixture.clientSpki,
  }
  const body = Buffer.from(canonicalJson({
    ...request,
    signature: signSessionRequest(fixture.ed.privateKey, request),
  }), 'utf8')
  let receiver = receiverFor(fixture, clients, port, dataDir)
  await receiver.start()
  try {
    const first = await rawPost(fixture, port, '/v1/session', body)
    assert.equal(first.status, 200)
  } finally {
    await receiver.stop()
  }
  receiver = receiverFor(fixture, clients, port, dataDir)
  await receiver.start()
  try {
    const second = await rawPost(fixture, port, '/v1/session', body)
    assert.equal(second.status, 401)
    assert.equal(second.headers['x-dsh-diag-error'], 'AUTH_REPLAY_REFUSED')
  } finally {
    await receiver.stop()
    await fixture.cleanup()
  }
})

test('session nonce retention covers the full signed-timestamp window across restart', async () => {
  const fixture = await createDiagnosticsFixture()
  const port = await freePort()
  const clock = { now: NOW }
  const skew = MAX_CLOCK_SKEW_MS
  const clients = [
    { label: 'a', spkiSha256: fixture.clientSpki, ed25519PublicKey: fixture.edPublicRaw, role: 'upload' },
  ]
  const dataDir = join(fixture.dir, 'receiver-nonce-window')
  const sessionBody = (nonce, timestamp) => {
    const request = {
      operation: 'upload',
      bundleId: preparedFor(fixture, 5).bundleId,
      clientNonce: nonce,
      timestamp,
      clientSpkiSha256: fixture.clientSpki,
    }
    return Buffer.from(canonicalJson({
      ...request,
      signature: signSessionRequest(fixture.ed.privateKey, request),
    }), 'utf8')
  }

  let receiver = receiverFor(fixture, clients, port, dataDir, { now: () => clock.now })
  await receiver.start()
  try {
    for (const [label, timestamp, nonce] of [
      ['past boundary', NOW - skew, 'fresh-past-boundary-0001'],
      ['current', NOW, 'fresh-current-0001'],
      ['future boundary', NOW + skew, 'fresh-future-boundary-0001'],
    ]) {
      const response = await rawPost(fixture, port, '/v1/session', sessionBody(nonce, timestamp))
      assert.equal(response.status, 200, `${label} fresh request must still be accepted`)
    }
    const outside = await rawPost(fixture, port, '/v1/session', sessionBody('fresh-outside-0001', NOW + skew + 1))
    assert.equal(outside.status, 401)
    assert.equal(outside.headers['x-dsh-diag-error'], 'AUTH_REPLAY_REFUSED')

    const future = sessionBody('window-boundary-nonce-0001', NOW + skew)
    assert.equal((await rawPost(fixture, port, '/v1/session', future)).status, 200)

    clock.now = NOW + skew
    const boundary = await rawPost(fixture, port, '/v1/session', future)
    assert.equal(boundary.status, 401, 'replay at the inclusive timestamp+skew boundary must be refused')
    assert.equal(boundary.headers['x-dsh-diag-error'], 'AUTH_REPLAY_REFUSED')

    clock.now = NOW + 2 * skew
    const last = await rawPost(fixture, port, '/v1/session', future)
    assert.equal(last.status, 401, 'replay at the last accepted timestamp instant must be refused')
    assert.equal(last.headers['x-dsh-diag-error'], 'AUTH_REPLAY_REFUSED')
  } finally {
    await receiver.stop()
  }

  // Persistence: restart at the last instant the signed timestamp is acceptable.
  clock.now = NOW + 2 * skew
  receiver = receiverFor(fixture, clients, port, dataDir, { now: () => clock.now })
  await receiver.start()
  try {
    const replay = await rawPost(fixture, port, '/v1/session', sessionBody('window-boundary-nonce-0001', NOW + skew))
    assert.equal(replay.status, 401)
    assert.equal(replay.headers['x-dsh-diag-error'], 'AUTH_REPLAY_REFUSED')
  } finally {
    await receiver.stop()
    await fixture.cleanup()
  }
})

test('full-envelope digest and header ciphertext digest are distinct domains', async () => {
  const fixture = await createDiagnosticsFixture()
  const port = await freePort()
  const dataDir = join(fixture.dir, 'receiver-digest')
  const receiver = receiverFor(fixture, [
    { label: 'a', spkiSha256: fixture.clientSpki, ed25519PublicKey: fixture.edPublicRaw, role: 'upload' },
  ], port, dataDir)
  await receiver.start()
  try {
    const config = await uploadConfig(fixture, port)
    const prepared = preparedFor(fixture, 4)
    assert.notEqual(sha256Hex(prepared.envelope), prepared.envelopeHeader.ciphertextSha256)
    assert.throws(() => verifyEncryptedBundle({
      manifest: prepared.manifest,
      envelope: prepared.envelope,
      signerPublicKey: fixture.ed.publicKey,
      recipientPrivateKey: fixture.x.privateKey,
      maxFileBytes: 256 * 1024,
      maxTotalBytes: 1024 * 1024,
      expectedEnvelopeSha256: prepared.envelopeHeader.ciphertextSha256,
    }), (error) => error instanceof DiagnosticsError && error.code === 'INTEGRITY_FAILED')

    const inspected = inspectEnvelope(prepared.envelope)
    const header = {
      ...inspected.header,
      ciphertextSha256: sha256Hex(prepared.envelope),
    }
    const { envelopeSignature, ...bound } = header
    void envelopeSignature
    header.envelopeSignature = {
      alg: 'Ed25519',
      keyId: publicKeyId(fixture.ed.privateKey),
      value: signEd25519(fixture.ed.privateKey, envelopeBindingPayload(bound)),
    }
    const headerBytes = Buffer.from(canonicalJson(header), 'utf8')
    const length = Buffer.alloc(4)
    length.writeUInt32BE(headerBytes.length, 0)
    const mutated = Buffer.concat([Buffer.from(ENVELOPE_MAGIC, 'ascii'), length, headerBytes, inspected.ciphertext])
    const mutatedPrepared = {
      ...prepared,
      envelope: mutated,
      envelopeSha256: sha256Hex(mutated),
      envelopeHeader: header,
    }
    await assert.rejects(
      () => new DiagnosticsTransport(config, { sleep: async () => {} }).upload(mutatedPrepared),
      (error) => error instanceof DiagnosticsError && error.code === 'CLIENT_ERROR',
    )
  } finally {
    await receiver.stop()
    await fixture.cleanup()
  }
})

test('a client certificate from an untrusted CA is refused at the handshake', async () => {
  const fixture = await createDiagnosticsFixture()
  const port = await freePort()
  const receiver = receiverFor(fixture, [
    { label: 'a', spkiSha256: fixture.clientSpki, ed25519PublicKey: fixture.edPublicRaw, role: 'upload' },
  ], port, join(fixture.dir, 'receiver-tls'))
  await receiver.start()
  try {
    const response = await rawRequest(
      fixture,
      port,
      'GET',
      '/v1/diagnostics',
      fixture.otherClientCertPem,
      fixture.otherClientKeyPem,
      fixture.otherCaPem,
    ).then(() => 'unexpected', (error) => error)
    assert.ok(response instanceof Error)
  } finally {
    await receiver.stop()
    await fixture.cleanup()
  }
})

function rawRequest(fixture, port, method, path, certPem, keyPem, caPem = fixture.caPem) {
  return import('node:https').then(({ request }) => new Promise((resolve, reject) => {
    const req = request({
      host: '127.0.0.1',
      port,
      path,
      method,
      ca: caPem,
      cert: certPem,
      key: keyPem,
      minVersion: 'TLSv1.3',
      maxVersion: 'TLSv1.3',
      rejectUnauthorized: false,
      checkServerIdentity: () => undefined,
    }, (res) => {
      const chunks = []
      res.on('data', (chunk) => chunks.push(chunk))
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks) }))
    })
    req.on('error', reject)
    req.end()
  }))
}


function rawPost(fixture, port, path, body) {
  return import('node:https').then(({ request }) => new Promise((resolve, reject) => {
    const req = request({
      host: '127.0.0.1',
      port,
      path,
      method: 'POST',
      ca: fixture.caPem,
      cert: fixture.clientCertPem,
      key: fixture.clientKeyPem,
      minVersion: 'TLSv1.3',
      maxVersion: 'TLSv1.3',
      rejectUnauthorized: true,
      checkServerIdentity: () => undefined,
      // A fresh connection per request keeps a stale keep-alive socket from a
      // stopped receiver out of the next assertion, and makes server.close()
      // deterministic on Windows.
      agent: false,
      headers: { 'content-type': 'application/json', 'content-length': body.length },
    }, (res) => {
      const chunks = []
      res.on('data', (chunk) => chunks.push(chunk))
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }))
    })
    req.setTimeout(20_000, () => req.destroy(new Error('rawPost timed out')))
    req.on('error', reject)
    req.write(body)
    req.end()
  }))
}
