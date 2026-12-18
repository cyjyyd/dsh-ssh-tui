#!/usr/bin/env node
/**
 * Scripted PTY acceptance probe for a dropped link.
 *
 * `tests/reconnect-matrix.test.mjs` and `tests/transcript-across-drops.test.mjs`
 * cover the relay/host contract and the row array in-process. What they cannot
 * cover is the product promise a user actually makes: kill the window (the SSH
 * drop), come back with the same command, and find the session as it was —
 * same transcript, a working prompt, and no cursor-reply garbage on screen.
 * That needs a real PTY and the real `dsh --profile tui`, because the TUI owns
 * the terminal (alternate screen, hangup signals, its own exit paths) and takes
 * a test runner's process down with it when started in-process.
 *
 * Durability has to be proven with durable content. `/status` is a report
 * Screen since B2.1 and its session id is display-only, never a session-log
 * event — using it as the "resumed transcript" was a probe defect: window B
 * legitimately resumed an empty log and timed out waiting for an id the log
 * never held. This probe therefore drives one real turn against a local
 * loopback mock model with a unique `WITNESS-<uuid>` reply, waits for that
 * text to be on disk in the session artifact, drops the idle window, and only
 * then resumes:
 *
 *   window A   boot the throwaway session, complete a mock-model turn carrying
 *              the unique witness text, confirm the session log on disk holds
 *              it, check `/status` names the session, then lose its terminal
 *              the way the platform does it — SIGHUP on POSIX, ConPTY teardown
 *              on Windows (see `scripts/pty-window.mjs`) — and exit without
 *              leaving a zombie holding the display
 *   history    after the idle Host exits, the same session artifact still holds
 *              the witness text (the Host flushed its durable log before exit)
 *   window B   `--resume` the same session in a fresh PTY: the witness row is
 *              visible on screen and in the raw stream, `/status` reports the
 *              same session id, typing reaches the prompt, and neither window
 *              may have echoed a cursor reply as `[17;1R`
 *   the Host   killed outright while window B is attached: the launcher must
 *              replace it and re-attach instead of handing the user back to the
 *              shell — the "Host 崩溃" row of the lifecycle spec
 *
 * Evidence, not just a truncated assertion: the probe prints a separate
 * `witness evidence` block with both windows' raw byte streams, the terminal
 * grid viewport, the session history file text, and the state transitions.
 *
 * Usage:
 *   node scripts/tui-drop-probe.mjs                 # create a throwaway session
 *   node scripts/tui-drop-probe.mjs --session <id>  # drive an existing one (kept)
 *   node scripts/tui-drop-probe.mjs --keep          # leave the host running
 *   node scripts/tui-drop-probe.mjs --home <dir>    # DSH_HOME to probe
 *
 * Exit code 0 means every assertion passed; the captured output is printed on
 * failure so a CI log carries the evidence.
 */
import { lstatSync } from 'node:fs'
import { readdir, readFile, rm } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import process from 'node:process'
import { createRequire } from 'node:module'
import { gunzipSync, zstdDecompressSync } from 'node:zlib'

const require = createRequire(import.meta.url)
const CLI = require.resolve('@deepseek-ai/dsh/lib/bin.js')
const ROOT = process.cwd()
// `import()` needs a URL, not a path: on Windows `D:\…` is rejected with
// ERR_UNSUPPORTED_ESM_URL_SCHEME, which is what the first Windows CI run hit.
const { sessionLockLookupPaths } = await import(
  pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), '../lib/session-lock.js')).href,
)
// The seam: how a window dies differs per platform, and the spec says which
// primitive each death maps to. One module owns that so the probes cannot drift.
const { closeWindow, waitForWindowGone, windowDeathNote, IS_WINDOWS } = await import(
  pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), 'pty-window.mjs')).href,
)
// The same grid the paint tests assert on. A byte tail cannot say what the
// reader sees: "is the /status Screen up, or is the composer back?" was asked
// of the last 2 kB of output, and one full-width frame is ~3 kB on its own, so
// the window could hold a whole Screen and still answer "no Screen here".
const { screen: newGrid } = await import(
  pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), '../tests/screen.mjs')).href,
)
// A home with nothing configured boots the wizard, not the workspace.
const { isFirstRun, printFirstRunSkip } = await import(
  pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), 'probe-onboarding.mjs')).href,
)

const USAGE = `usage: node scripts/tui-drop-probe.mjs [--session <id>] [--keep] [--home <dir>]

  (no args)        create a throwaway session, drop the window, resume it
  --session <id>   resume an existing session instead of creating one
  --keep           leave the host running after the probe
  --home <dir>     DSH_HOME to probe (default: $PROBE_HOME / $DSH_HOME / ~/.dsh)`

/** Control sequences the probe watches for. */
const CSI = /\x1b\[[0-9;?]*[a-zA-Z]/gu
const OSC = /\x1b\][^\x07]*\x07/gu

function plain(text) {
  return text.replace(CSI, '').replace(OSC, '')
}

const delay = ms => new Promise(resolve => setTimeout(resolve, ms))

/**
 * node-pty ships in the harness CLI's tree (its `dsh` package depends on it),
 * so a normal checkout has it. Optional here: a machine without a built
 * node-pty skips the probe instead of failing.
 */
async function loadPty() {
  try {
    const resolved = require.resolve('node-pty', { paths: [process.cwd()] })
    const mod = await import(pathToFileURL(resolved).href)
    return mod.default ?? mod
  } catch {
    return undefined
  }
}

/** The loopback mock model, a devDependency beside node-pty. */
async function loadMockModule() {
  try {
    const resolved = require.resolve('@deepseek-ai/dsh-llm-mock-server', { paths: [ROOT] })
    return await import(pathToFileURL(resolved).href)
  } catch {
    return undefined
  }
}

/** Kill the detached Host this probe spawned, by the pid in its tui-lock. */
async function readLock(sessionId, home) {
  for (const path of sessionLockLookupPaths(sessionId, home)) {
    try {
      return { path, lock: JSON.parse(await readFile(path, 'utf8')) }
    } catch {
      // Missing at this name; try the 0.7.1 leftover next.
    }
  }
  return undefined
}

async function killHostByLock(sessionId, home) {
  try {
    const held = await readLock(sessionId, home)
    const pid = held?.lock?.pid
    if (Number.isInteger(pid) && pid > 0) process.kill(pid, 'SIGKILL')
  } catch {
    // No lock or already gone: nothing to clean.
  }
}

/** Remove the probe's own session directory, whatever cwd slug holds it. */
async function removeSessionDir(home, sessionId) {
  let entries
  try {
    entries = await readdir(join(home, 'sessions'), { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    await rm(join(home, 'sessions', entry.name, sessionId), { recursive: true, force: true })
  }
}

/**
 * Every file inside the session's persisted artifact directory.
 *
 * The project directory key and the compression format belong to the harness's
 * storage contract; walking `sessions/` for the directory named after this
 * session id keeps the probe independent of the slug spelling while still
 * reading the real durable file the next Host will resume from.
 */
async function collectSessionFiles(home, sessionId) {
  const files = []
  const stack = [join(home, 'sessions')]
  while (stack.length > 0) {
    const dir = stack.pop()
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      const full = join(dir, entry.name)
      if (!entry.isDirectory()) continue
      if (entry.name === sessionId) {
        let inner = []
        try {
          inner = await readdir(full, { withFileTypes: true })
        } catch {
          // The session directory can vanish between the two reads.
        }
        for (const file of inner) {
          if (file.isFile() && !file.name.endsWith('.lock')) files.push(join(full, file.name))
        }
      } else {
        stack.push(full)
      }
    }
  }
  return files.sort()
}

/**
 * Decode the session artifact on disk and report whether `needle` is in it.
 *
 * A turn writes durable events into the compressed JSONL log; checking the
 * decoded bytes is the "it is on disk before the drop" assertion, not a check
 * that the console printed something.
 */
async function readSessionHistory(home, sessionId, needle) {
  const paths = await collectSessionFiles(home, sessionId)
  const decoded = []
  const errors = []
  for (const path of paths) {
    try {
      const buffer = await readFile(path)
      let text
      if (path.endsWith('.zstd')) text = zstdDecompressSync(buffer).toString('utf8')
      else if (path.endsWith('.gz')) text = gunzipSync(buffer).toString('utf8')
      else text = buffer.toString('utf8')
      decoded.push({ path, bytes: buffer.length, text, containsNeedle: text.includes(needle) })
    } catch (error) {
      errors.push({ path, error: String(error?.message ?? error) })
    }
  }
  return {
    paths,
    decoded,
    errors,
    containsNeedle: decoded.some(entry => entry.containsNeedle),
  }
}

async function waitForHistory(home, sessionId, needle, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  let last
  for (;;) {
    last = await readSessionHistory(home, sessionId, needle)
    if (last.containsNeedle) return last
    if (Date.now() >= deadline) {
      throw new Error(
        `the session history on disk did not contain ${needle} within ${timeoutMs}ms\n`
        + `--- history files ---\n${JSON.stringify({
          sessionId,
          files: last.paths,
          decoded: last.decoded.map(entry => ({
            path: entry.path,
            bytes: entry.bytes,
            containsNeedle: entry.containsNeedle,
            textTail: entry.text.slice(-800),
          })),
          errors: last.errors,
        }, null, 2)}`,
      )
    }
    await delay(100)
  }
}

/** The probe may only run against a home whose state all lives in one tree. */
function assertHomeIsCoherent(home) {
  for (const name of ['sessions', 'tui-locks', 'tui-socks']) {
    let stats
    try {
      stats = lstatSync(join(home, name))
    } catch {
      continue
    }
    if (stats.isSymbolicLink()) {
      throw new Error(
        `${join(home, name)} is a symlink; the probe may only run against a home whose `
        + 'sessions/, tui-locks/ and tui-socks/ all live in the same tree',
      )
    }
  }
}

async function runProbe({ sessionId, keep, home }) {
  const pty = await loadPty()
  if (pty === undefined) {
    // CI sets PROBE_REQUIRE_PTY: a skipped probe must not read as coverage.
    if (process.env.PROBE_REQUIRE_PTY === '1') {
      console.log('FAIL: node-pty is unavailable, so the TUI cannot be driven on a PTY here (PROBE_REQUIRE_PTY=1)')
      return 1
    }
    console.log('SKIP: node-pty is unavailable, so the TUI cannot be driven on a PTY here')
    return 0
  }
  const mockModule = await loadMockModule()
  if (mockModule === undefined || typeof mockModule.startMockLlmServer !== 'function') {
    if (process.env.PROBE_REQUIRE_PTY === '1') {
      console.log('FAIL: @deepseek-ai/dsh-llm-mock-server is unavailable, so no durable turn can be witnessed (PROBE_REQUIRE_PTY=1)')
      return 1
    }
    console.log('SKIP: @deepseek-ai/dsh-llm-mock-server is unavailable, so no durable turn can be witnessed')
    return 0
  }
  assertHomeIsCoherent(home)
  const createdSessionId = sessionId ?? `main-session-${randomUUID()}`
  const witness = `WITNESS-${randomUUID()}`
  const mock = await mockModule.startMockLlmServer({
    port: 0,
    // No apiKey gate: the probe home ships its own placeholder credential
    // (and the mock is bound to loopback only), so either the environment key
    // or the stored probe placeholder is acceptable.
    sequence: ['success'],
    successText: witness,
    repeatLast: true,
  })
  const env = {
    ...process.env,
    DSH_HOME: home,
    TERM: 'xterm-256color',
    DSH_TUI_NO_UPDATE_CHECK: '1',
    DSH_TUI_FEEDBACK_MS: '0',
    SSH_CONNECTION: '10.0.0.2 55555 10.0.0.1 22',
    SSH_TTY: '/dev/pts/9',
    DEEPSEEK_BASE_URL: mock.baseURL,
    DEEPSEEK_API_KEY: 'sk-tui-drop-probe',
  }
  console.log(`probe home: ${home}`)
  console.log(`probe session: ${createdSessionId}${sessionId === undefined ? ' (created, removed on exit)' : ' (existing, kept)'}`)
  console.log(`mock model: ${mock.baseURL}`)
  console.log(`witness text: ${witness}`)

  const windows = []
  const openWindow = label => {
    const term = pty.spawn(process.execPath, [CLI, '--profile', 'tui', `--resume=${createdSessionId}`], {
      name: 'xterm-256color',
      cols: 100,
      rows: 30,
      cwd: process.cwd(),
      env,
    })
    const window = { label, term, output: '', exited: undefined, screen: newGrid(100, 30) }
    window.gridReady = Promise.resolve()
    term.onData(chunk => {
      window.output += chunk
      // Fed in order, and awaited by every reader, so the grid a probe asserts
      // on is the one the bytes have already produced.
      window.gridReady = window.gridReady.then(() => window.screen.write(chunk)).catch(() => {})
    })
    term.onExit(({ exitCode }) => { window.exited = exitCode })
    windows.push(window)
    return window
  }
  /** The visible grid of a window right now, blank rows dropped. */
  const screenNow = async window => {
    await window.gridReady
    return window.screen.grid().map(row => row.replace(/\s+$/u, '')).filter(row => row !== '').join('\n')
  }
  /** True while the `/status` Screen owns the workspace (it prints its own position line). */
  const reportScreenUp = async window => /全文 \d+–\s?\d+\/\d+/u.test(await screenNow(window))
  /** Poll a *screen* predicate: a state, not "something arrived at some point". */
  const waitForScreen = async (window, predicate, timeoutMs) => {
    const deadline = Date.now() + timeoutMs
    for (;;) {
      if (predicate(await screenNow(window))) return true
      if (Date.now() >= deadline) return false
      await delay(100)
    }
  }
  const waitForOutput = async (window, predicate, timeoutMs, what) => {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      if (predicate(window.output)) return
      await delay(50)
    }
    throw new Error(
      `timed out waiting for ${what} in window ${window.label}\n`
      + `--- captured ---\n${plain(window.output).slice(-1200)}`,
    )
  }
  const waitForExit = async (window, timeoutMs) => new Promise(resolve => {
    const timer = setTimeout(() => resolve(undefined), timeoutMs)
    window.term.onExit(({ exitCode }) => {
      clearTimeout(timer)
      resolve(exitCode)
    })
  })
  /**
   * Dismiss a report Screen until the real grid says it is gone.
   * `q` is the printable key that survives ConPTY (a bare control byte can be
   * held as the start of a sequence the parser still has to see the end of).
   */
  const closeReportScreen = async window => {
    for (let close = 0; close < 4 && await reportScreenUp(window); close += 1) {
      window.term.write('q')
      await waitForScreen(window, text => !/全文 \d+–\s?\d+\/\d+/u.test(text), 2_000)
    }
  }

  const problems = []
  const check = (condition, message) => {
    if (!condition) problems.push(message)
  }
  const evidence = {
    sessionId: createdSessionId,
    witness,
    mockModel: mock.baseURL,
    aReplyInOutput: false,
    aReplyInViewport: false,
    aHistoryFiles: [],
    aHistoryPersistedBeforeDrop: false,
    aHistoryText: '',
    aStatusSessionId: false,
    hostAfterDrop: '',
    historyStillHasWitnessAfterDrop: false,
    bWitnessInOutput: false,
    bWitnessInViewport: false,
    bSameSessionIdInStatus: false,
    bComposerVisible: false,
    bComposerTypedVisible: false,
    bViewportResumed: '',
    bViewportTyped: '',
    crashRecovered: false,
    workspaceBack: false,
    exitCode: null,
    problems: [],
  }

  const printEvidence = async () => {
    for (const window of windows) {
      if (window.label === 'A' && !evidence.aViewport) {
        evidence.aViewport = await screenNow(window).catch(() => '')
      }
      if (window.label === 'B') {
        evidence.bViewportFinal = await screenNow(window).catch(() => '')
      }
    }
    console.log('--- witness evidence ---')
    console.log(`witness session id: ${evidence.sessionId}`)
    console.log(`witness text: ${evidence.witness}`)
    console.log(`mock model: ${evidence.mockModel}`)
    console.log(`witness state: ${JSON.stringify(evidence, null, 2)}`)
    for (const window of windows) {
      console.log(`raw stream ${window.label} (${window.output.length} bytes): ${JSON.stringify(window.output)}`)
    }
    const viewportB = evidence.bViewportTyped || evidence.bViewportResumed || evidence.bViewportFinal
    if (typeof viewportB === 'string' && viewportB !== '') console.log(`viewport B (terminal grid):\n${viewportB}`)
  }

  try {
    // 1. Window A boots and completes a real turn against the loopback mock.
    const a = openWindow('A')
    await waitForOutput(a, text => text.includes('DeepSeek Harness'), 60_000, 'the boot banner')
    await waitForOutput(a, text => /空闲|idle/u.test(text), 60_000, 'the idle status line')
    const beforeTurn = a.output.length
    a.term.write('describe the deployment\r')
    try {
      await waitForOutput(
        a,
        text => plain(text.slice(beforeTurn)).includes(witness),
        60_000,
        'the scripted witness reply in window A',
      )
    } catch (error) {
      // A home with nothing configured boots the setup wizard, which owns the
      // keyboard: the scripted turn cannot run and there is no workspace to
      // drop. That is the wizard's contract, and it has its own probe — see
      // `probe-onboarding.mjs`. A *configured* home that cannot answer still
      // fails here, because the markers below are the wizard's own.
      if (!isFirstRun(plain(a.output))) throw error
      printFirstRunSkip('the drop/reattach contract')
      try { a.term.kill() } catch { /* already gone */ }
      await delay(2_000)
      return 0
    }
    evidence.aReplyInOutput = plain(a.output.slice(beforeTurn)).includes(witness)
    evidence.aReplyInViewport = await waitForScreen(a, text => text.includes(witness), 30_000)
    evidence.aViewport = await screenNow(a)
    check(evidence.aReplyInViewport, 'window A must paint the witnessed reply on screen')

    // 2. The durable log on disk carries that witness before any disconnect.
    const historyBeforeDrop = await waitForHistory(home, createdSessionId, witness, 20_000)
    evidence.aHistoryFiles = historyBeforeDrop.paths
    evidence.aHistoryPersistedBeforeDrop = historyBeforeDrop.containsNeedle
    evidence.aHistoryText = historyBeforeDrop.decoded.map(entry => entry.text).join('\n')
    check(
      evidence.aHistoryPersistedBeforeDrop,
      'the unique witness reply must be persisted in the session history before the window is dropped',
    )
    console.log(`history before the drop: ${historyBeforeDrop.paths.join(', ')} (contains witness: ${historyBeforeDrop.containsNeedle})`)

    // `/status` names the session id (identity only — not durable history).
    const beforeStatusA = a.output.length
    a.term.write('/status\r')
    await waitForOutput(
      a,
      text => plain(text.slice(beforeStatusA)).includes(createdSessionId),
      30_000,
      'the /status report naming the session in window A',
    )
    evidence.aStatusSessionId = plain(a.output.slice(beforeStatusA)).includes(createdSessionId)
    check(evidence.aStatusSessionId, 'window A must show the session id in its /status report')
    await closeReportScreen(a)

    // 3. The link drops: the terminal goes away under a launcher that is still
    //    running. SSH gives it the platform's hangup and nothing else — no
    //    goodbye, no chance to choose its exit. The Host has to survive it, and
    //    the launcher must not stay behind as a zombie holding a dead display.
    console.log(`window A: ${windowDeathNote('close')}`)
    closeWindow(a.term)
    const aGone = await waitForWindowGone(a, 10_000)
    check(
      aGone,
      'the launcher must exit when its terminal goes away instead of lingering as a zombie',
    )
    if (aGone && !IS_WINDOWS) {
      // On POSIX the hangup is a signal the launcher handles: it restores the
      // terminal and leaves 0. Windows has no signal to handle — the ConPTY
      // teardown terminates it — so only "it exited" is promised there.
      check(a.exited === 0, `the hung-up launcher must exit 0 on POSIX (got ${a.exited ?? 'no exit event'})`)
    }
    await delay(2_000)
    // An idle session whose window died is allowed to let its Host go: the
    // policy keeps a Host only while a turn is running. Either way the session
    // must come back — from the surviving Host, or by replaying its log — so
    // this is recorded, not asserted.
    const hostSurvived = (await readLock(createdSessionId, home)) !== undefined
    evidence.hostAfterDrop = hostSurvived ? 'still running (lock held)' : 'exited (idle, no display)'
    console.log(`host after the drop: ${evidence.hostAfterDrop}`)
    const historyAfterDrop = await readSessionHistory(home, createdSessionId, witness)
    evidence.historyStillHasWitnessAfterDrop = historyAfterDrop.containsNeedle
    check(
      evidence.historyStillHasWitnessAfterDrop,
      'the idle Host exiting must leave the witnessed turn in the durable session history',
    )

    // 4. Window B resumes the same session: the witnessed turn comes back.
    const b = openWindow('B')
    await waitForOutput(b, text => text.includes('DeepSeek Harness'), 60_000, 'the boot banner in window B')
    await waitForOutput(b, text => /空闲|idle/u.test(text), 60_000, 'the idle status line in window B')
    await waitForOutput(
      b,
      text => plain(text).includes(witness),
      30_000,
      'the resumed witness turn in window B',
    )
    evidence.bWitnessInOutput = plain(b.output).includes(witness)
    evidence.bWitnessInViewport = await waitForScreen(b, text => text.includes(witness), 30_000)
    evidence.bViewportResumed = await screenNow(b)
    check(
      evidence.bWitnessInOutput,
      'window B must repaint the witnessed turn the dropped window left in the durable log',
    )
    check(
      evidence.bWitnessInViewport,
      'window B must show the witnessed turn in the visible terminal viewport',
    )

    // 5. Window B is attached to the same session id, and its composer works.
    const beforeStatusB = b.output.length
    b.term.write('/status\r')
    await waitForOutput(
      b,
      text => plain(text.slice(beforeStatusB)).includes(createdSessionId),
      30_000,
      'the /status report naming the resumed session in window B',
    )
    evidence.bSameSessionIdInStatus = plain(b.output.slice(beforeStatusB)).includes(createdSessionId)
    check(evidence.bSameSessionIdInStatus, 'window B must report the same session id after resume')
    await closeReportScreen(b)
    evidence.bComposerVisible = await waitForScreen(b, text => /[❯>]/u.test(text), 5_000)
    check(evidence.bComposerVisible, 'window B must return to the workspace composer after the report closes')

    const beforeTyping = b.output.length
    b.term.write('hello drop probe')
    await waitForOutput(
      b,
      text => plain(text.slice(beforeTyping)).includes('hello drop probe'),
      15_000,
      'typed text on the prompt',
    )
    evidence.bComposerTypedVisible = plain(b.output.slice(beforeTyping)).includes('hello drop probe')
      && await waitForScreen(b, text => text.includes('hello drop probe'), 5_000)
    evidence.bViewportTyped = await screenNow(b)
    check(
      evidence.bComposerTypedVisible,
      'typing must reach the prompt after a drop',
    )

    // 6. Neither window may have echoed a cursor reply as `[17;1R`.
    const garbage = /\[17;1R/u.test(plain(a.output)) || /\[17;1R/u.test(plain(b.output))
    check(!garbage, 'a cursor reply must never be echoed into the prompt')

    // 7. The Host itself dies while window B is attached. The launcher is
    //    supposed to absorb this on its own: `host-closed` lands inside the
    //    recovery window, so it starts a fresh Host and re-attaches. The user
    //    keeps the window and the transcript instead of being handed back to
    //    the shell with a "flapping" message.
    //
    //    The lock file alone cannot prove the Host is gone — a dead Host leaves
    //    one behind — so ask the pid, then wait for a *live* Host to answer:
    //    each `/status` typed below only comes back if a new Host is serving.
    await killHostByLock(createdSessionId, home)
    // One request in flight at a time, and a *per-attempt* signal. The old loop fired
    // `/status` every 2.5 s and decided from the whole slice since the crash, which
    // raced itself twice over: `arrived` stayed true from an earlier attempt's report
    // (so the loop stopped while a fresh answer was still travelling), and a late
    // answer opened the Screen *after* the Esc below — leaving a Screen up to eat the
    // `/exit` in step 7. Measured: 2 failures in 7 runs, both exactly that shape.
    //
    // Two state tests, both about *now* rather than everything that ever arrived:
    // `reportScreenUp` reads the grid (the Screen is up iff it is on screen), and
    // `arrived` looks only at what came back since this attempt's request.
    let recovered = false
    for (let attempt = 0; attempt < 10 && !recovered; attempt += 1) {
      await delay(2_500)
      // Nothing may be typed while a Screen owns the keyboard: a command typed at one
      // is explained, not run. Close it and wait for the composer first.
      await closeReportScreen(b)
      const mark = b.output.length
      b.term.write('/status\r')
      const deadline = Date.now() + 4_000
      while (Date.now() < deadline && !plain(b.output.slice(mark)).includes(createdSessionId)) await delay(100)
      recovered = plain(b.output.slice(mark)).includes(createdSessionId)
    }
    evidence.crashRecovered = recovered
    check(recovered, 'a crashed Host must be replaced and re-attached automatically, not left to the user')
    // `/status` is a Screen since B2.1 (AD-7): it replaces the workspace and owns the
    // keyboard while it is up, so a key typed after it — including `/exit` — reaches
    // the Screen, not the composer. Step 8 below types a command, so the Screen has to
    // be dismissed first.
    await closeReportScreen(b)
    // A *settle*, not one dismissal. `recovered` is satisfied by the session id
    // appearing anywhere in the output, not by the report having landed, so the
    // loop can stop while the last `/status` is still painting — and a check made
    // then sees no Screen, sends nothing, and declares the workspace back. That is
    // how the Windows leg typed `/exit` into a report that arrived a moment later:
    // the Screen answered with its own "press Esc" hint and the window never
    // exited. Two readings in a row have to agree that the composer is back, and
    // any report that shows up in between is stood down and the count restarts.
    const settleWorkspace = async () => {
      let settled = 0
      for (let attempt = 0; attempt < 24; attempt += 1) {
        if (await reportScreenUp(b)) {
          settled = 0
          b.term.write('q')
          await waitForScreen(b, text => !/全文 \d+–\s?\d+\/\d+/u.test(text), 2_000)
          continue
        }
        settled = /[❯>]/u.test(await screenNow(b)) ? settled + 1 : 0
        if (settled >= 2) return true
        await delay(700)
      }
      return false
    }
    // Positive state, not "enough time passed": the workspace is back when the
    // report is off the grid *and* its composer row is on it. Step 8 types a
    // command, and a key typed at a Screen is explained, not run.
    evidence.workspaceBack = await settleWorkspace()
    check(
      evidence.workspaceBack,
      `the /status Screen must close on Esc and give the composer back: ${JSON.stringify(await screenNow(b))}`,
    )
    check(
      b.exited === undefined,
      `the attached window must not exit when its Host dies (exited with ${b.exited})`,
    )
    console.log(`host after the crash: ${recovered ? 'replaced and re-attached' : 'never came back'}`)

    // 8. And the window itself still exits cleanly.
    const beforeExit = b.output.length
    b.term.write('\x15')
    b.term.write('/exit')
    // The keys reaching the composer is a state, so it is asserted rather than
    // hoped for: with it, a timeout below means the command did not run; without
    // it, something still owned the keyboard. The bare timeout could not tell
    // the two apart, and the Windows leg showed the second shape as a screen
    // holding nothing but a status row.
    const typed = await waitForScreen(b, text => /\/exit/u.test(text), 5_000)
    check(
      typed,
      `the keys must reach the composer after the Screen closes: ${JSON.stringify(await screenNow(b))}`,
    )
    b.term.write('\r')
    const exitCode = await waitForExit(b, 15_000)
    evidence.exitCode = exitCode ?? null
    // A timeout here has two very different shapes — the key never reached the
    // command path, or the launcher stayed up — and the bare timeout cannot tell
    // them apart. The grid can: the composer still holding the text means the
    // Enter never ran, a dialog or a Screen means something swallowed it, and a
    // prompt back with the process alive is the lingering-handle shape.
    const exitTail = exitCode === undefined
      ? `\n--- screen at the timeout ---\n${await screenNow(b)}`
      : ''
    check(exitCode === 0, `the resumed window must exit on /exit (got ${exitCode ?? 'no exit within 15s'})${exitTail}`)
    check(
      b.output.slice(beforeExit).includes('\x1b[?1049l'),
      'the resumed window must hand the alternate screen back',
    )
  } catch (error) {
    problems.push(String(error.message ?? error))
  } finally {
    evidence.problems = [...problems]
    await printEvidence().catch(error => console.log(`(witness evidence could not be printed: ${error?.message ?? error})`))
    for (const window of windows) {
      try { window.term.kill() } catch { /* already gone */ }
    }
    await mock.close().catch(() => {})
    // Only clean up a session this probe created and named. `--session X`
    // resumes an existing session, so X is never removed here.
    if (!keep && sessionId === undefined) {
      await killHostByLock(createdSessionId, home)
      await removeSessionDir(home, createdSessionId)
    }
  }

  if (problems.length > 0) {
    console.error('FAIL')
    for (const problem of problems) console.error(`  - ${problem}`)
    return 1
  }
  console.log('OK: the dropped window was resumed with its witnessed turn, the same session id, a working prompt, no garbage, and a crashed Host came back on its own')
  return 0
}

function parseArgs(argv) {
  const parsed = { sessionId: undefined, keep: false, home: undefined }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--session') parsed.sessionId = argv[++index]
    else if (arg === '--keep') parsed.keep = true
    else if (arg === '--home') parsed.home = argv[++index]
    else if (arg === '--help' || arg === '-h') {
      console.log(USAGE)
      process.exit(0)
    } else {
      console.error(`unknown argument: ${arg}\n${USAGE}`)
      process.exit(2)
    }
  }
  parsed.home ??= process.env.PROBE_HOME ?? process.env.DSH_HOME ?? join(process.env.HOME ?? '.', '.dsh')
  return parsed
}

process.exit(await runProbe(parseArgs(process.argv.slice(2))))
