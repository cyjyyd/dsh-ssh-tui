#!/usr/bin/env node
/**
 * Start the deployable diagnostics receiver.
 *
 * Secrets are read only from 0600 files; no credential is accepted on argv or
 * printed. The process listens on exactly one explicit non-standard port and
 * requires TLS 1.3 with a client certificate from the pinned CA.
 */
import { readFile, stat } from 'node:fs/promises'
import process from 'node:process'
import { DiagnosticsReceiver } from '../lib/receiver/receiver.js'

const EXIT_CONFIG = 2

function arg(name) {
  const index = process.argv.indexOf(name)
  return index >= 0 ? process.argv[index + 1] : undefined
}

function env(name) {
  const value = process.env[name]
  return value !== undefined && value.trim() !== '' ? value : undefined
}

async function secretFile(path, label, { key = true } = {}) {
  if (path === undefined) throw new Error(`missing ${label}`)
  let info
  try {
    info = await stat(path)
  } catch {
    throw new Error(`unreadable ${label}`)
  }
  if (!info.isFile()) throw new Error(`not a regular file: ${label}`)
  if (info.size <= 0 || info.size > 1024 * 1024) throw new Error(`bad size: ${label}`)
  if (process.platform !== 'win32' && key && (info.mode & 0o077) !== 0) {
    throw new Error(`insecure permissions: ${label} (expected 0600)`)
  }
  return await readFile(path, 'utf8')
}

function log(code) {
  // Fixed classes only: no paths, host names, tokens or payload bytes.
  process.stderr.write(`receiver: ${code}\n`)
}

async function main() {
  process.umask(0o077)
  const dataDir = arg('--data-dir') ?? env('DSH_RECEIVER_DATA_DIR') ?? '.receiver-data'
  const port = Number(arg('--port') ?? env('DSH_RECEIVER_PORT') ?? '18443')
  const host = arg('--host') ?? env('DSH_RECEIVER_HOST') ?? '127.0.0.1'
  const allowPublicEndpoint = env('DSH_RECEIVER_ALLOW_PUBLIC_ENDPOINT') === '1'
  if (!Number.isSafeInteger(port) || port < 1024 || port > 65535 || port === 80 || port === 443) {
    throw new Error('invalid port')
  }

  const caPem = await secretFile(env('DSH_RECEIVER_CA_FILE'), 'CA file', { key: false })
  const serverCertPem = await secretFile(env('DSH_RECEIVER_CERT_FILE'), 'server certificate', { key: false })
  const serverKeyPem = await secretFile(env('DSH_RECEIVER_KEY_FILE'), 'server key')
  const recipientPrivateKey = await secretFile(env('DSH_RECEIVER_RECIPIENT_X25519_KEY_FILE'), 'recipient X25519 key')
  const serverEd25519PrivateKey = await secretFile(env('DSH_RECEIVER_ED25519_KEY_FILE'), 'server Ed25519 key')
  const allowlistText = await secretFile(env('DSH_RECEIVER_CLIENT_ALLOWLIST_FILE'), 'client allowlist')
  let parsed
  try {
    parsed = JSON.parse(allowlistText)
  } catch {
    throw new Error('invalid client allowlist')
  }
  if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.clients)) {
    throw new Error('invalid client allowlist')
  }
  const clients = parsed.clients.map((client) => {
    if (client === null || typeof client !== 'object' ||
      typeof client.label !== 'string' || typeof client.spkiSha256 !== 'string' ||
      typeof client.ed25519PublicKey !== 'string' ||
      (client.role !== 'upload' && client.role !== 'download')) {
      throw new Error('invalid client allowlist entry')
    }
    return {
      label: client.label.slice(0, 64),
      spkiSha256: client.spkiSha256,
      ed25519PublicKey: client.ed25519PublicKey,
      ...(typeof client.manifestPublicKey === 'string' ? { manifestPublicKey: client.manifestPublicKey } : {}),
      role: client.role,
      ...(typeof client.notAfter === 'string' ? { notAfter: client.notAfter } : {}),
    }
  })

  const receiver = new DiagnosticsReceiver({
    dataDir,
    port,
    host,
    caPem,
    serverCertPem,
    serverKeyPem,
    clients,
    recipientPrivateKey,
    serverEd25519PrivateKey,
    allowPublicEndpoint,
  })
  const address = await receiver.start()
  process.stdout.write(`READY ${address.host} ${address.port}\n`)
  const shutdown = async () => {
    await receiver.stop().catch(() => {})
    process.exit(0)
  }
  process.on('SIGTERM', () => { void shutdown() })
  process.on('SIGINT', () => { void shutdown() })
  process.on('uncaughtException', () => {
    log('FATAL')
    process.exit(1)
  })
  process.on('unhandledRejection', () => {
    log('FATAL')
    process.exit(1)
  })
  await new Promise(() => {})
}

main().catch((error) => {
  const message = error instanceof Error ? error.message : ''
  // Only a fixed class is logged, never the underlying value.
  log(message.startsWith('invalid') || message.startsWith('insecure') || message.startsWith('missing') ||
    message.startsWith('unreadable') || message.startsWith('not a regular') || message.startsWith('bad size')
    ? message.split(':')[0]
    : 'CONFIG_INVALID')
  process.exit(EXIT_CONFIG)
})
