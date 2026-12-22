/**
 * Runtime UI locale for the SSH TUI.
 *
 * Order: `DSH_TUI_LANG` → settings `ssh-tui.language` (`/language`) →
 * `LC_ALL` / `LC_MESSAGES` / `LANG`. Unrecognized and C/POSIX stay Chinese:
 * jump-host SSH is the default audience, and CI often runs with `LANG=C`.
 */

import z from '@deepseek-ai/schemastery'
import type { Context } from '@deepseek-ai/cordis'
import { installSettingsSection, liveField, settingsNamespace } from '../dsh-compat.js'
import { en } from './en.js'
import { zh } from './zh.js'

export type Locale = 'zh' | 'en'

export type MessageVars = Record<string, string | number>

const TABLES: Record<Locale, Record<string, string>> = { zh, en }

export const UI_LOCALE_NAMESPACE = settingsNamespace('ssh-tui')

/**
 * Fields `/language`, `/view`, `/disconnect` and `/autoapproval` persist.
 *
 * Every field is live: on 0.1.7 the section *is* this form, and only volatile
 * paths may be written (see {@link liveField}).
 */
export const UI_LOCALE_SCHEMA = z.object({
  language: liveField(z.string()),
  skipUpdate: liveField(z.string()),
  view: liveField(z.string()),
  disconnect: liveField(z.string()),
  autoApproval: liveField(z.string()),
  /** Milliseconds a leftover, finished Host waits before exiting; 0 = never. */
  idleExit: liveField(z.number()),
  /**
   * Command run once when a question starts waiting and nobody is attached.
   * Empty means off. See `question-wait.ts` for the environment it receives.
   */
  notify: liveField(z.string()),
  /** SMTP account stored beside the command; never part of the command string. */
  notifySmtpUser: liveField(z.string()),
  notifySmtpPassword: liveField(z.string()),
  /** Explicit opt-in lifecycle events; absent/false means off (0.9.2 default). */
  notifyTurnCompleted: liveField(z.boolean()),
  notifyTurnFailed: liveField(z.boolean()),
  notifyWaitingUser: liveField(z.boolean()),
})

let current: Locale = resolveLocale()

export function localeFromTag(tag: string): Locale | undefined {
  const raw = tag.trim().toLowerCase()
  if (raw === '') return undefined
  if (raw === 'chinese' || raw === '中文') return 'zh'
  if (raw === 'english') return 'en'
  const primary = raw.replace(/_/gu, '-').split(/[-.]/u)[0] ?? ''
  if (primary === 'c' || primary === 'posix') return undefined
  if (primary === 'en') return 'en'
  if (primary === 'zh') return 'zh'
  return undefined
}

/** Pick zh/en from env, optionally after a saved settings value. */
export function resolveLocale(
  env: NodeJS.ProcessEnv = process.env,
  saved?: string,
): Locale {
  const override = localeFromTag(env.DSH_TUI_LANG ?? '')
  if (override !== undefined) return override
  const fromSaved = localeFromTag(saved ?? '')
  if (fromSaved !== undefined) return fromSaved
  for (const key of ['LC_ALL', 'LC_MESSAGES', 'LANG'] as const) {
    const fromEnv = localeFromTag(env[key] ?? '')
    if (fromEnv !== undefined) return fromEnv
  }
  return 'zh'
}

export function getLocale(): Locale {
  return current
}

/**
 * The live locale listeners.
 *
 * `installUiLocale()` applies the settings document through `applySavedLocale()`,
 * which reaches `refreshLocale()`; both that and the explicit `/language` setter
 * notify here. A UI subscribes once and disposes the returned function with its
 * other listeners, so a settings change cannot leave a stale completion list.
 */
const localeListeners = new Set<(locale: Locale) => void>()

function setCurrentLocale(locale: Locale): void {
  if (locale === current) return
  current = locale
  for (const listener of localeListeners) listener(locale)
}

/** Subscribe to live locale changes; the return value releases the listener. */
export function onLocaleChange(listener: (locale: Locale) => void): () => void {
  localeListeners.add(listener)
  return () => { localeListeners.delete(listener) }
}

export function setLocale(locale: Locale): void {
  setCurrentLocale(locale)
}

export function t(key: string, vars?: MessageVars, fallback?: string): string {
  const template = TABLES[current][key] ?? TABLES.zh[key]
  if (template === undefined) return fallback ?? key
  if (vars === undefined) return template
  return template.replace(/\{(\w+)\}/gu, (whole, name: string) => {
    const value = vars[name]
    return value === undefined ? whole : String(value)
  })
}

export function refreshLocale(env: NodeJS.ProcessEnv = process.env, saved?: string): Locale {
  const next = resolveLocale(env, saved)
  setCurrentLocale(next)
  return current
}

export function applySavedLocale(raw: unknown): Locale {
  const saved = raw !== null && typeof raw === 'object' && !Array.isArray(raw)
    && typeof (raw as { language?: unknown }).language === 'string'
    ? (raw as { language: string }).language
    : undefined
  return refreshLocale(process.env, saved)
}

/** Register `$DSH_HOME/settings.yaml` `ssh-tui.language` and apply it now. */
export function installUiLocale(ctx: Context): void {
  let source = (): { language?: string } => ({})
  installSettingsSection(ctx, UI_LOCALE_NAMESPACE, UI_LOCALE_SCHEMA, {}, {
    setSource: (currentSource) => {
      source = () => currentSource() as { language?: string }
    },
    onChange: () => {
      applySavedLocale(source())
    },
  })
  applySavedLocale(source())
}

export function localeDisplayName(locale: Locale): string {
  return locale === 'en' ? t('lang.en') : t('lang.zh')
}
