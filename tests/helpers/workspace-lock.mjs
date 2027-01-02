import { resolveDshHome } from '../../lib/display-sock.js'
import {
  acquireWorkspaceLock,
  defaultWorkspaceStorageRoot,
  releaseWorkspaceLock,
  workspaceLockDirectory,
} from '../../lib/workspace-lock.js'

export function holdWorkspaceLock() {
  const home = resolveDshHome()
  const storage = defaultWorkspaceStorageRoot(home)
  const locks = workspaceLockDirectory(home)
  acquireWorkspaceLock(storage, locks)
  return () => releaseWorkspaceLock(storage, locks)
}
