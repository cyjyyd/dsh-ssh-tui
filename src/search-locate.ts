/**
 * Pending search locate written only after the user confirms a hit.
 * Listing and preview never write this file and never start a session.
 */

import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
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

function locatePath(dshHome = resolveDshHome()): string {
  return join(dshHome, 'tui-search-locate.json')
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
  mkdirSync(dshHome, { recursive: true })
  const path = locatePath(dshHome)
  const temp = `${path}.${record.confirmId}.tmp`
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

export function takePendingSearchLocate(
  sessionId: string,
  workspaceId: string,
  dshHome = resolveDshHome(),
  now = Date.now(),
): PendingSearchLocate | undefined {
  const path = locatePath(dshHome)
  let parsed: PendingSearchLocate | undefined
  try {
    parsed = parseLocate(readFileSync(path, 'utf8'))
  } catch {
    return undefined
  }
  if (parsed === undefined) return undefined
  if (parsed.sessionId !== sessionId || parsed.workspaceId !== workspaceId) return undefined
  const claimed = `${path}.${process.pid}.${parsed.confirmId}.claim`
  try {
    renameSync(path, claimed)
  } catch {
    return undefined
  }
  try {
    unlinkSync(claimed)
  } catch {
    // The claim file is already gone.
  }
  if (parsed.expiresAt <= now) return undefined
  return parsed
}
