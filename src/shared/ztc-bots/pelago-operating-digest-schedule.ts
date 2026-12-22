// Shared schedule normalization, calendar keys, and status contracts for Desktop Briefings & Combat Memory.
import {
  DEFAULT_PELAGO_OPERATING_DIGEST_SCHEDULE,
  type PelagoOperatingDigestMode,
  type PelagoOperatingDigestSchedule,
  type PelagoOperatingDigestScheduleInput
} from './ztc-shared-defaults-schema'

const BRIEFING_TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/

export function normalizeBriefingTime(raw: string | undefined, fallback = '09:00'): string {
  const trimmed = typeof raw === 'string' ? raw.trim() : ''
  return BRIEFING_TIME_RE.test(trimmed) ? trimmed : fallback
}

export function parseBriefingTime(raw: string | undefined): { hour: number; minute: number } {
  const m = BRIEFING_TIME_RE.exec(normalizeBriefingTime(raw))
  return { hour: Number.parseInt(m?.[1] ?? '9', 10), minute: Number.parseInt(m?.[2] ?? '0', 10) }
}

export function normalizeOperatingDigestSchedule(
  raw: PelagoOperatingDigestScheduleInput | null | undefined
): PelagoOperatingDigestSchedule {
  const def = DEFAULT_PELAGO_OPERATING_DIGEST_SCHEDULE
  const weeklyDay =
    typeof raw?.weeklyDay === 'number' && Number.isInteger(raw.weeklyDay) && raw.weeklyDay >= 0 && raw.weeklyDay <= 6
      ? raw.weeklyDay
      : def.weeklyDay
  return {
    dailyEnabled: raw?.dailyEnabled === true,
    dailyTime: normalizeBriefingTime(raw?.dailyTime, def.dailyTime),
    weeklyEnabled: raw?.weeklyEnabled === true,
    weeklyDay,
    weeklyTime: normalizeBriefingTime(raw?.weeklyTime, def.weeklyTime),
    catchUpMissed: raw?.catchUpMissed !== false,
    pinGenerated: raw?.pinGenerated !== false
  }
}

export function sameOperatingDigestSchedule(
  a: PelagoOperatingDigestSchedule,
  b: PelagoOperatingDigestSchedule
): boolean {
  return (
    a.dailyEnabled === b.dailyEnabled &&
    a.dailyTime === b.dailyTime &&
    a.weeklyEnabled === b.weeklyEnabled &&
    a.weeklyDay === b.weeklyDay &&
    a.weeklyTime === b.weeklyTime &&
    a.catchUpMissed === b.catchUpMissed &&
    a.pinGenerated === b.pinGenerated
  )
}

export function formatLocalCalendarDateKey(nowMs: number): string {
  const d = new Date(nowMs)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** Local ISO-8601 week key (`YYYY-Www`, Monday = start of week) for weekly briefing deduplication. */
export function formatLocalIsoWeekKey(nowMs: number): string {
  const d = new Date(nowMs)
  const localMidnight = new Date(d.getFullYear(), d.getMonth(), d.getDate())
  const isoDow = (localMidnight.getDay() + 6) % 7 // Mon=0 .. Sun=6
  localMidnight.setDate(localMidnight.getDate() - isoDow + 3) // Thursday of ISO week
  const isoYear = localMidnight.getFullYear()
  const jan4 = new Date(isoYear, 0, 4)
  const jan4IsoDow = (jan4.getDay() + 6) % 7
  const week1Monday = new Date(isoYear, 0, 4 - jan4IsoDow)
  const diffDays = Math.round((localMidnight.getTime() - week1Monday.getTime()) / 86_400_000)
  const weekNum = Math.floor(diffDays / 7) + 1
  return `${isoYear}-W${String(weekNum).padStart(2, '0')}`
}

/** Computes the local timestamp of the configured weekly slot inside the current Monday–Sunday ISO week. */
export function computeCurrentIsoWeekSlotMs(nowMs: number, weeklyDay: number, weeklyTime: string): number {
  const d = new Date(nowMs)
  const curIsoDow = (d.getDay() + 6) % 7 // Mon=0 .. Sun=6
  const targetIsoDow = (weeklyDay + 6) % 7
  const { hour, minute } = parseBriefingTime(weeklyTime)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - curIsoDow + targetIsoDow, hour, minute, 0, 0).getTime()
}

export type PelagoDesktopBriefingOutcome = 'ok' | 'fallback_zero_token' | 'error'

export type PelagoDesktopBriefingScheduleState = {
  lastDailyDateKey: string | null
  lastDailyRunAt: number
  lastDailyOutcome: PelagoDesktopBriefingOutcome | null
  lastWeeklyIsoKey: string | null
  lastWeeklyRunAt: number
  lastWeeklyOutcome: PelagoDesktopBriefingOutcome | null
}

export type PelagoDesktopBriefingStatusResponse = {
  mode: PelagoOperatingDigestMode
  schedule: PelagoOperatingDigestSchedule
  state: PelagoDesktopBriefingScheduleState
}

export type PelagoCombatMemoryTriggerKind = 'manual' | 'nightly' | 'daytime_catchup'

export type PelagoCombatMemoryStatusResponse = {
  autoEnabled: boolean
  daytimeCatchup: boolean
  lastRunAt: number
  lastAutoRunAt: number
  lastAutoDateKey: string | null
  lastTriggerKind: PelagoCombatMemoryTriggerKind | null
  lastOutcome: string | null
  lastRunnerLabel: string | null
  lastCreatedCount: number
}
