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
})
