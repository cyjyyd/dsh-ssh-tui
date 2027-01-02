import { resolveDshHome } from '../../lib/display-sock.js'
import {
  acquireWorkspaceLock,
  defaultWorkspaceStorageRoot,
  releaseWorkspaceLock,
} from '../../lib/workspace-lock.js'

export async function holdWorkspaceLock() {
  const home = resolveDshHome()
  const storage = defaultWorkspaceStorageRoot(home)
  await acquireWorkspaceLock(storage)
  return () => releaseWorkspaceLock(storage)
}
