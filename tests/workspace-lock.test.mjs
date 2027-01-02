import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'

import {
  acquireWorkspaceLock,
  canonicalStorageIdentity,
  readWorkspaceLock,
  releaseWorkspaceLock,
  resetWorkspaceLockForTest,
  workspaceLockPath,
  WorkspaceLockHeldError,
} from '../lib/workspace-lock.js'

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'wl-'))
  const store = join(root, 'Store')
  const locks = join(root, 'locks')
  mkdirSync(store)
  return { root, store, locks }
}

test('same directory and Windows case aliases share one lock identity', () => {
  const { store, locks } = fixture()
  const first = acquireWorkspaceLock(store, locks)
  assert.equal(readWorkspaceLock(store, locks)?.pid, process.pid)
  if (process.platform === 'win32') {
    const flipped = store.replace(/Store$/u, 'STORE')
    assert.equal(canonicalStorageIdentity(store), canonicalStorageIdentity(flipped))
    assert.equal(workspaceLockPath(store, locks), workspaceLockPath(flipped, locks))
  }
  releaseWorkspaceLock(store, locks)
  resetWorkspaceLockForTest()
  assert.equal(first.pid, process.pid)
})

test('a path alias resolves to the same storage lock', t => {
  const { root, store, locks } = fixture()
  const alias = join(root, 'alias')
  try {
    symlinkSync(store, alias, process.platform === 'win32' ? 'junction' : 'dir')
  } catch {
    t.skip('this filesystem did not create the alias')
    return
  }
  assert.equal(workspaceLockPath(store, locks), workspaceLockPath(alias, locks))
})

test('normal release lets the next writer acquire the same storage', () => {
  const { store, locks } = fixture()
  acquireWorkspaceLock(store, locks)
  releaseWorkspaceLock(store, locks)
  resetWorkspaceLockForTest()
  const again = acquireWorkspaceLock(store, locks)
  assert.equal(again.pid, process.pid)
  releaseWorkspaceLock(store, locks)
  resetWorkspaceLockForTest()
})

test('different storage roots do not block each other', () => {
  const first = fixture()
  const second = fixture()
  acquireWorkspaceLock(first.store, first.locks)
  const other = acquireWorkspaceLock(second.store, second.locks)
  assert.equal(other.storageIdentity, canonicalStorageIdentity(second.store))
  releaseWorkspaceLock(first.store, first.locks)
  releaseWorkspaceLock(second.store, second.locks)
  resetWorkspaceLockForTest()
})

test('a live owner stays busy and a dead owner is reclaimed', async () => {
  const { store, locks } = fixture()
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
  try {
    const info = {
      pid: child.pid,
      storageIdentity: canonicalStorageIdentity(store),
      startedAt: new Date().toISOString(),
    }
    mkdirSync(locks, { recursive: true })
    writeFileSync(workspaceLockPath(store, locks), `${JSON.stringify(info)}\n`)
    assert.throws(() => acquireWorkspaceLock(store, locks), error => error instanceof WorkspaceLockHeldError)
    child.kill()
    await new Promise(resolve => child.once('exit', resolve))
    resetWorkspaceLockForTest()
    const stolen = acquireWorkspaceLock(store, locks)
    assert.equal(stolen.pid, process.pid)
    releaseWorkspaceLock(store, locks)
  } finally {
    if (child.exitCode === null) child.kill()
    resetWorkspaceLockForTest()
  }
})
