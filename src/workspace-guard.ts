/**
 * Optional Workspace profile guard.
 *
 * Default TUI profiles do not load this row. When a user explicitly enables the
 * Workspace profile, this plugin takes the storage lock before the official
 * Workspace plugin mounts. It never assigns a session from cwd.
 */

import type { Context } from '@deepseek-ai/cordis'
import {
  acquireWorkspaceLock,
  canonicalStorageIdentity,
  releaseWorkspaceLock,
  resolveWorkspaceStorageRoot,
  sharedWebStorageRoots,
  WorkspaceLockHeldError,
} from './workspace-lock.js'

export const name = 'ssh-tui-workspace-guard'

export interface WorkspaceGuardConfig {
  readonly storageRoot?: string
  readonly sharedStorage?: boolean
}

export async function apply(ctx: Context, config: WorkspaceGuardConfig = {}): Promise<void> {
  if (config.sharedStorage === true) {
    throw new Error('shared Workspace storage is not admitted: the official Web Host does not honor the Relay lock')
  }
  const storageRoot = resolveWorkspaceStorageRoot(config.storageRoot)
  const identity = canonicalStorageIdentity(storageRoot)
  if (sharedWebStorageRoots().includes(identity)) {
    throw new Error('shared Web Workspace storage is not admitted')
  }
  try {
    await acquireWorkspaceLock(storageRoot)
  } catch (error) {
    if (error instanceof WorkspaceLockHeldError) {
      throw new Error('Workspace storage is busy. Refusing to read stale Workspace data.')
    }
    throw error
  }
  ctx.effect(() => () => {
    void releaseWorkspaceLock(storageRoot)
  }, 'ssh-tui-workspace-guard')
}
