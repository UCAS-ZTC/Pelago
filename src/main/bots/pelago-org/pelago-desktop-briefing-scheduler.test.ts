// R1-06 unit test: monotonic ISO key watermark comparison prevents duplicate daily/weekly
// desktop briefings when disk state persistence fails with transient EPERM/EBUSY.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PelagoDesktopBriefingScheduleState } from '../../../shared/ztc-bots/pelago-operating-digest-schedule'

const mocks = vi.hoisted(() => ({
  diskState: {
    lastDailyDateKey: '2026-12-24',
    lastDailyRunAt: 1_798_000_000_000,
    lastDailyOutcome: 'ok',
    lastWeeklyIsoKey: '2026-W52',
    lastWeeklyRunAt: 1_798_000_000_000,
    lastWeeklyOutcome: 'ok'
  } as PelagoDesktopBriefingScheduleState,
  writeDesktopBriefingState: vi.fn(),
  generateDigest: vi.fn(),
  readZtcSharedDefaults: vi.fn()
}))

import type * as BriefingStateModule from './pelago-desktop-briefing-state'

vi.mock('../ztc-shared/ztc-shared-defaults-and-skills', () => ({
  readZtcSharedDefaults: () => mocks.readZtcSharedDefaults()
}))
vi.mock('./pelago-desktop-briefing-state', async () => {
  const actual = await vi.importActual<typeof BriefingStateModule>(
    './pelago-desktop-briefing-state'
  )
  return {
    ...actual,
    readDesktopBriefingState: vi.fn(async () => ({ ...mocks.diskState })),
    writeDesktopBriefingState: (...args: unknown[]) => mocks.writeDesktopBriefingState(...args)
  }
})
vi.mock('./pelago-operating-digest-service', () => ({
  DIGEST_SCHEDULED_REUSE_TTL_MS: 60_000,
  generatePelagoOperatingDigestOnHost: (...args: unknown[]) => mocks.generateDigest(...args),
  invalidateRecentOperatingDigests: vi.fn()
}))
vi.mock('./pelago-combat-memory-consolidator', () => ({
  maybeRunAdaptiveCombatMemoryConsolidation: vi.fn(async () => null),
  resetCombatMemoryAutoThrottle: vi.fn()
}))
vi.mock('./pelago-operating-digest-labels', () => ({
  resolveHostDigestLocale: () => 'zh' as const
}))

import { PelagoDesktopBriefingScheduler } from './pelago-desktop-briefing-scheduler'

beforeEach(() => {
  vi.clearAllMocks()
  mocks.diskState = {
    lastDailyDateKey: '2026-12-24',
    lastDailyRunAt: 1_798_000_000_000,
    lastDailyOutcome: 'ok',
    lastWeeklyIsoKey: '2026-W52',
    lastWeeklyRunAt: 1_798_000_000_000,
    lastWeeklyOutcome: 'ok'
  }
  mocks.readZtcSharedDefaults.mockResolvedValue({
    operatingDigestMode: 'ai',
    combatMemoryAutoEnabled: false,
    operatingDigestSchedule: {
      dailyEnabled: true,
      dailyTime: '09:00',
      weeklyEnabled: false,
      weeklyDay: 1,
      weeklyTime: '09:00',
      pinGenerated: true
    }
  })
  mocks.writeDesktopBriefingState.mockRejectedValue(new Error('EPERM: disk write failed'))
  mocks.generateDigest.mockResolvedValue({
    modeRequested: 'ai',
    modeUsed: 'ai',
    imMarkdown: '# Daily Briefing'
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('PelagoDesktopBriefingScheduler R1-06 monotonic ISO watermark', () => {
  it('generates daily digest strictly once when disk stays at 2026-12-24 and writeDesktopBriefingState throws', async () => {
    // Local 2026-12-25 10:00 (after 09:00 daily schedule).
    const dec25Morning = new Date(2026, 11, 25, 10, 0, 0).getTime()
    const scheduler = new PelagoDesktopBriefingScheduler({
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal runtime stub for briefing scheduler unit test.
      runtime: () => ({}) as never,
      stateFilePath: 'fake-state.json',
      now: () => dec25Morning
    })
    try {
      await scheduler.tick()
      // Disk still returns stale '2026-12-24' because writeDesktopBriefingState rejected;
      // the in-memory monotonic watermark ('2026-12-25' > '2026-12-24') must prevent duplicate generation!
      await scheduler.tick()

      expect(mocks.generateDigest).toHaveBeenCalledTimes(1)
      expect(mocks.writeDesktopBriefingState).toHaveBeenCalledTimes(1)
    } finally {
      scheduler.dispose()
    }
  })

  it('suppresses noisy onScheduledDigest handoff when scheduled briefing is HEARTBEAT_OK (W2-01)', async () => {
    mocks.generateDigest.mockResolvedValueOnce({
      modeRequested: 'ai',
      modeUsed: 'ai',
      imMarkdown: 'HEARTBEAT_OK'
    })
    const onScheduledDigest = vi.fn(async () => undefined)
    const dec25Morning = new Date(2026, 11, 25, 10, 0, 0).getTime()
    const scheduler = new PelagoDesktopBriefingScheduler({
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal runtime stub for briefing scheduler unit test.
      runtime: () => ({}) as never,
      stateFilePath: 'fake-state.json',
      now: () => dec25Morning,
      onScheduledDigest
    })
    try {
      await scheduler.tick()
      expect(mocks.generateDigest).toHaveBeenCalledTimes(1)
      expect(onScheduledDigest).not.toHaveBeenCalled()
    } finally {
      scheduler.dispose()
    }
  })
})
