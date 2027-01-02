/**
 * Pending search locate written only after the user confirms a hit.
 * Listing and preview never write this file and never start a session.
 */

import { readFileSync, unlinkSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { resolveDshHome } from './display-sock.js'

export interface PendingSearchLocate {
  readonly sessionId: string
  readonly seq: number | null
  readonly workspaceId: string
}

function locatePath(dshHome = resolveDshHome()): string {
  return join(dshHome, 'tui-search-locate.json')
}

export function writePendingSearchLocate(locate: PendingSearchLocate, dshHome = resolveDshHome()): void {
  mkdirSync(dshHome, { recursive: true })
  writeFileSync(locatePath(dshHome), `${JSON.stringify(locate)}\n`, { mode: 0o600 })
}

export function takePendingSearchLocate(sessionId: string, dshHome = resolveDshHome()): PendingSearchLocate | undefined {
  const path = locatePath(dshHome)
  let parsed: PendingSearchLocate | undefined
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
    if (typeof raw.sessionId !== 'string' || typeof raw.workspaceId !== 'string') return undefined
    const seq = raw.seq === null ? null : typeof raw.seq === 'number' && Number.isInteger(raw.seq) ? raw.seq : undefined
    if (seq === undefined) return undefined
    parsed = { sessionId: raw.sessionId, seq, workspaceId: raw.workspaceId }
  } catch {
    return undefined
  }
  if (parsed.sessionId !== sessionId) return undefined
  try {
    unlinkSync(path)
  } catch {
    // The locate is consumed even if the file is already gone.
  }
  return parsed
}
