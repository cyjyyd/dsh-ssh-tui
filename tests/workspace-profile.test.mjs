import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { attachSessionExplicitly } from '../lib/workspace-attach.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

test('the default TUI patch does not mount the official Workspace plugin', () => {
  const patch = readFileSync(join(root, 'cordis.patch.yml'), 'utf8')
  assert.equal(patch.includes('dsh-workspace'), false)
  assert.equal(patch.includes('workspace-guard'), false)
})

test('the optional profile is explicit and uses independent storage', () => {
  const profile = readFileSync(join(root, 'profiles', 'tui-workspace.cordis.yml'), 'utf8')
  assert.match(profile, /ssh-tui-workspace-guard/u)
  assert.match(profile, /relay-workspace-store/u)
  assert.match(profile, /homedir\(\)/u)
  assert.doesNotMatch(profile, /\|\| ''\) \+ '\/relay-workspace-store'/u)
  assert.match(profile, /@deepseek-ai\/dsh-workspace/u)
  const guard = profile.indexOf('ssh-tui-workspace-guard')
  const workspace = profile.indexOf('@deepseek-ai/dsh-workspace')
  assert.ok(guard >= 0 && workspace > guard, 'the lock guard must mount before Workspace')
})

test('attachSession uses the workspace id and does not resolve by cwd', async () => {
  const calls = []
  const workspace = {
    id: 'ws-1',
    attachSession: async id => { calls.push(id) },
  }
  const registry = {
    get: id => id === 'ws-1' ? workspace : undefined,
    resolveBySession: () => undefined,
    resolveByPath: () => { throw new Error('cwd lookup is forbidden') },
  }
  await attachSessionExplicitly(registry, 'ws-1', 'session-1')
  assert.deepEqual(calls, ['session-1'])
  await assert.rejects(() => attachSessionExplicitly(registry, 'missing', 'session-1'))
})
