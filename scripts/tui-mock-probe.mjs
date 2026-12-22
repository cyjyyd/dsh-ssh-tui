#!/usr/bin/env node
/**
 * Real-PTY probe for a scripted model turn: a synthesized throwaway profile plus
 * a mock OpenAI-compatible server, so the transcript gets an actual assistant
 * reply without a provider key and without spending anyone's tokens.
 *
 * `tui-probe.mjs` runs the user's own profile and deliberately never starts a
 * turn. That leaves the parts of the UI that only exist once a reply is on
 * screen unverified end to end — free-form copy (drag over the reply) and the
 * `/find` highlight. This probe covers exactly those, on a real terminal:
 *
 *   1. boot a throwaway home whose `tui` profile mounts this plugin and nothing
 *      else, then start a turn against the mock model;
 *   2. wait for the scripted reply to be painted;
 *   3. `/find` the token inside it. The list's selected-row paint is not the
 *      search highlight; after Enter, assert that Preview wraps only the token
 *      in reverse video, never the whole preview row;
 *   4. leave Preview with one Esc and confirm the result list is back, then
 *      close Search with a second Esc and confirm the Workspace composer is
 *      back before touching the mouse;
 *   5. drag across the reply by feeding the terminal's own mouse reports and
 *      assert the OSC 52 clipboard write carries exactly the dragged text;
 *   6. select the reply (Alt+4) and press the copy key, so the whole reply as
 *      written reaches the clipboard — the selection marker the focused row
 *      paints is chrome and must not ride along;
 *   7. resize the window across eight geometries and assert the *status row*
 *      reflows: it repaints on every change, never exceeds the new width, takes
 *      several distinct shapes, is wider at 160 than at 72, and comes back to
 *      the same row when the size comes back. The reply from step 2 is what
 *      makes the row width-dependent (session tokens, context meter), which an
 *      empty session cannot be.
 *
 * Usage:
 *   node scripts/tui-mock-probe.mjs [--keep]
 *
 * Exit code 0 means every assertion passed; captured output is printed on
 * failure. node-pty and the mock server are devDependencies: without either,
 * the probe skips instead of failing.
 */
import { lstatSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { fork } from 'node:child_process'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import process from 'node:process'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const CLI = require.resolve('@deepseek-ai/dsh/lib/bin.js')
const ROOT = process.cwd()
// `import()` needs a URL, not a path: on Windows `D:\…` is rejected with
// ERR_UNSUPPORTED_ESM_URL_SCHEME, which is what the first Windows CI run hit.
const { sessionLockLookupPaths } = await import(
  pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), '../lib/session-lock.js')).href,
)
// How a window dies is per-platform and lives in one place (see its header for
// why Windows cannot tell "closed" and "crashed" apart).
const { closeWindow, crashWindow, windowDeathNote, IS_WINDOWS } = await import(
  pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), 'pty-window.mjs')).href,
)
const { hostBootstrapCommand } = await import(
  pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), '../lib/platform.js')).href,
)
// The painter's own width table, so the screen model this probe rebuilds from
// the byte stream measures a cell the way the terminal does (see `cellWidth`).
const { displayWidth } = await import(
  pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), '../lib/term-text.js')).href,
)
// A real terminal grid, which is what says where a cell *is* (see `locateOnScreen`).
const { screen: newGrid } = await import(
  pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), '../tests/screen.mjs')).href,
)

const USAGE = `usage: node scripts/tui-mock-probe.mjs [--busy [--crash] | --picker-enter] [--keep] [--cols N] [--rows N]

  (no args)   synthesize a profile, run a scripted turn, verify copy and find
  --busy      run the busy-drop scenario instead: close the window mid-turn the
              way this platform closes it and check the Host survives, then that
              the reconnected window says so
  --crash     with --busy: the TUI process dies abruptly instead (SIGKILL on
              POSIX; on Windows the same TerminateProcess as a window close)
  --picker-enter
              short real-PTY/ConPTY picker scenario: close a window mid-turn,
              then choose the live busy-detached session from the real launch
              picker with Enter and assert the same Host identity reattaches
  --keep      leave the throwaway home behind (its path is printed)
  --cols N    terminal width to drive (default 110; narrow widths force wraps)
  --rows N    terminal height to drive (default 32)`

const CSI = /\x1b\[[0-9;?]*[a-zA-Z]/gu
const OSC = /\x1b\][^\x07]*\x07/gu
const plain = text => text.replace(CSI, '').replace(OSC, '')
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))

/** A distinctive token inside the reply, so the assertions cannot match chrome. */
const REPLY_TOKEN = 'TOKEN-ALPHA-9'
const REPLY_TEXT = `Deployment notes. Run this first: ${REPLY_TOKEN} --dry-run. Then check the log.`

async function loadModule(name) {
  try {
    return await import(pathToFileURL(require.resolve(name, { paths: [ROOT] })).href).then(mod => mod.default ?? mod)
  } catch {
    return undefined
  }
}

/** Decode every OSC 52 clipboard write the terminal received. */
function clipboardWrites(text) {
  const out = []
  const pattern = /\x1b\]52;[^;]*;([A-Za-z0-9+/=]*)\x1b\\/gu
  for (const match of text.matchAll(pattern)) {
    const payload = match[1] ?? ''
    if (payload === '') continue
    out.push(Buffer.from(payload, 'base64').toString('utf8'))
  }
  return out
}

/** The visible text of every reverse-video span in a byte slice. */
function reverseSpans(text) {
  return [...text.matchAll(/\x1b\[7m([\s\S]*?)\x1b\[27m/gu)]
    .map(match => plain(match[1] ?? '').trim())
    .filter(span => span !== '')
}

/**
 * The visible screen as rows of glyphs, straight out of the terminal grid.
 *
 * Each entry carries its 1-based screen row, the text the reader sees, and — per
 * character — the cell it starts in, because rows are *cells*: a wide glyph is
 * two cells, and a coordinate has to name the cell its first half is in.
 */
async function gridRows(grid) {
  await grid.write('')
  const buffer = grid.term.buffer.active
  const rows = grid.term.rows
  const columns = grid.term.cols
  const out = []
  for (let y = buffer.baseY; y < buffer.baseY + rows; y += 1) {
    const line = buffer.getLine(y)
    if (line === undefined) continue
    let text = ''
    const cellOfCharacter = []
    for (let x = 0; x < columns; x += 1) {
      const cell = line.getCell(x)
      if (cell === undefined) break
      // A wide glyph's second cell is a continuation, not a character: skipping
      // it keeps `text` the glyph sequence the reader sees, and `cellOfCharacter`
      // maps every one of those characters back to the cell it starts in.
      if (cell.getWidth() === 0) continue
      const chars = cell.getChars()
      const value = chars === '' ? ' ' : chars
      for (let index = 0; index < value.length; index += 1) cellOfCharacter.push(x)
      text += value
    }
    out.push({ row: y - buffer.baseY + 1, text, cellOfCharacter })
  }
  return out
}

/**
 * Where `needle` sits on the screen, as a 1-based row and cell column.
 *
 * The coordinates come from a real terminal grid fed by the same bytes the probe
 * received, not from parsing `ESC[<row>;1H` out of the stream. Two reasons, and
 * the second one cost a Windows acceptance run:
 *
 * 1. rows are *cells*, and only the grid knows which cell a glyph occupies;
 * 2. ConPTY does not hand the painter's addressing over. It re-emits each frame
 *    as a batch of newline-separated rows (the same difference `statusRow` reads
 *    around), so the address parse saw one enormous pseudo-row: on Windows the
 *    reply was "found" at character 8065 with a press column of 8151, and the
 *    drag copied text three cells away from the pointer — a probe defect that
 *    looked exactly like a selection defect for two acceptance runs.
 *
 * The search is limited to the visible viewport: a row in the scrollback is not
 * a row the reader can point at (that is what `gridRows` returns).
 */
async function locateOnScreen(grid, needle) {
  for (const row of await gridRows(grid)) {
    const at = row.text.indexOf(needle)
    if (at === -1) continue
    return { row: row.row, column: (row.cellOfCharacter[at] ?? 0) + 1 }
  }
  return undefined
}

/**
 * The status row as the terminal received it.
 *
 * Rows are addressed absolutely and the frame never contains a newline, so the
 * screen the terminal holds, reconstructed from the stream: taking the last
 * newline-delimited line would concatenate the transcript, both footer rows and
 * the prompt into one string, and splitting the raw stream on addresses assumes a
 * chunk is one row — which stopped being true when the painter began returning the
 * caret after every row it writes (a multi-line logo row arrives as one chunk).
 */
function statusRow(buffer) {
  // Addresses *or* newlines: see the same reader in `tui-probe` (a frame may arrive as an
  // addressed row or as a newline-separated batch, depending on the terminal in front).
  return buffer
    .split(/\x1b\[\d+;\d+H|\r?\n/u)
    .map(plain)
    .map(line => line.replace(/\s+$/u, ''))
    .filter(line => /\bSSH\b|本机|本地|local/u.test(line) && (line.includes('│') || line.includes('|')))
    .at(-1) ?? ''
}

/**
 * The cells `text` spends on the real terminal, for the string-level checks.
 *
 * The mouse coordinates no longer come from here — they come from the terminal
 * grid, which is the only thing that knows where a cell is (`locateOnScreen`).
 * What is left is the status row's width: `displayWidth` is the painter's table,
 * with one exception it has to undo. Symbols an emoji font would draw too wide
 * are pinned to their text form, which inserts `VS15` and a *reserving* space
 * (`▶` becomes `▶︎ `); those two cells are budgeted once, by the base glyph, so
 * the reserving space is not a cell of its own.
 */
function cellWidth(text) {
  let width = 0
  let pinned = false
  for (const char of text) {
    const cp = char.codePointAt(0) ?? 0
    if (cp === 0xfe0e || cp === 0xfe0f) {
      pinned = true
      continue
    }
    if (pinned && char === ' ') {
      pinned = false
      continue
    }
    pinned = false
    width += displayWidth(char)
  }
  return width
}

async function synthesizeHome() {
  // `tmpdir()`, not `/tmp`: on Windows that literal is drive-relative (`C:\tmp`),
  // which need not exist, and `mkdtemp` does not create parents.
  const home = await mkdtemp(join(tmpdir(), 'dsh-tui-mock-'))
  const profile = join(home, 'profiles', 'tui')
  await mkdir(join(profile, 'node_modules'), { recursive: true })
  await writeFile(join(profile, 'package.json'), `${JSON.stringify({
    name: 'dsh-profile-tui-probe',
    private: true,
    dependencies: { 'dsh-ssh-tui': `link:${ROOT}` },
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', 'dsh-ssh-tui'] } },
  }, null, 2)}\n`)
  await writeFile(join(profile, 'cordis.yml'), '[]\n')
  // The plugin's own patch layer: what a real install writes is a superset, but
  // the probe needs no roster to render a reply.
  await writeFile(join(profile, 'cordis.patch.yml'), '[]\n')
  // A directory symlink needs SeCreateSymbolicLinkPrivilege on Windows; a
  // junction needs none and resolves identically (`ROOT` is absolute).
  await symlink(ROOT, join(profile, 'node_modules', 'dsh-ssh-tui'), IS_WINDOWS ? 'junction' : 'dir')
  return home
}

/** True when the pid still exists (signal 0 is the portable liveness probe). */
function isAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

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
    // No lock or already gone.
  }
}

async function removeSessionDir(home, sessionId) {
  let entries
  try {
    entries = await readdir(join(home, 'sessions'), { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    if (entry.isDirectory()) await rm(join(home, 'sessions', entry.name, sessionId), { recursive: true, force: true })
  }
}

/** The probe only runs against a home whose state lives in one tree. */
function assertHomeIsCoherent(home) {
  for (const name of ['sessions', 'tui-locks', 'tui-socks']) {
    try {
      if (lstatSync(join(home, name)).isSymbolicLink()) throw new Error(`${name} is a symlink`)
    } catch (error) {
      if (error instanceof Error && error.message === `${name} is a symlink`) throw error
    }
  }
}

/**
 * The console a pid is attached to, as Windows sees it — `[]` when it has none.
 *
 * A process can be attached to exactly one console, and the question can only be
 * asked from a process that is not: node-pty ships the agent that does
 * `FreeConsole`/`AttachConsole` + `GetConsoleProcessList` in a child, which is
 * the same call its own `kill()` uses to enumerate a pty's processes. `undefined`
 * means the question could not be asked at all (no node-pty, no agent).
 */
async function consoleProcessList(pid) {
  let agent
  try {
    agent = require.resolve('node-pty/lib/conpty_console_list_agent.js', { paths: [ROOT] })
  } catch {
    return undefined
  }
  return await new Promise(resolve => {
    let settled = false
    const finish = value => {
      if (settled) return
      settled = true
      resolve(value)
    }
    const child = fork(agent, [String(pid)], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] })
    const timer = setTimeout(() => {
      try { child.kill() } catch { /* already gone */ }
      finish(undefined)
    }, 10_000)
    child.once('message', message => {
      clearTimeout(timer)
      try { child.kill() } catch { /* already gone */ }
      const list = message?.consoleProcessList
      finish(Array.isArray(list) ? list.map(Number) : undefined)
    })
    child.once('error', () => { clearTimeout(timer); finish(undefined) })
    child.once('exit', () => { clearTimeout(timer); finish(undefined) })
  })
}

/** How the Host is started here — the hidden-console bootstrap, or a direct spawn. */
function usesHiddenConsoleBootstrap() {
  return hostBootstrapCommand({
    platform: process.platform,
    execPath: process.execPath,
    argv: ['probe-availability-check'],
    pidFile: join(tmpdir(), 'dsh-tui-mock-probe.pid'),
  }) !== undefined
}

/**
 * The busy drop: lose the terminal while a turn is in flight, then come back.
 *
 * This is the half `tui-drop-probe.mjs` cannot reach — it closes an *idle*
 * session, whose Host exits by policy. Two deaths, and on POSIX they promise the
 * same thing: the turn is running in a Host that was `setsid`'d, so it runs to
 * the end with nobody attached and the next window re-attaches to that same
 * process. The reconnected window then says what happened.
 *
 *   close   the terminal goes away under a running launcher (the user closed
 *           the window, the SSH link dropped).
 *   crash   the launcher process dies abruptly. On Windows both are the same
 *           call (`scripts/pty-window.mjs`) — no signals exist there — so the
 *           assertion is about the Host, never about the manner of death.
 *
 * Windows used to be unable to keep it: the Host there was spawned
 * *non-detached* on purpose (that is what keeps every tool call from flashing a
 * console window, because `detached: true` is DETACHED_PROCESS and Windows then
 * ignores the `CREATE_NO_WINDOW` that `windowsHide` sets), and libuv assigns a
 * non-detached child to its global job object, created with
 * `KILL_ON_JOB_CLOSE` — the launcher went, the job closed, the Host went with it.
 * P1-4 fixed that by starting the Host through the OS PowerShell with
 * `Start-Process -WindowStyle Hidden`, which gives it a console of its own,
 * invisible and outside this job (`hostBootstrapCommand`). So the same
 * assertions run on both platforms now, and Windows additionally proves the
 * *mechanism*: the Host is attached to a console, and it is not the launcher's.
 *
 * On a Windows box without PowerShell the bootstrap is unavailable and the
 * direct spawn is what runs — the old behaviour, deliberately kept as a
 * fallback. That is the one case where this probe asserts the fallback instead,
 * and it says so in the log.
 */
async function runBusyDrop({ pty, CLI, env, home, sessionId, firstWindow, crash, check, waitFor, delay, plain, output }) {
  firstWindow.write('describe the deployment\r')
  await waitFor(() => plain(output()).includes('BUSY-STREAM'), 60_000, 'the streamed reply to start')

  // The drop: no goodbye, no chance for the launcher to hand the terminal back.
  console.log(`window: ${windowDeathNote(crash ? 'crash' : 'close')}`)
  if (crash) crashWindow(firstWindow)
  else closeWindow(firstWindow)
  await delay(2_000)
  // The lock file alone is not proof: a Host that died leaves one behind. Ask
  // the pid whether it is still there. The 0.7.1 name and the digested name
  // both count.
  const lockPid = (await readLock(sessionId, home))?.lock?.pid ?? 0
  const survived = Number.isInteger(lockPid) && lockPid > 0 && isAlive(lockPid)
  console.log(`host after the drop: ${survived ? 'still running (lock held)' : 'gone'}`)
  const bootstrapped = !IS_WINDOWS || usesHiddenConsoleBootstrap()
  if (bootstrapped) {
    check(
      survived,
      `a busy ${crash ? 'crash' : 'window close'} must leave the Host running (pid ${lockPid} is gone)`,
    )
  } else {
    console.log(
      'note: no hidden-console bootstrap on this box (PowerShell not found), so the Host is a '
      + 'direct child and goes down with the launcher; asserting that instead of survival',
    )
    check(
      !survived,
      'without the bootstrap a closed window must not leave a Host behind holding the lock'
      + ` (pid ${lockPid} is still alive)`,
    )
  }

  if (IS_WINDOWS && bootstrapped && survived) {
    // Why the Host survived, not just that it did: it is attached to a console
    // of its own, and that console is not the launcher's. Without this the
    // survival assertion cannot tell the fix apart from a Host that simply has
    // no console at all — which would survive too, and bring back the flashing
    // console windows that the direct spawn exists to avoid. Only a human on a
    // real desktop can confirm the console is *invisible*; this proves it is
    // separate, which is the half that decides survival.
    const launcherConsole = await consoleProcessList(firstWindow.pid)
    const hostConsole = await consoleProcessList(lockPid)
    if (launcherConsole === undefined || hostConsole === undefined) {
      check(false, "the console-ownership check needs node-pty's console-list agent, which did not answer")
    } else {
      check(
        hostConsole.includes(lockPid),
        `the Host (pid ${lockPid}) must be attached to a console; got ${JSON.stringify(hostConsole)}`,
      )
      check(
        !hostConsole.includes(firstWindow.pid),
        "the Host must not share the launcher console: that is what a closed window takes down"
        + ` (launcher ${JSON.stringify(launcherConsole)}, host ${JSON.stringify(hostConsole)})`,
      )
      console.log(`consoles: launcher ${JSON.stringify(launcherConsole)}, host ${JSON.stringify(hostConsole)}`)
    }
  }

  // Windows ConPTY can take a moment to tear the old relay socket down after
  // the console closes. Wait until the Host itself has observed the drop (the
  // lock stops saying `attached`) before the picker/reconnect window starts;
  // otherwise a fast reconnect can replace a still-claimed display without the
  // Host ever recording the gap the reconnect notice reports.
  if (bootstrapped && survived) {
    const detachDeadline = Date.now() + 10_000
    let observed = false
    while (Date.now() < detachDeadline) {
      const held = (await readLock(sessionId, home))?.lock
      if (held === undefined || held.state !== 'attached') {
        observed = true
        break
      }
      await delay(100)
    }
    console.log(`host detach observed: ${observed ? 'yes' : 'no (lock still attached)'}`)
  }

  // On the keep-alive path, observe the real launch picker first: the F2
  // status badge must say the same Host is busy-detached while the turn is
  // still running, without replacing the existing recovery state/action.
  // This window only observes the picker; the reconnect below keeps the
  // existing direct `--resume=<id>` path, so the probe does not depend on
  // ConPTY delivering a synthetic Enter to a full-screen picker.
  if (bootstrapped) {
    const picker = pty.spawn(process.execPath, [CLI, '--profile', 'tui', 'resume'], {
      name: 'xterm-256color',
      cols: 110,
      rows: 32,
      cwd: home,
      env,
    })
    let pickerOutput = ''
    picker.onData(chunk => { pickerOutput += chunk })
    try {
      await waitFor(() => pickerOutput.includes('DeepSeek Harness'), 60_000, 'the picker banner')
      try {
        await waitFor(
          () => plain(pickerOutput).includes('忙 · 已断线')
            && plain(pickerOutput).includes(`可重新接入 · pid ${lockPid}`),
          30_000,
          'the picker busy badge and original recovery note',
        )
      } catch (error) {
        console.error(`--- picker window output so far ---\n${plain(pickerOutput).slice(-4000)}`)
        throw error
      }
      check(
        plain(pickerOutput).includes('忙 · 已断线'),
        'the picker must show the same live Host as busy and detached during the long turn',
      )
      check(
        plain(pickerOutput).includes(`可重新接入 · pid ${lockPid}`),
        'the F1 recovery note must stay independent of the new status badge',
      )
    } finally {
      await new Promise(resolve => {
        const timer = setTimeout(resolve, 1_500)
        picker.onExit(() => {
          clearTimeout(timer)
          resolve()
        })
        try {
          picker.kill()
        } catch {
          clearTimeout(timer)
          resolve()
        }
      })
    }
  }

  const second = pty.spawn(process.execPath, [CLI, '--profile', 'tui', `--resume=${sessionId}`], {
    name: 'xterm-256color',
    cols: 110,
    rows: 32,
    cwd: home,
    env,
  })
  let secondOutput = ''
  second.onData(chunk => { secondOutput += chunk })
  try {
    await waitFor(() => secondOutput.includes('DeepSeek Harness'), 60_000, 'the boot banner in the new window')
    if (bootstrapped) {
      // The Host is still there, so this window re-attaches to the process that
      // kept working: it reports the gap, and the turn that finished meanwhile is
      // in the transcript it repaints.
      try {
        await waitFor(() => plain(secondOutput).includes('已重连 1 次'), 30_000, 'the reconnect notice')
      } catch (error) {
        console.error(`--- picker/reconnect window output so far ---\n${plain(secondOutput).slice(-4000)}`)
        throw error
      }
      check(plain(secondOutput).includes('已重连 1 次'), 'the resumed window must say the user was away')
      check(
        plain(secondOutput).includes('BUSY-STREAM'),
        'the turn that kept running during the gap must be in the repainted transcript',
      )
      const notice = plain(secondOutput).split('\n').find(line => line.includes('已重连 1 次'))
      console.log(`reconnect notice: ${notice?.trim().slice(0, 80)}`)
      // The separate half of the busy drop: the second window must re-attach
      // to the *same* surviving Host process, not merely find a Host that
      // still holds the lock. Assert the pid is unchanged and the lock is back
      // to attached; this is a separate busy step, not part of the idle probe.
      let reattachedPid
      const reattachDeadline = Date.now() + 5_000
      while (Date.now() < reattachDeadline) {
        const held = (await readLock(sessionId, home))?.lock
        reattachedPid = held?.pid
        if (reattachedPid === lockPid && held?.state === 'attached') break
        await delay(100)
      }
      const afterDropLock = (await readLock(sessionId, home))?.lock
      console.log(`reconnect host pid: ${lockPid} -> ${reattachedPid ?? 'none'} (state ${afterDropLock?.state ?? 'unknown'})`)
      check(
        reattachedPid === lockPid,
        `the resumed busy window must re-attach to the same Host pid ${lockPid} (got ${reattachedPid ?? 'none'})`,
      )
      check(
        afterDropLock?.state === 'attached',
        `the re-attached busy Host lock must be attached (got ${afterDropLock?.state ?? 'unknown'})`,
      )
      // F3: `/status` after reattaching to the same Host shows the verified
      // task/turn detail from the F1 snapshot (not a transcript rescan).
      const statusAt = secondOutput.length
      second.write('/status\r')
      await waitFor(
        () => /任务：|task:/u.test(plain(secondOutput.slice(statusAt))),
        10_000,
        'the /status detail screen',
      )
      // The new detail section lands after the existing stats block; on a
      // 32-row terminal its final source/trust lines need one page down.
      second.write('\x1b[6~')
      await waitFor(
        () => /状态来源：|status source:/u.test(plain(secondOutput.slice(statusAt))),
        5_000,
        'the /status source detail after scrolling',
      )
      const statusText = plain(secondOutput.slice(statusAt))
      const statusExpectations = [
        [/任务：运行中|task: running/u, 'task running'],
        [/回合：运行中|turn: running/u, 'turn running'],
        [/回合开始：\d|turn started: \d/u, 'turn start time'],
        [/回合耗时：\d|turn duration: \d/u, 'turn duration'],
        [/最近活动：\d|last activity: \d/u, 'last activity'],
        [/待答问题：0|pending questions: 0/u, 'pending questions'],
        [/活动子代理：0|active subagents: 0/u, 'active subagents'],
        [/状态来源：Host 实时应答|status source: live Host reply/u, 'status source'],
      ]
      for (const [pattern, label] of statusExpectations) {
        check(pattern.test(statusText), `/status after reconnect must show ${label}`)
      }
      console.log('status detail after reconnect: running turn with start/duration and source')
      second.write('\x1b')
      await delay(300)
    } else {
      // Nothing to re-attach to: this window boots a Host from the log, so there
      // is no gap for a "reconnected" line to report and the partial stream
      // (never flushed) is not in the transcript either. Durability is the
      // promise that still holds on the fallback path.
      await waitFor(
        () => /空闲|idle/u.test(plain(secondOutput)),
        60_000,
        'the idle status line in the new window',
      )
      check(
        plain(secondOutput).includes('describe the deployment'),
        'the session log must replay what the closed window left behind;'
        + ` screen tail: ${JSON.stringify(plain(secondOutput).slice(-300))}`,
      )
    }

    second.write('\x15')
    second.write('/exit\r')
    const exitCode = await new Promise(resolve => {
      const timer = setTimeout(() => resolve(undefined), 15_000)
      second.onExit(({ exitCode: code }) => {
        clearTimeout(timer)
        resolve(code)
      })
    })
    check(exitCode === 0, `the resumed window must exit on /exit (got ${exitCode ?? 'no exit'})`)
  } finally {
    try { second.kill() } catch { /* already gone */ }
  }
  // Which promise was asserted, so the verdict printed by the caller says the
  // same thing the assertions just did.
  return { bootstrapped }
}

async function readPickerTrace(path) {
  let raw
  try {
    raw = await readFile(path, 'utf8')
  } catch {
    return []
  }
  return raw.split('\n').filter(Boolean).map(line => {
    const match = /^(\d+) (\d+) (\S+)(?: (.*))?$/u.exec(line)
    if (match === null) return { at: 0, pid: 0, event: 'unparsed', detail: line }
    return { at: Number(match[1]), pid: Number(match[2]), event: match[3], detail: match[4] ?? '' }
  })
}

const traceHasByte = (events, eventName, hexByte) =>
  events.some(entry => entry.event === eventName && entry.detail.toLowerCase().includes(hexByte))

/**
 * The short real-PTY/ConPTY Enter-path scenario.
 *
 * Window A runs a long turn and is closed while the Host stays busy-detached.
 * Window B is the real launch picker (`resume`), and Enter is sent to the
 * terminal to select the live Host row. That must resolve to the same Host pid
 * and paint the workspace/reconnect notice. The probe records whether the first
 * Enter reached the picker process and what the picker did with it; a second
 * injection is allowed only when the first did nothing AND the real picker is
 * still on screen and visibly responsive to a harmless key.
 */
async function runPickerEnter({ pty, CLI, env, home, sessionId, firstWindow, check, waitFor, delay, plain, output }) {
  firstWindow.write('describe the deployment\r')
  await waitFor(() => plain(output()).includes('BUSY-STREAM'), 60_000, 'the streamed reply to start')

  console.log(`window: ${windowDeathNote('close')}`)
  closeWindow(firstWindow)
  await delay(2_000)
  const lockPid = (await readLock(sessionId, home))?.lock?.pid ?? 0
  const survived = Number.isInteger(lockPid) && lockPid > 0 && isAlive(lockPid)
  console.log(`host after the drop: ${survived ? 'still running (lock held)' : 'gone'}`)
  const bootstrapped = !IS_WINDOWS || usesHiddenConsoleBootstrap()
  check(bootstrapped, 'the picker-enter reattach scenario needs the hidden-console bootstrap on Windows')
  check(survived, `a busy window close must leave the Host running (pid ${lockPid} is gone)`)
  if (!survived) return

  const detachDeadline = Date.now() + 10_000
  let observed = false
  while (Date.now() < detachDeadline) {
    const held = (await readLock(sessionId, home))?.lock
    if (held === undefined || held.state !== 'attached') {
      observed = true
      break
    }
    await delay(100)
  }
  console.log(`host detach observed: ${observed ? 'yes' : 'no (lock still attached)'}`)
  check(observed, 'the Host must observe the window detach before the Picker starts')

  const tracePath = join(home, 'picker-trace.jsonl')
  const launchTracePath = join(home, 'launcher-trace.jsonl')
  const pickerEnv = {
    ...env,
    DSH_TUI_PICKER_TRACE: tracePath,
    DSH_TUI_LAUNCH_TRACE: launchTracePath,
  }
  const picker = pty.spawn(process.execPath, [CLI, '--profile', 'tui', 'resume'], {
    name: 'xterm-256color',
    cols: 110,
    rows: 32,
    cwd: home,
    env: pickerEnv,
  })
  let pickerOutput = ''
  let lastDataAt = Date.now()
  let pickerExit
  picker.onExit(event => { pickerExit = event })
  picker.onData(chunk => {
    pickerOutput += chunk
    lastDataAt = Date.now()
  })
  const printPickerDiagnostics = async (label) => {
    console.error(`--- ${label} picker trace ---`)
    for (const entry of await readPickerTrace(tracePath)) {
      console.error(`  ${entry.at} ${entry.event}${entry.detail === '' ? '' : ` ${entry.detail}`}`)
    }
    console.error(`--- ${label} launcher trace ---`)
    for (const entry of await readPickerTrace(launchTracePath)) {
      console.error(`  ${entry.at} ${entry.event}${entry.detail === '' ? '' : ` ${entry.detail}`}`)
    }
    const heldNow = (await readLock(sessionId, home))?.lock
    console.error(`picker process exit: ${JSON.stringify(pickerExit ?? null)}; lock: ${JSON.stringify(heldNow === undefined ? null : { pid: heldNow.pid, state: heldNow.state })}`)
  }
  const waitPickerExit = async (timeoutMs) => {
    if (pickerExit !== undefined) return pickerExit.exitCode
    return await new Promise(resolve => {
      const timer = setTimeout(() => resolve(undefined), timeoutMs)
      picker.onExit(({ exitCode: code }) => {
        clearTimeout(timer)
        resolve(code)
      })
    })
  }
  try {
    await waitFor(() => pickerOutput.includes('DeepSeek Harness'), 60_000, 'the picker banner')
    try {
      await waitFor(
        () => plain(pickerOutput).includes('忙 · 已断线')
          && plain(pickerOutput).includes(`可重新接入 · pid ${lockPid}`)
          && plain(pickerOutput).includes('describe the deployment'),
        30_000,
        'the picker busy badge, original recovery note and session row',
      )
    } catch (error) {
      console.error(`--- picker window output so far ---\n${plain(pickerOutput).slice(-4000)}`)
      throw error
    }
    check(
      plain(pickerOutput).includes('忙 · 已断线'),
      'the real picker must show the same live Host as busy and detached',
    )
    check(
      plain(pickerOutput).includes(`可重新接入 · pid ${lockPid}`),
      'the F1 recovery note must stay independent of the new status badge',
    )
    // Give the picker's last paint/status write time to settle before the key.
    const quietDeadline = Date.now() + 5_000
    while (Date.now() < quietDeadline && Date.now() - lastDataAt < 300) await delay(25)
    console.log(`picker ready: session row settled, quiet ${Date.now() - lastDataAt}ms`)

    const attachState = async () => {
      const held = (await readLock(sessionId, home))?.lock
      const text = plain(pickerOutput)
      return {
        held,
        attached: held?.pid === lockPid && held?.state === 'attached',
        workspace: text.includes('DeepSeek Harness — SSH TUI'),
        notice: text.includes('已重连 1 次'),
        busyStream: text.includes('BUSY-STREAM'),
      }
    }
    const waitForAttach = async (timeoutMs) => {
      const deadline = Date.now() + timeoutMs
      for (;;) {
        const state = await attachState()
        if (state.attached && state.workspace && state.notice && state.busyStream) return state
        if (Date.now() >= deadline) return state
        await delay(100)
      }
    }

    const firstAt = Date.now()
    picker.write('\r')
    let firstResult
    let firstCleanup
    {
      const deadline = Date.now() + 4_000
      for (;;) {
        const state = await attachState()
        if (state.attached && state.workspace && state.notice && state.busyStream) {
          firstResult = 'attached'
          break
        }
        const events = (await readPickerTrace(tracePath)).filter(entry => entry.at >= firstAt)
        firstCleanup = events.find(entry => entry.event === 'cleanup')
        if (firstCleanup !== undefined) {
          firstResult = 'cleanup'
          break
        }
        const received = traceHasByte(events, 'data', '0d')
        const forwarded = traceHasByte(events, 'chunk', '0d')
        if (received && forwarded && Date.now() - firstAt >= 1_500) {
          firstResult = 'received-not-actioned'
          break
        }
        if (Date.now() >= deadline) {
          firstResult = received ? 'received-not-actioned' : 'not-delivered'
          break
        }
        await delay(100)
      }
    }
    if (firstResult === 'attached') {
      console.log(`first picker Enter attempt: attached to Host pid ${lockPid} (${Date.now() - firstAt}ms)`)
    } else if (firstResult === 'cleanup' && firstCleanup.detail.includes('"attach"')) {
      const attached = await waitForAttach(25_000)
      if (attached.attached && attached.workspace && attached.notice && attached.busyStream) {
        firstResult = 'attached'
        console.log(`first picker Enter attempt: cleanup=attach, attached to Host pid ${lockPid} (${Date.now() - firstAt}ms)`)
      } else {
        firstResult = 'attach-timeout'
        console.log(`first picker Enter attempt: cleanup=attach but attach did not settle: ${JSON.stringify({ attached: attached.attached, workspace: attached.workspace, notice: attached.notice })}`)
        console.error(`--- picker window output so far ---\n${plain(pickerOutput).slice(-4000)}`)
        await printPickerDiagnostics('attach-timeout')
        check(false, 'the first Picker Enter selected the session but did not attach to the same Host')
      }
    } else if (firstResult === 'cleanup') {
      console.log(`first picker Enter attempt: resolved without attach (${firstCleanup.detail})`)
      check(false, `the first Picker Enter resolved to ${firstCleanup.detail} instead of attaching the live Host`)
    } else if (firstResult === 'received-not-actioned') {
      console.log('first picker Enter attempt: key reached the picker process but no action/cleanup was recorded')
    } else {
      console.log('first picker Enter attempt: no key/data reached the picker process within the first window')
    }

    let attachedOk = firstResult === 'attached'
    if (firstResult !== 'attached' && firstResult !== 'attach-timeout') {
      const events = (await readPickerTrace(tracePath)).filter(entry => entry.at >= firstAt)
      const pickerTail = plain(pickerOutput.slice(-4000))
      const stillPicker = pickerTail.includes('选择要恢复的历史会话')
        && pickerTail.includes(`可重新接入 · pid ${lockPid}`)
      console.log(`first Enter classification: ${firstResult}; pickerData=${JSON.stringify(events.filter(entry => entry.event === 'data').map(entry => entry.detail))}; pickerChunks=${JSON.stringify(events.filter(entry => entry.event === 'chunk').map(entry => entry.detail))}; cleanup=${JSON.stringify(events.filter(entry => entry.event === 'cleanup').map(entry => entry.detail))}; stillPicker=${stillPicker}`)
      check(stillPicker, 'a no-op first Enter may only be followed up while the real picker is still on screen')
      if (stillPicker) {
        const slashAt = pickerOutput.length
        const slashSentAt = Date.now()
        picker.write('/')
        let filterShown = false
        const slashDeadline = Date.now() + 3_000
        while (Date.now() < slashDeadline) {
          if (plain(pickerOutput.slice(slashAt)).includes('筛选：')) {
            filterShown = true
            break
          }
          await delay(50)
        }
        const slashEvents = (await readPickerTrace(tracePath)).filter(entry => entry.at >= slashSentAt)
        console.log(`picker interactivity after first Enter: filterVisible=${filterShown}; trace=${JSON.stringify(slashEvents.map(entry => ({ event: entry.event, detail: entry.detail })))}`)
        check(filterShown, 'the picker must visibly respond to / before any controlled re-injection')
        if (filterShown) {
          const escAt = pickerOutput.length
          picker.write('\x1b')
          let filterClosed = false
          const escDeadline = Date.now() + 3_000
          while (Date.now() < escDeadline) {
            if (plain(pickerOutput.slice(escAt)).includes('输入筛选标题')) {
              filterClosed = true
              break
            }
            await delay(50)
          }
          check(filterClosed, 'Esc must leave the filter prompt before the controlled re-injection')
          if (filterClosed) {
            const secondAt = Date.now()
            picker.write('\r')
            console.log(`controlled re-inject: second Enter sent ${secondAt - firstAt}ms after the first`)
            const attached = await waitForAttach(30_000)
            const secondEvents = (await readPickerTrace(tracePath)).filter(entry => entry.at >= secondAt)
            console.log(`second picker Enter trace: ${JSON.stringify(secondEvents.map(entry => ({ event: entry.event, detail: entry.detail })))}`)
            check(attached.attached, `controlled re-inject must attach to the same Host pid ${lockPid} (got ${attached.held?.pid ?? 'none'}/${attached.held?.state ?? 'unknown'})`)
            check(attached.workspace, 'the picker-reattached window must paint the workspace')
            check(attached.notice, 'the picker-reattached window must report the reconnect notice')
            check(attached.busyStream, 'the picker-reattached window must show the running turn transcript')
            attachedOk = attached.attached && attached.workspace && attached.notice && attached.busyStream
          }
        }
      }
    }

    if (attachedOk) {
      // Verify the final identity on the lock before shutting the attached window down.
      const finalState = await attachState()
      check(finalState.attached, `the Picker Enter path must end attached to the same Host pid ${lockPid} (got ${finalState.held?.pid ?? 'none'}/${finalState.held?.state ?? 'unknown'})`)
      check(finalState.workspace, 'the Picker Enter reattach must paint the workspace')
      check(finalState.notice, 'the Picker Enter reattach must carry the reconnect notice')
      check(finalState.busyStream, 'the turn that kept running during the gap must be in the repainted transcript')
      console.log(`picker-enter result: same Host pid ${lockPid}, lock state ${finalState.held?.state ?? 'unknown'}, workspace=${finalState.workspace}, notice=${finalState.notice}`)
      const launchEvents = await readPickerTrace(launchTracePath)
      console.log(`launcher trace events: ${launchEvents.map(entry => entry.event).join(' -> ')}`)
      if (finalState.attached) {
        picker.write('\x15')
        picker.write('/exit\r')
        const exitCode = await waitPickerExit(15_000)
        check(exitCode === 0, `the picker-reattached window must exit on /exit (got ${exitCode ?? 'no exit'})`)
      }
    } else {
      console.error(`--- picker window output so far ---\n${plain(pickerOutput).slice(-4000)}`)
      await printPickerDiagnostics('picker-enter-failed')
    }
  } catch (error) {
    console.error(`--- picker window output so far ---\n${plain(pickerOutput).slice(-4000)}`)
    throw error
  } finally {
    try { picker.kill() } catch { /* already gone */ }
  }
}

async function runProbe({ keep, busy, crash, pickerEnter, cols, rows }) {
  const pty = await loadModule('node-pty')
  if (pty === undefined) {
    console.log('SKIP: node-pty is unavailable, so the TUI cannot be driven on a PTY here')
    return 0
  }
  const mockModule = await loadModule('@deepseek-ai/dsh-llm-mock-server')
  if (mockModule === undefined || typeof mockModule.startMockLlmServer !== 'function') {
    console.log('SKIP: @deepseek-ai/dsh-llm-mock-server is not installed')
    return 0
  }

  const home = await synthesizeHome()
  assertHomeIsCoherent(home)
  // Busy-drop / picker-enter scenarios: the turn is a slow stream, so it is
  // genuinely in flight when the window dies — the state the keep-alive policy
  // exists for.
  const busyScenario = busy || pickerEnter
  const mock = await mockModule.startMockLlmServer(busyScenario
    ? {
        port: 0,
        apiKey: 'sk-tui-mock-probe',
        // A slow stream keeps the turn genuinely in flight while the window dies
        // — the state the keep-alive policy exists for.
        sequence: ['slow_success'],
        successText: `BUSY-STREAM ${'streaming '.repeat(80)}end`,
        chunkSize: 4,
        chunkDelayMs: 120,
        repeatLast: true,
      }
    : {
        port: 0,
        apiKey: 'sk-tui-mock-probe',
        sequence: ['success'],
        successText: REPLY_TEXT,
        repeatLast: true,
      })
  const sessionId = `main-session-${randomUUID()}`
  const env = {
    ...process.env,
    DSH_HOME: home,
    TERM: 'xterm-256color',
    DSH_TUI_NO_UPDATE_CHECK: '1',
    SSH_CONNECTION: '10.0.0.2 55555 10.0.0.1 22',
    SSH_TTY: '/dev/pts/9',
    DEEPSEEK_BASE_URL: mock.baseURL,
    // The width sweep below compares the status row at the first and last geometry,
    // eight seconds apart. An acknowledgement that expires in the meantime changes the
    // row for a reason this probe is not about (measured: `160 → … → 160 did not come
    // back to the same row` on CI the day the expiry shipped), so the clock is pinned
    // off for the run.
    DSH_TUI_FEEDBACK_MS: '0',
    DEEPSEEK_API_KEY: 'sk-tui-mock-probe',
    // The probe asserts reverse video, so the run has to be a colour terminal:
    // inheriting NO_COLOR — or a `DSH_TUI_COLOR_DEPTH=none` from the caller —
    // would silently switch to the `»` marker path, which is the correct
    // behaviour for a monochrome terminal and the wrong assertion for this one.
    NO_COLOR: '',
    DSH_TUI_COLOR_DEPTH: 'truecolor',
    // The busy-drop scenario is about a long turn still running after the window
    // goes away. The default pause policy cancels it; continue keeps the same
    // live Host busy-detached through the gap, which is what F2/F3 assert.
    ...(busyScenario ? { DSH_TUI_DISCONNECT: 'continue' } : {}),
  }
  console.log(`probe home: ${home}${keep ? ' (kept)' : ''}`)
  console.log(`probe session: ${sessionId}`)
  console.log(`mock model: ${mock.baseURL}`)

  const term = pty.spawn(process.execPath, [CLI, '--profile', 'tui', `--resume=${sessionId}`], {
    name: 'xterm-256color',
    cols,
    rows,
    cwd: home,
    env,
  })
  let output = ''
  // The terminal's own picture of the screen. Everything the probe reads back —
  // where the reply sits, and therefore the coordinates it reports — comes from
  // here, because the bytes are not a reliable row map (see `locateOnScreen`).
  const grid = newGrid(cols, rows)
  let gridReady = Promise.resolve()
  term.onData(chunk => {
    output += chunk
    gridReady = gridReady.then(() => grid.write(chunk)).catch(() => {})
  })
  const settledGrid = async () => { await gridReady }

  const waitFor = async (predicate, timeoutMs, what) => {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      if (predicate(output)) return
      await delay(50)
    }
    throw new Error(`timed out waiting for ${what}\n--- captured ---\n${plain(output).slice(-1500)}`)
  }
  const waitForExit = async timeoutMs => new Promise(resolve => {
    const timer = setTimeout(() => resolve(undefined), timeoutMs)
    term.onExit(({ exitCode }) => {
      clearTimeout(timer)
      resolve(exitCode)
    })
  })

  const problems = []
  const check = (condition, message) => { if (!condition) problems.push(message) }

  try {
    // 1. Boot, then start a real turn against the scripted model.
    await waitFor(text => text.includes('DeepSeek Harness'), 60_000, 'the boot banner')
    await waitFor(text => /空闲|idle/u.test(text), 60_000, 'the idle status line')

    if (pickerEnter) {
      await runPickerEnter({
        pty, CLI, env, home, sessionId, firstWindow: term,
        check, waitFor, delay, plain, output: () => output,
      })
      if (problems.length > 0) {
        console.error('FAIL')
        for (const problem of problems) console.error(`  - ${problem}`)
        return 1
      }
      console.log('OK: real Picker Enter selected the live busy-detached session and reattached')
      console.log('    the same Host identity (pid/lock attached, workspace, reconnect notice)')
      return 0
    }

    if (busy) {
      const { bootstrapped } = await runBusyDrop({
        pty, CLI, env, home, sessionId, output: () => output, firstWindow: term, crash,
        check, waitFor, delay, plain,
      })
      // The verdict is printed here too: returning straight out of the scenario
      // would skip it, and a probe that swallows its own failures is worse than
      // no probe.
      if (problems.length > 0) {
        console.error('FAIL')
        for (const problem of problems) console.error(`  - ${problem}`)
        return 1
      }
      console.log(bootstrapped
        ? `OK: a turn survived the window ${crash ? 'being killed mid-flight' : 'closing mid-flight'},`
          + ' and the resumed window reported it'
        : `OK: the window ${crash ? 'crash' : 'close'} left no Host behind, and the session came back from its log`)
      return 0
    }

    term.write('describe the deployment\r')
    await waitFor(text => plain(text).includes(REPLY_TOKEN), 60_000, 'the scripted reply')
    console.log('reply painted')

    // 2. `/find` is a dedicated Screen now. Its selected result is a whole-row
    //    list marker, not a token highlight; only Preview paints the search needle.
    const beforeFind = output.length
    term.write(`/find ${REPLY_TOKEN}\r`)
    await waitFor(
      text => /(?:条结果|results?)/u.test(plain(text.slice(beforeFind))),
      20_000,
      'the Search result list',
    )
    await settledGrid()
    const searchRows = await gridRows(grid)
    check(
      searchRows.some(row => /^(?:搜索|Search)$/u.test(row.text.trim())),
      'Search must open as its own Screen',
    )
    check(
      searchRows.some(row => row.text.trimStart().startsWith(`› ${REPLY_TOKEN}`)),
      'the Search field must show the query the reader entered',
    )
    check(
      searchRows.some(row => /\b1\.\s*\[/u.test(row.text) && row.text.includes(REPLY_TOKEN)),
      'the Search list must show the matching result',
    )
    const listHighlights = reverseSpans(output.slice(beforeFind))
    check(
      listHighlights.some(span => span.includes('1. [') && span.includes(REPLY_TOKEN)),
      `the list row selection must be visible before Preview: ${JSON.stringify(listHighlights)}`,
    )

    const beforePreview = output.length
    term.write('\r')
    await waitFor(
      text => /(?:返回列表|back to list)/u.test(plain(text.slice(beforePreview))),
      20_000,
      'the Search Preview',
    )
    await waitFor(
      text => /\x1b\[7m[^\x1b]*TOKEN-ALPHA-9[^\x1b]*\x1b\[27m/u.test(text.slice(beforePreview)),
      20_000,
      'the Preview token highlight',
    )
    const previewHighlights = reverseSpans(output.slice(beforePreview))
    check(
      previewHighlights.length > 0,
      `Preview must expose the search highlight: ${JSON.stringify(plain(output.slice(beforePreview)).slice(-400))}`,
    )
    check(
      previewHighlights.every(span => span === REPLY_TOKEN),
      `Preview must highlight only the token, got ${JSON.stringify(previewHighlights)}`,
    )
    console.log(`preview highlight: ${JSON.stringify(previewHighlights)}`)

    // 3. One Esc returns to the list; a second returns to the Workspace. Wait for
    //    both real screens before the mouse runs, so a held Escape cannot leave the
    //    drag inside Search (the failure this probe used to produce).
    const beforeListEscape = output.length
    term.write('\x1b')
    await waitFor(
      text => /(?:↑\/↓ 选择|↑\/↓ select)/u.test(plain(text.slice(beforeListEscape))),
      20_000,
      'the Search list after the first Esc',
    )
    await settledGrid()
    check(
      (await gridRows(grid)).some(row => /\b1\.\s*\[/u.test(row.text) && row.text.includes(REPLY_TOKEN)),
      'the first Esc must return to the Search result list',
    )

    const beforeWorkspaceEscape = output.length
    term.write('\x1b')
    await waitFor(
      text => /❯|>/u.test(plain(text.slice(beforeWorkspaceEscape))),
      20_000,
      'the Workspace composer after the second Esc',
    )
    await settledGrid()
    const workspaceRows = await gridRows(grid)
    const composerVisible = workspaceRows.some(row => row.text.includes('❯') || /^\s*>\s/u.test(row.text))
    const searchStillOpen = workspaceRows.some(row => /^(?:搜索|Search)$/u.test(row.text.trim()))
    check(composerVisible, 'the second Esc must restore the Workspace composer')
    check(
      !searchStillOpen,
      'the drag must run on the Workspace, not inside Search',
    )

    // 4. Drag across the reply on the Workspace: press on the token, move right,
    //    release. This is the owner-sensitive mouse path the Search Screen must not
    //    intercept.
    await settledGrid()
    const at = await locateOnScreen(grid, REPLY_TOKEN)
    check(at !== undefined, 'the reply must be locatable on the painted screen')
    if (at !== undefined) {
      // Nine cells past the token: the copy must be the dragged range itself,
      // not the line it sits on.
      const dragTail = ' --dry-ru'
      const DRAGGED = `${REPLY_TOKEN}${dragTail}`
      const endColumn = at.column + REPLY_TOKEN.length + dragTail.length
      const beforeDrag = output.length
      term.write(`\x1b[<0;${at.column};${at.row}M`)
      await delay(60)
      term.write(`\x1b[<32;${endColumn};${at.row}M`)
      await delay(120)
      term.write(`\x1b[<0;${endColumn};${at.row}m`)
      await waitFor(text => /52;[^;]*;[A-Za-z0-9+/=]+\x1b/u.test(text.slice(beforeDrag)), 15_000, 'the drag clipboard write')
      const copied = clipboardWrites(output.slice(beforeDrag))
      check(
        copied.includes(DRAGGED),
        `the drag must copy exactly what it covered (${JSON.stringify(DRAGGED)}),`
        + ` got ${JSON.stringify(copied.map(t => t.slice(0, 80)))}`,
      )
      check(
        copied.every(text => !text.includes('DeepSeek Harness')),
        'the drag must not copy the chrome',
      )
      console.log(`drag copied: ${JSON.stringify(copied.at(-1)?.slice(0, 90))}`)
    }

    // 5. A reply is a card the cursor can land on, and the copy key takes the
    //    *selected* row as written: the whole reply rather than a dragged
    //    fragment, and without the `▶` the selection paints — that marker is
    //    chrome, and a copy off its own line must not paste it.
    //
    //    Alt+4 rather than ↑: ↑ walks the ring only once the session has a
    //    collapsible card (that gate is deliberate — with no cards an empty ↑
    //    still recalls the previous prompt), and this scripted turn is a plain
    //    reply with no tool or thinking card in it.
    const beforeSelect = output.length
    term.write('\x1b4')
    // The marker is a *state*, not a repaint: the newest reply is the focused row,
    // and it usually already is one — the key then changes nothing and no bytes
    // follow, which a byte-slice assertion reads as a failure (it passed or failed
    // depending on whether some unrelated repaint happened to re-emit the row).
    // Ask the screen what it shows instead.
    const marked = await (async () => {
      const deadline = Date.now() + 15_000
      while (Date.now() < deadline) {
        if ((await gridRows(grid)).some(row => row.text.includes('▶'))) return true
        await delay(100)
      }
      return false
    })()
    check(marked, 'the newest reply carries the selection marker')
    term.write('\x1b[99;6u')
    await waitFor(
      text => /52;[^;]*;[A-Za-z0-9+/=]+\x1b/u.test(text.slice(beforeSelect)),
      15_000,
      'the copy-key clipboard write',
    )
    const selected = clipboardWrites(output.slice(beforeSelect))
    check(
      selected.includes(REPLY_TEXT),
      'the copy key must copy the selected reply as written'
      + ` (${JSON.stringify(REPLY_TEXT)}), got ${JSON.stringify(selected.map(text => text.slice(0, 90)))}`,
    )
    check(
      selected.every(text => !text.includes('▶')),
      'the selection marker must never be part of a copy',
    )
    console.log(`selected reply copied: ${JSON.stringify(selected.at(-1)?.slice(0, 90))}`)

    // 6. Resize: the status row has to follow the window, not just repaint.
    //
    // The relay used to re-send the geometry it captured at attach time, so the
    // Host saw no change and the frame stayed at the old width — a user dragging
    // the window got nothing. This drives the real chain (terminal → PTY → relay
    // → Host) and reads the row off the wire.
    const GEOMETRIES = [[160, 40], [120, 30], [100, 30], [88, 30], [72, 24], [60, 24], [48, 24], [120, 30], [160, 40]]
    const rowsSeen = []
    for (const [columns, rows] of GEOMETRIES) {
      const before = output.length
      term.resize(columns, rows)
      await grid.resize(columns, rows)
      await delay(900)
      const repainted = output.length - before
      const row = statusRow(output)
      rowsSeen.push({ columns, row, width: cellWidth(row), repainted })
      check(repainted > 0, `resize to ${columns}x${rows} produced no repaint at all`)
      check(row !== '', `no status row after resizing to ${columns}`)
      check(cellWidth(row) <= columns, `the status row is ${cellWidth(row)} cells at ${columns} columns: ${JSON.stringify(row)}`)
    }
    for (const seen of rowsSeen) {
      console.log(`  ${String(seen.columns).padStart(3)} cols → ${String(seen.width).padStart(3)} cells  ${seen.row}`)
    }
    const shapes = new Set(rowsSeen.map(seen => seen.row))
    check(shapes.size >= 3, `the status row took only ${shapes.size} shape(s) across 8 resizes: it does not reflow`)
    check(
      rowsSeen[0].width > rowsSeen[4].width,
      `the row must be wider at 160 (${rowsSeen[0].width}) than at 72 (${rowsSeen[4].width})`,
    )
    /**
     * The row with its *live* readings blanked, for the geometry comparison.
     *
     * The link chip carries a measurement the relay re-takes on its own cadence
     * (first recheck at 8s, then every 20s), and this sweep takes ~8s — so the
     * same geometry can legitimately read `●●●● 0ms` one pass and `●●●● 1ms` the
     * next. That is the feature this batch is about, not a reflow defect; it was
     * reported as `160 → … → 160 did not come back to the same row` on Windows
     * and the two rows differed by exactly that number.
     */
    const layoutOf = row => row.replace(/(SSH [●○*]{4} )\S+/u, '$1…')
    check(layoutOf(rowsSeen[0].row) === layoutOf(rowsSeen[8].row), '160 → … → 160 did not come back to the same row')
    check(layoutOf(rowsSeen[1].row) === layoutOf(rowsSeen[7].row), '120 → … → 120 did not come back to the same row')

    // 6. The window still exits on its own terms.
    term.write('\x15')
    term.write('/exit\r')
    const exitCode = await waitForExit(15_000)
    check(exitCode === 0, `the probe window must exit on /exit (got ${exitCode ?? 'no exit within 15s'})`)
  } catch (error) {
    problems.push(String(error.message ?? error))
  } finally {
    try { term.kill() } catch { /* already gone */ }
    await mock.close().catch(() => {})
    if (!keep) {
      await killHostByLock(sessionId, home)
      await removeSessionDir(home, sessionId)
      // Best-effort: on Windows a Host that is still tearing down can hold the
      // directory (EBUSY/EPERM), and failing the probe on its own cleanup would
      // hide the verdict it just printed.
      await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
        .catch(error => console.log(`(left ${home} behind: ${error.code ?? error.message})`))
    }
  }

  if (problems.length > 0) {
    console.error('FAIL')
    for (const problem of problems) console.error(`  - ${problem}`)
    return 1
  }
  console.log('OK: a scripted turn was copied by dragging and by the copy key on the selected reply,')
  console.log('    the Search list and read-only Preview highlighted only the needle,')
  console.log('    two Escapes restored Workspace ownership before the drag,')
  console.log('    and the status row reflowed with the window across eight geometries')
  return 0
}

function parseArgs(argv) {
  const parsed = { keep: false, busy: false, crash: false, pickerEnter: false, cols: 110, rows: 32 }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--keep') parsed.keep = true
    else if (arg === '--busy') parsed.busy = true
    else if (arg === '--crash') parsed.crash = true
    else if (arg === '--picker-enter') parsed.pickerEnter = true
    else if (arg === '--cols') parsed.cols = Number(argv[++index]) || 110
    else if (arg === '--rows') parsed.rows = Number(argv[++index]) || 32
    else if (arg === '--help' || arg === '-h') {
      console.log(USAGE)
      process.exit(0)
    } else {
      console.error(`unknown argument: ${arg}\n${USAGE}`)
      process.exit(2)
    }
  }
  return parsed
}

process.exit(await runProbe(parseArgs(process.argv.slice(2))))
