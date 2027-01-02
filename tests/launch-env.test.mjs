import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, existsSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import {
  createTestLaunchEnvPersistence,
  launchEnvPersistence,
  setLaunchEnvPersistence,
} from '../lib/launch-env.js'
import { SshTui } from '../lib/tui.js'
import { setLocale } from '../lib/i18n/index.js'

setLocale('zh')

const SENTINEL = 'dsh-test-sentinel-not-a-key'

function makeTui(services = {}) {
  const ctx = { get: name => services[name], on() { return () => {} } }
  const agent = {
    id: 'main-session', options: {}, status: 'idle',
    session: { id: 'main-session', events: [] }, cancel() {},
  }
  const tui = new SshTui(ctx, agent, { sessionId: 'main-session', color: false, headlessDisplay: true })
  tui.write = () => {}
  return tui
}

test('ordinary tests install a fake launch-env writer', () => {
  const fake = globalThis.__dshTestLaunchEnv
  assert.ok(fake, 'ordinary node --test runs must install the fake writer')
  assert.equal(launchEnvPersistence(), fake)
})

test('shadowed save uses the fake writer and never calls setx', async () => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-launch-env-'))
  const previousHome = process.env.DSH_HOME
  const previousKey = process.env.DEEPSEEK_API_KEY
  process.env.DSH_HOME = home
  process.env.DEEPSEEK_API_KEY = SENTINEL
  const fake = createTestLaunchEnvPersistence({ writeFiles: true })
  setLaunchEnvPersistence(fake)
  try {
    const tui = makeTui({
      credentials: { set: async () => { throw new Error('credential store should not run while shadowed') } },
      settings: { mutate: async () => {}, replace: async () => {}, update: async () => {} },
      agentDefaultModel: { saveSelection: async () => {} },
    })
    tui.onboarding = {
      step: 'confirm', providerType: 'official', providerId: 'deepseek-official',
      baseUrl: '', key: SENTINEL, models: ['deepseek-v4-pro'],
      catalogPresets: undefined, catalog: undefined, providerCursor: 0, saving: true,
      field: '', fieldCursor: 0, resolve() {},
    }
    await tui.saveOnboarding()
    assert.equal(fake.calls.windowsUserEnv, process.platform === 'win32' ? 1 : 0)
    assert.equal(fake.calls.posixRcHook, process.platform === 'win32' ? 0 : 1)
    const realDsh = resolve(join(homedir(), '.dsh'))
    assert.notEqual(resolve(home), realDsh)
    if (process.platform === 'win32') {
      assert.equal(existsSync(join(home, 'env.cmd')), true)
      const text = readFileSync(join(home, 'env.cmd'), 'utf8')
      assert.match(text, /DEEPSEEK_API_KEY/u)
      assert.equal(text.includes('setx'), false)
    }
  } finally {
    setLaunchEnvPersistence(globalThis.__dshTestLaunchEnv)
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    if (previousKey === undefined) delete process.env.DEEPSEEK_API_KEY
    else process.env.DEEPSEEK_API_KEY = previousKey
  }
})

test('missing credential service falls back to the isolated env file', async () => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-launch-env-missing-'))
  const previousHome = process.env.DSH_HOME
  const previousKey = process.env.DEEPSEEK_API_KEY
  process.env.DSH_HOME = home
  delete process.env.DEEPSEEK_API_KEY
  const fake = createTestLaunchEnvPersistence({ writeFiles: true })
  setLaunchEnvPersistence(fake)
  try {
    const tui = makeTui({
      settings: { mutate: async () => {}, replace: async () => {}, update: async () => {} },
      agentDefaultModel: { saveSelection: async () => {} },
    })
    tui.onboarding = {
      step: 'confirm', providerType: 'official', providerId: 'deepseek-official',
      baseUrl: '', key: SENTINEL, models: ['deepseek-v4-pro'],
      catalogPresets: undefined, catalog: undefined, providerCursor: 0, saving: true,
      field: '', fieldCursor: 0, resolve() {},
    }
    await tui.saveOnboarding()
    assert.equal(fake.calls.envFile, 1)
    assert.ok(fake.calls.windowsUserEnv + fake.calls.posixRcHook >= 1)
  } finally {
    setLaunchEnvPersistence(globalThis.__dshTestLaunchEnv)
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    if (previousKey === undefined) delete process.env.DEEPSEEK_API_KEY
    else process.env.DEEPSEEK_API_KEY = previousKey
  }
})

test('a refused system persist fails the save instead of reporting success', async () => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-launch-env-refuse-'))
  const previousHome = process.env.DSH_HOME
  const previousKey = process.env.DEEPSEEK_API_KEY
  process.env.DSH_HOME = home
  process.env.DEEPSEEK_API_KEY = SENTINEL
  setLaunchEnvPersistence(createTestLaunchEnvPersistence({
    writeFiles: true,
    refuseWindowsUserEnv: true,
    refusePosixRcHook: true,
  }))
  try {
    const tui = makeTui({
      credentials: { set: async () => {} },
      settings: { mutate: async () => {}, replace: async () => {}, update: async () => {} },
      agentDefaultModel: { saveSelection: async () => {} },
    })
    tui.onboarding = {
      step: 'confirm', providerType: 'official', providerId: 'deepseek-official',
      baseUrl: '', key: SENTINEL, models: ['deepseek-v4-pro'],
      catalogPresets: undefined, catalog: undefined, providerCursor: 0, saving: true,
      field: '', fieldCursor: 0, resolve() {},
    }
    tui.openScreen({ kind: 'setup', title: 'setup', lines: [], offset: 0 })
    await tui.saveOnboarding()
    assert.equal(tui.screen?.kind, 'setup')
    assert.equal(tui.onboarding?.notice?.kind, 'error')
  } finally {
    setLaunchEnvPersistence(globalThis.__dshTestLaunchEnv)
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    if (previousKey === undefined) delete process.env.DEEPSEEK_API_KEY
    else process.env.DEEPSEEK_API_KEY = previousKey
  }
})
