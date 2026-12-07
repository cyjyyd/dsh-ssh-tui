/**
 * The save transaction: one host lock for the whole first-run save.
 *
 * The failure this covers is a queue inversion, not a missing write: the patch
 * went to disk (the probe saw the backup), but the host's config watcher could
 * start its reconcile before the repair transaction ran, so the repair and its
 * paint happened on a tree the reload was already tearing down.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'

import { runInHmrTransaction } from '../lib/hmr-transaction.js'

/** A host-shaped service: nesting rejects, an outsider queues, like the real one. */
function fakeHmr(events) {
  const executing = new AsyncLocalStorage()
  let operations = Promise.resolve()
  return {
    runExclusive(run) {
      if (executing.getStore() === true) {
        return Promise.reject(new Error('HMR transactions cannot be nested'))
      }
      const task = operations.then(async () => {
        events.push('enter')
        try {
          return await executing.run(true, run)
        } finally {
          events.push('release')
        }
      })
      operations = task.catch(() => {})
      return task
    },
  }
}

test('nested profile writes join the outer save transaction instead of rejecting', async () => {
  const events = []
  const hmr = fakeHmr(events)
  await runInHmrTransaction(hmr, async () => {
    events.push('save')
    // `configEditor.edit` and `onboardDone` both take `runExclusive`; inside
    // the save they must run under the lock the save already holds.
    await hmr.runExclusive(async () => { events.push('selection-write') })
    await hmr.runExclusive(async () => { events.push('repair-and-paint') })
    events.push('save-done')
  })
  assert.deepEqual(events, [
    'enter', 'save',
    'selection-write', 'repair-and-paint', 'save-done',
    'release',
  ])
})

test('another async context still queues behind the save transaction', async () => {
  const events = []
  const hmr = fakeHmr(events)
  let release
  const held = new Promise(resolve => { release = resolve })
  const save = runInHmrTransaction(hmr, async () => {
    events.push('save-start')
    await held
    events.push('save-end')
  })
  // A timer or a second command is a separate transaction: it must not join the
  // save's context just because the save happens to be open.
  const reload = hmr.runExclusive(async () => { events.push('reload') })
  await Promise.resolve()
  assert.deepEqual(events, ['enter', 'save-start'], 'the reload waits for the save')
  release()
  await Promise.all([save, reload])
  assert.deepEqual(events, ['enter', 'save-start', 'save-end', 'release', 'enter', 'reload', 'release'])
})

test('a host without HMR runs the save directly', async () => {
  const events = []
  await runInHmrTransaction(undefined, async () => { events.push('save') })
  await runInHmrTransaction({}, async () => { events.push('second') })
  assert.deepEqual(events, ['save', 'second'])
})

test('the same service is patched once and keeps returning the operation value', async () => {
  const events = []
  const hmr = fakeHmr(events)
  const first = await runInHmrTransaction(hmr, async () => 7)
  const second = await runInHmrTransaction(hmr, async () => {
    return hmr.runExclusive(async () => 11)
  })
  assert.equal(first, 7)
  assert.equal(second, 11)
  assert.deepEqual(events, ['enter', 'release', 'enter', 'release'])
})
