#!/usr/bin/env node
/**
 * Trusted diagnostics relay CLI.
 *
 * Subcommands:
 *   list-download  GitHub Actions artifact API -> bounded raw .zip files
 *   intake         raw .zip -> validated metadata-only RelayRecord JSON
 *   publish        RelayRecord -> rebuilt bundle -> mTLS upload/readback
 *   summary        fixed-class Markdown for the workflow step summary
 *
 * The relay never extracts a PR-controlled zip on disk and never executes PR
 * code. `screen.txt`/`transcript.txt` are shape-checked only and are never
 * inflated into the record. Secrets are read only in the publish step.
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import process from 'node:process'
import {
  DEFAULT_RELAY_LIMITS,
  RelayRejected,
  normalizeProbeArtifact,
  publishRelayRecord,
  readZipEntries,
} from '../lib/diagnostics/ci-relay.js'
import { loadDiagnosticsConfig } from '../lib/diagnostics/config.js'
import { parsePrivateKey, parsePublicKey, sha256Hex } from '../lib/diagnostics/crypto.js'
import { DiagnosticsError } from '../lib/diagnostics/types.js'

const WORK = process.env.DSH_RELAY_WORK_DIR ?? 'relay-work'
const INCOMING = join(WORK, 'incoming')
const RECORDS = join(WORK, 'records')
const ARTIFACT_NAME = /^probe-diagnostics-(Linux|Windows)-dsh-[0-9A-Za-z._-]{1,80}$/
const MAX_LIST_JSON = 1024 * 1024
const MAX_ARTIFACTS = DEFAULT_RELAY_LIMITS.maxArtifacts
const MAX_ARTIFACT_BYTES = DEFAULT_RELAY_LIMITS.maxArchiveBytes
const MAX_TOTAL_BYTES = 64 * 1024 * 1024

function log(code) {
  process.stderr.write(`relay: ${code}\n`)
}

function fail(code) {
  const error = new Error(code)
  error.code = code
  throw error
}

async function writeJson(path, value) {
  await mkdir(join(path, '..'), { recursive: true, mode: 0o700 })
  await writeFile(path, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 })
}

async function readJson(path) {
  return JSON.parse(await readFile(path, 'utf8'))
}

function env(name) {
  const value = process.env[name]
  return value !== undefined && value.trim() !== '' ? value : undefined
}

function requireEnv(name) {
  const value = env(name)
  if (value === undefined) fail('RELAY_CONFIG_MISSING')
  return value
}

function assertPinnedCode() {
  const sha = requireEnv('DSH_RELAY_CODE_SHA')
  if (!/^[0-9a-f]{40}$/.test(sha)) fail('RELAY_CONFIG_MISSING')
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  if (head !== sha) fail('RELAY_CONFIG_MISSING')
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', sha, 'origin/main'], { stdio: 'ignore' })
  } catch {
    fail('RELAY_CONFIG_MISSING')
  }
}

function repoSlug() {
  const repo = requireEnv('GITHUB_REPOSITORY')
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) fail('RELAY_CONFIG_MISSING')
  return repo
}

function apiHeaders(token) {
  return {
    authorization: `Bearer ${token}`,
    accept: 'application/vnd.github+json',
    'x-github-api-version': '2022-11-28',
    'user-agent': 'dsh-ssh-tui-diagnostics-relay',
  }
}

async function readBounded(response, maxBytes) {
  const declared = Number(response.headers.get('content-length') ?? '0')
  if (Number.isFinite(declared) && declared > maxBytes) fail('RELAY_REJECTED_CAP')
  if (response.body === null) return Buffer.alloc(0)
  const chunks = []
  let total = 0
  for await (const chunk of response.body) {
    const buffer = Buffer.from(chunk)
    total += buffer.length
    if (total > maxBytes) fail('RELAY_REJECTED_CAP')
    chunks.push(buffer)
  }
  return Buffer.concat(chunks)
}

function safeRedirect(location) {
  let url
  try {
    url = new URL(location)
  } catch {
    fail('RELAY_FAILED_REDIRECT')
  }
  if (url.protocol !== 'https:') fail('RELAY_FAILED_REDIRECT')
  const host = url.hostname
  const allowed = host === 'pipelines.actions.githubusercontent.com' ||
    host.endsWith('.blob.core.windows.net') ||
    host.endsWith('.githubusercontent.com')
  if (!allowed) fail('RELAY_FAILED_REDIRECT')
  return url
}

async function downloadArtifact(repo, artifactId, token) {
  const api = `https://api.github.com/repos/${repo}/actions/artifacts/${artifactId}/zip`
  let response = await fetch(api, {
    method: 'GET',
    headers: apiHeaders(token),
    redirect: 'manual',
  })
  if (response.status === 302 || response.status === 307) {
    const location = response.headers.get('location')
    if (location === null) fail('RELAY_FAILED_REDIRECT')
    const target = safeRedirect(location)
    response = await fetch(target, { method: 'GET', redirect: 'manual' })
    if (response.status === 302 || response.status === 307) fail('RELAY_FAILED_REDIRECT')
  }
  if (response.status === 404 || response.status === 410) fail('RELAY_REJECTED_MISSING')
  if (response.status !== 200) fail('RELAY_FAILED_HTTP')
  return await readBounded(response, MAX_ARTIFACT_BYTES)
}

async function listDownload() {
  assertPinnedCode()
  const repo = repoSlug()
  const token = requireEnv('GITHUB_TOKEN')
  const runId = requireEnv('DSH_RELAY_RUN_ID')
  const runAttempt = requireEnv('DSH_RELAY_RUN_ATTEMPT')
  const sourceSha = requireEnv('DSH_RELAY_SOURCE_SHA')
  if (!/^[0-9]+$/.test(runId) || !/^[0-9]+$/.test(runAttempt) || !/^[0-9a-f]{40}$/.test(sourceSha)) {
    fail('RELAY_CONFIG_MISSING')
  }
  await mkdir(INCOMING, { recursive: true, mode: 0o700 })
  const response = await fetch(
    `https://api.github.com/repos/${repo}/actions/runs/${runId}/artifacts?per_page=100`,
    { headers: apiHeaders(token), redirect: 'manual' },
  )
  if (response.status !== 200) fail('RELAY_FAILED_HTTP')
  const body = await readBounded(response, MAX_LIST_JSON)
  let parsed
  try {
    parsed = JSON.parse(body.toString('utf8'))
  } catch {
    fail('RELAY_FAILED_HTTP')
  }
  if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.artifacts)) fail('RELAY_FAILED_HTTP')
  const candidates = parsed.artifacts.filter((artifact) =>
    artifact !== null && typeof artifact === 'object' &&
    typeof artifact.name === 'string' && ARTIFACT_NAME.test(artifact.name) &&
    Number.isSafeInteger(artifact.id) && artifact.id > 0 &&
    Number.isSafeInteger(artifact.size_in_bytes) && artifact.size_in_bytes >= 0)
  if (candidates.length > MAX_ARTIFACTS) {
    log('REJECTED_CAP')
    await writeJson(join(INCOMING, 'manifest.json'), { state: 'REJECTED_CAP', artifacts: [] })
    return
  }
  let total = 0
  const artifacts = []
  for (const artifact of candidates) {
    if (artifact.expired === true) continue
    if (artifact.size_in_bytes > MAX_ARTIFACT_BYTES) {
      log('REJECTED_CAP')
      continue
    }
    total += artifact.size_in_bytes
    if (total > MAX_TOTAL_BYTES) {
      log('REJECTED_CAP')
      break
    }
    const zip = await downloadArtifact(repo, artifact.id, token)
    const target = join(INCOMING, `${artifact.id}.zip`)
    await writeFile(target, zip, { mode: 0o600 })
    artifacts.push({
      sourceSha,
      runId: Number(runId),
      runAttempt: Number(runAttempt),
      artifactId: artifact.id,
      artifactName: artifact.name,
      artifactSha256: sha256Hex(zip),
      zipPath: target,
    })
  }
  await writeJson(join(INCOMING, 'manifest.json'), { state: artifacts.length === 0 ? 'NO_ARTIFACT' : 'DOWNLOADED', artifacts })
  log(artifacts.length === 0 ? 'NO_ARTIFACT' : 'DOWNLOADED')
}

async function intake() {
  await mkdir(RECORDS, { recursive: true, mode: 0o700 })
  let manifest
  try {
    manifest = await readJson(join(INCOMING, 'manifest.json'))
  } catch {
    fail('RELAY_CONFIG_MISSING')
  }
  if (manifest === null || typeof manifest !== 'object' || !Array.isArray(manifest.artifacts)) {
    fail('RELAY_CONFIG_MISSING')
  }
  const records = []
  for (const artifact of manifest.artifacts) {
    const identity = {
      sourceSha: artifact.sourceSha,
      runId: artifact.runId,
      runAttempt: artifact.runAttempt,
      artifactId: artifact.artifactId,
      artifactName: artifact.artifactName,
      artifactSha256: artifact.artifactSha256,
    }
    try {
      const zip = await readFile(artifact.zipPath)
      const files = readZipEntries(zip, DEFAULT_RELAY_LIMITS, {
        skipData: (name) => /(^|\/)(screen|transcript)\.txt$/.test(name),
      })
      const record = normalizeProbeArtifact(files, identity, DEFAULT_RELAY_LIMITS)
      await writeJson(join(RECORDS, `${artifact.artifactId}.json`), record)
      records.push({ artifactId: artifact.artifactId, artifactName: artifact.artifactName, status: 'ACCEPTED' })
    } catch (error) {
      const code = error instanceof RelayRejected ? error.code : 'REJECTED_ARCHIVE'
      log(code)
      records.push({ artifactId: artifact.artifactId, artifactName: artifact.artifactName, status: code })
    }
  }
  await writeJson(join(WORK, 'intake.json'), { state: 'INTAKE', records })
  log(records.some((record) => record.status === 'ACCEPTED') ? 'INTAKE_OK' : 'NO_PROBE_FAILURE')
}

async function publish() {
  assertPinnedCode()
  const config = await loadDiagnosticsConfig()
  if (!config.enabled || config.clientEd25519KeyPem === undefined) fail('RELAY_CONFIG_MISSING')
  const signingKey = parsePrivateKey(config.clientEd25519KeyPem, 'ed25519')
  const recipientPublicKey = parsePublicKey(config.recipientX25519PublicKey, 'x25519')
  const names = await readdir(RECORDS).catch(() => [])
  const files = names.filter((name) => /^[0-9]+\.json$/.test(name)).sort()
  if (files.length === 0) {
    await writeJson(join(WORK, 'published.json'), { state: 'NO_RECORD', published: [] })
    log('NO_PROBE_FAILURE')
    return
  }
  const published = []
  for (const file of files) {
    const record = await readJson(join(RECORDS, file))
    try {
      const result = await publishRelayRecord(record, config, {
        signingKey,
        recipientPublicKey,
        toolVersion: config.toolVersion,
        sourceSha: record.sourceSha,
      })
      published.push({
        artifactId: record.artifactId,
        bundleId: result.bundleId,
        envelopeSha256: result.envelopeSha256,
        status: 'RELAYED',
      })
      log('RELAYED')
    } catch (error) {
      const code = error instanceof DiagnosticsError ? error.code : 'RELAY_FAILED'
      log(`RELAY_FAILED_${code}`)
      await writeJson(join(WORK, 'published.json'), { state: 'RELAY_FAILED', published })
      process.exit(1)
    }
  }
  await writeJson(join(WORK, 'published.json'), { state: 'RELAYED', published })
}

async function summary() {
  let published = { published: [] }
  let intake = { records: [] }
  try { published = await readJson(join(WORK, 'published.json')) } catch { /* no-op */ }
  try { intake = await readJson(join(WORK, 'intake.json')) } catch { /* no-op */ }
  const lines = [
    '## diagnostics relay',
    '',
    `- intake: ${Array.isArray(intake.records) ? intake.records.length : 0} artifact(s)`,
    `- published: ${Array.isArray(published.published) ? published.published.length : 0} bundle(s)`,
    '',
  ]
  if (Array.isArray(published.published) && published.published.length > 0) {
    lines.push('| artifact | bundle | status |', '|---|---|---|')
    for (const item of published.published) {
      lines.push(`| ${String(item.artifactId).replace(/[^0-9]/g, '')} | \`${String(item.bundleId).replace(/[^0-9a-f-]/g, '')}\` | RELAYED |`)
    }
  }
  const text = lines.join('\n') + '\n'
  if (env('GITHUB_STEP_SUMMARY') !== undefined) {
    const { appendFile } = await import('node:fs/promises')
    await appendFile(process.env.GITHUB_STEP_SUMMARY, text)
  }
  process.stdout.write(text)
}

const command = process.argv[2]
const commands = { 'list-download': listDownload, intake, publish, summary }
if (commands[command] === undefined) {
  log('RELAY_CONFIG_MISSING')
  process.exit(2)
}
try {
  await commands[command]()
} catch (error) {
  const code = typeof error?.code === 'string' && /^RELAY_[A-Z_]+$/.test(error.code) ? error.code : 'RELAY_FAILED'
  log(code)
  process.exit(1)
}
