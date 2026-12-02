/**
 * Deployable mTLS receiver for the diagnostics handoff.
 *
 * The receiver is deliberately separate from the TUI: it only listens when an
 * operator starts it on an explicit non-standard port, requires a client
 * certificate from a pinned CA, pins each client's SPKI, verifies an Ed25519
 * signature on every request, and stores only encrypted envelopes plus the
 * signed manifest. It never accepts plaintext archives from the wire.
 *
 * Upload and download are separate roles. An upload client may read back only
 * the exact bundle it just finalized, for a short window; it can never list
 * bundles or read another client's bundle. A download client can read a
 * complete bundle without being able to upload.
 */
import { createServer, type Server } from 'node:https'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { randomBytes, type KeyObject, type X509Certificate } from 'node:crypto'
import { mkdir, open, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  validateManifest,
  verifyEncryptedBundle,
  verifyManifestSignature,
} from '../diagnostics/bundle.js'
import {
  canonicalJson,
  parsePrivateKey,
  parsePublicKey,
  publicKeyId,
  sha256Hex,
} from '../diagnostics/crypto.js'
import {
  DIAG_ERROR_CODES,
  DIAG_ERROR_HEADER,
  MAX_CLOCK_SKEW_MS,
  SESSION_TTL_MS,
  SessionStore,
  checkNonce,
  checkTimestamp,
  checkToken,
  peerSpki,
  signSessionResponse,
  verifyRequest,
  verifySessionRequest,
  type Operation,
  type SessionGrant,
  type SignedRequest,
  type SessionRequest,
} from '../diagnostics/protocol.js'
import {
  DiagnosticsError,
  type DiagnosticsManifest,
} from '../diagnostics/types.js'

const MAX_JSON_BYTES = 64 * 1024
const MAX_FINALIZE_BYTES = 4 * 64 * 1024
const MIN_PORT = 1024
const READBACK_WINDOW_MS = 10 * 60 * 1000
const PART_MAX_AGE_MS = 24 * 60 * 60 * 1000
const BUNDLE_ID = /^[0-9]{8}-[0-9]{6}-[0-9]{3}-[0-9a-f]{16}$/
const HASH = /^[0-9a-f]{64}$/

export type ReceiverRole = 'upload' | 'download'

export interface ReceiverClient {
  /** Opaque operator label; never sent to remote clients. */
  label: string
  /** SHA-256 of the certificate SPKI, hex. */
  spkiSha256: string
  /** Raw Ed25519 public key (base64/PEM) used for request signatures. */
  ed25519PublicKey: string
  /** Content-signing key; defaults to the request key above. */
  manifestPublicKey?: string
  role: ReceiverRole
  /** Optional ISO timestamp; an expired client is refused at the handshake. */
  notAfter?: string
}

export interface DiagnosticsReceiverOptions {
  dataDir: string
  port: number
  host?: string
  caPem: string
  serverCertPem: string
  serverKeyPem: string
  clients: readonly ReceiverClient[]
  recipientPrivateKey: string | KeyObject
  serverEd25519PrivateKey: string | KeyObject
  maxBundleBytes?: number
  maxChunkBytes?: number
  maxFileBytes?: number
  maxTotalBytes?: number
  readbackWindowMs?: number
  allowPublicEndpoint?: boolean
  now?: () => number
  random?: () => number
}

export interface ReceiverReceipt {
  schema: 'dsh-ssh-tui/diagnostics-receiver-receipt/v1'
  bundleId: string
  sourceSha: string | null
  createdAt: string
  receivedAt: string
  state: 'STORED'
  /** The receiver verified integrity and schema; it is not a reviewer verdict. */
  verification: 'SERVER_INTEGRITY_ONLY'
  envelopeSha256: string
  envelopeBytes: number
  manifestSha256: string
  archiveSha256: string
  archiveBytes: number
  retentionUntil: string
}

interface BundleState {
  bundleId: string
  complete: boolean
  uploaderSpki: string
  finalizedAt: number
  envelopeBytes: number
  envelopeSha256: string
  manifestSha256: string
  archiveSha256: string
  archiveBytes: number
  manifest: DiagnosticsManifest | null
  receipt: ReceiverReceipt | null
}

interface IdempotencyEntry {
  bundleId: string
  operation: 'upload'
  identity: string
  digest?: string
  manifestSha256?: string
}

interface HttpResult {
  status: number
  headers: Record<string, string | number>
  body?: Buffer | string
}

function socketSpki(socket: unknown): string {
  return peerSpki(socket as Parameters<typeof peerSpki>[0])
}

function header(req: IncomingMessage, name: string): string | undefined {
  const value = req.headers[name.toLowerCase()]
  return Array.isArray(value) ? value[0] : value
}

function send(res: ServerResponse, result: HttpResult): void {
  const body = result.body === undefined
    ? Buffer.alloc(0)
    : (Buffer.isBuffer(result.body) ? result.body : Buffer.from(result.body, 'utf8'))
  res.writeHead(result.status, {
    'content-length': body.length,
    ...result.headers,
  })
  res.end(body)
}

function sendJson(res: ServerResponse, status: number, value: unknown, headers: Record<string, string | number> = {}): void {
  send(res, {
    status,
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(value),
  })
}

function sendError(res: ServerResponse, error: unknown): void {
  const diagnostics = error instanceof DiagnosticsError ? error : new DiagnosticsError('SERVER_ERROR')
  if (diagnostics.code === 'AUTH_FAILED' || diagnostics.code === 'AUTH_REPLAY_REFUSED') {
    const code = DIAG_ERROR_CODES.includes(diagnostics.code as (typeof DIAG_ERROR_CODES)[number])
      ? diagnostics.code
      : 'AUTH_FAILED'
    sendJson(res, 401, { error: code.toLowerCase() }, { [DIAG_ERROR_HEADER]: code })
    return
  }
  if (diagnostics.code === 'TOO_LARGE') {
    sendJson(res, 413, { error: 'too-large' })
    return
  }
  if (diagnostics.code === 'INTEGRITY_FAILED' || diagnostics.code === 'PIN_MISMATCH') {
    sendJson(res, 422, { error: 'integrity-failed' })
    return
  }
  if (diagnostics.code === 'CLIENT_ERROR') {
    sendJson(res, 409, { error: 'conflict' })
    return
  }
  sendJson(res, 500, { error: 'server-error' })
}

function readBody(req: IncomingMessage, limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const declared = Number(header(req, 'content-length') ?? '0')
    if (Number.isFinite(declared) && declared > limit) {
      reject(new DiagnosticsError('TOO_LARGE'))
      req.destroy()
      return
    }
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > limit) {
        reject(new DiagnosticsError('TOO_LARGE'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

function parseJson<T>(body: Buffer): T {
  if (body.length === 0) throw new DiagnosticsError('CLIENT_ERROR')
  try {
    return JSON.parse(body.toString('utf8')) as T
  } catch {
    throw new DiagnosticsError('CLIENT_ERROR')
  }
}

function loopbackHost(host: string): boolean {
  return host === '127.0.0.1' || host === '::1' || host === 'localhost'
}

async function atomicWrite(path: string, data: Buffer | string, mode = 0o600): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  const tmp = `${path}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
  const handle = await open(tmp, 'wx', mode)
  try {
    await handle.writeFile(data)
    await handle.sync()
  } finally {
    await handle.close()
  }
  try {
    await rename(tmp, path)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code !== 'EEXIST' && code !== 'EPERM' && code !== 'EACCES') {
      await rm(tmp, { force: true })
      throw error
    }
    await rm(path, { force: true })
    await rename(tmp, path)
  }
}

async function fileSize(path: string): Promise<number | undefined> {
  try {
    const info = await stat(path)
    return info.isFile() ? info.size : undefined
  } catch {
    return undefined
  }
}

export class DiagnosticsReceiver {
  private readonly options: Required<Pick<DiagnosticsReceiverOptions,
    'dataDir' | 'port' | 'host' | 'maxBundleBytes' | 'maxChunkBytes' | 'maxFileBytes' |
    'maxTotalBytes' | 'readbackWindowMs' | 'allowPublicEndpoint'>> & DiagnosticsReceiverOptions
  private readonly now: () => number
  private readonly random: () => number
  private readonly clientsBySpki = new Map<string, ReceiverClient>()
  private readonly clients: ReceiverClient[]
  private readonly recipientPrivateKey: KeyObject
  private readonly serverEd25519PrivateKey: KeyObject
  private readonly nonces = new Map<string, number>()
  private readonly sessions: SessionStore
  private writeChain: Promise<void> = Promise.resolve()
  private readonly bundles = new Map<string, BundleState>()
  private readonly idempotency = new Map<string, IdempotencyEntry>()
  private server?: Server

  constructor(options: DiagnosticsReceiverOptions) {
    if (!Number.isSafeInteger(options.port) || options.port < MIN_PORT || options.port > 65535 ||
      options.port === 80 || options.port === 443) {
      throw new DiagnosticsError('CONFIG_INVALID')
    }
    const host = options.host ?? '127.0.0.1'
    if (!loopbackHost(host) && options.allowPublicEndpoint !== true) {
      throw new DiagnosticsError('PUBLIC_ENDPOINT_REFUSED')
    }
    if (options.clients.length === 0) throw new DiagnosticsError('CONFIG_INVALID')
    for (const client of options.clients) {
      if (!HASH.test(client.spkiSha256)) throw new DiagnosticsError('CONFIG_INVALID')
      if (client.role !== 'upload' && client.role !== 'download') throw new DiagnosticsError('CONFIG_INVALID')
      if (this.clientsBySpki.has(client.spkiSha256)) throw new DiagnosticsError('CONFIG_INVALID')
      // Parse now: a malformed pinned key must fail at startup, not on a request.
      parsePublicKey(client.ed25519PublicKey, 'ed25519')
      this.clientsBySpki.set(client.spkiSha256, client)
    }
    this.clients = [...options.clients]
    this.options = {
      ...options,
      host,
      dataDir: options.dataDir,
      maxBundleBytes: options.maxBundleBytes ?? 32 * 1024 * 1024,
      maxChunkBytes: options.maxChunkBytes ?? 4 * 1024 * 1024,
      maxFileBytes: options.maxFileBytes ?? 1024 * 1024,
      maxTotalBytes: options.maxTotalBytes ?? 4 * 1024 * 1024,
      readbackWindowMs: options.readbackWindowMs ?? READBACK_WINDOW_MS,
      allowPublicEndpoint: options.allowPublicEndpoint === true,
    }
    this.now = options.now ?? Date.now
    this.random = options.random ?? Math.random
    this.sessions = new SessionStore({ now: this.now })
    this.recipientPrivateKey = typeof options.recipientPrivateKey === 'string'
      ? parsePrivateKey(options.recipientPrivateKey, 'x25519')
      : options.recipientPrivateKey
    this.serverEd25519PrivateKey = typeof options.serverEd25519PrivateKey === 'string'
      ? parsePrivateKey(options.serverEd25519PrivateKey, 'ed25519')
      : options.serverEd25519PrivateKey
  }

  private get objectsDir(): string { return join(this.options.dataDir, 'objects') }
  private get partsDir(): string { return join(this.options.dataDir, 'parts') }
  private bundleDir(bundleId: string): string { return join(this.objectsDir, bundleId) }

  async start(): Promise<{ host: string; port: number }> {
    await mkdir(this.objectsDir, { recursive: true, mode: 0o700 })
    await mkdir(this.partsDir, { recursive: true, mode: 0o700 })
    await this.loadState()
    this.server = createServer({
      key: this.options.serverKeyPem,
      cert: this.options.serverCertPem,
      ca: this.options.caPem,
      requestCert: true,
      rejectUnauthorized: true,
      minVersion: 'TLSv1.3',
      maxVersion: 'TLSv1.3',
      honorCipherOrder: true,
    }, (req, res) => {
      void this.handle(req, res).catch((error) => {
        if (!res.headersSent) sendError(res, error)
        else res.destroy()
      })
    })
    this.server.on('secureConnection', (socket) => {
      try {
        const spki = socketSpki(socket)
        const client = this.clientsBySpki.get(spki)
        if (client === undefined) {
          socket.destroy()
          return
        }
        if (client.notAfter !== undefined && Date.parse(client.notAfter) <= this.now()) socket.destroy()
      } catch {
        socket.destroy()
      }
    })
    this.server.on('tlsClientError', (_error, socket) => {
      socket.destroy()
    })
    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error): void => { this.server?.off('error', onError); reject(error) }
      this.server?.once('error', onError)
      this.server?.listen(this.options.port, this.options.host, () => {
        this.server?.off('error', onError)
        resolve()
      })
    })
    const address = this.server.address()
    if (address === null || typeof address === 'string') throw new DiagnosticsError('SERVER_ERROR')
    return { host: address.address, port: address.port }
  }

  async stop(): Promise<void> {
    const server = this.server
    this.server = undefined
    if (server === undefined) return
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }

  private async loadState(): Promise<void> {
    const entries = await readdir(this.objectsDir, { withFileTypes: true })
    for (const entry of entries) {
      if (!entry.isDirectory() || !BUNDLE_ID.test(entry.name)) continue
      try {
        const raw = await readFile(join(this.bundleDir(entry.name), 'state.json'), 'utf8')
        const state = JSON.parse(raw) as BundleState
        if (state.complete === true && state.bundleId === entry.name) this.bundles.set(entry.name, state)
      } catch {
        // Incomplete/corrupt objects are not served. They stay quarantined on disk.
      }
    }
    try {
      const raw = JSON.parse(await readFile(join(this.options.dataDir, 'idempotency.json'), 'utf8')) as unknown
      if (raw !== null && typeof raw === 'object' && !Array.isArray(raw)) {
        for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
          if (value !== null && typeof value === 'object') {
            const entry = value as Partial<IdempotencyEntry>
            if (entry.operation === 'upload' && typeof entry.bundleId === 'string' &&
              typeof entry.identity === 'string' && BUNDLE_ID.test(entry.bundleId)) {
              this.idempotency.set(key, {
                bundleId: entry.bundleId,
                operation: 'upload',
                identity: entry.identity,
                ...(typeof entry.digest === 'string' ? { digest: entry.digest } : {}),
                ...(typeof entry.manifestSha256 === 'string' ? { manifestSha256: entry.manifestSha256 } : {}),
              })
            }
          }
        }
      }
    } catch {
      // A missing file is the normal first-start state.
    }
    try {
      const raw = JSON.parse(await readFile(join(this.options.dataDir, 'nonces.json'), 'utf8')) as unknown
      if (raw !== null && typeof raw === 'object' && !Array.isArray(raw)) {
        const now = this.now()
        for (const [nonce, expiry] of Object.entries(raw as Record<string, unknown>)) {
          if (typeof expiry === 'number' && Number.isSafeInteger(expiry) && expiry > now) {
            this.nonces.set(nonce, expiry)
          }
        }
      }
    } catch {
      // A missing file is the normal first-start state.
    }
    const cutoff = this.now() - PART_MAX_AGE_MS
    for (const name of await readdir(this.partsDir).catch(() => [] as string[])) {
      if (!name.endsWith('.part')) continue
      const path = join(this.partsDir, name)
      try {
        const info = await stat(path)
        if (info.mtimeMs < cutoff) await rm(path, { force: true })
      } catch {
        // A concurrent cleanup is fine.
      }
    }
  }

  private persistIdempotency(): Promise<void> {
    const snapshot = Object.fromEntries(this.idempotency)
    return atomicWrite(join(this.options.dataDir, 'idempotency.json'), JSON.stringify(snapshot))
  }

  private async bindIdempotency(key: string | undefined, input: IdempotencyEntry): Promise<void> {
    if (key === undefined) return
    if (!/^[A-Za-z0-9._:-]{8,128}$/.test(key)) throw new DiagnosticsError('CLIENT_ERROR')
    const existing = this.idempotency.get(key)
    if (existing !== undefined) {
      if (existing.bundleId !== input.bundleId || existing.operation !== input.operation ||
        existing.identity !== input.identity) {
        throw new DiagnosticsError('CLIENT_ERROR')
      }
      if (input.digest !== undefined && existing.digest !== undefined && existing.digest !== input.digest) {
        throw new DiagnosticsError('CLIENT_ERROR')
      }
      if (input.manifestSha256 !== undefined && existing.manifestSha256 !== undefined &&
        existing.manifestSha256 !== input.manifestSha256) {
        throw new DiagnosticsError('CLIENT_ERROR')
      }
      if (input.digest !== undefined) existing.digest = input.digest
      if (input.manifestSha256 !== undefined) existing.manifestSha256 = input.manifestSha256
    } else {
      this.idempotency.set(key, { ...input })
    }
    await this.persistIdempotency()
  }

  /**
   * Retain a nonce for the whole interval in which its signed timestamp is
   * acceptable. checkTimestamp accepts `<= MAX_CLOCK_SKEW_MS` on either side,
   * so expiry is `timestamp + skew + 1`: the extra millisecond keeps the nonce
   * present at the inclusive `timestamp + skew` boundary. Expanding to the
   * timestamp never widens the authentication window itself.
   */
  private async rememberNonce(nonce: string, timestamp: number): Promise<boolean> {
    const now = this.now()
    for (const [key, expiry] of this.nonces) {
      if (expiry <= now) this.nonces.delete(key)
    }
    if (this.nonces.has(nonce)) return false
    this.nonces.set(nonce, timestamp + MAX_CLOCK_SKEW_MS + 1)
    await this.persistNonces()
    return true
  }

  private persistNonces(): Promise<void> {
    const snapshot = Object.fromEntries(this.nonces)
    const write = this.writeChain.then(() =>
      atomicWrite(join(this.options.dataDir, 'nonces.json'), JSON.stringify(snapshot)))
    this.writeChain = write.catch(() => {})
    return write
  }

  private async auth(
    req: IncomingMessage,
    body: Buffer | undefined,
    operation: Operation,
    bundleId: string,
  ): Promise<{ grant: SessionGrant; client: ReceiverClient }> {
    const token = header(req, 'x-dsh-diag-token') ?? ''
    const nonce = header(req, 'x-dsh-diag-nonce') ?? ''
    const timestamp = Number(header(req, 'x-dsh-diag-timestamp') ?? '0')
    const signature = header(req, 'x-dsh-diag-signature') ?? ''
    const offset = Number(header(req, 'upload-offset') ?? '0')
    const peer = socketSpki(req.socket)
    const client = this.clientsBySpki.get(peer)
    if (client === undefined) throw new DiagnosticsError('AUTH_FAILED')
    checkToken(token)
    checkNonce(nonce)
    checkTimestamp(timestamp, this.now())
    if (!(await this.rememberNonce(nonce, timestamp))) throw new DiagnosticsError('AUTH_REPLAY_REFUSED')
    const grant = this.sessions.get(token, operation, bundleId, peer)
    const signed: SignedRequest = {
      method: req.method ?? 'GET',
      path: req.url ?? '/',
      bodySha256: body === undefined ? null : sha256Hex(body),
      uploadOffset: Number.isSafeInteger(offset) && offset >= 0 ? offset : 0,
      nonce,
      timestamp,
      token,
    }
    verifyRequest(parsePublicKey(client.ed25519PublicKey, 'ed25519'), signed, signature)
    return { grant, client }
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'https://receiver.invalid')
    if (url.search !== '') {
      sendJson(res, 400, { error: 'query-not-allowed' })
      return
    }
    if (req.method === 'POST' && url.pathname === '/v1/session') {
      await this.handleSession(req, res)
      return
    }
    const match = /^\/v1\/diagnostics\/([0-9]{8}-[0-9]{6}-[0-9]{3}-[0-9a-f]{16})(?:\/(manifest|bundle|finalize))?$/.exec(url.pathname)
    if (match === null) {
      sendJson(res, 404, { error: 'not-found' })
      return
    }
    const bundleId = match[1]
    const suffix = match[2]
    if (req.method === 'HEAD' && suffix === undefined) return await this.handleHead(req, res, bundleId)
    if (req.method === 'PUT' && suffix === undefined) return await this.handlePut(req, res, bundleId)
    if (req.method === 'POST' && suffix === 'finalize') return await this.handleFinalize(req, res, bundleId)
    if (req.method === 'GET' && suffix === 'manifest') return await this.handleManifest(req, res, bundleId)
    if (req.method === 'GET' && suffix === 'bundle') return await this.handleBundle(req, res, bundleId)
    sendJson(res, 405, { error: 'method-not-allowed' })
  }

  private async handleSession(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await readBody(req, MAX_JSON_BYTES)
    const parsed = parseJson<Partial<SessionRequest> & { signature?: unknown }>(body)
    if (parsed === null || typeof parsed !== 'object') throw new DiagnosticsError('CLIENT_ERROR')
    const operation = parsed.operation
    const bundleId = parsed.bundleId
    const clientNonce = parsed.clientNonce
    const timestamp = parsed.timestamp
    if (operation !== 'upload' && operation !== 'download') throw new DiagnosticsError('CLIENT_ERROR')
    if (typeof bundleId !== 'string' || !BUNDLE_ID.test(bundleId)) throw new DiagnosticsError('CLIENT_ERROR')
    if (typeof clientNonce !== 'string' || typeof parsed.signature !== 'string' ||
      !Number.isSafeInteger(timestamp)) {
      throw new DiagnosticsError('CLIENT_ERROR')
    }
    checkTimestamp(timestamp as number, this.now())
    checkNonce(clientNonce)
    if (!(await this.rememberNonce(clientNonce, timestamp as number))) throw new DiagnosticsError('AUTH_REPLAY_REFUSED')
    const peer = socketSpki(req.socket)
    const client = this.clientsBySpki.get(peer)
    if (client === undefined) throw new DiagnosticsError('AUTH_FAILED')
    if (parsed.clientSpkiSha256 !== peer) throw new DiagnosticsError('AUTH_FAILED')
    if (operation === 'upload' && client.role !== 'upload') throw new DiagnosticsError('AUTH_FAILED')
    const request: SessionRequest = {
      operation,
      bundleId,
      clientNonce,
      timestamp: timestamp as number,
      clientSpkiSha256: peer,
    }
    verifySessionRequest(parsePublicKey(client.ed25519PublicKey, 'ed25519'), request, parsed.signature)
    const token = randomBytes(32).toString('base64url')
    const expiresAt = this.now() + SESSION_TTL_MS
    const serverNonce = randomBytes(18).toString('base64url')
    const readbackOnly = operation === 'download' && client.role === 'upload'
    this.sessions.issue({
      token,
      operation,
      bundleId,
      clientSpkiSha256: peer,
      expiresAt,
      usedNonces: new Set(),
      consumed: false,
      role: client.role,
      readbackOnly,
    })
    const serverSignature = signSessionResponse(this.serverEd25519PrivateKey, {
      token,
      expiresAt,
      serverNonce,
      clientNonce,
    })
    sendJson(res, 200, { token, expiresAt, serverNonce, serverSignature })
  }

  private async handleHead(req: IncomingMessage, res: ServerResponse, bundleId: string): Promise<void> {
    await this.auth(req, undefined, 'upload', bundleId)
    const state = this.bundles.get(bundleId)
    if (state?.complete === true) {
      send(res, {
        status: 200,
        headers: { 'x-dsh-upload-offset': String(state.envelopeBytes), 'x-dsh-upload-complete': '1' },
      })
      return
    }
    const part = await fileSize(join(this.partsDir, `${bundleId}.part`))
    send(res, {
      status: 200,
      headers: { 'x-dsh-upload-offset': String(part ?? 0), 'x-dsh-upload-complete': '0' },
    })
  }

  private async handlePut(req: IncomingMessage, res: ServerResponse, bundleId: string): Promise<void> {
    const body = await readBody(req, this.options.maxChunkBytes)
    await this.auth(req, body, 'upload', bundleId)
    const idempotencyKey = header(req, 'idempotency-key')
    const identity = socketSpki(req.socket)
    await this.bindIdempotency(idempotencyKey, { bundleId, operation: 'upload', identity })
    const state = this.bundles.get(bundleId)
    if (state?.complete === true) {
      sendJson(res, 200, { complete: true, envelopeSha256: state.envelopeSha256 })
      return
    }
    const offset = Number(header(req, 'upload-offset') ?? '0')
    const partPath = join(this.partsDir, `${bundleId}.part`)
    const current = (await fileSize(partPath)) ?? 0
    if (!Number.isSafeInteger(offset) || offset !== current) {
      sendJson(res, 409, { error: 'offset-mismatch' }, { 'x-dsh-upload-offset': String(current) })
      return
    }
    if (current + body.length > this.options.maxBundleBytes) {
      sendJson(res, 413, { error: 'too-large' })
      return
    }
    const handle = await open(partPath, 'a', 0o600)
    try {
      await handle.write(body)
      await handle.sync()
    } finally {
      await handle.close()
    }
    send(res, { status: 200, headers: { 'x-dsh-upload-offset': String(current + body.length) } })
  }

  private manifestKeyFor(client: ReceiverClient): KeyObject {
    return parsePublicKey(client.manifestPublicKey ?? client.ed25519PublicKey, 'ed25519')
  }

  private async handleFinalize(req: IncomingMessage, res: ServerResponse, bundleId: string): Promise<void> {
    const body = await readBody(req, MAX_FINALIZE_BYTES)
    const { grant, client } = await this.auth(req, body, 'upload', bundleId)
    const manifestKey = this.manifestKeyFor(client)
    const parsed = parseJson<{ manifest?: unknown; envelopeSha256?: unknown }>(body)
    if (parsed === null || typeof parsed !== 'object' ||
      typeof parsed.envelopeSha256 !== 'string' || !HASH.test(parsed.envelopeSha256)) {
      throw new DiagnosticsError('CLIENT_ERROR')
    }
    const idempotencyKey = header(req, 'idempotency-key')
    const identity = socketSpki(req.socket)
    await this.bindIdempotency(idempotencyKey, {
      bundleId,
      operation: 'upload',
      identity,
      digest: parsed.envelopeSha256,
    })
    const existing = this.bundles.get(bundleId)
    if (existing?.complete === true) {
      if (existing.envelopeSha256 !== parsed.envelopeSha256) throw new DiagnosticsError('CLIENT_ERROR')
      sendJson(res, 200, {
        manifest: existing.manifest,
        envelopeSha256: existing.envelopeSha256,
        envelopeBytes: existing.envelopeBytes,
        receipt: existing.receipt,
      })
      return
    }
    const partPath = join(this.partsDir, `${bundleId}.part`)
    const size = await fileSize(partPath)
    if (size === undefined || size === 0) {
      sendJson(res, 404, { error: 'no-upload' })
      return
    }
    const envelope = await readFile(partPath)
    if (sha256Hex(envelope) !== parsed.envelopeSha256) throw new DiagnosticsError('INTEGRITY_FAILED')
    let manifest: DiagnosticsManifest
    try {
      manifest = validateManifest(parsed.manifest)
      verifyManifestSignature(manifest, manifestKey)
    } catch {
      throw new DiagnosticsError('INTEGRITY_FAILED')
    }
    if (manifest.bundleId !== bundleId) throw new DiagnosticsError('INTEGRITY_FAILED')
    // Reuse the shared verifier: full-envelope digest vs signed finalize
    // expectation, header ciphertext digest, manifest/archive/files bindings,
    // decryption, tar containment and metadata/versions allowlists.
    verifyEncryptedBundle({
      manifest,
      envelope,
      signerPublicKey: manifestKey,
      recipientPrivateKey: this.recipientPrivateKey,
      maxFileBytes: this.options.maxFileBytes,
      maxTotalBytes: this.options.maxTotalBytes,
      expectedEnvelopeSha256: parsed.envelopeSha256,
    })
    const manifestBytes = Buffer.from(canonicalJson(manifest), 'utf8')
    const manifestSha256 = sha256Hex(manifestBytes)
    const receivedAt = new Date(this.now()).toISOString()
    const receipt: ReceiverReceipt = {
      schema: 'dsh-ssh-tui/diagnostics-receiver-receipt/v1',
      bundleId,
      sourceSha: manifest.sourceSha,
      createdAt: manifest.createdAt,
      receivedAt,
      state: 'STORED',
      verification: 'SERVER_INTEGRITY_ONLY',
      envelopeSha256: parsed.envelopeSha256,
      envelopeBytes: envelope.length,
      manifestSha256,
      archiveSha256: manifest.archive.sha256,
      archiveBytes: manifest.archive.bytes,
      retentionUntil: new Date(this.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
    }
    const dir = this.bundleDir(bundleId)
    await mkdir(dir, { recursive: true, mode: 0o700 })
    try {
      await rename(partPath, join(dir, 'envelope.bin'))
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code !== 'EEXIST' && code !== 'EPERM' && code !== 'EACCES') throw error
      await rm(join(dir, 'envelope.bin'), { force: true })
      await rename(partPath, join(dir, 'envelope.bin'))
    }
    await atomicWrite(join(dir, 'manifest.json'), manifestBytes)
    await atomicWrite(join(dir, 'receipt.json'), JSON.stringify(receipt, null, 2) + '\n')
    const state: BundleState = {
      bundleId,
      complete: true,
      uploaderSpki: identity,
      finalizedAt: this.now(),
      envelopeBytes: envelope.length,
      envelopeSha256: parsed.envelopeSha256,
      manifestSha256,
      archiveSha256: manifest.archive.sha256,
      archiveBytes: manifest.archive.bytes,
      manifest,
      receipt,
    }
    this.bundles.set(bundleId, state)
    await atomicWrite(join(dir, 'state.json'), JSON.stringify(state, null, 2) + '\n')
    if (idempotencyKey !== undefined) {
      await this.bindIdempotency(idempotencyKey, {
        bundleId,
        operation: 'upload',
        identity,
        digest: parsed.envelopeSha256,
        manifestSha256,
      })
    }
    this.sessions.consume(grant)
    sendJson(res, 201, {
      manifest,
      envelopeSha256: state.envelopeSha256,
      envelopeBytes: state.envelopeBytes,
      receipt,
    })
  }

  private readAllowed(grant: SessionGrant, client: ReceiverClient, state: BundleState, spki: string): boolean {
    if (client.role === 'download') return true
    if (client.role === 'upload' && grant.readbackOnly === true) {
      return state.uploaderSpki === spki && this.now() - state.finalizedAt <= this.options.readbackWindowMs
    }
    return false
  }

  private async handleManifest(req: IncomingMessage, res: ServerResponse, bundleId: string): Promise<void> {
    const { grant, client } = await this.auth(req, undefined, 'download', bundleId)
    const state = this.bundles.get(bundleId)
    if (state?.complete !== true) {
      sendJson(res, 404, { error: 'not-found' })
      return
    }
    if (!this.readAllowed(grant, client, state, socketSpki(req.socket))) {
      sendJson(res, 403, { error: 'auth-failed' })
      return
    }
    this.sessions.consume(grant)
    if (state.manifest === null) {
      sendJson(res, 500, { error: 'server-error' })
      return
    }
    sendJson(res, 200, state.manifest)
  }

  private async handleBundle(req: IncomingMessage, res: ServerResponse, bundleId: string): Promise<void> {
    const { grant, client } = await this.auth(req, undefined, 'download', bundleId)
    const state = this.bundles.get(bundleId)
    if (state?.complete !== true) {
      sendJson(res, 404, { error: 'not-found' })
      return
    }
    if (!this.readAllowed(grant, client, state, socketSpki(req.socket))) {
      sendJson(res, 403, { error: 'auth-failed' })
      return
    }
    this.sessions.consume(grant)
    const envelope = await readFile(join(this.bundleDir(bundleId), 'envelope.bin'))
    if (sha256Hex(envelope) !== state.envelopeSha256) {
      sendJson(res, 500, { error: 'server-error' })
      return
    }
    send(res, {
      status: 200,
      headers: {
        'content-type': 'application/octet-stream',
        'x-dsh-envelope-sha256': state.envelopeSha256,
      },
      body: envelope,
    })
  }
}
