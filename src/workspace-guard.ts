/**
 * Optional Workspace profile guard.
 *
 * Default TUI profiles do not load this row. When a user explicitly enables the
 * Workspace profile, this plugin takes the storage lock before the official
 * Workspace plugin mounts. It never assigns a session from cwd.
 */

import type { Context } from '@deepseek-ai/cordis'
import { resolveDshHome } from './display-sock.js'
import {
  acquireWorkspaceLock,
  defaultWorkspaceStorageRoot,
  releaseWorkspaceLock,
  workspaceLockDirectory,
  WorkspaceLockHeldError,
} from './workspace-lock.js'

export const name = 'ssh-tui-workspace-guard'

export interface WorkspaceGuardConfig {
  readonly storageRoot?: string
  readonly sharedStorage?: boolean
}

export function apply(ctx: Context, config: WorkspaceGuardConfig = {}): void {
  if (config.sharedStorage === true) {
    throw new Error('shared Workspace storage is not admitted: the official Web Host does not honor the Relay lock')
  }
  const home = resolveDshHome()
  const storageRoot = config.storageRoot?.trim() || defaultWorkspaceStorageRoot(home)
  const lockDir = workspaceLockDirectory(home)
  try {
    acquireWorkspaceLock(storageRoot, lockDir)
  } catch (error) {
    if (error instanceof WorkspaceLockHeldError) {
      throw new Error(`Workspace storage is busy (pid ${error.lock.pid}). Refusing to read stale Workspace data.`)
    }
    throw error
  }
  ctx.effect(() => () => {
    releaseWorkspaceLock(storageRoot, lockDir)
  }, 'ssh-tui-workspace-guard')
}
