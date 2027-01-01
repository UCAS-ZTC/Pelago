// Pure window-selection and local reset-time formatting helpers for Pelago's model quota card.
import type { Translate } from '@/i18n/use-translate'
import {
  getTopScopedSection,
  primarySections,
  shortUsageLabel,
  type UsageSection
} from '@/components/status-bar/usage/usage-headline-sections'
import { validResetAt } from '@/components/status-bar/usage/usage-reset-caption'
import { clampUsedPercent } from '../../../shared/agent-usage/display/usage-percentage-display'
import type { ProviderRateLimits } from '../../../shared/agent-usage/rate-limits/rate-limit-types'

const SIX_DAYS_MS = 6 * 86_400_000

export type PelagoQuotaResetText = {
  short: string
  title: string
}

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

function formatLocalHhMm(date: Date): string {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`
}

function isSameLocalCalendarDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  )
}

function compareExhaustedTieBreak(candidate: UsageSection, current: UsageSection): number {
  const candidateReset = validResetAt(candidate.window.resetsAt)
  const currentReset = validResetAt(current.window.resetsAt)
  if (candidateReset !== null && currentReset !== null && candidateReset !== currentReset) {
    return candidateReset - currentReset
  }
  if (candidateReset !== null && currentReset === null) {
    return 1
  }
  if (candidateReset === null && currentReset !== null) {
    return -1
  }
  return candidate.window.windowMinutes - current.window.windowMinutes
}

/**
 * Picks the tightest window for the sidebar card:
 * - Lower remaining percentage always wins (5h vs weekly, etc.).
 * - When both windows are exhausted (0% remaining), picks the one with the later reset time.
 */
export function selectPelagoQuotaWindow(
  provider: ProviderRateLimits,
  t?: Translate
): UsageSection | null {
  const primary = primarySections(provider, t)
  const sections =
    primary.length > 0
      ? primary
      : !provider.prepaidBalance && !provider.extraUsage?.enabled
        ? (() => {
            const scoped = getTopScopedSection(provider, t)
            return scoped ? [scoped] : []
          })()
        : []
  if (sections.length === 0) {
    return null
  }
  const chosen = sections.reduce((current, candidate) => {
    const currentRemaining = 100 - clampUsedPercent(current.window.usedPercent)
    const candidateRemaining = 100 - clampUsedPercent(candidate.window.usedPercent)
    if (candidateRemaining < currentRemaining) {
      return candidate
    }
    if (candidateRemaining === 0 && currentRemaining === 0) {
      return compareExhaustedTieBreak(candidate, current) > 0 ? candidate : current
    }
    return current
  })
  return { ...chosen, label: shortUsageLabel(provider, chosen, false, t) }
}

/** Formats reset time in local clock time: same day shows HH:mm + reset, cross-day includes weekday. */
export function formatPelagoQuotaResetTime(
  resetsAt: number | null | undefined,
  now: number,
  intlLocale: string,
  t: Translate,
  fallbackDescription?: string | null
): PelagoQuotaResetText | null {
  const at = validResetAt(resetsAt)
  if (at === null) {
    const desc = fallbackDescription?.trim()
    return desc ? { short: desc, title: desc } : null
  }
  if (at <= now) {
    const label = t('pelago.quotaCard.resetsNow', 'Resets now')
    return { short: label, title: label }
  }
  const atDate = new Date(at)
  const nowDate = new Date(now)
  const hhmm = formatLocalHhMm(atDate)
  if (isSameLocalCalendarDay(atDate, nowDate)) {
    return {
      short: t('pelago.quotaCard.resetsTodayShort', 'Resets {{time}}', { time: hhmm }),
      title: t('pelago.quotaCard.resetsAtTitle', 'Resets at {{time}}', { time: hhmm })
    }
  }
  const prefix =
    at - now < SIX_DAYS_MS
      ? new Intl.DateTimeFormat(intlLocale, { weekday: 'short' }).format(atDate)
      : new Intl.DateTimeFormat(intlLocale, { month: 'numeric', day: 'numeric' }).format(atDate)
  const when = `${prefix} ${hhmm}`
  return {
    short: when,
    title: t('pelago.quotaCard.resetsAtTitle', 'Resets at {{time}}', { time: when })
  }
}
