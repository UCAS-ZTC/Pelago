// Regression tests for zero-idle IM Bridge daily morning operating digest scheduler.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  defaultImBridgeConfigFile,
  type ImBridgeConfigFile
} from '../../shared/im-bridge/im-bridge-schemas'
import { computeDailyBriefingSlot, ImBridgeBriefingScheduler } from './im-bridge-briefing-scheduler'

const tempDirs: string[] = []
afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function makeSubscribedConfig(): ImBridgeConfigFile {
  const cfg = defaultImBridgeConfigFile()
  cfg.feishu.enabled = true
  cfg.feishu.pushSubscriptions.briefingDigests = true
  cfg.feishu.pairedOwner = {
    ownerUserId: 'ou_1',
    dmChatId: 'oc_dm_1',
    pairedAt: 1
  }
  return cfg
}

describe('ImBridgeBriefingScheduler', () => {
  it('computes 09:00 local slot and advances nextSlotMs to tomorrow once past 09:00', () => {
    const morningBefore = new Date(2026, 5, 10, 8, 30, 0).getTime()
    const before = computeDailyBriefingSlot(morningBefore)
    expect(before.todayKey).toBe('2026-06-10')
    expect(before.nextSlotMs).toBe(before.todaySlotMs)

    const morningAfter = new Date(2026, 5, 10, 9, 15, 0).getTime()
    const after = computeDailyBriefingSlot(morningAfter)
    expect(after.nextSlotMs).toBeGreaterThan(after.todaySlotMs)
  })

  it('delivers 0-token morning briefing at most once per day (including across restarts) and respects revocation/disable', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pelago-briefing-'))
    tempDirs.push(dir)
    const stateFilePath = join(dir, 'briefing-state.json')
    const delivered: { channel: string; title: string; text: string }[] = []
    let currentNow = new Date(2026, 5, 10, 9, 5, 0).getTime()
    const cfg = makeSubscribedConfig()
    const makeScheduler = () =>
      new ImBridgeBriefingScheduler({
        readConfig: async () => cfg,
        listBots: () => [{ id: 'b1', name: 'Chief', paused: false }],
        listDelegations: async () => [],
        listPendingProposals: async () => [],
        listRecentEvents: async () => [],
        listEventRules: async () => [],
        deliverBriefing: async (input) => {
          delivered.push({ channel: input.channel, title: input.title, text: input.text })
        },
        collectSecrets: async () => [],
        stateFilePath,
        now: () => currentNow
      })

    const scheduler = makeScheduler()
    try {
      await scheduler.tick()
      expect(delivered).toHaveLength(1)
      expect(delivered[0]!.channel).toBe('feishu')
      expect(delivered[0]!.title).toContain('2026-06-10')

      // Second tick on the same day must not duplicate delivery.
      await scheduler.tick()
      expect(delivered).toHaveLength(1)
    } finally {
      scheduler.dispose()
    }

    // Fresh restarted instance during same morning window must NOT duplicate delivery.
    const restarted = makeScheduler()
    try {
      await restarted.tick()
      expect(delivered).toHaveLength(1)

      // Next day 09:05 delivers again.
      currentNow = new Date(2026, 5, 11, 9, 5, 0).getTime()
      await restarted.tick()
      expect(delivered).toHaveLength(2)
      expect(delivered[1]!.title).toContain('2026-06-11')
    } finally {
      restarted.dispose()
    }
  })

  it('does not arm any delivery when briefingDigests is disabled', async () => {
    const deliver = vi.fn()
    const cfg = defaultImBridgeConfigFile()
    const scheduler = new ImBridgeBriefingScheduler({
      readConfig: async () => cfg,
      listBots: () => [],
      listDelegations: async () => [],
      listPendingProposals: async () => [],
      listRecentEvents: async () => [],
      listEventRules: async () => [],
      deliverBriefing: deliver,
      collectSecrets: async () => [],
      now: () => new Date(2026, 5, 10, 9, 5, 0).getTime()
    })
    try {
      scheduler.sync(cfg)
      await scheduler.tick()
      expect(deliver).not.toHaveBeenCalled()
    } finally {
      scheduler.dispose()
    }
  })

  it('honors custom per-channel briefingTime and supports sendBriefingNow without burning daily dedup', async () => {
    const delivered: { channel: string; title: string; text: string }[] = []
    let currentNow = new Date(2026, 5, 10, 14, 35, 0).getTime()
    const cfg = makeSubscribedConfig()
    cfg.feishu.briefingTime = '14:30'
    cfg.telegram.enabled = true
    cfg.telegram.briefingTime = '18:00'
    cfg.telegram.pushSubscriptions.briefingDigests = true
    cfg.telegram.pairedOwner = { ownerUserId: '777', dmChatId: '777', pairedAt: 1 }

    const customSlot = computeDailyBriefingSlot(new Date(2026, 5, 10, 14, 0, 0).getTime(), '14:30')
    expect(new Date(customSlot.todaySlotMs).getHours()).toBe(14)
    expect(new Date(customSlot.todaySlotMs).getMinutes()).toBe(30)

    const scheduler = new ImBridgeBriefingScheduler({
      readConfig: async () => cfg,
      listBots: () => [{ id: 'b1', name: 'Chief', paused: false }],
      listDelegations: async () => [],
      listPendingProposals: async () => [],
      listRecentEvents: async () => [],
      listEventRules: async () => [],
      deliverBriefing: async (input) => {
        delivered.push({ channel: input.channel, title: input.title, text: input.text })
        return 'msg-1'
      },
      collectSecrets: async () => [],
      now: () => currentNow
    })
    try {
      // On-demand briefing to Telegram at 14:35 succeeds without consuming its 18:00 scheduled slot.
      await expect(scheduler.sendBriefingNow('telegram')).resolves.toEqual({ ok: true })
      expect(delivered.map((d) => d.channel)).toEqual(['telegram'])

      // At 14:35, only Feishu (14:30) is due for scheduled delivery.
      await scheduler.tick()
      expect(delivered.map((d) => d.channel)).toEqual(['telegram', 'feishu'])

      // At 18:05, Telegram's scheduled briefing STILL fires because sendBriefingNow did not burn dedup.
      currentNow = new Date(2026, 5, 10, 18, 5, 0).getTime()
      await scheduler.tick()
      expect(delivered.map((d) => d.channel)).toEqual(['telegram', 'feishu', 'telegram'])
    } finally {
      scheduler.dispose()
    }
  })

  it('does not burn daily dedup when deliverBriefing returns null and re-ticks when sync() arrives mid-tick', async () => {
    let attempts = 0
    let releaseFirstDelivery!: () => void
    const cfg = makeSubscribedConfig()
    cfg.feishu.briefingTime = '09:00'

    const scheduler = new ImBridgeBriefingScheduler({
      readConfig: async () => cfg,
      listBots: () => [{ id: 'b1', name: 'Chief', paused: false }],
      listDelegations: async () => [],
      listPendingProposals: async () => [],
      listRecentEvents: async () => [],
      listEventRules: async () => [],
      deliverBriefing: async () => {
        attempts += 1
        if (attempts === 1) {
          await new Promise<void>((resolve) => {
            releaseFirstDelivery = resolve
          })
          return null
        }
        return 'msg-ok'
      },
      collectSecrets: async () => [],
      now: () => new Date(2026, 5, 10, 9, 5, 0).getTime()
    })
    try {
      const firstTick = scheduler.tick()
      while (!releaseFirstDelivery) {
        await new Promise((r) => setTimeout(r, 5))
      }
      // Bug #5 regression: sync() arriving during in-flight tick must schedule a follow-up resync
      scheduler.sync(cfg)
      releaseFirstDelivery()
      await firstTick
      // Allow the queued pendingResync follow-up tick to complete
      await new Promise((r) => setTimeout(r, 25))
      // Bug #6 regression: first delivery returned null -> NOT marked delivered -> follow-up tick retried & delivered
      expect(attempts).toBe(2)

      // Subsequent tick on the same day must now stay deduplicated because attempt #2 succeeded
      await scheduler.tick()
      expect(attempts).toBe(2)
    } finally {
      scheduler.dispose()
    }
  })
})
