/**
 * Cross-process exclusive lock for one canonical Workspace storage root.
 *
 * The lock is taken before the official Workspace plugin mounts and is released
 * only when the Host fiber exits. A detached display does not release it.
 * A live owner pid keeps the lock even when that process no longer paints.
 */

import { createHash } from 'node:crypto'
import { mkdirSync, realpathSync, writeFileSync, readFileSync, unlinkSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { processIsAlive } from './session-lock.js'
import { foldStorageIdentity } from './platform.js'

export interface WorkspaceLockInfo {
  readonly pid: number
  readonly storageIdentity: string
  readonly startedAt: string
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

let held: { path: string; info: WorkspaceLockInfo } | undefined

export function workspaceLockHeldByThisProcess(): boolean {
  return held !== undefined && held.info.pid === process.pid
}

export function heldWorkspaceLock(): WorkspaceLockInfo | undefined {
  return held?.info
}

/** Canonical storage identity. Windows compares case-insensitively after realpath. */
export function canonicalStorageIdentity(storageRoot: string): string {
  const absolute = resolve(storageRoot)
  let canonical = absolute
  try {
    canonical = realpathSync(absolute)
  } catch {
    canonical = absolute
  }
  return foldStorageIdentity(canonical)
}

export function workspaceLockPath(storageRoot: string, lockDir: string): string {
  const identity = canonicalStorageIdentity(storageRoot)
  const digest = createHash('sha256').update(identity).digest('hex').slice(0, 32)
  return join(lockDir, `${digest}.json`)
}

function parseLock(raw: string): WorkspaceLockInfo | undefined {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>
    const pid = typeof parsed.pid === 'number' && Number.isInteger(parsed.pid) ? parsed.pid : undefined
    const storageIdentity = typeof parsed.storageIdentity === 'string' ? parsed.storageIdentity : undefined
    const startedAt = typeof parsed.startedAt === 'string' ? parsed.startedAt : undefined
    if (pid === undefined || pid <= 0 || storageIdentity === undefined || startedAt === undefined) return undefined
    return { pid, storageIdentity, startedAt }
  } catch {
    return undefined
  }
}

export function readWorkspaceLock(storageRoot: string, lockDir: string): WorkspaceLockInfo | undefined {
  const path = workspaceLockPath(storageRoot, lockDir)
  if (!existsSync(path)) return undefined
  try {
    return parseLock(readFileSync(path, 'utf8'))
  } catch {
    return undefined
  }
}

export function acquireWorkspaceLock(storageRoot: string, lockDir: string, pid = process.pid): WorkspaceLockInfo {
  mkdirSync(storageRoot, { recursive: true, mode: 0o700 })
  mkdirSync(lockDir, { recursive: true, mode: 0o700 })
  const identity = canonicalStorageIdentity(storageRoot)
  const path = workspaceLockPath(storageRoot, lockDir)
  const info: WorkspaceLockInfo = {
    pid,
    storageIdentity: identity,
    startedAt: new Date().toISOString(),
  }
  const payload = `${JSON.stringify(info, null, 2)}\n`
  for (let attempt = 0; attempt < 4; attempt++) {
    const existing = readWorkspaceLock(storageRoot, lockDir)
    if (existing !== undefined) {
      if (existing.pid === pid && existing.storageIdentity === identity) {
        held = { path, info: existing }
        return existing
      }
      if (processIsAlive(existing.pid)) {
        throw new WorkspaceLockHeldError(existing, path)
      }
      try {
        unlinkSync(path)
      } catch {
        // Raced with another unlock.
      }
    }
    try {
      writeFileSync(path, payload, { flag: 'wx', mode: 0o600 })
      held = { path, info }
      return info
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  }
  const raced = readWorkspaceLock(storageRoot, lockDir)
  if (raced !== undefined) throw new WorkspaceLockHeldError(raced, path)
  throw new Error('workspace lock could not be acquired')
}

export function releaseWorkspaceLock(storageRoot: string, lockDir: string, pid = process.pid): void {
  const path = workspaceLockPath(storageRoot, lockDir)
  const existing = readWorkspaceLock(storageRoot, lockDir)
  if (existing === undefined) {
    if (held?.path === path) held = undefined
    return
  }
  if (existing.pid !== pid) return
  try {
    unlinkSync(path)
  } catch {
    // Already gone.
  }
  if (held?.path === path) held = undefined
}

export function workspaceLockBusy(storageRoot: string, lockDir: string): boolean {
  const existing = readWorkspaceLock(storageRoot, lockDir)
  if (existing === undefined) return false
  if (existing.pid === process.pid) return false
  return processIsAlive(existing.pid)
}

/** Test helper: drop the in-process holder without touching another process. */
export function resetWorkspaceLockForTest(): void {
  held = undefined
}

export function workspaceLockDirectory(dshHome: string): string {
  return join(dshHome, 'relay-workspace-locks')
}

export function defaultWorkspaceStorageRoot(dshHome: string): string {
  return join(dshHome, 'relay-workspace-store')
}
