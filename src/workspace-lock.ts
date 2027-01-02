/**
 * Cross-process exclusive lock for one canonical Workspace storage root.
 *
 * Exclusion is an OS listener held open until the Host exits: a Windows named
 * pipe, or a POSIX Unix socket beside the canonical storage root. The kernel
 * releases that listener when the process dies. A PID file is not the lock.
 * Display detach does not release it.
 */

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, realpathSync, unlinkSync } from 'node:fs'
import { createConnection, createServer, type Server } from 'node:net'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { foldStorageIdentity, usesNamedPipeLock } from './platform.js'
import { resolveDshHome } from './display-sock.js'

export interface WorkspaceLockInfo {
  readonly pid: number
  readonly storageIdentity: string
  readonly startedAt: string
  readonly endpoint: string
}

export class WorkspaceLockHeldError extends Error {
  readonly lock: WorkspaceLockInfo
  readonly path: string
  constructor(lock: WorkspaceLockInfo, path: string) {
    super(`workspace storage is busy (pid ${lock.pid})`)
    this.name = 'WorkspaceLockHeldError'
    this.lock = lock
    this.path = path
  }
}

export class WorkspaceLockStateError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WorkspaceLockStateError'
  }
}

interface HeldLock {
  readonly server: Server
  readonly info: WorkspaceLockInfo
}

let held: HeldLock | undefined

export function workspaceLockHeldByThisProcess(): boolean {
  return held !== undefined && held.info.pid === process.pid && held.server.listening
}

export function heldWorkspaceLock(): WorkspaceLockInfo | undefined {
  return held?.info
}

/** Canonical storage identity. Windows compares case-insensitively after realpath. */
export function canonicalStorageIdentity(storageRoot: string): string {
  const absolute = resolve(storageRoot)
  let canonical: string
  try {
    mkdirSync(absolute, { recursive: true, mode: 0o700 })
    canonical = realpathSync(absolute)
  } catch (error) {
    throw new WorkspaceLockStateError(`workspace storage identity could not be confirmed: ${String(error)}`)
  }
  return foldStorageIdentity(canonical)
}

export function workspaceLockEndpoint(storageRoot: string): string {
  const identity = canonicalStorageIdentity(storageRoot)
  const digest = createHash('sha256').update(identity).digest('hex').slice(0, 32)
  if (usesNamedPipeLock()) return `\\\\.\\pipe\\dsh-relay-ws-${digest}`
  const beside = join(dirname(identity), `.relay-ws-${digest.slice(0, 16)}.sock`)
  if (Buffer.byteLength(beside) <= 100) return beside
  const fallback = join('/tmp', `dshr-${digest.slice(0, 20)}.sock`)
  if (Buffer.byteLength(fallback) <= 100) return fallback
  throw new WorkspaceLockStateError('workspace lock endpoint is too long to confirm')
}

/** Kept so older tests can name the lock object. The OS endpoint is the lock. */
export function workspaceLockPath(storageRoot: string, _lockDir?: string): string {
  return workspaceLockEndpoint(storageRoot)
}

function listenExclusive(endpoint: string): Promise<Server> {
  return new Promise((resolveListen, reject) => {
    const server = createServer(socket => socket.end())
    const onError = (error: NodeJS.ErrnoException) => {
      server.close()
      reject(error)
    }
    server.once('error', onError)
    server.listen(endpoint, () => {
      server.off('error', onError)
      server.unref()
      resolveListen(server)
    })
  })
}

function endpointBusy(endpoint: string): Promise<boolean> {
  return new Promise(resolveBusy => {
    const socket = createConnection(endpoint)
    const done = (busy: boolean) => {
      socket.removeAllListeners()
      socket.destroy()
      resolveBusy(busy)
    }
    socket.setTimeout(400, () => done(false))
    socket.once('connect', () => done(true))
    socket.once('error', () => done(false))
  })
}

export async function probeWorkspaceLock(storageRoot: string): Promise<'held' | 'busy' | 'free' | 'unknown'> {
  try {
    const identity = canonicalStorageIdentity(storageRoot)
    if (held !== undefined && held.info.storageIdentity === identity && held.server.listening) return 'held'
    const endpoint = workspaceLockEndpoint(storageRoot)
    if (await endpointBusy(endpoint)) return 'busy'
    return 'free'
  } catch {
    return 'unknown'
  }
}

export async function acquireWorkspaceLock(storageRoot: string, _lockDir?: string, pid = process.pid): Promise<WorkspaceLockInfo> {
  const identity = canonicalStorageIdentity(storageRoot)
  if (held !== undefined && held.info.storageIdentity === identity && held.server.listening) return held.info
  if (held !== undefined) {
    throw new WorkspaceLockStateError('this process already holds a different workspace storage lock')
  }
  const endpoint = workspaceLockEndpoint(storageRoot)
  const info: WorkspaceLockInfo = {
    pid,
    storageIdentity: identity,
    startedAt: new Date().toISOString(),
    endpoint,
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const server = await listenExclusive(endpoint)
      held = { server, info }
      return info
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code !== 'EADDRINUSE' && code !== 'EEXIST') {
        throw new WorkspaceLockStateError(`workspace lock state could not be confirmed: ${String(error)}`)
      }
      if (await endpointBusy(endpoint)) {
        throw new WorkspaceLockHeldError(info, endpoint)
      }
      if (!usesNamedPipeLock()) {
        try {
          unlinkSync(endpoint)
        } catch {
          // Another process may already have replaced the stale socket.
        }
      }
    }
  }
  if (await endpointBusy(endpoint)) throw new WorkspaceLockHeldError(info, endpoint)
  throw new WorkspaceLockStateError('workspace lock could not be acquired')
}

export async function releaseWorkspaceLock(storageRoot?: string, _lockDir?: string, pid = process.pid): Promise<void> {
  if (held === undefined) return
  if (held.info.pid !== pid) return
  if (storageRoot !== undefined && canonicalStorageIdentity(storageRoot) !== held.info.storageIdentity) return
  const current = held
  held = undefined
  await new Promise<void>(resolveClose => current.server.close(() => resolveClose()))
  if (!usesNamedPipeLock()) {
    try {
      unlinkSync(current.info.endpoint)
    } catch {
      // The socket file is already gone.
    }
  }
}

export async function workspaceLockBusy(storageRoot: string, _lockDir?: string): Promise<boolean> {
  return (await probeWorkspaceLock(storageRoot)) === 'busy'
}

/** Test helper: drop the in-process holder after the listener is closed. */
export function resetWorkspaceLockForTest(): void {
  held = undefined
}

export function defaultWorkspaceStorageRoot(dshHome = resolveDshHome()): string {
  return join(dshHome, 'relay-workspace-store')
}

export function resolveWorkspaceStorageRoot(configured?: string): string {
  const explicit = configured?.trim() || process.env.DSH_WORKSPACE_STORE?.trim()
  if (explicit !== undefined && explicit !== '') return resolve(explicit)
  return defaultWorkspaceStorageRoot(resolveDshHome())
}

export function sharedWebStorageRoots(dshHome = resolveDshHome()): string[] {
  return [
    join(dshHome, 'storages'),
    join(dshHome, 'storage'),
    join(homedir(), '.dsh', 'storages'),
  ].map(path => {
    const absolute = resolve(path)
    if (!existsSync(absolute)) return foldStorageIdentity(absolute)
    try {
      return foldStorageIdentity(realpathSync(absolute))
    } catch {
      return foldStorageIdentity(absolute)
    }
  })
}
