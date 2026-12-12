#!/usr/bin/env node
/**
 * Scripted PTY acceptance probe: runs the real TUI on a real terminal, drives
 * key presses and resizes, and asserts what the *terminal* ends up showing.
 *
 * `npm test` covers the paint math on a headless screen grid; this covers the
 * parts that only exist end to end — a session that boots, a resize that must
 * not resurrect a finished screen, a `/diag` report on a live session, and the
 * Search list/Preview/Workspace ownership round trip. The Search hit is a
 * synthetic persisted assistant row, so it needs no model turn or provider key.
 * Unlike `scripts/pty-acceptance.py` (which drives the display relay with fake
 * launchers), this drives `dsh --profile tui` itself.
 *
 * Usage:
 *   node scripts/tui-probe.mjs            # boot, resize, /diag
 *   node scripts/tui-probe.mjs --session <id>   # resume a specific session
 *   node scripts/tui-probe.mjs --keep     # leave the session's host running
 *
 * Exit code 0 means every assertion passed. The captured output is printed on
 * failure so a CI log carries the evidence.
 */
import { lstatSync } from 'node:fs'
import { readdir, readFile, rm } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import process from 'node:process'
import { createRequire } from 'node:module'
import { isFormsVersion } from './host-line.mjs'
import { judgeInteractionWindow } from './paint-attribution.mjs'

const require = createRequire(import.meta.url)
const CLI = require.resolve('@deepseek-ai/dsh/lib/bin.js')
/**
 * Whether this is a 0.1.7-or-later host, which composes its agent process-wide
 * and has no terminal preset roster. Read from the launcher itself rather than
 * sniffed from the UI: the probe's preset assertions differ by host line.
 */
const FORMS_HOST = isFormsVersion(require('@deepseek-ai/dsh/package.json').version)
/**
 * When set by the artifact gate, the home must have completed the first-run
 * agent-plane repair and been restarted. A missing row then is a failure, not a
 * normal first boot: the gate is asserting the post-repair composition.
 */
const REQUIRE_AGENT_PLANE = process.env.PROBE_REQUIRE_AGENT_PLANE === '1'
// `import()` needs a URL, not a path: on Windows `D:\…` is rejected with
// ERR_UNSUPPORTED_ESM_URL_SCHEME, which is what the first Windows CI run hit.
const { sessionLockLookupPaths } = await import(
  pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), '../lib/session-lock.js')).href,
)
// The pty in front may rewrite the stream this probe reads (see the export).
const { PTY_IS_CONPTY } = await import(
  pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), 'pty-window.mjs')).href,
)
// A home with nothing configured boots the wizard, not the workspace.
const { isFirstRun, printFirstRunSkip } = await import(
  pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), 'probe-onboarding.mjs')).href,
)
// A deterministic Search hit, without a model turn or a provider key.
const { writeSessionWithAssistant } = await import(
  pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), 'session-fixture.mjs')).href,
)
// The real terminal grid, for assertions about the screen after an operation.
const { screen: newGrid } = await import(
  pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), '../tests/screen.mjs')).href,
)

/** A token the synthetic assistant reply carries, so Search has a known hit. */
const SEARCH_TOKEN = 'W5B-SEARCH-PROBE-TOKEN'

const USAGE = `usage: node scripts/tui-probe.mjs [--session <id>] [--keep] [--home <dir>]

  (no args)        boot a throwaway session, resize, /diag, type, /exit
  --session <id>   resume an existing session instead of creating one
  --keep           leave the host running after the probe
  --home <dir>     DSH_HOME to probe (default: $PROBE_HOME / $DSH_HOME / ~/.dsh)
  --line-mode      run with DSH_TUI_LINE_MODE=1 and assert plain appended lines
                   (no alternate screen, no cursor addressing, no repaint)

Set PROBE_HOME to a throwaway tree to keep the probe away from real sessions.`

/** Control sequences the probe watches for. */
const CSI = /\x1b\[[0-9;?]*[a-zA-Z]/gu
const OSC = /\x1b\][^\x07]*\x07/gu

/**
 * The status row as the terminal received it.
 *
 * Rows are addressed absolutely and a frame carries no newlines, so the stream is
 * split on the cursor-position sequences rather than on lines: the last newline-
 * delimited chunk is the whole screen and would match anything.
 */
/**
 * The status row, off the screen the terminal holds.
 *
 * Splitting the raw stream on *absolute addresses* was enough while a frame addressed
 * every row exactly once. The painter now hands the caret back after each row it writes
 * (so an IME cannot draw its pre-edit on a content row), which means a chunk between two
 * addresses is not necessarily one row — a multi-line logo row arrives with newlines
 * inside it, and the "row" that came back was a blob containing the logo, the composer
 * and the footer. Reconstructing the screen (`screenRows`) and taking the last row that
 * looks like the status row is what the assertion is actually about.
 */
function statusRowOf(buffer) {
  return statusRowsOf(buffer).at(-1) ?? ''
}

/**
 * Every row in the stream that looks like the status row, oldest first.
 *
 * Split on cursor addresses *or* newlines: a frame normally arrives one addressed row at
 * a time, but a session's first frame — and, per the Windows leg, every frame ConPTY
 * hands over — arrives as one batch with the rows separated by newlines. Splitting only
 * on addresses answered with that whole batch (logo, composer and footer) as "the row",
 * and preferring single-line chunks answered with nothing at all when every chunk was a
 * batch. Both shapes reduce to rows this way.
 */
function statusRowsOf(buffer) {
  return buffer
    .split(/\x1b\[\d+;\d+H|\r?\n/u)
    .map(plain)
    .map(line => line.replace(/\s+$/u, ''))
    .filter(line => /\bSSH\b|本机|本地|local/u.test(line) && (line.includes('│') || line.includes('|')))
}

/**
 * The screen as the terminal holds it, rebuilt from the byte stream.
 *
 * The painter addresses rows absolutely (`\x1b[<row>;1H`) and a later write wins,
 * so the whole session's output reconstructs the current screen — which is what an
 * assertion about "what the reader sees" needs when the frame that follows does not
 * re-emit an unchanged row.
 */
function screenRows(text) {
  const rows = new Map()
  const pattern = /\x1b\[(\d+);1H([\s\S]*?)(?=\x1b\[\d+;1H|\x1b\[\?7h|$)/gu
  for (const match of text.matchAll(pattern)) rows.set(Number(match[1]), plain(match[2] ?? ''))
  return rows
}

/**
 * The visible rows a real terminal grid holds after replaying the probe's bytes.
 *
 * The byte-stream reconstruction above is enough for the status row, but an
 * assertion about a mode transition needs the terminal's own screen. ConPTY
 * rewrites frame shape, so this reads the grid rather than parsing addresses.
 */
async function terminalGridLines(text, columns = 100, rows = 30) {
  const grid = newGrid(columns, rows)
  await grid.write(text)
  return grid.grid().map(line => line.trimEnd())
}

function plain(text) {
  return text.replace(CSI, '').replace(OSC, '')
}

/**
 * node-pty ships in the harness CLI's tree (its `dsh` package depends on it),
 * so a normal checkout has it. It is optional here: a machine without a built
 * node-pty skips the probe instead of failing CI.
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

/**
 * Kill the detached Host this probe spawned, using the pid from its tui-lock.
 * The Host installs SIGTERM/SIGHUP ignores at startup, so only SIGKILL works.
 */
async function readLock(sessionId, home) {
  for (const path of sessionLockLookupPaths(sessionId, home)) {
    try {
      return JSON.parse(await readFile(path, 'utf8'))
    } catch {
      // Missing at this name; try the 0.7.1 leftover next.
    }
  }
  return undefined
}

async function killHostByLock(sessionId, home) {
  try {
    const lock = await readLock(sessionId, home)
    if (Number.isInteger(lock?.pid) && lock.pid > 0) process.kill(lock.pid, 'SIGKILL')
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
 * The 2026-09-11 incident shape: `sessions/` aliased to the real home while
 * `tui-locks/`/`tui-socks/` stayed in the throwaway one. The Host then holds a
 * real session's write lease while its lock is invisible to the user's picker,
 * and every new Host fails with "already owned by an active write handle".
 * A probe must fail closed on that layout instead of reproducing it.
 */
function assertHomeIsCoherent(home) {
  for (const name of ['sessions', 'tui-locks', 'tui-socks']) {
    let stats
    try {
      stats = lstatSync(join(home, name))
    } catch {
      continue // Missing is fine: the launcher creates it as needed.
    }
    if (stats.isSymbolicLink()) {
      throw new Error(
        `${join(home, name)} is a symlink; the probe may only run against a home whose `
        + 'sessions/, tui-locks/ and tui-socks/ all live in the same tree '
        + '(a split home leaves an invisible Host holding a real session lock)',
      )
    }
  }
}

/**
 * Decode every OSC 52 clipboard write the terminal received. `/copy` and the
 * drag-select both end here, so this is the only place that proves the text
 * actually reached the wire rather than just the in-app state.
 */
function clipboardWrites(text) {
  const out = []
  const pattern = /\x1b\]52;[^;]*;([A-Za-z0-9+/=]*)\x1b\\/gu
  for (const match of text.matchAll(pattern)) {
    const payload = match[1] ?? ''
    if (payload === '') continue
    try {
      out.push(Buffer.from(payload, 'base64').toString('utf8'))
    } catch {
      // A malformed payload is the assertion's problem, not the parser's.
    }
  }
  return out
}

async function runProbe({ sessionId, keep, home, lineMode }) {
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
  // The TUI needs a profile tree, which lives in the user's DSH_HOME. The probe
  // reuses it (`PROBE_HOME`/`DSH_HOME` override) and creates its own session in
  // it, so it never touches an existing one unless `--session` names it.
  assertHomeIsCoherent(home)
  // A fresh session is addressed by an id this probe minted itself. The launcher
  // treats `--resume=<missing id>` as "create that id", so cleanup never has to
  // guess: the only session it may touch is the one it named. (The 2026-09-11
  // incident came from the other approach — scraping the first session id out of
  // the PTY output and deleting it, which deleted the *resumed* session.)
  const createdSessionId = sessionId ?? `main-session-${randomUUID()}`
  const env = {
    ...process.env,
    DSH_HOME: home,
    TERM: 'xterm-256color',
    // A deterministic terminal: no update prompts, no colour differences.
    DSH_TUI_NO_UPDATE_CHECK: '1',
    SSH_CONNECTION: '10.0.0.2 55555 10.0.0.1 22',
    SSH_TTY: '/dev/pts/9',
    ...(lineMode === true ? { DSH_TUI_LINE_MODE: '1' } : {}),
  }
  console.log(`probe home: ${home}`)
  console.log(`probe session: ${createdSessionId}${sessionId === undefined ? ' (created, removed on exit)' : ' (existing, kept)'}`)

  // A fresh probe session gets one persisted assistant row. Search needs a
  // deterministic result, and starting a model turn would need a provider key.
  if (sessionId === undefined && lineMode !== true) {
    const seeded = writeSessionWithAssistant(home, createdSessionId, {
      cwd: process.cwd(),
      text: `Synthetic probe reply. The searchable token is ${SEARCH_TOKEN} and it ends here.`,
    })
    console.log(`seeded Search fixture: ${seeded}`)
  }

  const term = pty.spawn(process.execPath, [CLI, '--profile', 'tui', `--resume=${createdSessionId}`], {
    name: 'xterm-256color',
    cols: 100,
    rows: 30,
    cwd: process.cwd(),
    env,
  })

  let output = ''
  term.onData(chunk => {
    output += chunk
  })
  const waitFor = async (predicate, timeoutMs, label) => {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      if (await predicate(output)) return true
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    throw new Error(`timed out waiting for ${label}\n--- captured ---\n${plain(output).slice(-1500)}`)
  }

  const problems = []
  const check = (condition, message) => {
    if (!condition) problems.push(message)
  }

  try {
    // 1. The TUI boots and paints its chrome.
    await waitFor(text => text.includes('DeepSeek Harness'), 60_000, 'the boot banner')
    if (FORMS_HOST && REQUIRE_AGENT_PLANE) {
      // The status row is the durable signal: the boot transcript row can be
      // overwritten by the wizard, but the chip remains while the composition
      // lacks a tool. Give the first frame time to reach the terminal.
      const footerDeadline = Date.now() + 5_000
      while (Date.now() < footerDeadline && statusRowOf(output) === '') {
        await new Promise(resolve => setTimeout(resolve, 50))
      }
      const footer = statusRowOf(output)
      check(!/代理平面行缺失|agent-plane rows missing/u.test(footer),
        `a repaired first install must not paint the missing agent-plane footer chip: ${JSON.stringify(footer)}`)
      const bootText = plain(output)
      check(!/persona、ask_user_question、present 缺失|persona, ask_user_question or present is missing/u.test(bootText),
        `a repaired first install must not paint the missing agent-plane warning: ${JSON.stringify(bootText.slice(0, 1200))}`)
    }

    /**
     * A `/diag` wait that recognises a first-run home instead of failing on it.
     *
     * Nothing is configured there, so the wizard owns the keyboard and `/diag`
     * never answers. That is the wizard's contract, not a broken command, and it
     * has its own probe — see `probe-onboarding.mjs` for the whole argument.
     */
    const waitForDiag = async (mark, what) => {
      try {
        await waitFor(text => /判定链|verdict chain/u.test(text.slice(mark)), 30_000, what)
        return true
      } catch (error) {
        if (!isFirstRun(plain(output))) throw error
        printFirstRunSkip('the workspace contract')
        return false
      }
    }

    if (lineMode === true) {
      // Line mode never paints, so its assertions are about the shape of the
      // stream: text appended, nothing that moves a cursor, and events the
      // framed painter would have coalesced still present.
      const beforeDiag = output.length
      term.write('/diag\r')
      if (!await waitForDiag(beforeDiag, 'the /diag lines in line mode')) return 0
      check(!output.includes('\x1b[?1049h'), 'line mode must not use the alternate screen')
      // The two shape checks below read the *stream*. ConPTY does not hand the
      // painter's stream over unchanged — it re-emits frames as batches and writes
      // carriage returns and addressing of its own (measured: 3 `ESC[<row>;1H`
      // over ConPTY against 95 over a pipe for the same boot) — so what they see
      // there is ConPTY's rendering, not line mode's. Skipped loudly instead of
      // asserted wrongly; the in-process line-mode suite is where this contract
      // is pinned.
      if (!PTY_IS_CONPTY) {
        check(!/\x1b\[\d+;\d+H/u.test(output), 'line mode must not address rows absolutely')
        // `\r\n` is an ordinary newline; a *bare* carriage return is what overwrites the line just written.
        check(!/\r(?!\n)/u.test(output), 'line mode must not use a bare carriage return')
      }
      check(plain(output).includes('DeepSeek Harness'), 'the boot banner still reaches the terminal')
      term.write('\x15')
      term.write('/exit\r')
      const code = await new Promise(resolve => {
        const timer = setTimeout(() => resolve(undefined), 15_000)
        term.onExit(({ exitCode }) => {
          clearTimeout(timer)
          resolve(exitCode)
        })
      })
      check(code === 0, `line mode must exit on /exit (got ${code ?? 'no exit within 15s'})`)
      if (problems.length > 0) {
        console.error('FAIL')
        for (const problem of problems) console.error(`  - ${problem}`)
        return 1
      }
      if (PTY_IS_CONPTY) {
        console.log('SKIP: ConPTY rewrites the byte stream (batches, its own carriage returns and')
        console.log('      addressing), so line mode\'s stream-shape checks cannot be read here')
        return 0
      }
      console.log('OK: line mode appended the session as plain lines, with no cursor control')
      return 0
    }

    await waitFor(text => /空闲|idle/u.test(text), 60_000, 'the idle status line')
   //    historical bug repainted a finished picker on every SIGWINCH.
    const beforeResize = output.length
    term.resize(72, 24)
    await new Promise(resolve => setTimeout(resolve, 1200))
    const afterResize = output.slice(beforeResize)
    check(afterResize.length > 0, 'the resize produced a repaint')
    check(
      !/选择要恢复的历史会话/u.test(plain(afterResize)),
      'the resize must not repaint the finished session picker',
    )

    // 2b. The frame must follow the terminal's *current* geometry, both ways.
    //
    // A Host composing rows for a width the terminal no longer has is not a
    // cosmetic problem: the columns it still believes in keep whatever was there
    // before, so half the screen stays stale while the other half is repainted —
    // the "window grew and the layout looks half-scaled" report. The relay used
    // to re-send the size it captured at attach, which meant the Host never heard
    // about a resize at all; these reads are what catches that class.
    const sweep = []
    for (const [columns, rows] of [[60, 20], [120, 30], [60, 20], [120, 30]]) {
      const mark = output.length
      term.resize(columns, rows)
      await new Promise(resolve => setTimeout(resolve, 1_000))
      const bytes = output.length - mark
      sweep.push({ columns, bytes, row: statusRowOf(output) })
      check(bytes > 0, `the resize to ${columns}x${rows} produced no repaint`)
      check(sweep.at(-1).row !== '', `no status row after resizing to ${columns}x${rows}`)
    }
    // A wider terminal paints a bigger frame; identical byte counts at 60 and 120
    // columns would mean the Host is still composing for one fixed width.
    check(
      sweep[1].bytes > sweep[0].bytes,
      `the frame must scale with the terminal: ${sweep[0].bytes} bytes at 60 columns,`
      + ` ${sweep[1].bytes} at 120`,
    )
    check(
      sweep[0].row === sweep[2].row && sweep[1].row === sweep[3].row,
      'returning to a size must reproduce the same status row'
      + ` (60: ${JSON.stringify(sweep[0].row)} vs ${JSON.stringify(sweep[2].row)},`
      + ` 120: ${JSON.stringify(sweep[1].row)} vs ${JSON.stringify(sweep[3].row)})`,
    )
    console.log(`resize sweep: ${sweep.map(entry => `${entry.columns}→${entry.bytes}B`).join(' ')}`)

    // 3. /diag answers with the local facts, including the verdict chain.
    //    Since B2.1 a report is a **Screen**: it replaces the workspace, owns the
    //    keyboard and writes nothing to the transcript (AD-7). Typing while one is
    //    up reaches the Screen, not the composer — so every report step below ends
    //    with Esc, which is also what puts the workspace back.
    //    Back to the boot size first: at 24 rows the report's head (the version
    //    line) scrolls out of the painted viewport and never reaches the wire.
    term.resize(100, 30)
    await new Promise(resolve => setTimeout(resolve, 400))
    const beforeDiag = output.length
    term.write('/diag\r')
    if (!await waitForDiag(beforeDiag, 'the /diag verdict chain')) return 0
    const diag = plain(output.slice(beforeDiag))
    // /diag is localized: each fact may arrive in either catalog.
    for (const variants of [['版本', 'versions'], ['显示通道', 'display channel'], ['Host']]) {
      check(variants.some(needle => diag.includes(needle)), `/diag output must mention ${variants.join(' / ')}`)
    }
    check(/Esc 返回|Esc to return/u.test(diag), 'the Screen must say how to leave it')
    check(/空闲|运行中|idle|running/u.test(diag), 'and keep the runtime strip: is the agent still working')
    // Dismissed with Esc: the workspace comes back, and no report row was written.
    term.write('\x1b')
    await new Promise(resolve => setTimeout(resolve, 600))
    check(
      // Asked as "which came last", not "is there a position line in the last N
      // characters": a frame is denser now (the caret returns after every row), so a fixed
      // window can still hold the *previous* Screen's line while the Screen itself is
      // gone, and a reconstructed screen can hold a row the next frame did not repaint.
      // The composer is what the workspace puts back, and it must be the newer of the two.
      (() => {
        const tail = plain(output.slice(beforeDiag))
        const lastPosition = tail.lastIndexOf('全文 ')
        if (lastPosition === -1) return true
        const lastComposer = Math.max(tail.lastIndexOf('╭'), tail.lastIndexOf('❯'))
        return lastComposer > lastPosition
      })(),
      `Esc must leave the report Screen: ${JSON.stringify(plain(output.slice(-200)))}`,
    )

    // 4. /doctor judges the deployment composition, read-only: a report with a
    //    status mark per check and the patch path it read.
    const beforeDoctor = output.length
    term.write('/doctor\r')
    await waitFor(text => {
      const slice = text.slice(beforeDoctor)
      return slice.includes('部署体检') || slice.includes('deployment checkup')
    }, 30_000, 'the /doctor report')
    const doctor = plain(output.slice(beforeDoctor))
    for (const variants of [['结论', 'verdicts'], ['profile 补丁', 'profile patch']]) {
      check(variants.some(needle => doctor.includes(needle)), `/doctor output must mention ${variants.join(' / ')}`)
    }
    check(/[●⚠✖]/u.test(doctor), '/doctor must print a status mark for its checks')
    check(/cordis\.patch\.yml/u.test(doctor), '/doctor must name the profile patch it read')
    if (FORMS_HOST && REQUIRE_AGENT_PLANE) {
      check(/代理平面已就绪|agent plane is ready/u.test(doctor),
        `/doctor must report the composed agent plane after the restart: ${JSON.stringify(doctor.slice(0, 800))}`)
      check(!/代理平面.*(缺失|未就绪)|agent plane.*(missing|not ready)/iu.test(doctor),
        '/doctor must not still report an agent-plane gap')
      console.log(`agent-plane: ${/代理平面已就绪|agent plane is ready/u.test(doctor) ? 'ready' : 'not ready'}`)
    }

    // 4b. The copy key reaches the clipboard *from inside the Screen*: it carries
    //     what the Screen shows, which is the report. (Before B2.1 this step typed
    //     `/copy error` at the prompt and read the row the report left behind; the
    //     report no longer leaves one, so the key is now the only way to it — and
    //     the key exists precisely because a Screen covers the input line.)
    const beforeCopy = output.length
    term.write('\x1b[99;6u')
    // The clipboard write is immediate; the Screen's confirmation rides the next
    // painted frame, which the link tier may hold for up to one interval.
    await new Promise(resolve => setTimeout(resolve, 800))
    await waitFor(text => /52;[^;]*;[A-Za-z0-9+/=]+\x1b/u.test(text.slice(beforeCopy)), 20_000, 'the OSC 52 write')
    const copied = clipboardWrites(output.slice(beforeCopy))
    check(copied.length >= 1, 'the copy key inside a Screen must send an OSC 52 write')
    check(
      copied.some(text => /profile 补丁|profile patch|部署体检|deployment checkup/u.test(text)),
      `it must send the report the Screen shows, got: ${JSON.stringify(copied.map(t => t.slice(0, 60)))}`,
    )
    // The Screen says the copy happened: the notice row it would otherwise push is
    // behind the Screen, so silence would read as a failure.
    check(
      /已复制|copied/u.test(plain(output.slice(beforeCopy))),
      'the Screen must confirm the copy on its own row',
    )
    term.write('\x1b')
    await new Promise(resolve => setTimeout(resolve, 500))

    // 4c. The mouse modes a drag needs are on the real terminal: `?1000h` alone
    //     reports presses, so a drag would be invisible without `?1002h`.
    check(output.includes('\x1b[?1000h'), 'the probe terminal must be asked for mouse presses')
    check(output.includes('\x1b[?1002h'), 'and for held-button motion, without which a drag never arrives')

    // 5. /preset lists the roster read-only. The bare command opens the
    //    wizard (an interactive picker), so the probe drives the explicit
    //    subcommand: it never writes, which makes it safe on a real profile,
    //    and it proves the authoring surface sees the same presets /mode does.
    //
    //    0.1.7 has no roster for a terminal profile at all (presets became
    //    per-session declarations a surface composes), so there the assertion
    //    is the opposite one: /preset must say so, and must not send the user
    //    after rows that host cannot resolve.
    const beforePreset = output.length
    term.write('/preset list\r')
    if (FORMS_HOST) {
      await waitFor(text => {
        const slice = plain(text.slice(beforePreset))
        return slice.includes('进程级组合代理') || slice.includes('process-wide')
      }, 30_000, 'the /preset missing-service notice')
      const preset = plain(output.slice(beforePreset))
      check(/进程级组合代理|process-wide/u.test(preset), '/preset must explain why this host has no roster')
      check(!/dsh-agent-presets|code-runtime-worker-thread/u.test(preset),
        '/preset must not point at rows 0.1.7 cannot resolve')
    } else {
      await waitFor(text => {
        const slice = text.slice(beforePreset)
        return slice.includes('Agent presets') || slice.includes('preset authoring')
      }, 30_000, 'the /preset list')
      const preset = plain(output.slice(beforePreset))
      check(/Agent presets/u.test(preset), '/preset must print the roster')
      check(/standard/u.test(preset), '/preset must name the shipped presets')
      check(/preset show|\/preset/u.test(preset), '/preset output must show its surface')
    }

    // 5b. /preset show reads one composition through the host's inventory.
    //      There is no composition to read without a roster, which is 5's
    //      branch on a 0.1.7 host.
    if (!FORMS_HOST) {
      const beforeShow = output.length
      term.write('/preset show standard\r')
      // The report is long enough that its title scrolls out of the painted
      // viewport, so the rows themselves are the arrival signal.
      await waitFor(text => /@deepseek-ai\//u.test(text.slice(beforeShow)), 30_000, 'the /preset show rows')
      const shown = plain(output.slice(beforeShow))
      check(/@deepseek-ai\//u.test(shown), '/preset show must list the composition rows')
    }

    // 6. Typing still reaches the input line after all of that.
    const beforeTyping = output.length
    term.write('hello probe')
    await waitFor(text => plain(text.slice(beforeTyping)).includes('hello probe'), 15_000, 'typed text on the prompt')

    // 6b. The live tail: a streamed reply must arrive as many small frames, not as a
    //     series of full clears.
    //
    // Until B2.2 the streaming text was appended to the transcript's own source
    // lines, so every tick moved the window one line and took the `sizeChanged`
    // path — one `\x1b[H\x1b[J` and a whole frame per tick, for as long as the model
    // was writing. This step submits a prompt and measures what the link actually
    // received while the answer was being produced.
    {
      const beforeReply = output.length
      term.write('\r')
      await waitFor(
        text => /回复中|思考中|处理中|运行中|空闲|idle|replying|thinking/u.test(plain(text.slice(beforeReply))),
        15_000,
        'the live activity row while the answer streams',
      )
      // Let the answer stream and settle: the step then measures a window that
      // certainly contains several ticks.
      await new Promise(resolve => setTimeout(resolve, 6_000))
      const streamed = output.slice(beforeReply)
      const clears = [...streamed.matchAll(/\x1b\[H\x1b\[J|\x1b\[2J/gu)].length
      const addressed = [...streamed.matchAll(/\x1b\[\d+;1H/gu)].length
      console.log(`live stream: ${addressed} row writes, ${clears} full clears, ${Buffer.byteLength(streamed)}B`)
      // A full clear is allowed for the *settle* (the durable append follows the
      // tail), and for a size change — never once per tick. That half reads the
      // clear sequences, which every terminal in front delivers.
      check(
        clears <= 4,
        `streaming must not clear per tick (${clears} clears for ${addressed} row writes)`,
      )
      if (PTY_IS_CONPTY) {
        // The frame-*granularity* half has no signal through ConPTY: it re-emits
        // each frame as one newline-separated batch and strips the painter's row
        // addressing (measured: 3 `ESC[<row>;1H` for a whole boot over ConPTY
        // against 95 over a pipe), so "many small frames" cannot be counted here.
        // The Linux legs assert it for real; the clear count above still runs.
        console.log('live stream: frame granularity is not readable through ConPTY (batched frames)')
      } else {
        check(addressed > 0, 'the streaming answer must reach the wire')
      }
      check(
        addressed >= clears * 4,
        `most of the stream must be incremental (${clears} clears vs ${addressed} row writes)`,
      )
    }

    // 6c. A task interaction is a layer over the transcript, not a piece of it.
    //
    // The observable difference on the wire is the *shape* of a repaint while the
    // interaction is up. Before B1.1 the dialog lived in the transcript's own
    // budget, so every change to it re-windowed the viewport and the frame carried
    // a full clear and every row. Now the layer owns the rows above the composer and
    // nothing else: moving the selection paints those rows, from the layer's top
    // down. (Asking the *first* time also appends the question's card, and that
    // append is an ordinary transcript event — the transcript follow it triggers is
    // not the layer's doing, so the assertions here start after the dialog is up.)
    // `/dialog-test` asks through the real question service, so this needs no model.
    {
      const beforeAsk = output.length
      term.write('\x15/dialog-test\r')
      await waitFor(text => text.slice(beforeAsk).includes('Option A'), 30_000, 'the test question dialog')
      check(
        plain(output.slice(beforeAsk)).includes('Enter'),
        'the dialog must reach the terminal with its key hint',
      )

      // The scope judgement below asks whether anything above the layer moved, and a
      // turn that is still running moves the transcript by itself. So the window opens
      // from a settled turn: the strip must not be reporting work. Bounded and
      // reported — a probe that cannot settle says so instead of pretending the screen
      // was still. (The waiting layer's own card keeps ticking; that is one row, and the
      // judgement's tick budget covers it.) The window itself starts *after* this wait,
      // so whatever a busy turn painted before it settled is not attributed to the key.
      const settled = await (async () => {
        const deadline = Date.now() + 20_000
        for (;;) {
          if (!/运行中|回复中|思考中|已等待|running|replying|thinking/u.test(statusRowOf(output))) return true
          if (Date.now() >= deadline) return false
          await new Promise(resolve => setTimeout(resolve, 100))
        }
      })()
      console.log(`dialog window: turn ${settled ? 'settled' : 'still busy after 20s'}`)
      // An unmet precondition is reported as one: with a turn still running, the
      // frames below cannot be attributed to the key, and a probe that measured anyway
      // would be measuring the model's latency.
      check(settled, 'the dialog window needs a settled turn: the status strip was still reporting work after 20s')
      // Attribution needs a quiet stream, not just a settled turn. The dialog's
      // appearance appends the question's own card, and that append re-windows the
      // transcript: on a loaded runner (run 48814867135, packed smoke on the Linux
      // rc.5 leg) that frame was still in flight when the arrow key was written, so
      // the key's window carried 30 addressed rows and a transcript re-window the
      // layer never caused. Bounded and reported like the settle wait above — a
      // stream that never goes quiet is a precondition failure, not a verdict on the
      // painter. The waiting card's one-second clock leaves gaps this can observe.
      const quiet = await (async () => {
        const deadline = Date.now() + 10_000
        let seen = output.length
        let quietSince = Date.now()
        for (;;) {
          if (output.length !== seen) {
            seen = output.length
            quietSince = Date.now()
          }
          if (Date.now() - quietSince >= 250) return true
          if (Date.now() >= deadline) return false
          await new Promise(resolve => setTimeout(resolve, 25))
        }
      })()
      console.log(`dialog window: paint stream ${quiet ? 'quiet' : 'still arriving after 10s'}`)
      check(quiet, 'the dialog window needs a quiet paint stream: frames were still arriving after 10s')
      const beforeMove = output.length
      term.write('\x1b[B')
      // Long enough for the move's frame to land on a busy runner, still short enough
      // that the window holds one repaint plus at most one tick of the waiting clock
      // (the judgement's tick budget covers that).
      await new Promise(resolve => setTimeout(resolve, 800))
      const moving = output.slice(beforeMove)
      const movedRows = [...moving.matchAll(/\x1b\[(\d+);1H/gu)].map(match => Number(match[1]))
      check(movedRows.length > 0, 'moving the selection must repaint the layer')
      check(
        movedRows.length <= 12,
        `moving the selection must repaint only the layer (${movedRows.length} rows addressed)`,
      )
      check(
        !/\x1b\[[HJ]|\x1b\[2J/u.test(moving),
        `moving the selection must not clear the screen: ${JSON.stringify(plain(moving).slice(0, 120))}`,
      )

      // The scope half: *which* frame painted *which* row, judged from the
      // painter's own markers rather than from pty chunks (P-1).
      //
      // The old rule here was "every row addressed in the window is at least row
      // 5". It was wrong twice over. It was too weak — a repaint of the transcript
      // (rows 5..30) satisfied it, which is exactly the regression the step exists
      // to catch — and it was too strict at the same time, because the painter
      // deliberately redraws the whole input box when the chrome changes
      // (`src/paint.ts`: a frame with `chromeChanged` repaints every chrome row at
      // or below `chromeStart`, changed or not) and an independent background
      // update to the identity row can coalesce into the same 500 ms window. That
      // second half is what turned `test (0.1.7-rc.1)` red on `c654153`.
      //
      // The judgement now reads the frames the painter delimits (`ESC[?7l … ESC[?7h`,
      // `ESC[?2026h/l` around a multi-row batch, `ESC[<row>;1H ESC[0m ESC[2K` per
      // row) and asks six questions, one per check, so a failure names the property
      // instead of a row list: did the highlight move, did the layer repaint, did
      // any frame repaint a row it did not change outside the chrome block, did
      // anything above the layer change, was there a clear, and was the composer
      // box on screen to locate that block at all.
      if (PTY_IS_CONPTY) {
        // ConPTY rewrites the painter's row addressing into newline-separated
        // batches, so the frame markers do not survive it (the same boundary step 6b
        // records). What is asserted here is the half that still arrives — the moved
        // highlight and the absence of a clear — and the scope half is pinned on the
        // composed frames by `tests/dialog-paint-scope.test.mjs`, which runs on
        // Windows too.
        // The marker is the evidence, not the label: `Option B` is on screen before
        // the move too, so asserting the label alone would pass on a frame that
        // painted nothing.
        check(
          /● Option B/u.test(plain(moving)),
          'the moved highlight must reach the terminal',
        )
        console.log('dialog scope: frame attribution is not readable through ConPTY (batched frames); tests/dialog-paint-scope.test.mjs pins it on the composed frames')
      } else {
        const judgement = judgeInteractionWindow(output, {
          since: beforeMove,
          until: output.length,
          height: 30,
          labels: ['Option A', 'Option B'],
        })
        for (const [name, entry] of Object.entries(judgement.checks)) {
          check(entry.ok, `moving the selection — ${name}: ${entry.detail}`)
        }
        console.log(`dialog scope: frames=${judgement.summary.frames} layer=${judgement.summary.layerFrames} painted=${judgement.summary.paintedRows.join(',')} changed=${judgement.summary.changedRows.join(',')} chrome=${judgement.bands.chromeTop}`)
      }

      // Answering closes the layer: the status row leaves the waiting state, and
      // the card the Session keeps says what was answered.
      const beforeAnswer = output.length
      term.write('\r')
      await waitFor(
        text => /已回答|answered/gu.test(plain(text.slice(beforeAnswer))),
        30_000,
        'the answered question card',
      )
      check(
        !/等待回答|waiting/u.test(statusRowOf(output)),
        `the status row must stop saying the task is waiting: ${JSON.stringify(statusRowOf(output))}`,
      )
      await new Promise(resolve => setTimeout(resolve, 300))
      check(
        /dialog answer/u.test(plain(output.slice(beforeAnswer))),
        'the answer must come back through the question service',
      )
    }

    // 6d. A control-plane picker is the same kind of layer (B1.2).
    //
    // `/view` is a menu the plugin opens for itself: nobody is blocked on it and
    // answering it changes the environment, not the task. On the wire it must look
    // like the interaction above — a localised repaint from its own top, no clear,
    // and the composer's boundary still drawn under it.
    {
      const beforeMenu = output.length
      term.write('\x15/view\r')
      await waitFor(text => text.slice(beforeMenu).includes('工作区视图'), 30_000, 'the /view menu')
      check(
        plain(output.slice(beforeMenu)).includes('Enter'),
        'the menu must reach the terminal with its key hint',
      )
      // On the *screen*, not in this frame's bytes: the boundary is unchanged by the
      // menu opening (a layer replaces rows above it), and a row whose content did
      // not change is not rewritten (B2.4 stopped force-repainting the composer
      // rows at all, because the caret and an IME's pre-edit live there). What must
      // hold is that the reader still sees it.
      check(
        [...screenRows(output).values()].some(line => line.includes('╭')),
        'the composer boundary must be on screen with the menu up',
      )

      // Recorded debt (P-1): the menu step still judges by row number — "every row is
      // at least row 3" — which has the same double flaw the dialog step had (it accepts
      // a repaint that starts below the threshold, and rejects the chrome block the
      // painter is entitled to redraw). It has not flaked in the field, and closing it
      // needs its own labels and fixture, so W-3a leaves it exactly as it is.
      const beforeMove = output.length
      term.write('\x1b[B')
      await new Promise(resolve => setTimeout(resolve, 500))
      const moving = output.slice(beforeMove)
      const movedRows = [...moving.matchAll(/\x1b\[(\d+);1H/gu)].map(match => Number(match[1]))
      check(movedRows.length > 0, 'moving the menu highlight must repaint the layer')
      check(
        movedRows.length <= 12,
        `moving the menu highlight must repaint only the layer (${movedRows.length} rows addressed)`,
      )
      check(
        movedRows.every(row => row >= 3),
        `the menu repaint must start at the layer, not at the top of the frame (rows ${movedRows.join(',')})`,
      )
      check(
        !/\x1b\[[HJ]|\x1b\[2J/u.test(moving),
        `moving the menu highlight must not clear the screen: ${JSON.stringify(plain(moving).slice(0, 120))}`,
      )

      // Escape closes it and the transcript rows come back where they were: the
      // menu never owned them, so closing is a repaint, not a re-window. The one
      // thing allowed to clear the screen is a durable transcript row — cancelling
      // a command writes "模式选择已取消。", and that append is ordinary tail-follow
      // (the same rule B1.1 left alone), not the layer coming down.
      const beforeClose = output.length
      term.write('\x1b')
      await new Promise(resolve => setTimeout(resolve, 600))
      const closing = output.slice(beforeClose)
      const cleared = /\x1b\[[HJ]|\x1b\[2J/u.test(closing)
      const appended = /模式选择已取消/u.test(plain(closing))
      check(
        !cleared || appended,
        `closing the menu must not clear the screen unless a durable row was appended: ${JSON.stringify(plain(closing).slice(0, 160))}`,
      )
      console.log(`menu close: ${cleared ? 'cleared (the cancel notice was appended)' : 'partial repaint'}`)
      check(
        appended,
        'cancelling the menu must report itself, so the clear above has a reason',
      )
      check(
        !/等待回答|waiting/u.test(statusRowOf(output)),
        `a menu must not make the task read as waiting: ${JSON.stringify(statusRowOf(output))}`,
      )
      check(
        !/工作区视图/u.test(plain(closing.slice(-4000))),
        'the menu must be gone from the last frame it painted',
      )
    }

    // 6e. A report Screen owns the screen, and its navigation is incremental.
    //
    // This is the B2.1 claim on the wire: opening a Screen may establish the whole
    // frame (the terminal holds an unrelated picture), but *navigating* one must
    // repaint the rows that changed and never clear the screen — the previous
    // inspect overlay passed `sizeChanged: true` on every frame, so every arrow key
    // cost a full clear and a full frame on a weak link.
    {
      // `/help` on purpose: its body is longer than a 30-row terminal's viewport,
      // so PgDn actually moves. (`/status` fits whole, and a page that cannot move
      // correctly paints nothing — which is what this step first measured.)
      const beforeScreen = output.length
      term.write('/help\r')
      await waitFor(text => /全文 \d+–\s?\d+\/\d+|full \d+–\s?\d+\/\d+/u.test(plain(text.slice(beforeScreen))), 30_000, 'the /status Screen')
      const opened = output.slice(beforeScreen)
      check(
        /空闲|运行中|idle|running/u.test(plain(opened)),
        'the Screen must carry the compact runtime strip',
      )
      check(
        /Esc 返回|Esc to return/u.test(plain(opened)),
        'and say how to leave it',
      )

      // One page down: the body moves, the chrome does not.
      const beforeScroll = output.length
      term.write('\x1b[6~')
      await new Promise(resolve => setTimeout(resolve, 700))
      const scrolled = output.slice(beforeScroll)
      const scrolledRows = [...scrolled.matchAll(/\x1b\[(\d+);1H/gu)].map(match => Number(match[1]))
      check(scrolledRows.length > 0, 'PgDn must repaint the Screen body')
      check(
        scrolledRows.length <= 28,
        `PgDn must repaint the body, not the frame (${scrolledRows.length} rows addressed)`,
      )
      check(
        scrolledRows.every(row => row >= 3),
        `the repaint must start at the body, never at the title (rows ${scrolledRows.join(',')})`,
      )
      check(
        !/\x1b\[[HJ]|\x1b\[2J/u.test(scrolled),
        `scrolling a Screen must not clear it: ${JSON.stringify(plain(scrolled).slice(0, 120))}`,
      )
      console.log(`screen scroll: ${scrolledRows.length} rows, ${Buffer.byteLength(scrolled)}B, no clear`)

      // A resize while a Screen is up: the Screen re-lays out at the new geometry.
      const beforeResize = output.length
      term.resize(72, 24)
      await new Promise(resolve => setTimeout(resolve, 700))
      const resized = plain(output.slice(beforeResize))
      check(
        /全文 \d+–\s?\d+\/\d+|full \d+–\s?\d+\/\d+/u.test(resized),
        `the Screen must survive a resize: ${JSON.stringify(resized.slice(-200))}`,
      )
      // Back to the size the rest of the probe expects.
      term.resize(100, 30)
      await new Promise(resolve => setTimeout(resolve, 700))

      // Esc hands the workspace back: the composer row and the two footer rows are
      // the workspace's own, and the Screen's readout is gone.
      const beforeExit = output.length
      term.write('\x1b')
      await new Promise(resolve => setTimeout(resolve, 800))
      const back = plain(output.slice(beforeExit))
      check(
        !/全文 \d+–\s?\d+\/\d+/u.test(back),
        `Esc must close the Screen: ${JSON.stringify(back.slice(-160))}`,
      )
      check(
        /❯|>/u.test(back),
        `the composer must come back with the workspace: ${JSON.stringify(back.slice(-160))}`,
      )
    }

    // 6f. The Search Screen has its own field and Preview. A fresh probe session
    //    has a synthetic assistant row, so every state below reads a real grid.
    //    A caller-supplied session cannot promise that row; keep the original
    //    field/owner smoke check rather than mutating their session.
    if (sessionId !== undefined) {
      const beforeFind = output.length
      term.write('/find\r')
      await waitFor(text => /(?:搜索|search)/u.test(plain(text.slice(beforeFind))), 20_000, 'the Search Screen')
      const opened = plain(output.slice(beforeFind))
      check(/›\s*$/u.test(opened) || /›\s/u.test(opened), 'Search owns a field')
      const beforeType = output.length
      term.write('abc')
      await waitFor(text => /(?:›|>)\s*abc/u.test(plain(text.slice(beforeType))), 20_000, 'the Search field text')
      check(true, 'typing reaches the Search field')
      const beforeListEscape = output.length
      term.write('\x1b')
      await waitFor(
        text => /(?:↑\/↓ 选择|↑\/↓ select)/u.test(plain(text.slice(beforeListEscape))),
        20_000,
        'the Search list after the first Esc',
      )
      const beforeClose = output.length
      term.write('\x1b')
      await waitFor(text => /❯|>/u.test(plain(text.slice(beforeClose))), 20_000, 'the Workspace composer')
      check(/❯|>/u.test(plain(output.slice(beforeClose))), 'Esc returns to the workspace composer')
      console.log('search: existing session field/owner smoke passed')
    } else {
      const beforeFind = output.length
      term.write(`/find ${SEARCH_TOKEN}\r`)
      await waitFor(
        text => {
          const seen = plain(text.slice(beforeFind))
          return /(?:搜索|Search)/u.test(seen) && /(?:1 条结果|1 results?)/u.test(seen)
        },
        20_000,
        'the Search result list',
      )
      const listLines = await terminalGridLines(output)
      check(listLines.some(line => /^(?:搜索|Search)$/u.test(line.trim())), 'Search opens as its own Screen')
      check(
        listLines.some(line => line.trimStart().startsWith(`› ${SEARCH_TOKEN}`)),
        `the Search field must show the query: ${JSON.stringify(listLines)}`,
      )
      check(
        listLines.some(line => /\b1\.\s*\[/u.test(line) && line.includes(SEARCH_TOKEN)),
        `the Search list must show the deterministic result: ${JSON.stringify(listLines)}`,
      )
      // terminalGridLines trims right padding, so an empty composer is a bare prompt.
      const composerPrompt = /^\s*[❯>](?:\s|$)/u
      check(
        !listLines.some(line => composerPrompt.test(line)),
        'the Workspace composer must not be visible behind Search',
      )

      const beforePreview = output.length
      term.write('\r')
      await waitFor(
        text => /(?:返回列表|back to list)/u.test(plain(text.slice(beforePreview))),
        20_000,
        'the Search Preview',
      )
      const previewLines = await terminalGridLines(output)
      check(
        previewLines.some(line => line.includes(SEARCH_TOKEN)),
        `Preview must show the selected reply: ${JSON.stringify(previewLines)}`,
      )
      check(
        previewLines.some(line => /返回列表|back to list/u.test(line)),
        'Preview must announce how to return to the list',
      )
      check(
        !previewLines.some(line => /\b1\.\s*\[/u.test(line)),
        'Preview must not still be painting the result list',
      )

      const beforeListEscape = output.length
      term.write('\x1b')
      await waitFor(
        text => /(?:↑\/↓ 选择|↑\/↓ select)/u.test(plain(text.slice(beforeListEscape))),
        20_000,
        'the Search list after the first Esc',
      )
      const backList = await terminalGridLines(output)
      check(
        backList.some(line => /\b1\.\s*\[/u.test(line) && line.includes(SEARCH_TOKEN)),
        'the first Esc must restore the result list',
      )
      check(
        backList.some(line => /↑\/↓ 选择|↑\/↓ select/u.test(line)),
        'the restored list must carry its selection hint',
      )

      const beforeWorkspaceEscape = output.length
      term.write('\x1b')
      let workspaceLines
      await waitFor(
        async text => {
          if (text.length === beforeWorkspaceEscape) return false
          workspaceLines = await terminalGridLines(text)
          return workspaceLines.some(line => composerPrompt.test(line))
        },
        20_000,
        'the Workspace composer after the second Esc',
      )
      const composerLine = workspaceLines.find(line => composerPrompt.test(line))
      check(composerLine !== undefined, 'the second Esc must restore the Workspace composer')
      check(
        composerLine !== undefined && !composerLine.includes(SEARCH_TOKEN),
        'the Search query must not leak into the composer',
      )
      check(
        !workspaceLines.some(line => /^(?:搜索|Search)$/u.test(line.trim())),
        'the Search Screen must be gone before the composer is used',
      )

      const beforeOwnerType = output.length
      term.write('OWNER-OK')
      await waitFor(
        text => plain(text.slice(beforeOwnerType)).includes('OWNER-OK'),
        10_000,
        'typing in the restored composer',
      )
      const ownerLines = await terminalGridLines(output)
      const ownerLine = ownerLines.find(line => line.includes('OWNER-OK'))
      check(
        ownerLine !== undefined && /^\s*[❯>]\s+OWNER-OK\s*$/u.test(ownerLine),
        `the restored composer must accept typing alone: ${JSON.stringify(ownerLine)}`,
      )
      check(
        ownerLine !== undefined && !ownerLine.includes(SEARCH_TOKEN),
        'Search input must not be present in the restored composer',
      )
      console.log('search: list → Preview → list → Workspace; composer OWNER-OK accepted')
      term.write('\x15')
    }

    // 7. `/exit` hands the terminal back. The launcher's graceful shutdown only
    //    sets process.exitCode, and a lingering watcher handle used to keep it
    //    alive in front of a shell that never got its prompt back — the user
    //    could only recover by dropping SSH. The relay must also leave the
    //    alternate screen.
    const beforeExit = output.length
    const exitCode = await new Promise(resolve => {
      const timer = setTimeout(() => resolve(undefined), 15_000)
      term.onExit(({ exitCode: code }) => {
        clearTimeout(timer)
        resolve(code)
      })
      // Ctrl+U clears the composer; step 6 left the probe text in it, and
      // `hello probe/exit` submits a message instead of running the command.
      term.write('\x15')
      term.write('/exit\r')
    })
    // A timeout here has two very different shapes — the command never ran, or
    // it ran and the launcher stayed up — and the bare timeout alone cannot tell
    // them apart. The screen at that moment can: the composer still holding the
    // text means the key never reached the command path, a dialog or an overlay
    // means something swallowed it, and a prompt back with the process alive is
    // the lingering-handle shape this step exists to catch.
    const exitTail = exitCode === undefined
      ? `\n--- screen at the timeout ---\n${plain(output.slice(beforeExit)).split('\n').slice(-8).join('\n')}`
      : ''
    check(exitCode === 0, `the launcher exited on /exit (got ${exitCode === undefined ? 'no exit within 15s' : exitCode})${exitTail}`)
    check(output.slice(beforeExit).includes('\x1b[?1049l'), 'the relay handed the alternate screen back')
  } catch (error) {
    problems.push(String(error.message ?? error))
  } finally {
    term.kill()
    // Only clean up a session this probe created and named. `--session X`
    // resumes an existing session, so X is never removed here — deleting the
    // resumed session's directory is what destroyed a live session's log on
    // 2026-09-11. Kill the detached Host first (it ignores SIGTERM), or it
    // keeps the write handle on a deleted log.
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
  console.log('OK: boot, resize repaint, /diag, /doctor, /copy error, /preset, mouse modes, the interaction layer, the picker layer, typing, the Screen reports, and the /exit handback all behaved')
  return 0
}

function parseArgs(argv) {
  const parsed = {
    sessionId: undefined,
    keep: argv.includes('--keep'),
    lineMode: argv.includes('--line-mode'),
    home: process.env.PROBE_HOME ?? process.env.DSH_HOME ?? join(process.env.HOME ?? '/root', '.dsh'),
    help: argv.includes('--help') || argv.includes('-h'),
  }
  const read = (flag) => {
    const at = argv.indexOf(flag)
    if (at === -1) return undefined
    const value = argv[at + 1]
    if (value === undefined || value.startsWith('--')) {
      console.error(`${flag} needs a value`)
      process.exit(2)
    }
    return value
  }
  const explicitHome = read('--home')
  const session = read('--session')
  if (explicitHome !== undefined) parsed.home = explicitHome
  if (session !== undefined) parsed.sessionId = session
  return parsed
}

const args = parseArgs(process.argv.slice(2))
if (args.help) {
  console.log(USAGE)
  process.exit(0)
}
try {
  process.exit(await runProbe(args))
} catch (error) {
  console.error(`probe refused to run: ${error.message ?? error}`)
  process.exit(2)
}
