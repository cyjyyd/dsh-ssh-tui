import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { pathToFileURL } from 'node:url'

import {
  acquireWorkspaceLock,
  canonicalStorageIdentity,
  probeWorkspaceLock,
  releaseWorkspaceLock,
  resolveWorkspaceStorageRoot,
  workspaceLockEndpoint,
  WorkspaceLockHeldError,
} from '../lib/workspace-lock.js'

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'wl-'))
  const store = join(root, 'Store')
  mkdirSync(store)
  return { root, store }
}

function holdInChild(store, dshHome) {
  const moduleUrl = pathToFileURL(join(process.cwd(), 'lib', 'workspace-lock.js')).href
  const script = `
    import { acquireWorkspaceLock } from ${JSON.stringify(moduleUrl)}
    await acquireWorkspaceLock(${JSON.stringify(store)})
    process.stdout.write('held\\n')
    setInterval(() => {}, 1000)
  `
  return spawn(process.execPath, ['--input-type=module', '-e', script], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: dshHome === undefined ? process.env : { ...process.env, DSH_HOME: dshHome },
  })
}

async function waitHeld(child) {
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('child did not take the lock')), 8000)
    child.stdout.on('data', chunk => {
      if (String(chunk).includes('held')) {
        clearTimeout(timer)
        resolve()
      }
    })
    child.once('exit', code => {
      clearTimeout(timer)
      reject(new Error(`child exited ${code}`))
    })
  })
}

test('same directory and Windows case aliases share one lock identity', async () => {
  const { store } = fixture()
  const first = await acquireWorkspaceLock(store)
  assert.equal(first.pid, process.pid)
  if (process.platform === 'win32') {
    const flipped = store.replace(/Store$/u, 'STORE')
    assert.equal(canonicalStorageIdentity(store), canonicalStorageIdentity(flipped))
    assert.equal(workspaceLockEndpoint(store), workspaceLockEndpoint(flipped))
  }
  await releaseWorkspaceLock(store)
})

test('a path alias resolves to the same storage lock', async t => {
  const { root, store } = fixture()
  const alias = join(root, 'alias')
  try {
    symlinkSync(store, alias, process.platform === 'win32' ? 'junction' : 'dir')
  } catch {
    t.skip('this filesystem did not create the alias')
    return
  }
  assert.equal(workspaceLockEndpoint(store), workspaceLockEndpoint(alias))
})

test('normal release lets the next writer acquire the same storage', async () => {
  const { store } = fixture()
  await acquireWorkspaceLock(store)
  await releaseWorkspaceLock(store)
  const again = await acquireWorkspaceLock(store)
  assert.equal(again.pid, process.pid)
  await releaseWorkspaceLock(store)
})

test('different storage roots do not block each other', async () => {
  const first = fixture()
  const second = fixture()
  await acquireWorkspaceLock(first.store)
  await releaseWorkspaceLock(first.store)
  await acquireWorkspaceLock(second.store)
  assert.equal(await probeWorkspaceLock(second.store), 'held')
  await releaseWorkspaceLock(second.store)
})

test('a second process cannot take a live OS lock and can take it after the owner exits', async () => {
  const { store } = fixture()
  const child = holdInChild(store)
  try {
    await waitHeld(child)
    await assert.rejects(() => acquireWorkspaceLock(store), error => error instanceof WorkspaceLockHeldError)
    child.kill()
    await new Promise(resolve => child.once('exit', resolve))
    const taken = await acquireWorkspaceLock(store)
    assert.equal(taken.pid, process.pid)
    await releaseWorkspaceLock(store)
  } finally {
    if (child.exitCode === null) child.kill()
  }
})

test('after the owner is SIGKILL\'d, two competitors admit only one writer', async () => {
  const { store } = fixture()
  const owner = holdInChild(store)
  await waitHeld(owner)
  owner.kill('SIGKILL')
  await new Promise(resolve => owner.once('exit', resolve))
  const first = holdInChild(store)
  const second = holdInChild(store)
  try {
    const outcomes = await Promise.allSettled([waitHeld(first), waitHeld(second)])
    assert.equal(outcomes.filter(item => item.status === 'fulfilled').length, 1)
  } finally {
    if (first.exitCode === null) first.kill()
    if (second.exitCode === null) second.kill()
  }
})

test('a third competitor during release does not create two holders', async () => {
  const { store } = fixture()
  await acquireWorkspaceLock(store)
  const releasing = releaseWorkspaceLock(store)
  const third = holdInChild(store)
  await releasing
  const thirdHeld = await Promise.race([
    waitHeld(third).then(() => true),
    new Promise(resolve => setTimeout(() => resolve(false), 1500)),
  ])
  if (thirdHeld) {
    await assert.rejects(() => acquireWorkspaceLock(store), error => error instanceof WorkspaceLockHeldError)
    third.kill()
    await new Promise(resolve => third.once('exit', resolve))
  } else {
    third.kill()
    const taken = await acquireWorkspaceLock(store)
    assert.equal(taken.pid, process.pid)
    await releaseWorkspaceLock(store)
  }
})

test('a detached display does not release the storage lock', async () => {
  const { store } = fixture()
  await acquireWorkspaceLock(store)
  const challenger = holdInChild(store)
  try {
    await assert.rejects(() => waitHeld(challenger), /child exited|did not take/)
  } finally {
    if (challenger.exitCode === null) challenger.kill()
    await releaseWorkspaceLock(store)
  }
})

test('different DSH_HOME values on the same storage still exclude each other', async () => {
  const { store } = fixture()
  const first = holdInChild(store, join(tmpdir(), 'relay-temp-home-a'))
  await waitHeld(first)
  const second = holdInChild(store, join(tmpdir(), 'relay-temp-home-b'))
  try {
    await assert.rejects(() => waitHeld(second), /child exited|did not take/)
  } finally {
    if (first.exitCode === null) first.kill()
    if (second.exitCode === null) second.kill()
    await new Promise(resolve => first.once('exit', resolve))
  }
})

test('two processes racing for one storage root admit only one writer', async () => {
  const { store } = fixture()
  const first = holdInChild(store)
  const second = holdInChild(store)
  try {
    const outcomes = await Promise.allSettled([waitHeld(first), waitHeld(second)])
    const winners = outcomes.filter(item => item.status === 'fulfilled').length
    assert.equal(winners, 1)
  } finally {
    if (first.exitCode === null) first.kill()
    if (second.exitCode === null) second.kill()
    await Promise.all([first, second].map(child => child.exitCode === null ? new Promise(resolve => child.once('exit', resolve)) : undefined))
  }
})

test('a parent crash cannot leave the storage lock held', async () => {
  const { store } = fixture()
  const parent = holdInChild(store)
  await waitHeld(parent)
  parent.kill('SIGKILL')
  await new Promise(resolve => parent.once('exit', resolve))
  const taken = await acquireWorkspaceLock(store)
  assert.equal(taken.pid, process.pid)
  await releaseWorkspaceLock(store)
})

test('a missing lock mechanism refuses the mount', async t => {
  if (process.platform === 'win32') {
    t.skip('Windows lock uses the named pipe')
    return
  }
  const { store } = fixture()
  const previousPath = process.env.PATH
  process.env.PATH = ''
  try {
    await assert.rejects(() => acquireWorkspaceLock(store), /flock is unavailable|could not be confirmed/)
  } finally {
    process.env.PATH = previousPath
  }
})

test('an empty DSH_HOME resolves the workspace store under the user .dsh', () => {
  const previous = process.env.DSH_HOME
  const previousStore = process.env.DSH_WORKSPACE_STORE
  delete process.env.DSH_WORKSPACE_STORE
  process.env.DSH_HOME = ''
  try {
    const root = resolveWorkspaceStorageRoot()
    assert.equal(root.endsWith('relay-workspace-store'), true)
    assert.equal(root.includes('.dsh'), true)
    assert.notEqual(root, `${process.platform === 'win32' ? '\\' : '/'}relay-workspace-store`)
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    if (previousStore === undefined) delete process.env.DSH_WORKSPACE_STORE
    else process.env.DSH_WORKSPACE_STORE = previousStore
  }
})
