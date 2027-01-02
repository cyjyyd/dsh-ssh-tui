/**
 * Cross-process exclusive lock for one canonical Workspace storage root.
 *
 * Windows holds a named pipe. POSIX holds a kernel flock on a lock file bound
 * to the canonical storage identity. The lock file is never unlinked to reclaim
 * the lock. The holder stays alive until the Host exits; if the Host dies, the
 * holder sees stdin close and the kernel releases the flock.
 */

import { createHash } from 'node:crypto'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, realpathSync } from 'node:fs'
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
  readonly info: WorkspaceLockInfo
  readonly server?: Server
  readonly holder?: ChildProcess
}

let held: HeldLock | undefined

const FLOCK_HOLDER = `
import fcntl, os, sys
path = sys.argv[1]
fd = os.open(path, os.O_RDWR | os.O_CREAT, 0o600)
try:
    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
except BlockingIOError:
    sys.stdout.write('busy\\n')
    sys.stdout.flush()
    sys.exit(2)
sys.stdout.write('held\\n')
sys.stdout.flush()
sys.stdin.read()
`

export function workspaceLockHeldByThisProcess(): boolean {
  if (held === undefined || held.info.pid !== process.pid) return false
  if (held.server !== undefined) return held.server.listening
  return held.holder !== undefined && held.holder.exitCode === null && held.holder.signalCode === null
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
  return join(dirname(identity), `.relay-ws-${digest.slice(0, 16)}.lock`)
}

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

function pythonExecutable(): string {
  for (const exe of ['python3', 'python']) {
    const probe = spawnSync(exe, ['-c', 'import fcntl'], { encoding: 'utf8', windowsHide: true })
    if (probe.status === 0) return exe
  }
  throw new WorkspaceLockStateError('kernel flock is unavailable: python fcntl is missing')
}

function flockBusy(lockPath: string): boolean {
  const exe = pythonExecutable()
  const probe = spawnSync(exe, ['-c', `
import fcntl, os, sys
fd = os.open(sys.argv[1], os.O_RDWR | os.O_CREAT, 0o600)
try:
    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
except BlockingIOError:
    sys.exit(2)
fcntl.flock(fd, fcntl.LOCK_UN)
`, lockPath], { encoding: 'utf8', windowsHide: true })
  if (probe.status === 2) return true
  if (probe.status === 0) return false
  throw new WorkspaceLockStateError('workspace lock state could not be confirmed')
}

function startFlockHolder(lockPath: string): Promise<ChildProcess> {
  const exe = pythonExecutable()
  return new Promise((resolveHolder, reject) => {
    const child = spawn(exe, ['-c', FLOCK_HOLDER, lockPath], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    let settled = false
    const finish = (error?: Error) => {
      if (settled) return
      settled = true
      if (error !== undefined) {
        child.kill()
        reject(error)
      } else {
        resolveHolder(child)
      }
    }
    const timer = setTimeout(() => finish(new WorkspaceLockStateError('workspace lock state could not be confirmed')), 4000)
    child.stdout?.on('data', chunk => {
      const text = String(chunk)
      if (text.includes('held')) {
        clearTimeout(timer)
        finish()
      } else if (text.includes('busy')) {
        clearTimeout(timer)
        finish(new WorkspaceLockHeldError({
          pid: process.pid,
          storageIdentity: lockPath,
          startedAt: new Date().toISOString(),
          endpoint: lockPath,
        }, lockPath))
      }
    })
    child.once('error', error => {
      clearTimeout(timer)
      finish(new WorkspaceLockStateError(`kernel flock is unavailable: ${String(error)}`))
    })
    child.once('exit', code => {
      clearTimeout(timer)
      if (!settled) finish(code === 2
        ? new WorkspaceLockHeldError({
          pid: process.pid,
          storageIdentity: lockPath,
          startedAt: new Date().toISOString(),
          endpoint: lockPath,
        }, lockPath)
        : new WorkspaceLockStateError('workspace lock state could not be confirmed'))
    })
  })
}

export async function probeWorkspaceLock(storageRoot: string): Promise<'held' | 'busy' | 'free' | 'unknown'> {
  try {
    const identity = canonicalStorageIdentity(storageRoot)
    if (held !== undefined && held.info.storageIdentity === identity && workspaceLockHeldByThisProcess()) return 'held'
    const endpoint = workspaceLockEndpoint(storageRoot)
    if (usesNamedPipeLock()) return (await endpointBusy(endpoint)) ? 'busy' : 'free'
    return flockBusy(endpoint) ? 'busy' : 'free'
  } catch {
    return 'unknown'
  }
}

export async function acquireWorkspaceLock(storageRoot: string, _lockDir?: string, pid = process.pid): Promise<WorkspaceLockInfo> {
  const identity = canonicalStorageIdentity(storageRoot)
  if (held !== undefined && held.info.storageIdentity === identity && workspaceLockHeldByThisProcess()) return held.info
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
  if (usesNamedPipeLock()) {
    try {
      const server = await listenExclusive(endpoint)
      held = { server, info }
      return info
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'EADDRINUSE' || code === 'EEXIST' || await endpointBusy(endpoint)) {
        throw new WorkspaceLockHeldError(info, endpoint)
      }
      throw new WorkspaceLockStateError(`workspace lock state could not be confirmed: ${String(error)}`)
    }
  }
  mkdirSync(dirname(endpoint), { recursive: true, mode: 0o700 })
  const holder = await startFlockHolder(endpoint)
  held = { holder, info }
  return info
}

export async function releaseWorkspaceLock(storageRoot?: string, _lockDir?: string, pid = process.pid): Promise<void> {
  if (held === undefined) return
  if (held.info.pid !== pid) return
  if (storageRoot !== undefined && canonicalStorageIdentity(storageRoot) !== held.info.storageIdentity) return
  const current = held
  held = undefined
  if (current.server !== undefined) {
    await new Promise<void>(resolveClose => current.server!.close(() => resolveClose()))
    return
  }
  const holder = current.holder
  if (holder === undefined) return
  holder.stdin?.end()
  await new Promise<void>(resolveExit => {
    if (holder.exitCode !== null) {
      resolveExit()
      return
    }
    holder.once('exit', () => resolveExit())
    setTimeout(() => {
      if (holder.exitCode === null) holder.kill()
    }, 1000)
  })
}

export async function workspaceLockBusy(storageRoot: string, _lockDir?: string): Promise<boolean> {
  return (await probeWorkspaceLock(storageRoot)) === 'busy'
}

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
