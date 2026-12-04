/**
 * Offline admission gate for the fixed-schema TUI observation sideband.
 *
 * Extracted from `scripts/tui-setup-probe.mjs` (DEV091WINOBSF1) so the
 * collector's admission counterexamples can be exercised without a PTY. The
 * probe writes one file per process into `PROBE_OBS_DIR/<phase>/`; this gate
 * copies only schema-valid, filename-consistent records into a staging
 * directory and classifies the set. It is diagnostic tooling, not product
 * code, and it never runs unless `PROBE_OBS_DIR` is set.
 *
 * This is a gate, not a pass-through: an unreadable, oversized, malformed or
 * identity-inconsistent file is named by fixed class and never copied.
 * Missing or truncated evidence is PARTIAL/UNKNOWN, never green. The HMR
 * watcher/reconcile boundary is upstream and marked `NOT_MEASURED` rather
 * than monkey-patched.
 *
 * @module dsh-ssh-tui/observation-collector
 */
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** The only process directories the observation collector will read. */
export const OBSERVATION_PHASES = ['first-run', 'configured-boot', 'resumed-save']
export const OBSERVATION_FILE = /^obs-(launcher|host)-([0-9a-f]{16})\.jsonl$/u
export const OBSERVATION_MAX_FILES_PER_PHASE = 8
export const OBSERVATION_BUNDLE_SCHEMA = 'dsh-ssh-tui/tui-observation-bundle/v1'

/**
 * Phase/role pairs the actually exercised probe path is expected to produce.
 *
 * Every observation-enabled run walks the first-run wizard and then the
 * resumed save; the Host and its PTY launcher each write a process file in
 * both phases (measured at e6013bc: first-run host 9 events / launcher 4,
 * resumed-save host 17 / launcher 3). `configured-boot` is intentionally not
 * required: the FI1 first-save gate skips that boot, and it carries no save
 * evidence of its own. A pair is satisfied only by a non-truncated,
 * identity-consistent file.
 */
export const REQUIRED_OBSERVATION_COVERAGE = [
  { phase: 'first-run', role: 'host' },
  { phase: 'first-run', role: 'launcher' },
  { phase: 'resumed-save', role: 'host' },
  { phase: 'resumed-save', role: 'launcher' },
]

function coverageKey(phase, role) {
  return `${phase}:${role}`
}

/**
 * Copy only admitted observation files into the sanitised evidence bundle.
 *
 * Classification: any malformed/identity-inconsistent file makes the set
 * INVALID; no admitted file at all is EMPTY (UNKNOWN); a missing required
 * phase/role pair or any truncated file is PARTIAL; only complete,
 * non-truncated, identity-consistent coverage is CAPTURED. A summary that
 * cannot be written fails admission instead of leaving a missing manifest
 * behind a CAPTURED label.
 */
export async function collectObservationEvidence(bundleDir, root, configError) {
  const summary = {
    schema: OBSERVATION_BUNDLE_SCHEMA,
    state: 'NOT_MEASURED',
    capturedAt: new Date().toISOString(),
    hmrBoundary: 'NOT_MEASURED',
    required: REQUIRED_OBSERVATION_COVERAGE.map(pair => coverageKey(pair.phase, pair.role)),
    missing: [],
    files: [],
    errors: [],
  }
  try {
    if (configError !== undefined) {
      summary.state = 'INVALID'
      summary.errors.push(configError)
      summary.missing = [...summary.required]
    } else if (root !== undefined) {
      const observation = await import('../lib/observation.js')
      summary.limits = {
        maxEvents: observation.OBSERVATION_MAX_EVENTS,
        maxBytes: observation.OBSERVATION_MAX_BYTES,
      }
      let valid = 0
      let partial = 0
      let invalid = 0
      const covered = new Set()
      for (const phase of OBSERVATION_PHASES) {
        let entries
        try {
          entries = readdirSync(join(root, phase), { withFileTypes: true })
        } catch (error) {
          // A phase that never ran has no directory. Any other error means
          // evidence may exist but is unreadable, which is UNKNOWN, not CAPTURED.
          if (error?.code !== 'ENOENT') {
            invalid += 1
            summary.errors.push(`${phase}:unreadable-dir`)
          }
          continue
        }
        const files = entries
          .filter(entry => entry.isFile() && OBSERVATION_FILE.test(entry.name))
          .sort((a, b) => a.name.localeCompare(b.name))
        if (files.length > OBSERVATION_MAX_FILES_PER_PHASE) {
          invalid += files.length - OBSERVATION_MAX_FILES_PER_PHASE
          summary.errors.push(`${phase}:too-many-files`)
        }
        for (const entry of files.slice(0, OBSERVATION_MAX_FILES_PER_PHASE)) {
          const source = join(root, phase, entry.name)
          const [, fileRole, fileNonce] = OBSERVATION_FILE.exec(entry.name)
          let size
          try {
            // Bound the read before allocating: a corrupt giant file must be
            // rejected by stat, not by reading it into memory first.
            size = statSync(source).size
          } catch {
            invalid += 1
            summary.errors.push(`${phase}:unreadable`)
            continue
          }
          if (size > observation.OBSERVATION_MAX_BYTES) {
            invalid += 1
            summary.errors.push(`${phase}:too-large`)
            continue
          }
          let bytes
          try {
            bytes = readFileSync(source)
          } catch {
            invalid += 1
            summary.errors.push(`${phase}:unreadable`)
            continue
          }
          const parsed = observation.parseObservationText(bytes.toString('utf8'))
          if (!parsed.ok) {
            invalid += 1
            summary.errors.push(`${phase}:${parsed.error}`)
            continue
          }
          const roles = new Set(parsed.events.map(event => event.role))
          const procs = new Set(parsed.events.map(event => event.proc))
          if (roles.size !== 1 || procs.size !== 1) {
            invalid += 1
            summary.errors.push(`${phase}:mixed-process`)
            continue
          }
          // The filename is part of the evidence: a file that claims launcher
          // but holds Host records (or a nonce from another process) must not
          // be copied under the name it chose.
          const [role] = roles
          const [proc] = procs
          if (role !== fileRole || proc !== fileNonce) {
            invalid += 1
            summary.errors.push(`${phase}:identity-mismatch`)
            continue
          }
          // Re-serialise the validated records instead of copying raw bytes:
          // JSON.parse collapses duplicate keys, so a raw copy could smuggle a
          // shadowed value past the validator. Canonical bytes are what we hash
          // and upload.
          const canonical = Buffer.from(
            `${parsed.events.map(event => JSON.stringify(event)).join('\n')}\n`,
            'utf8',
          )
          const target = `observation-${phase}-${entry.name}`
          writeFileSync(join(bundleDir, target), canonical, { mode: 0o600 })
          const info = observation.summarizeObservation(parsed.events)
          summary.files.push({
            phase,
            file: target,
            role,
            sha256: createHash('sha256').update(canonical).digest('hex'),
            bytes: canonical.length,
            events: info.events,
            seqStart: info.seqStart,
            seqEnd: info.seqEnd,
            truncated: info.truncated,
            counts: info.counts,
          })
          if (info.truncated) {
            // Preserve the admissible bytes, but a truncated process file is
            // incomplete evidence: it can never satisfy a required pair.
            partial += 1
          } else {
            valid += 1
            covered.add(coverageKey(phase, role))
          }
        }
      }
      summary.missing = summary.required.filter(key => !covered.has(key))
      if (invalid > 0) summary.state = 'INVALID'
      else if (valid === 0 && partial === 0) summary.state = 'EMPTY'
      else if (summary.missing.length > 0 || partial > 0) summary.state = 'PARTIAL'
      else summary.state = 'CAPTURED'
    }
  } catch {
    summary.state = 'INVALID'
    summary.errors.push('collector-error')
  }
  try {
    writeFileSync(join(bundleDir, 'observation-summary.json'), `${JSON.stringify(summary, null, 2)}\n`, { mode: 0o600 })
  } catch {
    // The diagnostic bundle is still the primary failure record, but a missing
    // manifest can never sit behind a CAPTURED label: admission fails instead.
    summary.state = 'INVALID'
    summary.errors.push('summary-write-failed')
  }
  return summary
}
