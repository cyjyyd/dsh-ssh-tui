import { AsyncLocalStorage } from 'node:async_hooks'
import { diag } from './diag-lifecycle.js'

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

type RunExclusive = <T>(run: () => Promise<T> | T) => Promise<T>

/**
 * One in-flight transaction, owned by exactly one service.
 *
 * The async context alone cannot decide reentrancy: a descendant task that was
 * created inside a transaction but not awaited by it inherits the context and
 * can outlive the lock. `live` is cleared as soon as the operation settles, so
 * such a stale descendant is treated as an outsider and queues like any other
 * caller. `service` keeps a call into a different host service from joining the
 * wrong queue.
 */
interface TransactionContext {
  readonly service: HmrTransactions
  live: boolean
}

const originals = new WeakMap<HmrTransactions, RunExclusive>()
const current = new AsyncLocalStorage<TransactionContext>()
/**
 * The context the module was loaded in. A stale descendant still carries the
 * host's own reentrancy marker (`executing.getStore()` in dsh-hmr), which would
 * make the host reject the new lock as "nested". Acquiring from the root context
 * makes the host see a fresh outsider and queue it, while `current.run` below
 * installs a new token for the operation itself.
 */
const outsideTransactions = AsyncLocalStorage.snapshot()

/** Take the host lock and run under a fresh, live token for this service. */
function acquire<T>(
  hmr: HmrTransactions,
  original: RunExclusive,
  operation: () => Promise<T> | T,
): Promise<T> {
  return original.call(hmr, () => {
    const token: TransactionContext = { service: hmr, live: true }
    return current.run(token, async (): Promise<T> => {
      try {
        return await operation()
      } finally {
        // Completion or rejection ends the transaction. A detached descendant
        // that runs later still carries this token, but must not be allowed to
        // skip the next service lock because of it.
        token.live = false
      }
    })
  }) as Promise<T>
}

/** Replace one service's `runExclusive` once, remembering the host method. */
function patchRunExclusive(hmr: HmrTransactions): void {
  if (originals.has(hmr)) return
  const original = hmr.runExclusive
  if (typeof original !== 'function') return
  originals.set(hmr, original)
  hmr.runExclusive = function exclusive<T>(operation: () => Promise<T> | T): Promise<T> {
    const transaction = current.getStore()
    if (transaction !== undefined && transaction.service === hmr) {
      if (transaction.live) return Promise.resolve().then(operation)
      // A descendant that outlived its transaction is an outsider: it must take
      // a new lock, not inherit the old one.
      return outsideTransactions(() => acquire(hmr, original, operation))
    }
    return acquire(hmr, original, operation)
  }
}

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
 * The reentrancy marker is async-context local and bound to the exact service
 * and to the live transaction, not a boolean on the service or the module: a
 * reload scheduled by a timer, a command typed in another task, a descendant
 * that outlived its transaction, or a call into a different host service is
 * still a separate transaction and still waits for the queue it belongs to.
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
  patchRunExclusive(hmr)
  diag('host', 'hmr.transaction.begin', {})
  try {
    return await hmr.runExclusive(run)
  } finally {
    diag('host', 'hmr.transaction.end', {})
  }
}
