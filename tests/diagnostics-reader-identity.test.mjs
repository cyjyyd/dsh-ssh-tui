/**
 * Item 1 (G3/M7): a real local mTLS reader must verify the sender's manifest
 * with the configured sender public key, not with its own request key.
 *
 * These tests deliberately do NOT inject a fake transport: every manifest and
 * envelope is fetched over TLS 1.3 mTLS from the reference receiver. The reader
 * has its own client certificate and Ed25519 request key; the sender's public
 * key is the only content-verification key it is given.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { publishDiagnosticFailure, fetchDiagnosticBundle } from '../lib/diagnostics/index.js'
import { DiagnosticsTransport } from '../lib/diagnostics/transport.js'
import { configFor, createDiagnosticsFixture } from './helpers/diagnostics-fixture.mjs'
import { DiagnosticsMockServer } from './helpers/diagnostics-server.mjs'

const NOW = Date.UTC(2026, 10, 28, 12, 0, 0)

function context(overrides = {}) {
  return {
    kind: 'turn-error',
    failureCode: 'TURN_ERROR',
    phase: 'turn',
    exitCode: 1,
    elapsedMs: 100,
    problemClasses: ['UNKNOWN'],
    observedAt: NOW,
    ...overrides,
  }
}

function rawPublicBase64(keyObject) {
  return keyObject.publicKey.export({ type: 'spki', format: 'der' }).subarray(12).toString('base64')
}

async function setup() {
  const fixture = await createDiagnosticsFixture()
  const server = new DiagnosticsMockServer({
    caPem: fixture.caPem,
    serverCertPem: fixture.serverCertPem,
    serverKeyPem: fixture.serverKeyPem,
    clientSpkis: [fixture.clientSpki, fixture.secondClientSpki],
    clientEd25519PublicKeys: [fixture.ed.publicKey, fixture.readerEd.publicKey],
    manifestPublicKey: fixture.ed.publicKey,
    serverEd25519PrivateKey: fixture.serverEd.privateKey,
    recipientPrivateKey: fixture.x.privateKey,
  })
  const { port } = await server.start()
  const senderConfig = await configFor(fixture, { DSH_DIAGNOSTICS_PORT: String(port) })
  const readerConfig = await configFor(fixture, {
    DSH_DIAGNOSTICS_PORT: String(port),
    DSH_DIAGNOSTICS_CERT_FILE: fixture.paths['second-client.crt'],
    DSH_DIAGNOSTICS_KEY_FILE: fixture.paths['second-client.key'],
    DSH_DIAGNOSTICS_CLIENT_ED25519_KEY_FILE: fixture.readerEdPath,
    DSH_DIAGNOSTICS_CLIENT_ED25519_PUBLIC_KEY: fixture.edPublicRaw,
    DSH_DIAGNOSTICS_RECIPIENT_X25519_PRIVATE_KEY_PEM: fixture.xPrivatePem,
  })
  return { fixture, server, port, senderConfig, readerConfig }
}

async function publishOne(senderConfig) {
  const transport = new DiagnosticsTransport(senderConfig, { sleep: async () => {} })
  const published = await publishDiagnosticFailure(context(), {
    config: senderConfig,
    transport,
    dedupe: false,
    skipRateLimit: true,
    now: NOW,
  })
  assert.equal(published.state, 'verified')
  return published.receipt.bundleId
}

test('a real mTLS reader with its own request key verifies the pinned sender manifest', async () => {
  const { fixture, server, senderConfig, readerConfig } = await setup()
  try {
    const bundleId = await publishOne(senderConfig)
    const before = server.requestCount
    const fetched = await fetchDiagnosticBundle(bundleId, { config: readerConfig })
    assert.equal(fetched.state, 'verified')
    assert.equal(fetched.verifiedContent, true)
    assert.equal(fetched.manifest.exitCode, 1)
    // Real network path: session + manifest + bundle requests, not a fake object.
    assert.ok(server.requestCount > before)
  } finally {
    await server.stop()
    await fixture.cleanup()
  }
})

test('a reader that only has its own request key rejects the sender manifest with PIN_MISMATCH', async () => {
  const { fixture, server, senderConfig, readerConfig } = await setup()
  try {
    const bundleId = await publishOne(senderConfig)
    const readerOnly = { ...readerConfig, clientEd25519PublicKey: undefined }
    await assert.rejects(
      fetchDiagnosticBundle(bundleId, { config: readerOnly }),
      (error) => error.code === 'PIN_MISMATCH',
    )
  } finally {
    await server.stop()
    await fixture.cleanup()
  }
})

test('a wrong pinned sender public key is a PIN_MISMATCH, not a reader-key acceptance', async () => {
  const { fixture, server, senderConfig, readerConfig } = await setup()
  try {
    const bundleId = await publishOne(senderConfig)
    const otherSender = generateKeyPairSync('ed25519')
    const wrongPin = {
      ...readerConfig,
      clientEd25519PublicKey: rawPublicBase64(otherSender),
    }
    await assert.rejects(
      fetchDiagnosticBundle(bundleId, { config: wrongPin }),
      (error) => error.code === 'PIN_MISMATCH',
    )
  } finally {
    await server.stop()
    await fixture.cleanup()
  }
})

test('same-key sender upload still succeeds with the default derived content key', async () => {
  const { fixture, server, senderConfig } = await setup()
  try {
    assert.equal(senderConfig.clientEd25519PublicKey, undefined)
    const bundleId = await publishOne(senderConfig)
    assert.match(bundleId, /^[0-9]{8}-[0-9]{6}-[0-9]{3}-[0-9a-f]{16}$/)
  } finally {
    await server.stop()
    await fixture.cleanup()
  }
})
