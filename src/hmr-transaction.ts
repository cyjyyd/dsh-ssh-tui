import { AsyncLocalStorage } from 'node:async_hooks'

/**
 * The one method the TUI needs from the host's HMR service.
 *
 * It is structural on purpose: a host without HMR exposes nothing, and an older
 * host may expose the service without the transaction helper. Both run the same
 * operation directly, exactly as `onboardDone` did before this module existed.
 */
export interface HmrTransactions {
  runExclusive?: <T>(run: () => Promise<T> | T) => Promise<T>
}

const owned = new WeakSet<object>()
const inTransaction = new AsyncLocalStorage<true>()

/**
 * Run one operation inside the host's HMR transaction, joining nested calls.
 *
 * The wizard's first save writes the profile patch through more than one host
 * service (`agentDefaultModel.saveSelection` → `configEditor.edit`, then the
 * agent-plane repair, then the paint). Each used to take `runExclusive` on its
 * own. The file write from the first one schedules the host's config watcher;
 * when that reload won the queue before the repair's transaction, the repair and
 * its paint ran on a tree the reload was already tearing down — the Windows
 * blank screen where the save was on disk but the workspace never came back.
 *
 * One outer transaction around the whole save removes that queue inversion: the
 * watcher cannot start until the repair and paint have both finished. Nested
 * calls from the services the save uses already run under that same lock, so
 * they execute directly instead of asking the host to acquire a second one
 * (which the host rejects as `HMR transactions cannot be nested`).
 *
 * The reentrancy marker is async-context local, not a boolean on the service:
 * a reload scheduled by a timer, or a command typed in another task, is still a
 * separate transaction and still waits for the lock.
 *
 * @param hmr - the host service, or `undefined` on a host without HMR.
 * @param run - the operation to run while the lock is held.
 * @returns whatever `run` returns.
 */
export async function runInHmrTransaction<T>(
  hmr: HmrTransactions | undefined,
  run: () => Promise<T> | T,
): Promise<T> {
  if (hmr === undefined || typeof hmr.runExclusive !== 'function') return run()
  if (!owned.has(hmr)) {
    const original = hmr.runExclusive
    hmr.runExclusive = function exclusive<T>(operation: () => Promise<T> | T): Promise<T> {
      if (inTransaction.getStore() === true) return Promise.resolve().then(operation)
      return original.call(this, () => inTransaction.run(true, operation)) as Promise<T>
    }
    owned.add(hmr)
  }
  return hmr.runExclusive(run)
}
