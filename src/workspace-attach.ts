/**
 * Explicit Workspace membership. cwd is never used to choose a Workspace.
 */

export interface WorkspaceAttachTarget {
  readonly id?: unknown
  attachSession?(sessionId: string): Promise<void>
}

export interface WorkspaceAttachRegistry {
  get?(id: string): WorkspaceAttachTarget | undefined
  resolveBySession?(sessionId: string): WorkspaceAttachTarget | undefined
}

export async function attachSessionExplicitly(
  registry: WorkspaceAttachRegistry | undefined,
  workspaceId: string,
  sessionId: string,
): Promise<void> {
  if (registry === undefined || typeof registry.get !== 'function') {
    throw new Error('workspace registry is unavailable')
  }
  if (workspaceId.trim() === '' || sessionId.trim() === '') {
    throw new Error('workspace id and session id are required')
  }
  const workspace = registry.get(workspaceId)
  if (workspace === undefined || workspace.id !== workspaceId || typeof workspace.attachSession !== 'function') {
    throw new Error(`workspace ${workspaceId} is unavailable`)
  }
  const owner = typeof registry.resolveBySession === 'function' ? registry.resolveBySession(sessionId) : undefined
  if (owner !== undefined && owner.id !== workspaceId) {
    throw new Error(`session ${sessionId} already belongs to workspace ${String(owner.id)}`)
  }
  await workspace.attachSession(sessionId)
}
