/**
 * Startup history-session picker: a raw-mode selector shown BEFORE the main
 * TUI mounts, so launching without an explicit session id lands on a choice
 * instead of a fresh main screen.
 *
 * Reading is lazy. The first page is inspected up front and only then painted,
 * so nothing on screen is a raw id waiting to turn into a title; older sessions
 * are read only when the user reaches for them — pressing past the last row, or
 * filtering, which has to look deeper than the rows on screen. The visible page
 * is always nine rows so digits 1-9 map onto every on-screen item.
 */

import { StringDecoder } from 'node:string_decoder'
import { appendFileSync } from 'node:fs'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-session-persistence'
import {
  formatSessionTime,
  openResumableSessionPager,
  PICKER_PAGE_SIZE,
  sessionRecovery,
  type ResumableSession,
  type ResumableSessionPage,
  type ResumableSessionPager,
  type SessionRecovery,
} from './session-list.js'
import { composePaintOutput, isEscapePrefix, pickerWindowStart } from './paint.js'
import { queryDisplayAttachment } from './display-sock.js'
import {
  formatSessionStatusBadgeText,
  historySessionStatus,
  probeAttachedHostStatus,
  withObservedDisplay,
  type SessionStatusBadge,
} from './host-status.js'
import { terminalCapabilities, type TerminalCapabilities } from './terminal-caps.js'
import { truncateToWidth } from './term-text.js'
import { TerminalInputGuard } from './terminal-input.js'
import { t } from './i18n/index.js'
import { activeTheme, themeExtraToken, themeThresholdToken, themeToken } from './theme.js'

/** Upper bound on the independent status badge, in terminal cells. */
export const PICKER_STATUS_BADGE_MAX_WIDTH = 18

/** What the launch picker decided. */
export type SessionPickerResult =
  | { kind: 'resume'; id: string }
  | { kind: 'attach'; id: string; sock: string }
  | { kind: 'new' }
  | null

/**
 * Visible rows in the sliding window. Locked to nine so every on-screen
 * session has a 1-9 shortcut; remaining history is reached with ↑/↓ / filter.
 */
export const SESSION_PICKER_WINDOW = 9

/** Digit shortcuts into the current window when the filter is empty. */
export const PICKER_QUICK_KEYS = '123456789'

/** Mutable picker UI state. */
export interface SessionPickerState {
  sessions: ResumableSession[]
  query: string
  cursor: number
  /**
   * When true, digits type into the filter instead of acting as 1-9 / 0
   * shortcuts. Set automatically by the first letter, or by `/` / Ctrl+F.
   */
  filterActive: boolean
  /** A page is being read right now (the first one, or a lazy load). */
  loading?: boolean
  /** Sessions in history that have not been read yet. */
  more?: number
  /**
   * A row whose session another window is attached to, waiting for the user to
   * confirm. Submitting such a row does not attach on its own: the lock says a
   * window is on that session, and attaching kicks that window. The note under
   * the row cannot prove the window is still alive, so the picker asks once
   * instead of either refusing forever or silently stealing the session.
   */
  confirmTakeover?: { id: string; sock: string; pid: number }
  /**
   * A row whose Host identity or health could not be verified. Submitting it
   * never guesses "reattachable" and never turns its history into a fresh
   * active session: it asks once, and only an explicit confirmation may attach
   * to the existing channel (when one is reachable). A zombie with no
   * answering channel cannot be attached from here at all.
   */
  confirmPending?: {
    id: string
    pid?: number
    sock?: string
    reason: SessionRecovery['reason']
    canAttach: boolean
  }
}

/** One key / control action against {@link SessionPickerState}. */
export type SessionPickerAction =
  | { type: 'move'; delta: number }
  | { type: 'page'; delta: number }
  | { type: 'home' }
  | { type: 'end' }
  | { type: 'type'; text: string }
  | { type: 'backspace' }
  | { type: 'clearQuery' }
  | { type: 'startFilter' }
  | { type: 'quick'; key: string }
  | { type: 'submit' }
  | { type: 'new' }
  | { type: 'escape' }
  | { type: 'cancel' }

/** Result of applying one action: keep going, or the picker is done. */
export type SessionPickerStep =
  | { kind: 'continue'; state: SessionPickerState }
  | { kind: 'done'; result: SessionPickerResult }

/** Haystack used by the filter: title, id, cwd, and a live pid when attached. */
export function sessionSearchHaystack(session: ResumableSession): string {
  const parts = [session.label, session.id, session.cwd]
  if (session.attach !== undefined) {
    parts.push(String(session.attach.pid), 'pid')
  }
  return parts.join('\n').toLowerCase()
}

/** Whether one session matches a whitespace-separated query (every token). */
export function sessionMatchesQuery(session: ResumableSession, query: string): boolean {
  const tokens = query.trim().toLowerCase().split(/\s+/u).filter(token => token !== '')
  if (tokens.length === 0) return true
  const haystack = sessionSearchHaystack(session)
  return tokens.every(token => haystack.includes(token))
}

/**
 * Whether a live Host is holding this session in a window *right now*.
 *
 * The lock's `state` is written by the Host: `attached` while a display relay is
 * connected, `paused` / `running-detached` once the window is gone (a dropped
 * link, a closed window) and the Host stayed behind. Only an explicit
 * `attached` counts — a lock from before the field existed has no state, and
 * treating "unknown" as "in use" would block a resume that used to work.
 */
export function sessionAttachedElsewhere(session: ResumableSession): boolean {
  return session.attach?.state === 'attached'
}

/**
 * The independent, bounded status badge for one row.
 *
 * The four recovery states (`attachFree`/`attachHeld`/`history`/`pending`) and
 * the takeover/confirmation prompt keep their own vocabulary and actions. This
 * badge only summarizes the read-only Host status and never upgrades a history
 * row to online.
 */
export function pickerStatusBadge(session: ResumableSession): string {
  const badge: SessionStatusBadge = session.status?.badge
    ?? (session.attach === undefined ? 'history' : 'unknown')
  return truncateToWidth(formatSessionStatusBadgeText(badge), PICKER_STATUS_BADGE_MAX_WIDTH)
}

/** Sessions still visible under the current filter, in list order. */
export function filterResumableSessions(
  sessions: readonly ResumableSession[],
  query: string,
): ResumableSession[] {
  if (query.trim() === '') return [...sessions]
  return sessions.filter(session => sessionMatchesQuery(session, query))
}

/** Keep `cursor` inside `[0, total)`. Empty lists pin to 0. */
export function clampPickerCursor(cursor: number, total: number): number {
  if (total <= 0) return 0
  return Math.max(0, Math.min(total - 1, cursor))
}

/**
 * How many session rows to show. Prefer a full page of nine so 1-9 always
 * map onto every on-screen item. Shrink only when the tty cannot fit that
 * page (title + filter + nine items + hints).
 */
export function pickerCapacity(rows: number): number {
  const chrome = 7
  const perItem = 2
  const available = Math.max(0, rows - chrome)
  return Math.max(1, Math.min(SESSION_PICKER_WINDOW, Math.floor(available / perItem)))
}

/** Whether two picker states would paint the same frame. */
export function pickerStateUnchanged(previous: SessionPickerState, next: SessionPickerState): boolean {
  return previous.query === next.query
    && previous.cursor === next.cursor
    && previous.filterActive === next.filterActive
    && previous.sessions === next.sessions
    && previous.loading === next.loading
    && previous.more === next.more
    && previous.confirmTakeover === next.confirmTakeover
    && previous.confirmPending === next.confirmPending
}

/**
 * Whether this input asked for sessions the picker has not read yet.
 *
 * Older history is read lazily, so the trigger matters: while filtering, a page
 * that leaves fewer matches than fit on screen is deepened (a search has to look
 * past the rows on screen); otherwise the user has to press past the last loaded
 * row — pressing Down at the end, PageDown, or End — before older sessions are
 * read.
 */
export function pickerWantsMorePage(input: {
  previous: Pick<SessionPickerState, 'sessions' | 'cursor' | 'query' | 'filterActive'>
  next: Pick<SessionPickerState, 'sessions' | 'cursor' | 'query' | 'filterActive'>
  actions: readonly SessionPickerAction[]
  more: number
  windowSize?: number
}): boolean {
  if (input.more <= 0) return false
  const windowSize = input.windowSize ?? SESSION_PICKER_WINDOW
  const nextFiltered = filterResumableSessions(input.next.sessions, input.next.query)
  const filtering = input.next.filterActive || input.next.query !== ''
  const downward = input.actions.some(action =>
    action.type === 'end'
    || (action.type === 'move' && action.delta > 0)
    || (action.type === 'page' && action.delta > 0))
  const atEnd = (state: Pick<SessionPickerState, 'cursor'>, filtered: readonly ResumableSession[]): boolean =>
    filtered.length > 0 && state.cursor >= filtered.length - 1

  if (filtering) {
    // A search has to look past the rows on screen: while it has fewer matches
    // than fit, keep reading. With a full page of matches it reads on only when
    // the user asks for more — a press at the end of the matches, or End.
    if (nextFiltered.length < windowSize) return true
    return downward && atEnd(input.next, nextFiltered)
  }
  if (nextFiltered.length === 0) {
    // Nothing to show yet (the pager never returns a short page on purpose, so
    // this is the first load): keep reading instead of pretending history is
    // over.
    return true
  }
  if (!atEnd(input.next, nextFiltered)) return false
  const previousFiltered = filterResumableSessions(input.previous.sessions, input.previous.query)
  const wasAtEnd = atEnd(input.previous, previousFiltered)
  // End is explicit ("show me the end"); otherwise the keypress only counts
  // when the cursor was already parked on the last loaded row.
  return input.actions.some(action => action.type === 'end') || (wasAtEnd && downward)
}

function resultFor(session: ResumableSession): SessionPickerResult {
  return session.attach === undefined
    ? { kind: 'resume', id: session.id }
    : { kind: 'attach', id: session.id, sock: session.attach.sock }
}

/**
 * What Enter / a digit shortcut does to one row.
 *
 * `reattach` reaches the same live Host (a window still on it asks the takeover
 * question first). `history` starts from the durable log, never from a dead or
 * replaced Host. `pending` has no default action at all: the picker asks once,
 * and never guesses that an unverified Host is attachable or silently turns
 * history into a new active session.
 */
function submitSession(session: ResumableSession, state: SessionPickerState): SessionPickerStep {
  const attach = session.attach
  const recovery = sessionRecovery(session)
  if (recovery.kind === 'pending') {
    return continueWith({
      ...state,
      confirmTakeover: undefined,
      confirmPending: {
        id: session.id,
        ...(attach === undefined ? {} : { pid: attach.pid, sock: attach.sock }),
        reason: recovery.reason,
        canAttach: attach !== undefined
          && attach.sock !== ''
          && (attach.health ?? 'reachable') !== 'unreachable',
      },
    })
  }
  if (recovery.kind === 'reattach' && attach !== undefined && sessionAttachedElsewhere(session)) {
    return continueWith({
      ...state,
      confirmPending: undefined,
      confirmTakeover: { id: session.id, sock: attach.sock, pid: attach.pid },
    })
  }
  return { kind: 'done', result: resultFor(session) }
}

function continueWith(state: SessionPickerState): SessionPickerStep {
  return { kind: 'continue', state }
}

function dropLastCodePoint(text: string): string {
  const points = Array.from(text)
  points.pop()
  return points.join('')
}

function retainCursor(previousId: string | undefined, filtered: readonly ResumableSession[], fallback: number): number {
  if (previousId !== undefined) {
    const kept = filtered.findIndex(session => session.id === previousId)
    if (kept >= 0) return kept
  }
  return clampPickerCursor(fallback, filtered.length)
}

/**
 * Apply one picker action. Pure: the TTY layer maps keystrokes onto this, and
 * tests drive it without stdin.
 */
export function stepPicker(
  state: SessionPickerState,
  action: SessionPickerAction,
  windowSize = SESSION_PICKER_WINDOW,
): SessionPickerStep {
  const filtered = filterResumableSessions(state.sessions, state.query)
  const focused = filtered[state.cursor]
  const pendingTakeover = state.confirmTakeover
  if (pendingTakeover !== undefined) {
    // One keystroke decides. `y` and Enter take the session over; anything else
    // drops the question and leaves the window that holds it alone — including
    // a stray letter, which is the point: the confirmation must not be
    // something the user can pass through by typing.
    const confirmed = action.type === 'submit' || (action.type === 'type' && /^y$/iu.test(action.text))
    if (confirmed) {
      return { kind: 'done', result: { kind: 'attach', id: pendingTakeover.id, sock: pendingTakeover.sock } }
    }
    return continueWith({ ...state, confirmTakeover: undefined })
  }
  const pendingRecovery = state.confirmPending
  if (pendingRecovery !== undefined) {
    const confirmed = action.type === 'submit' || (action.type === 'type' && /^y$/iu.test(action.text))
    if (confirmed) {
      if (pendingRecovery.canAttach && pendingRecovery.sock !== undefined) {
        return { kind: 'done', result: { kind: 'attach', id: pendingRecovery.id, sock: pendingRecovery.sock } }
      }
      // A zombie (or any row with no answering channel) has nothing safe to
      // attach to and must not be turned into a new Host from this picker.
      return continueWith(state)
    }
    return continueWith({ ...state, confirmPending: undefined })
  }
  switch (action.type) {
    case 'move': {
      const cursor = clampPickerCursor(state.cursor + action.delta, filtered.length)
      if (cursor === state.cursor) return continueWith(state)
      return continueWith({ ...state, cursor })
    }
    case 'page': {
      const cursor = clampPickerCursor(state.cursor + action.delta * Math.max(1, windowSize), filtered.length)
      if (cursor === state.cursor) return continueWith(state)
      return continueWith({ ...state, cursor })
    }
    case 'home': {
      if (state.cursor === 0) return continueWith(state)
      return continueWith({ ...state, cursor: 0 })
    }
    case 'end': {
      const cursor = Math.max(0, filtered.length - 1)
      if (cursor === state.cursor) return continueWith(state)
      return continueWith({ ...state, cursor })
    }
    case 'type': {
      if (action.text === '') return continueWith(state)
      const query = `${state.query}${action.text}`
      const next = filterResumableSessions(state.sessions, query)
      return continueWith({
        ...state,
        query,
        filterActive: true,
        cursor: retainCursor(focused?.id, next, 0),
      })
    }
    case 'backspace': {
      if (state.query === '' && !state.filterActive) return continueWith(state)
      if (state.query === '') {
        return continueWith({ ...state, filterActive: false })
      }
      const query = dropLastCodePoint(state.query)
      const next = filterResumableSessions(state.sessions, query)
      return continueWith({
        ...state,
        query,
        filterActive: query !== '',
        cursor: retainCursor(focused?.id, next, state.cursor),
      })
    }
    case 'clearQuery': {
      if (state.query === '' && !state.filterActive) return continueWith(state)
      return continueWith({
        ...state,
        query: '',
        filterActive: false,
        cursor: retainCursor(focused?.id, state.sessions, state.cursor),
      })
    }
    case 'startFilter':
      if (state.filterActive) return continueWith(state)
      return continueWith({ ...state, filterActive: true })
    case 'quick': {
      if (state.filterActive || state.query !== '') {
        return stepPicker(state, { type: 'type', text: action.key }, windowSize)
      }
      const index = PICKER_QUICK_KEYS.indexOf(action.key)
      if (index < 0) return continueWith(state)
      const start = pickerWindowStart(state.cursor, filtered.length, windowSize)
      const session = filtered[start + index]
      if (session === undefined) return continueWith(state)
      return submitSession(session, state)
    }
    case 'submit': {
      const session = filtered[state.cursor]
      if (session === undefined) return continueWith(state)
      return submitSession(session, state)
    }
    case 'new':
      return { kind: 'done', result: { kind: 'new' } }
    case 'escape':
      if (state.query !== '' || state.filterActive) {
        return stepPicker(state, { type: 'clearQuery' }, windowSize)
      }
      return { kind: 'done', result: null }
    case 'cancel':
      return { kind: 'done', result: null }
  }
}

/** Map one decoded stdin chunk (or a complete CSI sequence) to actions. */
export function actionsForInput(
  text: string,
  state: Pick<SessionPickerState, 'query' | 'filterActive'> = { query: '', filterActive: false },
): SessionPickerAction[] {
  if (
    text === '\x1b[A'
    || text === '\x1bOA'
    || text === '\x10'
  ) {
    return [{ type: 'move', delta: -1 }]
  }
  if (
    text === '\x1b[B'
    || text === '\x1bOB'
    || text === '\x0e'
  ) {
    return [{ type: 'move', delta: 1 }]
  }
  if (text === '\x1b[5~') return [{ type: 'page', delta: -1 }]
  if (text === '\x1b[6~') return [{ type: 'page', delta: 1 }]
  if (text === '\x1b[H' || text === '\x1b[1~') return [{ type: 'home' }]
  if (text === '\x1b[F' || text === '\x1b[4~') return [{ type: 'end' }]
  if (text === '\x1b' || text === '\x03') return [{ type: text === '\x03' ? 'cancel' : 'escape' }]
  if (text.startsWith('\x1b')) return []

  const filtering = state.filterActive || state.query !== ''
  const actions: SessionPickerAction[] = []
  for (const char of text) {
    if (char === '\x03') {
      actions.push({ type: 'cancel' })
      continue
    }
    if (char === '\x1b') {
      actions.push({ type: 'escape' })
      continue
    }
    if (char === '\r' || char === '\n') {
      actions.push({ type: 'submit' })
      continue
    }
    if (char === '\x7f' || char === '\x08') {
      actions.push({ type: 'backspace' })
      continue
    }
    if (char === '\x15' || char === '\x17') {
      actions.push({ type: 'clearQuery' })
      continue
    }
    if (char === '\x10') {
      actions.push({ type: 'move', delta: -1 })
      continue
    }
    if (char === '\x0e') {
      actions.push({ type: 'move', delta: 1 })
      continue
    }
    if (char === '\x06') {
      actions.push({ type: 'startFilter' })
      continue
    }
    if (char === '/' && !filtering) {
      actions.push({ type: 'startFilter' })
      continue
    }
    if (char === '0' && !filtering) {
      actions.push({ type: 'new' })
      continue
    }
    if (char >= '1' && char <= '9' && !filtering) {
      actions.push({ type: 'quick', key: char })
      continue
    }
    if (char >= ' ' && char !== '\x7f') {
      actions.push({ type: 'type', text: char })
    }
  }
  return actions
}

/** Split a decoded stdin chunk into CSI/SS3 sequences and individual characters. */
export function splitPickerInput(text: string): string[] {
  const units: string[] = []
  let index = 0
  while (index < text.length) {
    if (text[index] !== '\x1b') {
      units.push(text[index] ?? '')
      index += 1
      continue
    }
    const rest = text.slice(index)
    const sequence = /^(?:\x1b\[[A-DHF]|\x1b\[[1-6]~|\x1bO[A-D]|\x1b)/u.exec(rest)?.[0]
    if (sequence === undefined) {
      units.push('\x1b')
      index += 1
      continue
    }
    units.push(sequence)
    index += sequence.length
  }
  return units
}

/**
 * Feed a decoded stdin chunk through the picker. CSI / SS3 sequences are one
 * unit; ordinary text is applied character by character so a pasted "fix 2"
 * types the digit instead of treating it as a 1-9 shortcut.
 */
export function feedPicker(
  state: SessionPickerState,
  text: string,
  windowSize = SESSION_PICKER_WINDOW,
  onAction?: (action: SessionPickerAction) => void,
): SessionPickerStep {
  let current = state
  for (const unit of splitPickerInput(text)) {
    for (const action of actionsForInput(unit, current)) {
      onAction?.(action)
      const step = stepPicker(current, action, windowSize)
      if (step.kind === 'done') return step
      current = step.state
    }
  }
  return continueWith(current)
}

/**
 * Show the picker and wait for a selection, a new-session request, or cancel.
 * Restores the terminal before resolving; an AbortSignal cancels as well.
 * @param ctx - boot context supplying sessionPersistence.
 * @param color - whether to apply ANSI colors.
 * @param signal - optional abort signal (fiber dispose) to cancel the picker.
 * @returns the selection, or null when cancelled.
 */
/** Injection seams for tests; production uses the TTY and the session index. */
export interface SessionPickerOptions {
  stdin?: NodeJS.ReadStream
  stdout?: NodeJS.WriteStream
  openPager?: typeof openResumableSessionPager
  /** The terminal to act on; defaults to reading the environment (tests inject). */
  terminalCaps?: TerminalCapabilities
  /**
   * The caller is about to become the display relay (or otherwise hand the
   * TTY to the launcher) and wants the picker to leave stdin in raw mode.
   *
   * Switching Windows ConPTY stdin back to cooked mode here and then to raw
   * again in the relay races libuv's console-read cancellation
   * (`setRawMode EPIPE`, observed by `tui-mock-probe --picker-enter`), so the
   * production launcher keeps raw mode across the handoff. The caller still
   * restores the terminal on exit; default callers keep the historical
   * restore-before-resolving contract.
   */
  keepRawForHandoff?: boolean
}

export async function showSessionPicker(
  ctx: Context,
  color: boolean,
  signal?: AbortSignal,
  options: SessionPickerOptions = {},
): Promise<SessionPickerResult> {
  if (signal?.aborted) return null

  const stdin = options.stdin ?? process.stdin
  const stdout = options.stdout ?? process.stdout
  const openPager = options.openPager ?? openResumableSessionPager
  const useAltScreen = (options.terminalCaps ?? terminalCapabilities()).alternateScreen
  const decoder = new StringDecoder('utf8')
  stdin.setRawMode(true)
  stdin.resume()
  stdout.write(`${useAltScreen ? '\x1b[?1049h' : ''}\x1b[?25l`)

  const style = (text: string, code: string): string => color ? `\x1b[${code}m${text}\x1b[0m` : text
  let state: SessionPickerState = { sessions: [], query: '', cursor: 0, filterActive: false, loading: true }
  let previousRows: string[] = []
  let previousWidth = 0
  let previousHeight = 0
  /**
   * Settled pickers must never paint again: the launcher process keeps owning
   * the TTY as the display relay, so a leaked frame would overwrite the TUI on
   * every later terminal resize.
   */
  let done = false
  /**
   * Optional probe-only trace of what actually reached the picker process and
   * what the picker did with it. Off unless `DSH_TUI_PICKER_TRACE` names a
   * file; it exists so a ConPTY/PTY probe can tell "the key never arrived"
   * apart from "the picker received it and ignored/dropped it" without
   * changing the picker's behaviour.
   */
  const tracePath = process.env.DSH_TUI_PICKER_TRACE
  const trace = (event: string, detail = ''): void => {
    if (tracePath === undefined || tracePath === '') return
    try {
      appendFileSync(tracePath, `${Date.now()} ${process.pid} ${event}${detail === '' ? '' : ` ${detail}`}\n`)
    } catch {
      // Diagnostics must never affect the picker.
    }
  }

  const paintLines = (width: number, height: number): string[] => {
    const windowSize = pickerCapacity(height)
    const filtered = filterResumableSessions(state.sessions, state.query)
    const start = pickerWindowStart(state.cursor, filtered.length, windowSize)
    const end = Math.min(filtered.length, start + windowSize)
    const lines: string[] = [
      style(truncateToWidth(t('picker.title'), width), '1'),
      '─'.repeat(width),
    ]
    const filtering = state.filterActive || state.query !== ''
    const filterLine = !filtering
      ? t('picker.filterHint')
      : t('picker.filter', { query: state.query === '' ? '▌' : `${state.query}▌` })
    lines.push(style(truncateToWidth(filterLine, width), filtering ? themeExtraToken(activeTheme(), 'accent') : themeToken(activeTheme(), 'system')))
    const more = state.more ?? 0
    lines.push(style(truncateToWidth(t('picker.count', {
      shown: filtered.length,
      total: state.sessions.length,
    }) + (more > 0 ? t('picker.countMore', { count: more }) : '')
      + (state.loading === true ? t('picker.loading') : ''), width), themeToken(activeTheme(), 'system')))
    if (filtered.length === 0) {
      // An empty list with history still unread is "loading", never "there is
      // nothing": the pager reads on by itself until it has a row or the
      // history is over.
      const empty = state.loading === true || more > 0
        ? t('picker.loadingList')
        : state.query === ''
          ? t('picker.noneYet')
          : t('picker.noMatch', { query: state.query })
      lines.push(style(truncateToWidth(empty, width), themeThresholdToken(activeTheme(), 'warn')))
    } else {
      if (start > 0) {
        lines.push(style(truncateToWidth(t('picker.moreAbove', { count: start }), width), themeToken(activeTheme(), 'system')))
      }
      for (let index = start; index < end; index += 1) {
        const session = filtered[index]
        if (session === undefined) continue
        const quick = PICKER_QUICK_KEYS[index - start]
        const focused = index === state.cursor
        const marker = focused ? '›' : ' '
        const key = quick ?? ' '
        const label = `${marker}${key}  ${session.label}`
        lines.push(style(truncateToWidth(label, width), focused ? themeExtraToken(activeTheme(), 'accent') : '1'))
        const recovery = sessionRecovery(session)
        const recoveryNote = recovery.kind === 'history'
          // No live Host is left (it exited, restarted, was replaced, or its
          // lock expired). Opening this row reads what history exists; it
          // never attaches the old process.
          ? t('picker.history')
          : recovery.kind === 'pending'
            // Identity or health was not verified. This is deliberately not
            // "attachable": the user has to confirm before any attach, and a
            // zombie is not turned into a new Host at all.
            ? session.attach?.pid === undefined
              ? t('picker.pendingNoPid', { reason: t(`picker.pendingReason.${recovery.reason}`) })
              : t('picker.pending', {
                  pid: session.attach.pid,
                  reason: t(`picker.pendingReason.${recovery.reason}`),
                })
            // The same live Host. A window the terminal confirmed is gone (or
            // one that never had a window) is reattachable in one keystroke; a
            // window that is still there is occupied and asks for takeover.
            : session.attach !== undefined && sessionAttachedElsewhere(session)
              ? t('picker.attachHeld', { pid: session.attach.pid })
              : t('picker.attachFree', { pid: session.attach?.pid ?? 0 })
        const meta = `${session.unreadable === true ? t('resume.unreadable') : ''}${formatSessionTime(session.updatedAt)} · ${session.cwd}`
        const stateSummary = `${recoveryNote === '' ? '' : `${recoveryNote} · `}${meta}`
        const detail = `[${pickerStatusBadge(session)}] ${stateSummary}`
        const detailColor = recovery.kind === 'pending'
          ? themeThresholdToken(activeTheme(), 'warn')
          : recovery.kind === 'reattach'
            ? themeThresholdToken(activeTheme(), 'ok')
            : themeToken(activeTheme(), 'system')
        lines.push(`   ${style(truncateToWidth(detail, Math.max(1, width - 3)), detailColor)}`)
      }
      if (end < filtered.length) {
        lines.push(style(truncateToWidth(t('picker.moreBelow', { count: filtered.length - end }), width), themeToken(activeTheme(), 'system')))
      } else if (more > 0) {
        // Everything read is on screen: say how to reach the rest instead of
        // reading it now. Filtering looks deeper on its own (see `pump`).
        lines.push(style(truncateToWidth(t('picker.loadMore', { count: more }), width), themeToken(activeTheme(), 'system')))
      }
    }
    const confirmLine = state.confirmTakeover !== undefined
      ? t('picker.takeoverConfirm', { pid: state.confirmTakeover.pid })
      : state.confirmPending !== undefined
        ? state.confirmPending.canAttach
          ? t('picker.pendingConfirm', {
              pid: state.confirmPending.pid ?? '?',
              reason: t(`picker.pendingReason.${state.confirmPending.reason}`),
            })
          : t('picker.pendingBlocked', {
              pid: state.confirmPending.pid ?? '?',
              reason: t(`picker.pendingReason.${state.confirmPending.reason}`),
            })
        : ''
    lines.push(confirmLine === ''
      ? ''
      // The blank separator's line is reused on purpose: the picker's capacity
      // is computed from a fixed row count, and an extra line here would push
      // the hints off a short terminal.
      : style(truncateToWidth(confirmLine, width), themeThresholdToken(activeTheme(), 'warn')))
    lines.push(style(truncateToWidth(filtering ? t('picker.hintFilter') : t('picker.hint'), width), themeExtraToken(activeTheme(), 'accent')))
    lines.push(filtering
      ? `${style('Esc', themeExtraToken(activeTheme(), 'accent'))}  ${t('picker.cancel')}`
      : `${style('0', themeExtraToken(activeTheme(), 'accent'))}  ${t('picker.new')} · ${style('Esc', themeExtraToken(activeTheme(), 'accent'))}  ${t('picker.cancel')}`)
    return lines
  }

  const render = (force = false): void => {
    if (done) return
    const width = Math.max(20, stdout.columns || 80)
    const height = Math.max(12, stdout.rows || 24)
    const paintRows = paintLines(width, height)
    const sizeChanged = force || width !== previousWidth || height !== previousHeight
    const frame = composePaintOutput({
      width,
      height,
      paintRows,
      previousRows,
      sizeChanged,
      chromeChanged: false,
      chromeStart: paintRows.length,
      cursorRow: 1,
      cursorColumn: 1,
      hideCursor: true,
    })
    if (frame !== '') stdout.write(frame)
    previousRows = paintRows
    previousWidth = width
    previousHeight = height
  }
  /** Named so cleanup() can remove this exact listener, not a look-alike. */
  const onResize = (): void => { render(true) }

  return new Promise<SessionPickerResult>((resolve) => {
    let pager: ResumableSessionPager | undefined
    let pageInFlight = false
    let escapeBuffer = ''
    // A cursor reply that outlived its probe would otherwise be typed into the
    // filter as `[17;1R` and empty the list with a query nobody wrote.
    const inputGuard = new TerminalInputGuard(text => handleKeys(text))
    let escapeTimer: ReturnType<typeof setTimeout> | undefined
    const cleanup = (result: SessionPickerResult): void => {
      if (done) return
      done = true
      trace('cleanup', result === null ? 'null' : JSON.stringify(result))
      if (escapeTimer !== undefined) clearTimeout(escapeTimer)
      inputGuard.stop()
      signal?.removeEventListener('abort', onAbort)
      stdin.removeListener('data', onData)
      stdout.removeListener('resize', onResize)
      trace('cleanup-listeners-removed')
      if (options.keepRawForHandoff !== true) {
        try {
          stdin.setRawMode(false)
        } catch {
          // The stream may already be closed during shutdown; restoring is best-effort.
        }
        trace('cleanup-raw-off')
      }
      try {
        stdin.pause()
      } catch {
        // A dying stream cannot be paused.
      }
      trace('cleanup-paused')
      try {
        // Unconditional for the same reason as the TUI teardown: a leave that is
        // skipped strands the screen, a leave that was not needed is ignored.
        stdout.write(`\x1b[0m\x1b[?25h\x1b[?1049l\n`)
      } catch {
        // The TTY may already be gone (EPIPE/ERR_STREAM_DESTROYED).
      }
      trace('cleanup-resolve')
      resolve(result)
    }
    const onAbort = (): void => {
      cleanup(null)
    }
    const applyChunk = (text: string): void => {
      trace('chunk', Buffer.from(text, 'utf8').toString('hex'))
      const windowSize = pickerCapacity(Math.max(12, stdout.rows || 24))
      const previous = state
      const actions: SessionPickerAction[] = []
      const step = feedPicker(state, text, windowSize, action => actions.push(action))
      if (step.kind === 'done') {
        cleanup(step.result)
        return
      }
      state = step.state
      if (done) return
      // Held ↑/↓ at the ends used to ED2-clear the whole screen every repeat.
      if (pickerStateUnchanged(previous, state)) {
        pump(actions, previous)
        return
      }
      render()
      pump(actions, previous)
    }
    const onData = (chunk: Buffer): void => {
      const decoded = decoder.write(chunk)
      if (decoded !== '') {
        trace('data', Buffer.from(decoded, 'utf8').toString('hex'))
        inputGuard.push(decoded)
      }
    }
    /** One decoded read, replies already removed. */
    const handleKeys = (text: string): void => {
      const combined = escapeBuffer + text
      escapeBuffer = ''
      if (escapeTimer !== undefined) {
        clearTimeout(escapeTimer)
        escapeTimer = undefined
      }

      if (
        /^\x1b\[[A-DHF]$/u.test(combined)
        || /^\x1b\[[1-6]~$/u.test(combined)
        || /^\x1bO[A-D]$/u.test(combined)
      ) {
        applyChunk(combined)
        return
      }

      if (isEscapePrefix(combined)) {
        escapeBuffer = combined
        escapeTimer = setTimeout(() => {
          escapeTimer = undefined
          const pending = escapeBuffer
          escapeBuffer = ''
          applyChunk(pending)
        }, 60)
        return
      }

      if (combined.startsWith('\x1b')) {
        // Unknown / complete escape sequence — ignore rather than cancel.
        return
      }

      applyChunk(combined)
    }
    if (signal?.aborted) {
      cleanup(null)
      return
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    try {
      stdin.on('data', onData)
      stdout.on('resize', onResize)
      render(true)
    } catch (error) {
      // A dying TTY can throw mid-setup (EPIPE). Without this the listeners
      // would outlive the picker and repaint it over the TUI, which is the
      // exact leak this handler pairing exists to prevent.
      cleanup(null)
      throw error
    }
    /**
     * Paint a page: replace the loaded rows and keep the cursor on its row.
     *
     * The rows a window holds are settled *before* the first frame. Showing the
     * lock's `attached` and then correcting it a moment later is the same
     * placeholder-then-replace the page read already refuses to do with titles:
     * the user sees 已占用, then 可接入, and has to work out which one the list
     * meant. The wait is one round trip per such row, in parallel, and only when
     * there is a live Host to ask.
     */
    const applyPage = async (page: ResumableSessionPage): Promise<void> => {
      // A page is steady by contract (every label resolved); hold back a
      // placeholder anyway, so a future reader cannot put a raw id on screen
      // that turns into a title a moment later.
      const ready = page.sessions.filter(session => session.labelPending !== true)
      const focusedId = filterResumableSessions(state.sessions, state.query)[state.cursor]?.id
      const nextFiltered = filterResumableSessions(ready, state.query)
      state = {
        ...state,
        sessions: ready,
        loading: false,
        more: page.remaining,
        cursor: retainCursor(focusedId, nextFiltered, state.cursor),
      }
      await resolveAttachedRows()
      await resolveStatusRows()
      if (done) return
      render()
    }

    /**
     * Ask about the rows whose state cannot be taken at face value.
     *
     * `attached` is the Host's word for "a relay is connected", and a cut SSH
     * link leaves that relay connected: the launcher sees no hangup until sshd
     * does (TCP keepalive, which can be hours), so the window is gone while the
     * socket still answers. Only the terminal at the far end can settle it, so
     * each such row is asked — through its Host. A definite "detached" turns the
     * row into 可重新接入, which is the ordinary reattach; a definite "attached"
     * keeps 已占用 and with it the takeover question; no answer (a Host too old
     * to know the question, a timed-out probe or a silent terminal) is health
     * unverified and becomes 待确认 rather than being guessed either way.
     */
    const resolveAttachedRows = async (): Promise<void> => {
      const rows = state.sessions.filter(session =>
        session.attach?.state === 'attached' && session.attach.health !== 'unreachable')
      if (rows.length === 0) return
      const answers = await Promise.all(rows.map(async session => ({
        session,
        verdict: await queryDisplayAttachment(String(session.attach?.sock ?? '')),
      })))
      for (const { session, verdict } of answers) {
        const attach = session.attach
        if (attach === undefined) continue
        if (verdict === 'detached') {
          // The terminal at the far end confirmed its window is gone; this is
          // the ordinary one-keystroke reattach to the same live Host.
          session.attach = { ...attach, state: 'stale', health: 'reachable' }
        } else if (verdict === 'attached') {
          session.attach = { ...attach, health: 'reachable' }
        } else {
          // No answer (older Host, timed-out probe or a silent terminal) is
          // "cannot tell", never "free": keep the row pending, not occupied and
          // not reattachable by guess.
          session.attach = { ...attach, health: 'unknown' }
        }
        session.recovery = sessionRecovery(session)
      }
    }

    /**
     * Read the independent status badge for every row on the page.
     *
     * This reuses F1: live rows ask their own Host over the read-only status
     * frame, history rows get a history-only snapshot without any probe. The
     * page is settled before the first frame, exactly like the recovery verdict,
     * so a badge never appears as `running` and then corrects itself to busy.
     */
    const resolveStatusRows = async (): Promise<void> => {
      if (state.sessions.length === 0) return
      const settledRows = await Promise.all(state.sessions.map(async session => {
        if (session.attach === undefined) {
          return { session, snapshot: historySessionStatus(session.id, { observedAt: Date.now() }) }
        }
        const attach = session.attach
        const snapshot = await probeAttachedHostStatus({
          sessionId: session.id,
          pid: attach.pid,
          sock: attach.sock,
          ...(attach.state === undefined ? {} : { state: attach.state }),
          ...(attach.identity === undefined ? {} : { identity: attach.identity }),
          ...(attach.health === undefined ? {} : { health: attach.health }),
        })
        return {
          session,
          snapshot: withObservedDisplay(snapshot, sessionAttachedElsewhere(session) ? 'attached' : 'detached'),
        }
      }))
      if (done) return
      for (const { session, snapshot } of settledRows) session.status = snapshot
    }

    const loadPage = async (): Promise<void> => {
      if (done || pager === undefined || pageInFlight) return
      pageInFlight = true
      state = { ...state, loading: true }
      render()
      try {
        const page = await pager.page(PICKER_PAGE_SIZE)
        pageInFlight = false
        if (done) return
        await applyPage(page)
        // A filter that still has fewer matches than fit on screen keeps
        // deepening; a plain page load stops here until the user asks again.
        pump([], state)
      } catch {
        // A read that failed must not leave the picker stuck on "loading…".
        pageInFlight = false
        if (done) return
        state = { ...state, loading: false, more: 0 }
        render()
      }
    }
    /**
     * The one place that decides to read more history. Called after every
     * applied input and after every page; `pickerWantsMorePage` holds the rule.
     */
    const pump = (actions: readonly SessionPickerAction[], previous: SessionPickerState): void => {
      if (done || pager === undefined) return
      const more = state.more ?? 0
      if (more <= 0) return
      if (!pickerWantsMorePage({ previous, next: state, actions, more })) return
      void loadPage()
    }
    const startListing = async (): Promise<void> => {
      let persistence = ctx.get('sessionPersistence')
      if (persistence === undefined) {
        await ctx.get('loader')?.await()
        if (done || signal?.aborted) return
        persistence = ctx.get('sessionPersistence')
      }
      if (persistence === undefined) {
        process.stderr.write(t('picker.noPersistence'))
        cleanup({ kind: 'new' })
        return
      }
      pager = await openPager(persistence, '')
      if (done || signal?.aborted) return
      // The first page is read in full before anything is painted: every row
      // on screen carries its real title, and no id is ever shown and then
      // replaced a moment later.
      const first = await pager.page(PICKER_PAGE_SIZE)
      if (done || signal?.aborted) return
      if (first.sessions.length === 0) {
        if (first.done) {
          cleanup({ kind: 'new' })
          stdout.write(t('picker.none'))
          return
        }
        // Rows exist but none is showable yet: keep reading rather than telling
        // the user their history is empty (and starting a fresh session).
        await applyPage(first)
        void loadPage()
        return
      }
      await applyPage(first)
    }
    void startListing().catch(() => {
      if (!done) cleanup({ kind: 'new' })
    })
  })
}
