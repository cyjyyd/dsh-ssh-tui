/**
 * A scheduler that is uniformly late, for the Escape-hold cases.
 *
 * A lone Escape is not handled when it is read: the 30 ms input guard releases it
 * first, and in the workspace path the Reader then holds it for another 60 ms.
 * Two *chained* timers mean the lateness compounds — the second timer is only
 * armed when the first one fires — so a loading delay pushes the release past a
 * fixed `tick(140)` deadline while the deadline itself is only late once. That is
 * how D2b read `listed` on a loaded Windows leg (main run 47771057234 attempt 1,
 * job 146467374294) and passed on attempt 2 of the same SHA.
 *
 * Screens are different: an Escape that a Screen consumes is released by the
 * 30 ms guard alone (measured 37 ms nominal, 293 ms at +250 ms), a single timer,
 * so it cannot miss a deadline that is delayed by the same amount. Cases that
 * wait in that shape are deliberately left as fixed ticks; see the phase-A
 * receipt on #94.
 */
export async function withDelayedTimers(ms, body) {
  const realSetTimeout = globalThis.setTimeout
  globalThis.setTimeout = (fn, delay = 0, ...args) => realSetTimeout(fn, delay + ms, ...args)
  try {
    return await body()
  } finally {
    globalThis.setTimeout = realSetTimeout
  }
}
