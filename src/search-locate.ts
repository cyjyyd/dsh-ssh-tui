/**
 * Pending search locate written only after the user confirms a hit.
 * Each confirm id has its own file. Consume claims that file before reading it.
 */

import { randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { resolveDshHome } from './display-sock.js'

export interface PendingSearchLocate {
  readonly sessionId: string
  readonly seq: number | null
  readonly workspaceId: string
  readonly callerSessionId: string
  readonly confirmId: string
  readonly expiresAt: number
}

const LOCATE_TTL_MS = 10 * 60 * 1000

function locateDir(dshHome = resolveDshHome()): string {
  return join(dshHome, 'tui-search-locate')
}

function safeSegment(value: string): string {
  if (value === '' || value.includes('/') || value.includes('\\') || value.includes('..')) {
    throw new Error('search locate id is not a safe path segment')
  }
  return value
}

function locatePath(sessionId: string, confirmId: string, dshHome = resolveDshHome()): string {
  return join(locateDir(dshHome), safeSegment(sessionId), `${safeSegment(confirmId)}.json`)
}

export function writePendingSearchLocate(
  locate: Omit<PendingSearchLocate, 'confirmId' | 'expiresAt'> & { confirmId?: string; expiresAt?: number },
  dshHome = resolveDshHome(),
): PendingSearchLocate {
  const record: PendingSearchLocate = {
    sessionId: locate.sessionId,
    seq: locate.seq,
    workspaceId: locate.workspaceId,
    callerSessionId: locate.callerSessionId,
    confirmId: locate.confirmId ?? randomUUID(),
    expiresAt: locate.expiresAt ?? Date.now() + LOCATE_TTL_MS,
  }
  mkdirSync(join(locateDir(dshHome), safeSegment(record.sessionId)), { recursive: true })
  const path = locatePath(record.sessionId, record.confirmId, dshHome)
  const temp = `${path}.${process.pid}.tmp`
  writeFileSync(temp, `${JSON.stringify(record)}\n`, { mode: 0o600 })
  renameSync(temp, path)
  return record
}

function parseLocate(raw: string): PendingSearchLocate | undefined {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (typeof parsed.sessionId !== 'string' || typeof parsed.workspaceId !== 'string') return undefined
    if (typeof parsed.callerSessionId !== 'string' || typeof parsed.confirmId !== 'string') return undefined
    if (typeof parsed.expiresAt !== 'number' || !Number.isFinite(parsed.expiresAt)) return undefined
    const seq = parsed.seq === null ? null : typeof parsed.seq === 'number' && Number.isInteger(parsed.seq) ? parsed.seq : undefined
    if (seq === undefined) return undefined
    return {
      sessionId: parsed.sessionId,
      seq,
      workspaceId: parsed.workspaceId,
      callerSessionId: parsed.callerSessionId,
      confirmId: parsed.confirmId,
      expiresAt: parsed.expiresAt,
    }
  } catch {
    return undefined
  }
}

function claimFile(path: string, confirmId: string): string | undefined {
  const claimed = `${path}.${process.pid}.${confirmId}.claim`
  try {
    renameSync(path, claimed)
    return claimed
  } catch {
    return undefined
  }
}

export function takePendingSearchLocate(
  sessionId: string,
  workspaceId: string,
  dshHome = resolveDshHome(),
  now = Date.now(),
  confirmId?: string,
): PendingSearchLocate | undefined {
  const dir = join(locateDir(dshHome), safeSegment(sessionId))
  let chosen = confirmId
  if (chosen === undefined) {
    let names: string[] = []
    try {
      names = readdirSync(dir).filter(name => name.endsWith('.json'))
    } catch {
      return undefined
    }
    if (names.length !== 1) return undefined
    chosen = names[0]!.slice(0, -'.json'.length)
  }
  if (chosen === undefined) return undefined
  const claimed = claimFile(locatePath(sessionId, chosen, dshHome), chosen)
  if (claimed === undefined) return undefined
  let parsed: PendingSearchLocate | undefined
  try {
    parsed = parseLocate(readFileSync(claimed, 'utf8'))
  } catch {
    parsed = undefined
  }
  try {
    unlinkSync(claimed)
  } catch {
    // The claimed object is already gone.
  }
  if (parsed === undefined) return undefined
  if (parsed.confirmId !== chosen) return undefined
  if (parsed.sessionId !== sessionId || parsed.workspaceId !== workspaceId) return undefined
  if (parsed.expiresAt <= now) return undefined
  return parsed
}
