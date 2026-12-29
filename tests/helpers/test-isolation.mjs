/**
 * Ordinary unit tests must not persist credentials into the real user home,
 * registry, setx, or shell rc files. This preload installs a fake launch-env
 * writer and, when DSH_HOME is missing or points at the real `~/.dsh`, redirects
 * it to a throwaway directory. It never prints credential values.
 */
import { mkdtempSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  createTestLaunchEnvPersistence,
  setLaunchEnvPersistence,
} from '../../lib/launch-env.js'

const realHome = resolve(homedir())
const realDshHome = resolve(join(realHome, '.dsh'))

function configuredHome() {
  const raw = process.env.DSH_HOME?.trim()
  if (raw === undefined || raw === '') return undefined
  return resolve(raw)
}

const current = configuredHome()
if (current === undefined || current === realDshHome) {
  process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'dsh-test-home-'))
}

const isolated = resolve(process.env.DSH_HOME)
if (isolated === realDshHome) {
  throw new Error('test isolation refused to run against the real DSH home')
}

const fake = createTestLaunchEnvPersistence({ writeFiles: true })
const innerWrite = fake.writeLaunchEnv.bind(fake)
fake.writeLaunchEnv = async (entries) => {
  const home = resolve(process.env.DSH_HOME?.trim() || join(homedir(), '.dsh'))
  if (home === realDshHome) {
    throw new Error('test persistence refused to write the real DSH home')
  }
  await innerWrite(entries)
}
setLaunchEnvPersistence(fake)
globalThis.__dshTestLaunchEnv = fake
