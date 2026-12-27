// Unit tests for Issue 5g-3: Opt-In Team Operations Quick-Init eligibility & idempotency.
import { describe, expect, it, vi } from 'vitest'
import {
  applyTeamOpsQuickInit,
  buildStarterOperatingGuideline,
  isTeamOpsQuickInitEligible,
  TEAM_OPS_QUICK_INIT_DAILY_SCHEDULE
} from './pelago-team-ops-quick-init'
import {
  buildLocalizedSharedSoulSeed,
  ZTC_SHARED_SOUL_SEED
} from './ztc-shared-seed-templates'

describe('pelago-team-ops-quick-init (Issue 5g-3)', () => {
  it('is eligible ONLY when shared SOUL.md is default/empty AND all scheduled briefings are OFF', () => {
    expect(
      isTeamOpsQuickInitEligible({
        soul: ZTC_SHARED_SOUL_SEED,
        schedule: { dailyEnabled: false, weeklyEnabled: false }
      })
    ).toBe(true)
    expect(
      isTeamOpsQuickInitEligible({
        soul: buildLocalizedSharedSoulSeed('zh'),
        schedule: undefined
      })
    ).toBe(true)
    expect(
      isTeamOpsQuickInitEligible({
        soul: '',
        schedule: { dailyEnabled: false, weeklyEnabled: false }
      })
    ).toBe(true)

    // Custom SOUL.md disqualifies quick-init.
    expect(
      isTeamOpsQuickInitEligible({
        soul: '# Our Custom Guidelines\n- Ship quality.',
        schedule: { dailyEnabled: false, weeklyEnabled: false }
      })
    ).toBe(false)

    // Any enabled briefing schedule disqualifies quick-init.
    expect(
      isTeamOpsQuickInitEligible({
        soul: ZTC_SHARED_SOUL_SEED,
        schedule: { dailyEnabled: true, weeklyEnabled: false }
      })
    ).toBe(false)
    expect(
      isTeamOpsQuickInitEligible({
        soul: ZTC_SHARED_SOUL_SEED,
        schedule: { dailyEnabled: false, weeklyEnabled: true }
      })
    ).toBe(false)
  })

  it('generates localized starter guidelines with HEARTBEAT_OK quiet-suppression guidance', () => {
    expect(buildStarterOperatingGuideline('zh')).toContain('HEARTBEAT_OK')
    expect(buildStarterOperatingGuideline('zh-Hant')).toContain('HEARTBEAT_OK')
    expect(buildStarterOperatingGuideline('en')).toContain('HEARTBEAT_OK')
  })

  it('applies opt-in initialization once and stays strictly idempotent on repeat calls', async () => {
    let savedSoul = buildLocalizedSharedSoulSeed('zh')
    let savedSchedule: Record<string, unknown> = { dailyEnabled: false, weeklyEnabled: false }
    const saveSoul = vi.fn(async (text: string) => {
      savedSoul = text
    })
    const saveSchedule = vi.fn(async (next: Record<string, unknown>) => {
      savedSchedule = { ...savedSchedule, ...next }
    })

    const first = await applyTeamOpsQuickInit({
      soul: savedSoul,
      soulSignature: 'sig-1',
      schedule: savedSchedule,
      locale: 'zh',
      saveSoul,
      saveSchedule
    })
    expect(first.applied).toBe(true)
    expect(saveSoul).toHaveBeenCalledTimes(1)
    expect(saveSoul).toHaveBeenCalledWith(expect.stringContaining('HEARTBEAT_OK'), 'sig-1')
    expect(saveSchedule).toHaveBeenCalledTimes(1)
    expect(saveSchedule).toHaveBeenCalledWith(TEAM_OPS_QUICK_INIT_DAILY_SCHEDULE)

    // Second invocation sees updated soul & schedule and performs zero writes.
    const second = await applyTeamOpsQuickInit({
      soul: savedSoul,
      soulSignature: 'sig-2',
      schedule: savedSchedule,
      locale: 'zh',
      saveSoul,
      saveSchedule
    })
    expect(second).toEqual({ applied: false, reason: 'already_configured' })
    expect(saveSoul).toHaveBeenCalledTimes(1)
    expect(saveSchedule).toHaveBeenCalledTimes(1)
  })
})
