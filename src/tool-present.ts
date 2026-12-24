/**
 * Tool-card presentation: headers, diffs, compact bursts, JSON bodies.
 */

import type { AskUserQuestionItem } from '@deepseek-ai/dsh-user-questions'
import {
  SIDE_BY_SIDE_GUTTER,
  diffHunks,
  diffLayout,
  diffLines,
  sideBySideRows,
  wordDiffSpans,
  type DiffLine,
} from './line-diff.js'
import { t } from './i18n/index.js'
import { displayToolName, jobAlias, looksLikeOpaqueId } from './job-label.js'
import { padToWidth, sliceCodePoints, truncate, type TextSegment, wrap } from './term-text.js'
import { firstString, parseJsonArgs, scalarText } from './json-args.js'
import {
  parsePlanTodos,
  planTitleFromMarkdown,
  todoProgressBar,
  todoProgressLabel,
  todoSummary,
  askSummary,
  TODO_STATUS_MARK,
  todoItemKind,
  planMarkdownFromArgs,
} from './plan.js'
import type { DiffDisplayLine, DisplayKind, Row, ToolDiffHunk } from './transcript-types.js'
import { activeTheme, themeExtraToken, themeToken } from './theme.js'
import { approvalProvenanceKey, approvalStateKey, type ToolApproval } from './approval-state.js'

export const SHELL_TOOL_NAMES = new Set(['bash', 'pwsh'])
export const DIFF_TOOL_NAMES = new Set(['edit', 'write', 'str_replace_editor'])
export const JOB_TOOL_NAMES = new Set(['job_list', 'job_output', 'job_kill'])

/** Format a model list compactly: show the first few entries and an ellipsis. */
export function formatModelList(models: readonly string[], max = 5): string {
  const shown = models.slice(0, max)
  const text = shown.join(', ')
  return models.length > max ? t('models.ellipsis', { text, count: models.length }) : text
}

/** Prefer the fields a human scans for; fall back to the first scalar pairs. */
export function friendlyArgsSummary(name: string, args: string): string {
  const parsed = parseJsonArgs(args)
  if (parsed === null) return sliceCodePoints(args, 120)
  const preferred = [
    'path', 'file_path', 'file', 'query', 'pattern', 'url', 'command',
    'name', 'skill', 'description', 'content', 'file_text', 'old_string', 'new_string',
    'old_str', 'new_str', 'insert_line', 'line', 'offset', 'limit',
  ]
  const parts: string[] = []
  for (const key of preferred) {
    const value = parsed[key]
    if (value === undefined || value === null || typeof value === 'object') continue
    parts.push(`${key}: ${String(value)}`)
    if (parts.length >= 3) break
  }
  if (parts.length === 0) {
    for (const [key, value] of Object.entries(parsed)) {
      const text = scalarText(value)
      if (text !== null) {
        parts.push(`${key}: ${text}`)
        if (parts.length >= 3) break
      }
    }
  }
  const summary = parts.join('  ')
  return summary === '' ? name : sliceCodePoints(summary, 160)
}
export function countDiffLines(hunks: readonly ToolDiffHunk[] | undefined): number {
  if (hunks === undefined || hunks.length === 0) return 0
  let total = 0
  for (const hunk of hunks) {
    const added = hunk.newText === '' ? 0 : hunk.newText.split('\n').length
    if (hunk.oldText === null) {
      total += added
      continue
    }
    const removed = hunk.oldText === '' ? 0 : hunk.oldText.split('\n').length
    total += added + removed
  }
  return total
}

/**
 * Added / removed line counts for a diff (`oldText: null` means a new file).
 *
 * The counts are the *diff's*, not the operands': a three-line snippet with one
 * changed line is `+1 -1`, not `+3 -3`. Counting whole operands made the card
 * header disagree with everything under it — the footer and, since the columns
 * got their colour back, the coloured rows themselves said one line had changed
 * while the header claimed the entire snippet had.
 *
 * The LCS behind `diffLines` is not free, and a paint asks for this stat on
 * every edit card it draws, so the answer is memoized on the hunk array — the
 * same array the row keeps for its whole life.
 */
const diffStatCache = new WeakMap<readonly ToolDiffHunk[], { add: number; del: number }>()

export function countDiffAddDel(hunks: readonly ToolDiffHunk[] | undefined): { add: number; del: number } {
  if (hunks === undefined) return { add: 0, del: 0 }
  const cached = diffStatCache.get(hunks)
  if (cached !== undefined) return { ...cached }
  const stat = { add: 0, del: 0 }
  for (const hunk of hunks) {
    for (const line of diffLines(hunk.oldText ?? '', hunk.newText)) {
      if (line.kind === 'add') stat.add += 1
      else if (line.kind === 'del') stat.del += 1
    }
  }
  diffStatCache.set(hunks, stat)
  return { ...stat }
}

/**
 * Per-file change counts for the compact view's collapsed line.
 *
 * The summary header says "3 files" and one total; a reader deciding whether to
 * expand needs to know *which* file moved. Files keep the order they first
 * appear in, so the line does not reshuffle as the turn progresses.
 */
export function compactFileStats(
  edits: readonly { name: string; args: string; summary?: string; diff?: readonly ToolDiffHunk[] }[],
): Array<{ path: string; add: number; del: number }> {
  const byPath = new Map<string, { path: string; add: number; del: number }>()
  for (const edit of edits) {
    const path = compactEditPath(edit).trim()
    if (path === '') continue
    const stat = countDiffAddDel(edit.diff)
    const entry = byPath.get(path)
    if (entry === undefined) {
      byPath.set(path, { path, add: stat.add, del: stat.del })
      continue
    }
    entry.add += stat.add
    entry.del += stat.del
  }
  return [...byPath.values()]
}

/**
 * The failed tools of one burst, one line each.
 *
 * A count in the header is not enough: the reader has to see *what* failed
 * without expanding, because a failure is the reason to expand at all.
 */
export function compactFailureLines(
  calls: readonly { title: string; summary?: string; status?: string }[],
): string[] {
  return calls
    .filter(call => call.status === 'error')
    .map(call => [call.title, call.summary?.trim() ?? ''].filter(part => part !== '').join('  '))
}

/**
 * Git diffstat token, deletions first like `-13 +24`. Zero parts drop out
 * (a new file shows only `+24`); empty when the diff has no counted lines.
 */
export function diffStatToken(add: number, del: number): string {
  const parts: string[] = []
  if (del > 0) parts.push(`-${del}`)
  if (add > 0) parts.push(`+${add}`)
  return parts.join(' ')
}

export const READ_TOOL_NAMES = new Set(['read'])
export const TOOL_FLIP_MS = 280

export function toolTargetPath(name: string, args: string, fallback = ''): string {
  const parsed = parseJsonArgs(args)
  if (READ_TOOL_NAMES.has(name)) {
    if (parsed === null) return fallback
    return firstString(parsed, ['path', 'file_path', 'url']) || fallback
  }
  if (DIFF_TOOL_NAMES.has(name)) {
    if (parsed === null) return fallback
    return firstString(parsed, ['file_path', 'path']) || fallback
  }
  return fallback
}

/** Path shown on a compact single-file edit summary. */
export function compactEditPath(item: {
  name: string
  args: string
  summary?: string
  diff?: readonly { path?: string }[]
}): string {
  const fromArgs = toolTargetPath(item.name, item.args)
  if (fromArgs !== '') return fromArgs
  const fromDiff = item.diff?.map(hunk => hunk.path ?? '').find(path => path !== '')
  if (fromDiff !== undefined && fromDiff !== '') return fromDiff
  const summary = item.summary?.trim() ?? ''
  return summary
}

export function sameToolPath(left: string, right: string): boolean {
  if (left === '' || right === '') return false
  const normalize = (value: string): string => value.replaceAll('\\', '/').replace(/\/+$/u, '')
  return normalize(left) === normalize(right)
}

export function countOutputLines(text: string): number {
  if (text === '') return 0
  const body = text.endsWith('\n') ? text.slice(0, -1) : text
  return body === '' ? 0 : body.split('\n').length
}

export function mergeableToolKind(name: string): 'read' | 'edit' | undefined {
  if (READ_TOOL_NAMES.has(name)) return 'read'
  if (DIFF_TOOL_NAMES.has(name)) return 'edit'
  return undefined
}

/**
 * Consecutive same-path reads (or edits) collapse onto one card.
 * A → B → C → A becomes four cards; A ×5 stays one card with repeats=5.
 */
export function canMergeToolCall(
  previous: Extract<Row, { kind: 'tool' }> | undefined,
  next: { name: string; args: string },
): previous is Extract<Row, { kind: 'tool' }> {
  if (previous === undefined) return false
  const kind = mergeableToolKind(next.name)
  if (kind === undefined || mergeableToolKind(previous.name) !== kind) return false
  const previousPath = toolTargetPath(previous.name, previous.args, previous.summary)
  const nextPath = toolTargetPath(next.name, next.args, previousPath)
  return sameToolPath(previousPath, nextPath)
}

export function compactToolGroups(tools: readonly Extract<Row, { kind: 'tool' }>[]): {
  edits: Extract<Row, { kind: 'tool' }>[]
  calls: Extract<Row, { kind: 'tool' }>[]
  failedCalls: number
} {
  const edits: Extract<Row, { kind: 'tool' }>[] = []
  const calls: Extract<Row, { kind: 'tool' }>[] = []
  for (const tool of tools) {
    if (DIFF_TOOL_NAMES.has(tool.name) || (tool.diff !== undefined && tool.diff.length > 0)) edits.push(tool)
    else calls.push(tool)
  }
  return {
    edits,
    calls,
    failedCalls: calls.filter(tool => tool.status === 'error').length,
  }
}

/**
 * Split compact-view tools into the bursts that belong with each assistant
 * reply: tools after reply N sit with that reply, until the next reply.
 */
export function compactToolBursts(rows: readonly Row[]): Array<{
  after: Extract<Row, { kind: 'assistant' }> | undefined
  groups: ReturnType<typeof compactToolGroups>
}> {
  const bursts: Array<{
    after: Extract<Row, { kind: 'assistant' }> | undefined
    tools: Extract<Row, { kind: 'tool' }>[]
  }> = []
  let current: (typeof bursts)[number] = { after: undefined, tools: [] }
  bursts.push(current)
  for (const row of rows) {
    if (row.kind === 'assistant') {
      current = { after: row, tools: [] }
      bursts.push(current)
      continue
    }
    if (row.kind === 'tool') current.tools.push(row)
  }
  return bursts
    .map(burst => ({ after: burst.after, groups: compactToolGroups(burst.tools) }))
    .filter(burst => burst.groups.calls.length > 0 || burst.groups.edits.length > 0)
}
export const SUBAGENT_TOOL_NAMES = new Set(['subagent', 'subagent_fork', 'task'])

/**
 * Tool calls that already have a dedicated transcript card (goal/change,
 * plan dock, question dialog). Showing them again as raw `get_goal` cards
 * just duplicates chrome.
 */
export const HIDDEN_TOOL_NAMES = new Set(['get_goal'])

/**
 * Tools whose card is the *question* they asked, not a generic tool card (B2.4).
 *
 * `ask_user_question` is the only one: its durable representation is the question
 * card built from the call's arguments, and drawing both was the duplicate this
 * round removes. It is a separate set from {@link HIDDEN_TOOL_NAMES} on purpose —
 * hidden means "no representation at all" (`get_goal`), while this means "the
 * representation is drawn by the question projection". A tool card that never
 * appears is a *different* decision from one whose content is shown elsewhere, and
 * the audit has to be able to tell them apart.
 */
export const QUESTION_TOOL_NAMES = new Set(['ask_user_question'])

/**
 * Tools whose card is the *artifact* they act on, not a tool card of their own.
 *
 * `exit_plan_mode` is the plan review: the plan artifact carries the reviewed body,
 * the review's outcome and the lifecycle lines, so a generic card beside all of that
 * was a third representation of one event (B2.5 §15).
 */
export const PLAN_TOOL_NAMES = new Set(['exit_plan_mode'])

const TOOL_TITLE_KEYS = [
  'edit', 'write', 'str_replace_editor', 'fetch', 'list_files', 'list', 'ls',
  'find', 'search', 'delete', 'rm', 'rename', 'mv', 'mkdir', 'skills', 'skill',
  'create_goal', 'update_goal', 'complete_goal', 'clear_goal', 'pause_goal',
  'resume_goal', 'todo_write', 'todo', 'compact', 'glob', 'grep', 'read',
  'web_search', 'web_fetch',
] as const

export function toolTitle(name: string): string {
  if (name === '' || looksLikeOpaqueId(name)) return t('card.tool')
  return t(`toolTitle.${name}`, undefined, name === 'tool' ? t('card.tool') : name)
}
export function planReviewOf(question: AskUserQuestionItem): boolean {
  return question.intent?.kind === 'plan-review' && question.detail !== undefined && question.detail !== ''
}

/** Derive the intended file change from a mutation tool's arguments. */
export function diffHunksFromArgs(name: string, argsRaw: string): ToolDiffHunk[] | null {
  const args = parseJsonArgs(argsRaw)
  if (args === null) return null
  if (name === 'edit' || name === 'write') {
    const path = typeof args.file_path === 'string' ? args.file_path : ''
    if (path === '') return null
    if (name === 'edit') {
      return [{
        path,
        oldText: typeof args.old_string === 'string' ? args.old_string : null,
        newText: typeof args.new_string === 'string' ? args.new_string : '',
      }]
    }
    return [{
      path,
      oldText: null,
      newText: typeof args.content === 'string' ? args.content : '',
    }]
  }
  if (name === 'str_replace_editor') {
    const path = typeof args.path === 'string' ? args.path : ''
    const command = typeof args.command === 'string' ? args.command : ''
    if (path === '') return null
    if (command === 'create') {
      return [{ path, oldText: null, newText: typeof args.file_text === 'string' ? args.file_text : '' }]
    }
    if (command === 'str_replace') {
      return [{
        path,
        oldText: typeof args.old_str === 'string' ? args.old_str : null,
        newText: typeof args.new_str === 'string' ? args.new_str : '',
      }]
    }
  }
  return null
}

/**
 * Validate the shell tools' argument shape.
 *
 * 0.3.0-rc.4 made Bash's `description` optional. A shell call is a real
 * command only when `command` is a non-empty string and every other field that
 * is present has the expected type: a present-but-blank/non-string description
 * is malformed and must fall back to the generic tool card rather than being
 * papered over. `description` may be absent.
 */
export interface ShellCallArgs {
  command: string
  description: string | undefined
  workdir: string | undefined
  background: boolean
}

export function shellCallArgs(name: string, args: string): ShellCallArgs | null {
  if (!SHELL_TOOL_NAMES.has(name)) return null
  const parsed = parseJsonArgs(args)
  if (parsed === null) return null
  const { command, description, timeoutMs, workdir, run_in_background: background } = parsed
  if (typeof command !== 'string' || command.trim() === '') return null
  if (timeoutMs !== undefined && (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs) || timeoutMs <= 0)) return null
  if (workdir !== undefined && typeof workdir !== 'string') return null
  if (background !== undefined && typeof background !== 'boolean') return null
  if (description !== undefined && (typeof description !== 'string' || description.trim() === '')) return null
  return {
    command,
    description,
    workdir,
    background: background === true,
  }
}

/** Whether a string is an absolute POSIX or Windows workspace path. */
export function isAbsoluteWorkspacePath(value: string): boolean {
  if (value === '') return false
  if (value.startsWith('/') || value.startsWith('\\')) return true
  return /^[A-Za-z]:[\\/]/u.test(value)
}

/**
 * Read one recorded absolute location from opaque tool-result metadata.
 * Malformed or relative metadata is ignored, never guessed into a path.
 */
export function recordedAbsolutePath(meta: unknown, field: 'path' | 'cwd' = 'cwd'): string | undefined {
  if (typeof meta !== 'object' || meta === null || Array.isArray(meta)) return undefined
  const value = (meta as Record<string, unknown>)[field]
  return typeof value === 'string' && isAbsoluteWorkspacePath(value) ? value : undefined
}

export type ShellResultMode = 'shell' | 'background' | 'generic'

/**
 * 0.3.0-rc.5 also made PowerShell's `description` optional. The presentation
 * bridge for that Host release opts into the pwsh one-shot result path instead
 * of changing the behaviour of the nine previously admitted Hosts.
 */
export const RC5_COMPAT_HOST = '0.3.0-rc.5'

/** Context the transcript fold has for a settled shell result. */
export interface ShellResultContext {
  /** Rendered result text, which may carry the foreground-promotion marker. */
  output?: string
  /** Exact running Host version, when the caller knows it. */
  hostVersion?: string
  /**
   * The durable job registered for this same tool call that has not settled
   * yet, when the session log provided one. The promotion marker's job id is
   * only trusted when it matches this independently recorded identity; text
   * printed by a command is never authority for a background job.
   */
  activeJobId?: string
}

/**
 * Extract the job id a promotion-shaped marker at the very end of a result
 * claims. The marker shape is 0.3.0-rc.5's
 * `[still running after <timeoutMs>ms; moved to background job <id>]`; a
 * command can print the same text, so this is only a claim until paired with
 * a durable job registration for the same call.
 */
export function promotedForegroundJobId(output: unknown): string | undefined {
  if (typeof output !== 'string') return undefined
  const match = /\[still running after \d+ms; moved to background job ([^\]\r\n]+)\]\s*$/u.exec(output)
  return match?.[1] === undefined ? undefined : match[1]
}

/**
 * Whether a settled foreground shell result is the promotion acknowledgement
 * for a durable job registered to this exact call. 0.3.0-rc.5 renders the
 * marker above at the end of a promoted result; a separate `job/registered`
 * event linked by the tool call id is the authority that the job exists.
 * Both identities must agree. Without that association the caller presents
 * the text conservatively instead of inventing a background job or exit code.
 */
export function isPromotedForegroundResult(output: unknown, activeJobId?: unknown): boolean {
  if (typeof activeJobId !== 'string' || activeJobId === '') return false
  return promotedForegroundJobId(output) === activeJobId
}

/**
 * How a settled Bash/PowerShell result should be presented.
 *
 * A present description keeps the existing shell-card behavior. When Bash
 * omits `description` (0.3.0-rc.4), only an absolute recorded result `cwd`
 * identifies a one-shot command; without it the result is generic to avoid
 * inferring an exit status for a persistent shell. A background shell result
 * is a job acknowledgement, not an exit status.
 */
export function shellResultMode(
  name: string,
  args: string,
  meta: unknown,
  context: ShellResultContext = {},
): { mode: ShellResultMode; cwd?: string } {
  const call = shellCallArgs(name, args)
  if (call === null) return { mode: 'generic' }
  const resultCwd = recordedAbsolutePath(meta, 'cwd')
  const rc5 = context.hostVersion === RC5_COMPAT_HOST
  const cwd = resultCwd ?? call.workdir
  if (call.background) return { mode: 'background', ...(cwd === undefined ? {} : { cwd }) }
  const markerJobId = rc5 ? promotedForegroundJobId(context.output) : undefined
  const promoted = rc5 && isPromotedForegroundResult(context.output, context.activeJobId)
  if (markerJobId !== undefined && !promoted) {
    // The text looks like a promotion acknowledgement, but no still-open job
    // registered to this call confirms it. Do not infer a background job OR a
    // shell exit status from command-authored text: present a generic card
    // with the recorded output unchanged.
    return { mode: 'generic' }
  }
  if (call.description === undefined) {
    const oneShot = resultCwd !== undefined && (name === 'bash' || (rc5 && name === 'pwsh'))
    if (!oneShot && !promoted) return { mode: 'generic' }
  }
  if (promoted) return { mode: 'background', ...(cwd === undefined ? {} : { cwd }) }
  return { mode: 'shell', ...(cwd === undefined ? {} : { cwd }) }
}

/** One-line friendly tool-call presentation (command / path / arg summary). */
export function presentToolCall(name: string, args: string): {
  title: string
  summary: string
  command?: string
  cwd?: string
  background?: boolean
  diff?: ToolDiffHunk[]
} {
  const parsed = parseJsonArgs(args)
  if (SHELL_TOOL_NAMES.has(name)) {
    const call = shellCallArgs(name, args)
    if (call !== null) {
      return {
        title: toolTitle(name),
        summary: `$ ${call.command}`,
        command: call.command,
        cwd: call.workdir,
        ...(call.background ? { background: true } : {}),
      }
    }
  }
  if (DIFF_TOOL_NAMES.has(name)) {
    const diff = diffHunksFromArgs(name, args)
    const path = diff?.[0]?.path
    return {
      title: toolTitle(name),
      summary: path ?? friendlyArgsSummary(name, args),
      ...diff === null || diff === undefined ? {} : { diff },
    }
  }
  if (SUBAGENT_TOOL_NAMES.has(name)) {
    const description = typeof parsed?.description === 'string' ? parsed.description.trim() : ''
    return {
      title: toolTitle(name === 'subagent_fork' ? 'subagent_fork' : 'subagent'),
      summary: description === '' ? friendlyArgsSummary(name, args) : description,
    }
  }
  if (name === 'todo_write' || name === 'todo') {
    return { title: toolTitle('todo_write'), summary: todoSummary(parsed) }
  }
  if (name === 'ask_user_question') {
    return { title: toolTitle('ask_user_question'), summary: askSummary(parsed) }
  }
  if (name === 'exit_plan_mode') {
    const plan = typeof parsed?.plan === 'string' ? parsed.plan : ''
    return { title: toolTitle('exit_plan_mode'), summary: planTitleFromMarkdown(plan) ?? t('plan.waitConfirm') }
  }
  if (name === 'update_goal' || name === 'create_goal') {
    const action = typeof parsed?.action === 'string' ? parsed.action.trim() : ''
    const objective = typeof parsed?.objective === 'string' ? parsed.objective.trim() : ''
    const titleKey = name === 'create_goal' || action === 'create' || action === 'set'
      ? 'create_goal'
      : action === 'pause' ? 'pause_goal'
        : action === 'resume' ? 'resume_goal'
          : action === 'clear' ? 'clear_goal'
            : action === 'complete' ? 'complete_goal'
              : 'update_goal'
    return { title: toolTitle(titleKey), summary: objective || action || friendlyArgsSummary(name, args) }
  }
  if (name === 'get_goal') {
    return { title: toolTitle('get_goal'), summary: friendlyArgsSummary(name, args) }
  }
  if (name === 'skill' || name === 'skills') {
    const skill = typeof parsed?.name === 'string' ? parsed.name.trim()
      : typeof parsed?.skill === 'string' ? parsed.skill.trim()
        : typeof parsed?.id === 'string' ? parsed.id.trim()
          : ''
    return { title: toolTitle('skill'), summary: skill || friendlyArgsSummary(name, args) }
  }
  if (name === 'read') {
    const path = typeof parsed?.path === 'string' ? parsed.path
      : typeof parsed?.file_path === 'string' ? parsed.file_path
        : typeof parsed?.url === 'string' ? parsed.url
          : ''
    return { title: toolTitle('read'), summary: path || friendlyArgsSummary(name, args) }
  }
  if (name === 'grep') {
    const pattern = typeof parsed?.pattern === 'string' ? parsed.pattern : ''
    const path = typeof parsed?.path === 'string' ? parsed.path : ''
    return { title: toolTitle('grep'), summary: [pattern, path].filter(Boolean).join('  ') || friendlyArgsSummary(name, args) }
  }
  if (name === 'glob') {
    const pattern = typeof parsed?.pattern === 'string' ? parsed.pattern
      : typeof parsed?.glob_pattern === 'string' ? parsed.glob_pattern
        : ''
    return { title: toolTitle('glob'), summary: pattern || friendlyArgsSummary(name, args) }
  }
  if (name === 'web_search') {
    const query = typeof parsed?.query === 'string' ? parsed.query : typeof parsed?.q === 'string' ? parsed.q : ''
    return { title: toolTitle('web_search'), summary: query || friendlyArgsSummary(name, args) }
  }
  if (name === 'web_fetch') {
    const url = typeof parsed?.url === 'string' ? parsed.url : ''
    return { title: toolTitle('web_fetch'), summary: url || friendlyArgsSummary(name, args) }
  }
  if (JOB_TOOL_NAMES.has(name)) {
    // The native `job_id: bash-1` argument reads as a field dump; lead with the
    // job's stable alias instead, keeping the id addressable after it.
    const jobId = typeof parsed?.job_id === 'string' ? parsed.job_id.trim()
      : typeof parsed?.id === 'string' ? parsed.id.trim()
        : ''
    if (jobId === '') return { title: toolTitle(name), summary: '' }
    const alias = jobAlias(jobId)
    return { title: toolTitle(name), summary: alias === undefined ? `#${jobId}` : `${alias} · #${jobId}` }
  }
  return { title: toolTitle(name), summary: friendlyArgsSummary(name, args) }
}

/** Validate a tool/result meta payload's structured diff, mirroring the web card. */
export function diffMetaDiffs(meta: unknown): ToolDiffHunk[] | null {
  if (typeof meta !== 'object' || meta === null) return null
  const diffs = (meta as { diffs?: unknown }).diffs
  if (!Array.isArray(diffs) || diffs.length === 0) return null
  const out: ToolDiffHunk[] = []
  for (const hunk of diffs) {
    if (typeof hunk !== 'object' || hunk === null) return null
    const { path, oldText, newText } = hunk as Record<string, unknown>
    if (typeof path !== 'string' || typeof newText !== 'string') return null
    if (oldText !== null && typeof oldText !== 'string') return null
    out.push({ path, oldText: oldText as string | null, newText })
  }
  return out
}

/** Split one diff side into content lines (trailing newline is a terminator). */
export function diffContentLines(text: string): string[] {
  if (text === '') return []
  const body = text.endsWith('\n') ? text.slice(0, -1) : text
  return body.split('\n')
}

export type { DiffDisplayLine } from './transcript-types.js'

/** Cap one flat diff/body row list to `maxLines` while preserving the final line. */
export function capDisplayLines(lines: readonly DiffDisplayLine[], maxLines: number): DiffDisplayLine[] {
  const budget = Math.max(1, Math.floor(maxLines))
  if (lines.length <= budget) return [...lines]
  const omitted = lines.length - budget + 1
  const marker: DiffDisplayLine = { kind: 'tool-result', text: `… ${omitted} more line(s) …` }
  if (budget === 1) return [marker]
  return [...lines.slice(0, budget - 2), marker, ...lines.slice(-1)]
}

/** Running / ok / error → theme token for the status dot and status word only. */
export function toolStateColor(status: 'running' | 'ok' | 'error' | undefined): string {
  const theme = activeTheme()
  if (status === 'ok') return themeExtraToken(theme, 'tool-ok')
  if (status === 'error') return themeToken(theme, 'error')
  return themeExtraToken(theme, 'tool-running')
}

export function toolStateLabel(status: 'running' | 'ok' | 'error' | undefined): string {
  if (status === 'ok') return 'ok'
  if (status === 'error') return 'error'
  return 'running…'
}

/** Header + SGR spans: default title, dim operand, colored ●. `[ok]` is omitted — the green dot is enough. */
export function buildToolHeader(input: {
  focused: boolean
  expanded: boolean
  title: string
  summary: string
  status?: 'running' | 'ok' | 'error'
  command?: string
  signal?: string
  exitCode?: number
  spinner?: string
  flipping?: boolean
  diffStat?: { add: number; del: number }
  /**
   * The approval that guarded this call (B2.4), when one did.
   *
   * It rides on the title — right after the tool's own name — rather than at the
   * end of the row: the tail is what a narrow terminal truncates first, and a card
   * whose whole point is "this needed a decision" must not be the one card that
   * loses it. It is also the only place the state is shown, since approval no
   * longer writes a row of its own.
   */
  approval?: ToolApproval
}): { plain: string; segments: TextSegment[] } {
  const running = input.status === undefined || input.status === 'running'
  const stateToken = input.status === 'ok' ? '' : `[${toolStateLabel(input.status)}]`
  const exit = !running && input.command !== undefined
    ? input.signal !== undefined
      ? t('tool.signal', { signal: input.signal })
      : (input.exitCode ?? 0) !== 0
        ? t('tool.exitCode', { code: input.exitCode ?? 0 })
        : ''
    : ''
  const spinner = input.spinner ?? ''
  const prefix = input.focused ? '▶ ' : '  '
  const flipping = input.flipping === true
  const marker = flipping ? '◇' : input.expanded ? '▾' : '▸'
  const lead = `${prefix}${marker} ● ${input.title}`
  // The summary is a *row*: a `bash` call hands over the command as written, so a
  // heredoc arrives with its newlines intact and would break the frame's absolute
  // row addressing (see `truncateToWidth`). Collapsed here rather than at paint time
  // so the colour offsets below are computed against the text that is actually
  // drawn.
  const summary = input.summary.replace(/\s+/gu, ' ').trim()
  const summaryText = summary === '' ? '' : `  ${summary}`
  const statToken = input.diffStat === undefined ? '' : diffStatToken(input.diffStat.add, input.diffStat.del)
  const statText = statToken === '' ? '' : `  ${statToken}`
  const stateGap = stateToken === '' ? '' : '  '
  const tail = `${stateGap}${stateToken}${exit}${spinner}`
  const approvalChip = input.approval === undefined ? '' : approvalChipText(input.approval)
  const approvalText = approvalChip === '' ? '' : `  ${approvalChip}`
  const plain = `${lead}${approvalText}${summaryText}${statText}${tail}`
  const stateCode = toolStateColor(input.status)
  const dotIndex = lead.indexOf('●')
  const stateIndex = stateToken === '' ? -1 : lead.length + approvalText.length + summaryText.length + statText.length + stateGap.length
  const segments: TextSegment[] = []
  if (flipping) {
    const markerIndex = prefix.length
    segments.push({ start: markerIndex, end: markerIndex + marker.length, sgr: themeExtraToken(activeTheme(), 'accent') })
  }
  if (dotIndex >= 0) segments.push({ start: dotIndex, end: dotIndex + '●'.length, sgr: stateCode })
  if (approvalText.length > 0) {
    segments.push({
      start: lead.length,
      end: lead.length + approvalText.length,
      sgr: themeExtraToken(activeTheme(), input.approval?.state === 'rejected' ? 'accent' : 'tool-ok'),
    })
  }
  if (summaryText.length > 0) {
    segments.push({ start: lead.length + approvalText.length, end: lead.length + approvalText.length + summaryText.length, sgr: themeToken(activeTheme(), 'system') })
  }
  if (statToken !== '') {
    // Git diffstat colors: deletions red, additions green. The token sits
    // two cells after the summary, deletions before the joining space.
    const statStart = lead.length + approvalText.length + summaryText.length + 2
    const delEnd = statToken.indexOf(' +')
    if (statToken.startsWith('-')) {
      segments.push({
        start: statStart,
        end: statStart + (delEnd === -1 ? statToken.length : delEnd),
        sgr: themeToken(activeTheme(), 'error'),
      })
    }
    if (delEnd !== -1) {
      const addStart = statStart + delEnd + 1
      segments.push({ start: addStart, end: statStart + statToken.length, sgr: themeExtraToken(activeTheme(), 'tool-ok') })
    }
  }
  if (stateIndex >= 0) {
    segments.push({ start: stateIndex, end: stateIndex + stateToken.length + exit.length, sgr: stateCode })
  } else if (exit !== '') {
    const exitIndex = lead.length + approvalText.length + summaryText.length + statText.length
    segments.push({ start: exitIndex, end: exitIndex + exit.length, sgr: stateCode })
  }
  if (spinner !== '') {
    const spinnerStart = (stateIndex >= 0 ? stateIndex + stateToken.length + exit.length : lead.length + approvalText.length + summaryText.length + statText.length + exit.length)
    segments.push({
      start: spinnerStart,
      end: plain.length,
      sgr: themeToken(activeTheme(), 'system'),
    })
  }
  return { plain, segments: segments.filter(segment => segment.end > segment.start) }
}

/**
 * The title chip: the state, and — when the reader is being told something
 * weaker — why they can trust it less.
 *
 * `live` and `durable` are the same fact at two moments (a person decided, and
 * the log still says so), so they print the state alone. `policy` adds `auto`,
 * and `inferred` says so: a resume that found only the Harness's refusal sentence
 * in a tool result is a reading, and the card has to admit it.
 */
export function approvalChipText(approval: ToolApproval): string {
  const state = t(approvalStateKey(approval.state))
  const note = approvalProvenanceKey(approval)
  return note === undefined ? state : `${state}·${t(note)}`
}

/** How many terminal rows a tool body occupies after wrapping. */
export function wrappedToolBodyLineCount(
  lines: readonly { text: string }[],
  width: number,
): number {
  const inner = Math.max(1, width - 2)
  let count = 0
  for (const line of lines) {
    count += Math.max(1, wrap(line.text, inner).length)
  }
  return count
}

/**
 * True when the full tool body plus a one-line header fits in the workspace
 * (the rows between the title bar and the input chrome). Oversized bodies
 * open a dedicated inspect overlay instead of dumping into the transcript.
 */
export function toolBodyFitsWorkspace(bodyLines: number, workspaceRows: number): boolean {
  return bodyLines + 1 <= Math.max(1, workspaceRows)
}

/**
 * Flatten hunks into a line diff with context, plus the counts footer.
 *
 * The card printed every old line as `-` and every new line as `+` — a one-line
 * change in a hundred-line file became two hundred rows. Changed lines are now
 * paired with their context, distant changes are separate runs with the gap
 * counted, and a replaced pair emphasises the characters that differ. When the
 * whole thing cannot fit the card's budget, the counts and a pointer to the full
 * view are what remain: a truncated diff is worse than none.
 * @param diffs - the tool's hunks.
 * @param maxLines - the card body budget.
 * @returns display lines, at most `maxLines` of them.
 */
export function renderToolDiff(diffs: ToolDiffHunk[], maxLines: number, width?: number): DiffDisplayLine[] {
  const paths = new Set<string>()
  let added = 0
  let removed = 0
  const perHunk: Array<{ hunk: ToolDiffHunk; lines: DiffLine[] }> = []
  for (const hunk of diffs) {
    paths.add(hunk.path)
    const diff = diffLines(hunk.oldText ?? '', hunk.newText)
    added += diff.filter(line => line.kind === 'add').length
    removed += diff.filter(line => line.kind === 'del').length
    perHunk.push({ hunk, lines: diff })
  }
  const footer = `└ +${added} -${removed} · ${paths.size} file${paths.size === 1 ? '' : 's'}`
  // Three lines of context read better, one line still shows the change, and
  // bare changed lines fit almost any budget. Only when even those do not does
  // the card give up the body: collapsing a one-line change because the budget
  // is small would hide exactly what was asked for.
  for (const context of [DIFF_CONTEXT_LINES, 1, 0]) {
    const rows = width !== undefined && diffLayout(width) === 'side-by-side'
      ? paintHunksSideBySide(perHunk, context, width)
      : paintHunks(perHunk, context)
    if (rows.length + 1 <= maxLines) {
      return capDisplayLines([...rows, { kind: 'tool-result', text: footer }], maxLines)
    }
  }
  const head: DiffDisplayLine[] = [...paths]
    .slice(0, Math.max(0, maxLines - 2))
    .map(path => ({ kind: 'diff-path' as const, text: path }))
  return capDisplayLines([
    ...head,
    { kind: 'tool-result', text: footer },
    { kind: 'tool-result', text: t('diff.enterFull') },
  ], maxLines)
}

/**
 * The diff rows with the two columns of a wide terminal.
 *
 * A paired row is a removal on the left and an addition on the right at the
 * same time, so it carries one role *per column* (`columns`) instead of one kind
 * for the row — the painter colours each side on its own and leaves the gutter
 * alone. A row with a single side is wholly that change, and a context row,
 * which reads the same on both sides, stays neutral. The `-`/`+` markers inside
 * each column still carry the meaning on a terminal without colour.
 */
function paintHunksSideBySide(
  perHunk: readonly { hunk: ToolDiffHunk; lines: DiffLine[] }[],
  context: number,
  width: number,
): DiffDisplayLine[] {
  const column = Math.max(20, Math.floor((width - 2 - SIDE_BY_SIDE_GUTTER.length) / 2))
  const rows: DiffDisplayLine[] = []
  let prevPath: string | undefined
  for (const { hunk, lines } of perHunk) {
    rows.push(hunk.path === prevPath
      ? { kind: 'diff-path', text: '⋯' }
      : { kind: 'diff-path', text: hunk.path })
    prevPath = hunk.path
    for (const run of diffHunks(lines, context)) {
      if (context > 0 && run.omittedBefore > 0) {
        rows.push({ kind: 'tool-result', text: t('diff.omitted', { count: run.omittedBefore }) })
      }
      for (const row of sideBySideRows(run.lines)) {
        const left = padToWidth(row.left, column)
        const text = `${left}${SIDE_BY_SIDE_GUTTER}${row.right}`
        const spans = [
          ...row.leftSpans,
          ...row.rightSpans.map(span => ({ start: span.start + column + SIDE_BY_SIDE_GUTTER.length, end: span.end + column + SIDE_BY_SIDE_GUTTER.length })),
        ]
        // A side with no line of its own gets no colour: a removal is red where
        // the removal is, an addition green where the addition is, and the
        // blank half of a one-sided change stays neutral instead of turning the
        // whole row into a bar with nothing in it.
        const columns = [
          ...(row.context || row.left === '' ? [] : [{ start: 0, end: column, kind: 'diff-del' as const }]),
          ...(row.context || row.right === ''
            ? []
            : [{ start: column + SIDE_BY_SIDE_GUTTER.length, end: text.length, kind: 'diff-add' as const }]),
        ]
        rows.push({
          kind: 'tool-result',
          text,
          ...(spans.length === 0 ? {} : { spans }),
          ...(columns.length === 0 ? {} : { columns }),
        })
      }
    }
  }
  return rows
}

/** The diff rows for one context width, without the footer. */
function paintHunks(
  perHunk: readonly { hunk: ToolDiffHunk; lines: DiffLine[] }[],
  context: number,
): DiffDisplayLine[] {
  // With no context there is nothing to say about skipped lines either: the
  // point of this width is that the change itself still fits.
  const markers = context > 0
  const rows: DiffDisplayLine[] = []
  let prevPath: string | undefined
  for (const { hunk, lines } of perHunk) {
    rows.push(hunk.path === prevPath
      ? { kind: 'diff-path', text: '⋯' }
      : { kind: 'diff-path', text: hunk.path })
    prevPath = hunk.path
    for (const run of diffHunks(lines, context)) {
      if (markers && run.omittedBefore > 0) {
        rows.push({ kind: 'tool-result', text: t('diff.omitted', { count: run.omittedBefore }) })
      }
      for (let at = 0; at < run.lines.length; at += 1) {
        const line = run.lines[at]
        if (line === undefined) continue
        if (line.kind === 'same') {
          rows.push({ kind: 'tool-result', text: `  ${line.text}` })
          continue
        }
        const partner = line.kind === 'del' ? run.lines[at + 1] : run.lines[at - 1]
        const spans = line.kind === 'del' && partner?.kind === 'add'
          ? wordDiffSpans(line.text, partner.text).old
          : line.kind === 'add' && partner?.kind === 'del'
            ? wordDiffSpans(partner.text, line.text).new
            : []
        rows.push({
          kind: line.kind === 'add' ? 'diff-add' : 'diff-del',
          text: `${line.kind === 'add' ? '+' : '-'} ${line.text}`,
          ...(spans.length === 0 ? {} : { spans: spans.map(span => ({ start: span.start + 2, end: span.end + 2 })) }),
        })
      }
    }
  }
  return rows
}


const DIFF_CONTEXT_LINES = 3

/** Keys whose multiline strings render as indented content blocks. */
const LONG_TEXT_KEYS = new Set([
  'program', 'content', 'file_text', 'new_string', 'old_string',
  'plan', 'markdown', 'details', 'description', 'text',
])

const JSON_STRING_CAP = 400
const JSON_MAX_DEPTH = 16
const JSON_MAX_ENTRIES = 60

/** Convert any parsed JSON value into readable indented display lines. */
export function friendlyJsonLines(value: unknown, depth = 0): string[] {
  const pad = '  '.repeat(depth)
  if (value === null) return [`${pad}null`]
  if (typeof value === 'string') {
    const capped = value.length > JSON_STRING_CAP ? `${value.slice(0, JSON_STRING_CAP)}…` : value
    return [`${pad}${capped}`]
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return [`${pad}${String(value)}`]
  }
  if (depth >= JSON_MAX_DEPTH) {
    return [`${pad}…`]
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return [`${pad}[]`]
    const shown = value.slice(0, JSON_MAX_ENTRIES)
    const lines: string[] = []
    for (const item of shown) {
      if (item !== null && typeof item === 'object') {
        lines.push(`${pad}-`)
        lines.push(...friendlyJsonLines(item, depth + 1))
      } else {
        lines.push(`${pad}- ${friendlyJsonLines(item, 0)[0] ?? ''}`)
      }
    }
    if (value.length > shown.length) lines.push(`${pad}… ${value.length - shown.length} more item(s)`)
    return lines
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
    if (entries.length === 0) return [`${pad}{}`]
    const shown = entries.slice(0, JSON_MAX_ENTRIES)
    const lines: string[] = []
    for (const [key, item] of shown) {
      if (typeof item === 'string' && item.includes('\n') && LONG_TEXT_KEYS.has(key)) {
        const contentLines = item.split('\n')
        lines.push(`${pad}${key}:`)
        for (const contentLine of contentLines.slice(0, 80)) {
          lines.push(`${pad}  │ ${contentLine}`)
        }
        if (contentLines.length > 80) {
          lines.push(`${pad}  … ${contentLines.length - 80} more line(s)`)
        }
      } else if (item !== null && typeof item === 'object') {
        lines.push(`${pad}${key}:`)
        lines.push(...friendlyJsonLines(item, depth + 1))
      } else {
        const scalar = friendlyJsonLines(item, 0)[0] ?? ''
        lines.push(`${pad}${key}: ${scalar}`)
      }
    }
    if (entries.length > shown.length) lines.push(`${pad}… ${entries.length - shown.length} more field(s)`)
    return lines
  }
  return [`${pad}${String(value)}`]
}

/** Minimal tool-row shape the expanded-body renderer reads. */
export interface ToolBodySource {
  name?: string
  diff?: ToolDiffHunk[]
  command?: string
  status?: 'running' | 'ok' | 'error'
  output: string
  args: string
}

/** Try to parse a result body as one JSON document, when it looks like one. */
export function parseJsonBody(text: string): unknown | null {
  const trimmed = text.trim()
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return null
  try {
    return JSON.parse(trimmed) as unknown
  } catch {
    return null
  }
}

/**
 * The expanded body of one tool card: diffs and shell output keep their
 * dedicated views; every other tool's JSON arguments and JSON result are
 * converted into readable indented content instead of raw JSON text.
 */
export function toolBodyLines(row: ToolBodySource, maxLines: number, width?: number): DiffDisplayLine[] {
  const unlimited = !Number.isFinite(maxLines) || maxLines >= Number.MAX_SAFE_INTEGER
  if (row.diff !== undefined && row.diff.length > 0) {
    // File-edit diffs are never truncated in the card: omitting hunks would
    // hide the exact code change the model applied. `maxLines` only governs
    // shell and generic JSON output bodies (and the inspect overlay).
    return renderToolDiff(row.diff, unlimited ? Number.MAX_SAFE_INTEGER : maxLines, width)
  }
  if (row.command !== undefined) {
    const out: DiffDisplayLine[] = []
    if (row.output !== '') {
      const text = unlimited ? row.output : truncate(row.output, maxLines)
      for (const line of text.split('\n')) {
        out.push({ kind: 'tool-result', text: line })
      }
    } else if (row.status !== 'running' && row.status !== undefined) {
      out.push({ kind: 'tool-result', text: t('tool.noOutput') })
    }
    return out
  }

  const specialized = specializedToolBody(row, unlimited ? Number.MAX_SAFE_INTEGER : maxLines)
  if (specialized !== null) {
    return unlimited ? specialized : capDisplayLines(specialized, maxLines)
  }

  const out: DiffDisplayLine[] = []
  const args = parseJsonArgs(row.args)
  if (args !== null && Object.keys(args).length > 0) {
    out.push({ kind: 'diff-path', text: t('tool.args') })
    for (const line of friendlyJsonLines(args)) {
      out.push({ kind: 'tool-result', text: line })
    }
  }
  if (row.output !== '') {
    out.push({ kind: 'diff-path', text: t('tool.result') })
    const parsed = parseJsonBody(row.output)
    if (parsed !== null) {
      for (const line of friendlyJsonLines(parsed)) {
        out.push({ kind: 'tool-result', text: line })
      }
    } else {
      const text = unlimited ? row.output : truncate(row.output, maxLines)
      for (const line of text.split('\n')) {
        out.push({ kind: 'tool-result', text: line })
      }
    }
  }
  return unlimited ? out : capDisplayLines(out, maxLines)
}

export interface NamedToolBodySource extends ToolBodySource {
  name?: string
}

export function specializedToolBody(row: NamedToolBodySource, maxLines = Number.MAX_SAFE_INTEGER): DiffDisplayLine[] | null {
  const name = row.name ?? ''
  const args = parseJsonArgs(row.args)
  const unlimited = !Number.isFinite(maxLines) || maxLines >= Number.MAX_SAFE_INTEGER
  const take = (text: string, fallback: number): string =>
    unlimited ? text : truncate(text, Math.min(maxLines, fallback))
  if (name === 'todo_write' || name === 'todo') {
    const todos = parsePlanTodos(args ?? row.args)
    // The bar leads: the counts alone make the reader do the division, and the
    // header is the one line that is always visible when the card is collapsed.
    const label = todoProgressLabel(todos)
    const header = todos.length === 0 ? t('todo.list') : `${todoProgressBar(todos)} ${label}`
    const out: DiffDisplayLine[] = [{ kind: 'diff-path', text: header }]
    if (todos.length === 0) {
      out.push({ kind: 'tool-result', text: t('todo.empty') })
    } else {
      for (const item of todos) {
        out.push({ kind: todoItemKind(item.status), text: `${TODO_STATUS_MARK[item.status]} ${item.content}` })
      }
    }
    return out
  }
  if (name === 'exit_plan_mode') {
    const markdown = planMarkdownFromArgs(args ?? row.args) ?? ''
    const out: DiffDisplayLine[] = [{ kind: 'diff-path', text: planTitleFromMarkdown(markdown) ?? t('plan.reviewing') }]
    if (markdown === '') {
      out.push({ kind: 'tool-result', text: t('plan.emptyBody') })
    } else {
      for (const line of markdown.split('\n')) {
        out.push({ kind: 'assistant', text: line })
      }
    }
    return out
  }
  if (name === 'read' && args !== null) {
    const path = firstString(args, ['path', 'file_path', 'url'])
    const out: DiffDisplayLine[] = []
    if (path !== '') out.push({ kind: 'diff-path', text: path })
    const offset = typeof args.offset === 'number' ? args.offset : undefined
    const limit = typeof args.limit === 'number' ? args.limit : undefined
    if (offset !== undefined || limit !== undefined) {
      out.push({ kind: 'tool-result', text: `offset ${offset ?? 1}${limit === undefined ? '' : ` · limit ${limit}`}` })
    }
    if (row.output !== '') {
      for (const line of take(row.output, 40).split('\n')) {
        out.push({ kind: 'tool-result', text: line })
      }
    } else if (row.status === 'running') {
      out.push({ kind: 'tool-result', text: t('tool.reading') })
    }
    return out.length > 0 ? out : null
  }
  if ((name === 'grep' || name === 'glob') && args !== null) {
    const pattern = firstString(args, ['pattern', 'glob_pattern', 'query'])
    const path = firstString(args, ['path', 'glob'])
    const out: DiffDisplayLine[] = [{ kind: 'diff-path', text: [pattern, path].filter(Boolean).join('  ') || name }]
    if (row.output !== '') {
      for (const line of take(row.output, 30).split('\n')) {
        out.push({ kind: 'tool-result', text: line })
      }
    }
    return out
  }
  if ((name === 'web_search' || name === 'web_fetch') && args !== null) {
    const query = firstString(args, ['query', 'q', 'url'])
    const out: DiffDisplayLine[] = [{ kind: 'diff-path', text: query || name }]
    if (row.output !== '') {
      for (const line of take(row.output, 24).split('\n')) {
        out.push({ kind: 'assistant', text: line })
      }
    }
    return out
  }
  if (name === 'update_goal' || name === 'create_goal' || name === 'get_goal') {
    const objective = args === null ? '' : firstString(args, ['objective', 'goal'])
    const action = args === null ? '' : firstString(args, ['action'])
    const out: DiffDisplayLine[] = []
    if (action !== '') out.push({ kind: 'diff-path', text: action })
    if (objective !== '') out.push({ kind: 'assistant', text: objective })
    if (row.output !== '') {
      for (const line of take(row.output, 12).split('\n')) {
        out.push({ kind: 'tool-result', text: line })
      }
    }
    return out.length > 0 ? out : null
  }
  return null
}

/** Recover the shell tools' exit marker, mirroring @deepseek-ai/dsh-shell/render. */
export function parseExitStatus(text: string): {
  body: string
  exitCode?: number
  signal?: string
} {
  const signal = /\n\[killed by signal: ([^\]\n]+)\]$/.exec(text)
  if (signal?.[1] !== undefined) {
    return { body: text.slice(0, signal.index), signal: signal[1] }
  }
  const exit = /\n\[exit code: (\d+)\]$/.exec(text)
  if (exit?.[1] !== undefined) {
    return { body: text.slice(0, exit.index), exitCode: Number(exit[1]) }
  }
  return { body: text, exitCode: 0 }
}
