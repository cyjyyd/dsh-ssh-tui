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

/** Let queued microtasks and the host's promise chain drain deterministically. */
function flush() {
  return new Promise(resolve => setImmediate(resolve))
}

test('a detached descendant cannot bypass a later unrelated transaction', async () => {
  const events = []
  const hmr = fakeHmr(events)
  let releaseDetached
  const delayed = new Promise(resolve => { releaseDetached = resolve })
  let late
  await runInHmrTransaction(hmr, async () => {
    events.push('save')
    // Started inside the save but never awaited by it: this is the descendant
    // whose inherited marker used to outlive the lock.
    late = delayed.then(() => hmr.runExclusive(async () => { events.push('detached-reload') }))
  })
  assert.deepEqual(events, ['enter', 'save', 'release'])

  let releaseOther
  const held = new Promise(resolve => { releaseOther = resolve })
  const other = hmr.runExclusive(async () => {
    events.push('other-start')
    await held
    events.push('other-end')
  })
  await flush()
  assert.deepEqual(events, ['enter', 'save', 'release', 'enter', 'other-start'])

  releaseDetached()
  await flush()
  assert.equal(events.includes('detached-reload'), false,
    'the stale descendant must wait for the unrelated lock instead of bypassing it')

  releaseOther()
  await Promise.all([other, late])
  assert.deepEqual(events, [
    'enter', 'save', 'release',
    'enter', 'other-start', 'other-end', 'release',
    'enter', 'detached-reload', 'release',
  ])
})

test('a cross-service call uses its own queue instead of the outer transaction', async () => {
  const aEvents = []
  const bEvents = []
  const a = fakeHmr(aEvents)
  const b = fakeHmr(bEvents)
  // B has to be patched (as it is after any real use) for the old global marker
  // to be visible inside its wrapper.
  await runInHmrTransaction(b, async () => {})
  bEvents.length = 0

  let releaseB
  const heldB = new Promise(resolve => { releaseB = resolve })
  const external = b.runExclusive(async () => {
    bEvents.push('B-start')
    await heldB
    bEvents.push('B-end')
  })
  await flush()
  assert.deepEqual(bEvents, ['enter', 'B-start'])

  let crossRan = false
  const cross = runInHmrTransaction(a, async () => {
    await b.runExclusive(async () => {
      bEvents.push('B-cross')
      crossRan = true
    })
  })
  await flush()
  assert.equal(crossRan, false, 'B must be entered only after B releases its own lock')

  releaseB()
  await Promise.all([external, cross])
  assert.deepEqual(bEvents, [
    'enter', 'B-start', 'B-end', 'release',
    'enter', 'B-cross', 'release',
  ])
  assert.deepEqual(aEvents, ['enter', 'release'])
})

test('a rejected transaction releases its lock and does not bless later descendants', async () => {
  const events = []
  const hmr = fakeHmr(events)
  let releaseStale
  const gate = new Promise(resolve => { releaseStale = resolve })
  let stale
  await assert.rejects(
    runInHmrTransaction(hmr, async () => {
      events.push('save-start')
      stale = gate.then(() => hmr.runExclusive(async () => { events.push('stale-descendant') }))
      throw new Error('save rejected')
    }),
    /save rejected/,
  )
  assert.deepEqual(events, ['enter', 'save-start', 'release'],
    'a rejected transaction still releases the host lock')

  await runInHmrTransaction(hmr, async () => { events.push('next-save') })
  assert.deepEqual(events, ['enter', 'save-start', 'release', 'enter', 'next-save', 'release'],
    'the next transaction acquires the lock normally')

  releaseStale()
  await stale
  assert.deepEqual(events, [
    'enter', 'save-start', 'release',
    'enter', 'next-save', 'release',
    'enter', 'stale-descendant', 'release',
  ])
})
