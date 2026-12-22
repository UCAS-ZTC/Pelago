// Pure schedule evaluation (DST-safe calendar arithmetic) & durable atomic state persistence for Desktop Briefings.
import { mkdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { hasAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import {
  computeCurrentIsoWeekSlotMs,
  formatLocalCalendarDateKey,
  formatLocalIsoWeekKey,
  parseBriefingTime,
  type PelagoDesktopBriefingOutcome,
  type PelagoDesktopBriefingScheduleState
} from '../../../shared/ztc-bots/pelago-operating-digest-schedule'
import type { PelagoOperatingDigestSchedule } from '../../../shared/ztc-bots/ztc-shared-defaults-schema'
import { durableWriteTempPath, writeFileDurable } from '../../filesystem/durable-file-write'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'

const IMMEDIATE_WINDOW_MS = 5 * 60_000
const FAILED_SLOT_RETRY_HORIZON_MS = 60 * 60_000

const EMPTY_STATE: PelagoDesktopBriefingScheduleState = {
  lastDailyDateKey: null,
  lastDailyRunAt: 0,
  lastDailyOutcome: null,
  lastWeeklyIsoKey: null,
  lastWeeklyRunAt: 0,
  lastWeeklyOutcome: null
}

export function defaultDesktopBriefingStatePath(): string {
  const base = hasAppEnvironment()
    ? getProfileUserDataPath()
    : join(tmpdir(), 'pelago-desktop-briefing-test')
  return join(base, 'pelago-desktop-briefing-state.json')
}

export async function readDesktopBriefingState(
  filePath = defaultDesktopBriefingStatePath()
): Promise<PelagoDesktopBriefingScheduleState> {
  try {
    const parsed = JSON.parse(await readFile(filePath, 'utf8')) as Partial<PelagoDesktopBriefingScheduleState>
    const validOutcome = (v: unknown): PelagoDesktopBriefingOutcome | null =>
      v === 'ok' || v === 'fallback_zero_token' || v === 'error' ? v : null
    const finiteNum = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0)
    return {
      lastDailyDateKey:
        typeof parsed.lastDailyDateKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.lastDailyDateKey)
          ? parsed.lastDailyDateKey
          : null,
      lastDailyRunAt: finiteNum(parsed.lastDailyRunAt),
      lastDailyOutcome: validOutcome(parsed.lastDailyOutcome),
      lastWeeklyIsoKey:
        typeof parsed.lastWeeklyIsoKey === 'string' && /^\d{4}-W\d{2}$/.test(parsed.lastWeeklyIsoKey)
          ? parsed.lastWeeklyIsoKey
          : null,
      lastWeeklyRunAt: finiteNum(parsed.lastWeeklyRunAt),
      lastWeeklyOutcome: validOutcome(parsed.lastWeeklyOutcome)
    }
  } catch {
    return { ...EMPTY_STATE }
  }
}

export async function writeDesktopBriefingState(
  next: PelagoDesktopBriefingScheduleState,
  filePath: string
): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true })
  await writeFileDurable(
    durableWriteTempPath(filePath, 'pelago-briefing'),
    filePath,
    `${JSON.stringify(next, null, 2)}\n`,
    0o600
  )
}

function computeNextIsoWeekSlotMs(nowMs: number, weeklyDay: number, weeklyTime: string): number {
  const d = new Date(nowMs)
  const curIsoDow = (d.getDay() + 6) % 7
  const targetIsoDow = (weeklyDay + 6) % 7
  const { hour, minute } = parseBriefingTime(weeklyTime)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - curIsoDow + targetIsoDow + 7, hour, minute, 0, 0).getTime()
}

/** Pure DST-safe schedule evaluation used by both runtime timer and unit tests. */
export function evaluateDesktopBriefingDue(input: {
  schedule: PelagoOperatingDigestSchedule
  state: PelagoDesktopBriefingScheduleState
  now: number
  retryDailyKey?: string | null
  retryWeeklyKey?: string | null
}): {
  dailyDue: boolean
  weeklyDue: boolean
  todayKey: string
  weekKey: string
  nextFireAt: number | null
} {
  const { schedule, state, now, retryDailyKey, retryWeeklyKey } = input
  const d = new Date(now)
  const todayKey = formatLocalCalendarDateKey(now)
  const weekKey = formatLocalIsoWeekKey(now)
  let dailyDue = false
  let weeklyDue = false
  const candidates: number[] = []

  if (schedule.dailyEnabled) {
    const { hour, minute } = parseBriefingTime(schedule.dailyTime)
    const todaySlot = new Date(d.getFullYear(), d.getMonth(), d.getDate(), hour, minute, 0, 0).getTime()
    if (state.lastDailyDateKey !== todayKey && now >= todaySlot) {
      const withinImmediate = now - todaySlot <= IMMEDIATE_WINDOW_MS
      const retryingThisSlot = retryDailyKey === todayKey && now - todaySlot <= FAILED_SLOT_RETRY_HORIZON_MS
      if (schedule.catchUpMissed || withinImmediate || retryingThisSlot) {
        dailyDue = true
      }
    }
    const nextDaily =
      now < todaySlot && state.lastDailyDateKey !== todayKey
        ? todaySlot
        : new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, hour, minute, 0, 0).getTime()
    candidates.push(nextDaily)
  }

  if (schedule.weeklyEnabled) {
    const weekSlot = computeCurrentIsoWeekSlotMs(now, schedule.weeklyDay, schedule.weeklyTime)
    if (state.lastWeeklyIsoKey !== weekKey && now >= weekSlot) {
      const withinImmediate = now - weekSlot <= IMMEDIATE_WINDOW_MS
      const retryingThisSlot = retryWeeklyKey === weekKey && now - weekSlot <= FAILED_SLOT_RETRY_HORIZON_MS
      if (schedule.catchUpMissed || withinImmediate || retryingThisSlot) {
        weeklyDue = true
      }
    }
    const nextWeekly =
      now < weekSlot && state.lastWeeklyIsoKey !== weekKey
        ? weekSlot
        : computeNextIsoWeekSlotMs(now, schedule.weeklyDay, schedule.weeklyTime)
    candidates.push(nextWeekly)
  }

  return {
    dailyDue,
    weeklyDue,
    todayKey,
    weekKey,
    nextFireAt: candidates.length > 0 ? Math.min(...candidates) : null
  }
}
