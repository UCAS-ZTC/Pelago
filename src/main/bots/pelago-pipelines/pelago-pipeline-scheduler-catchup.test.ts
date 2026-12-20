// Tests for PelagoPipelineScheduler OS sleep/wake & cold-start Cron catch-up with persisted slot deduplication.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { PelagoPipelineDefinition } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { PelagoPipelineScheduleSchema } from '../../../shared/ztc-bots/pelago-pipeline-node-schema'
import { createCronStateFileStore } from './pelago-pipeline-cron-state-store'
import {
  PelagoPipelineScheduler,
  type PelagoPipelineCronStateStore
} from './pelago-pipeline-scheduler'

function makeScheduledDef(
  overrides: Partial<PelagoPipelineDefinition> = {}
): PelagoPipelineDefinition {
  return {
    pipelineId: 'morning-brief',
    name: 'Morning Brief',
    description: null,
    version: 1,
    enabled: true,
    rootNode: {
      id: 'root',
      kind: 'sequence',
      steps: [
        {
          id: 'step-1',
          kind: 'agent_step',
          title: 'Run brief',
          botTarget: '$chief',
          promptTemplate: 'Summarize updates'
        }
      ]
    },
    defaultState: {},
    schedule: {
      enabled: true,
      cron: '0 9 * * *',
      timezone: 'UTC',
      skipIfRunning: true,
      catchUpWindowMinutes: 180
    },
    maxTotalCostUsd: 1,
    maxDurationMs: null,
    maxConcurrentRuns: 1,
    cooldownMs: 0,
    ownerBotId: null,
    createdAt: Date.UTC(2026, 4, 1, 0, 0, 0),
    updatedAt: Date.UTC(2026, 4, 1, 0, 0, 0),
    ...overrides
  }
}

describe('PelagoPipelineScheduler wake & restart catch-up', () => {
  it('passes the missed cron minute, not the restart minute, and records intentional skips', async () => {
    const call = vi.fn(async () => {})
    const skipped = vi.fn(async () => {})
    const minute = Date.UTC(2026, 5, 1, 9) / 60_000
    const scheduler = new PelagoPipelineScheduler({
      listEnabledDefinitions: async () => [makeScheduledDef(), makeScheduledDef({ pipelineId: 'busy' })],
      countActiveRuns: async (id) => id === 'busy' ? 1 : 0,
      startScheduledRun: call,
      recordSkippedSlot: skipped,
      now: () => Date.UTC(2026, 5, 1, 10)
    })
    try {
      await scheduler.sync()
      expect(call).toHaveBeenCalledWith(expect.objectContaining({ pipelineId: 'morning-brief' }), minute)
      expect(skipped).toHaveBeenCalledWith('busy', minute)
    } finally {
      scheduler.dispose()
    }
  })

  it('retries a failed slot write without launching the successful job twice', async () => {
    vi.useFakeTimers()
    const write = vi.fn(async () => {}).mockRejectedValueOnce(new Error('EBUSY'))
    const start = vi.fn(async () => {})
    const scheduler = new PelagoPipelineScheduler({
      listEnabledDefinitions: async () => [makeScheduledDef()],
      countActiveRuns: async () => 0,
      startScheduledRun: start,
      stateStore: { read: async () => ({}), write },
      now: () => Date.UTC(2026, 5, 1, 10, 0, 0)
    })
    try {
      await scheduler.sync()
      await vi.advanceTimersByTimeAsync(60_000)
      expect(write).toHaveBeenCalledTimes(2)
      expect(write.mock.calls[1]).toEqual(write.mock.calls[0])
      expect(start).toHaveBeenCalledOnce()
    } finally {
      scheduler.dispose()
      vi.useRealTimers()
    }
  })

  it('validates catchUpWindowMinutes bounds [0..1440]', () => {
    expect(
      PelagoPipelineScheduleSchema.safeParse({
        enabled: true,
        cron: '@daily',
        catchUpWindowMinutes: 180
      }).success
    ).toBe(true)
    expect(
      PelagoPipelineScheduleSchema.safeParse({
        enabled: true,
        cron: '@daily',
        catchUpWindowMinutes: 2000
      }).success
    ).toBe(false)
    expect(
      PelagoPipelineScheduleSchema.safeParse({
        enabled: true,
        cron: '@daily',
        catchUpWindowMinutes: -5
      }).success
    ).toBe(false)
  })

  it('catches up once after OS sleep within catchUpWindowMinutes and skips when beyond window', async () => {
    let nowMs = Date.UTC(2026, 5, 1, 8, 50, 0)
    const fired: string[] = []
    let persisted: Record<string, number> = {}
    const stateStore: PelagoPipelineCronStateStore = {
      read: async () => ({ ...persisted }),
      write: async (slots) => {
        persisted = { ...slots }
      }
    }

    const def = makeScheduledDef({
      pipelineId: 'hourly-check',
      schedule: {
        enabled: true,
        cron: '0 * * * *',
        timezone: 'UTC',
        skipIfRunning: true,
        catchUpWindowMinutes: 180
      }
    })

    const scheduler = new PelagoPipelineScheduler({
      listEnabledDefinitions: async () => [def],
      countActiveRuns: async () => 0,
      startScheduledRun: async (d) => {
        fired.push(d.pipelineId)
      },
      stateStore,
      now: () => nowMs
    })

    // Armed at 08:50 -> next due is 09:00; cold-start sees 08:00 within 180m! Wait: let's start at 08:50 with updatedAt = 08:45.
    def.updatedAt = Date.UTC(2026, 5, 1, 8, 45, 0)
    await scheduler.sync()
    expect(fired).toEqual([])
    expect(scheduler.getNextRunAt('hourly-check')).toBe(Date.UTC(2026, 5, 1, 9, 0, 0))

    // Simulate OS sleep across 09:00, 10:00, and 11:00; wake at 11:20 (within 180m catch-up).
    // Must collapse into ONE catch-up run (for 11:00 slot), never storm 3 runs!
    nowMs = Date.UTC(2026, 5, 1, 11, 20, 0)
    await scheduler.sync()
    expect(fired).toEqual(['hourly-check'])
    expect(persisted['hourly-check']).toBe(Math.floor(Date.UTC(2026, 5, 1, 11, 0, 0) / 60_000))
    expect(scheduler.getNextRunAt('hourly-check')).toBe(Date.UTC(2026, 5, 1, 12, 0, 0))

    // Simulate app restart at 11:25 -> persisted slot prevents double-fire!
    scheduler.dispose()
    nowMs = Date.UTC(2026, 5, 1, 11, 25, 0)
    const restarted = new PelagoPipelineScheduler({
      listEnabledDefinitions: async () => [def],
      countActiveRuns: async () => 0,
      startScheduledRun: async (d) => {
        fired.push(d.pipelineId)
      },
      stateStore,
      now: () => nowMs
    })
    await restarted.sync()
    expect(fired).toEqual(['hourly-check'])

    // Simulate deep sleep for 6 hours (beyond 180m window) on a daily 09:00 pipeline -> skipped cleanly!
    const dailyDef = makeScheduledDef({
      pipelineId: 'daily-brief',
      schedule: {
        enabled: true,
        cron: '0 9 * * *',
        timezone: 'UTC',
        catchUpWindowMinutes: 60
      },
      updatedAt: Date.UTC(2026, 5, 1, 8, 0, 0)
    })
    restarted.dispose()
    nowMs = Date.UTC(2026, 5, 1, 11, 30, 0) // 2.5h past 09:00 > 60m catch-up
    const lateScheduler = new PelagoPipelineScheduler({
      listEnabledDefinitions: async () => [dailyDef],
      countActiveRuns: async () => 0,
      startScheduledRun: async (d) => {
        fired.push(d.pipelineId)
      },
      stateStore,
      now: () => nowMs
    })
    await lateScheduler.sync()
    expect(fired).toEqual(['hourly-check'])
    lateScheduler.dispose()
  })

  it('catches up once on cold boot when app was closed during missed window, without firing newly created pipelines retroactively', async () => {
    const fired: string[] = []
    const persisted: Record<string, number> = {}
    const stateStore: PelagoPipelineCronStateStore = {
      read: async () => ({ ...persisted }),
      write: async (slots) => {
        Object.assign(persisted, slots)
      }
    }

    // Old pipeline missed 09:00 while app was closed; app boots at 10:15 (within 180m window).
    const existing = makeScheduledDef({
      pipelineId: 'existing-daily',
      updatedAt: Date.UTC(2026, 5, 1, 0, 0, 0)
    })
    // Brand-new pipeline saved at 10:10 -> MUST NOT retroactively fire the 09:00 slot!
    const brandNew = makeScheduledDef({
      pipelineId: 'brand-new-daily',
      updatedAt: Date.UTC(2026, 5, 1, 10, 10, 0)
    })

    const scheduler = new PelagoPipelineScheduler({
      listEnabledDefinitions: async () => [existing, brandNew],
      countActiveRuns: async () => 0,
      startScheduledRun: async (d) => {
        fired.push(d.pipelineId)
      },
      stateStore,
      now: () => Date.UTC(2026, 5, 1, 10, 15, 0)
    })

    await scheduler.sync()
    expect(fired).toEqual(['existing-daily'])
    scheduler.dispose()
  })

  it('rolls back slot on launch failure, defers cold catch-up on read failure, and persists state atomically with safe keys', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pelago-cron-state-'))
    try {
      const statePath = join(dir, 'nested', 'cron-state.json')
      const store = createCronStateFileStore(() => statePath)
      // Missing file returns empty null-proto map
      expect(await store.read()).toEqual({})
      // Prototype-polluting payload rejected cleanly
      await store.write({ 'valid-pipe': 12345 })
      expect((await store.read())['valid-pipe']).toBe(12345)
      writeFileSync(statePath, '{"__proto__": 1, "bad pipe!": 2, "good": 99}', 'utf8')
      expect(await store.read()).toEqual({})

      // Scheduler rolls back slot if startScheduledRun throws so next sync retries cleanly
      let shouldFail = true
      let attempts = 0
      const def = makeScheduledDef({ pipelineId: 'retry-pipe' })
      const scheduler = new PelagoPipelineScheduler({
        listEnabledDefinitions: async () => [def],
        countActiveRuns: async () => 0,
        startScheduledRun: async () => {
          attempts += 1
          if (shouldFail) {
            throw new Error('DB busy')
          }
        },
        now: () => Date.UTC(2026, 5, 1, 10, 0, 0)
      })
      await scheduler.sync()
      expect(attempts).toBe(1)
      shouldFail = false
      // The next nominal slot is tomorrow. Retry the eligible missed slot now.
      await scheduler.sync()
      await scheduler.sync()
      expect(attempts).toBe(2)
      scheduler.dispose()

      // Transient stateStore.read() failure defers cold catch-up instead of double-firing!
      let readThrows = true
      let coldRuns = 0
      const guarded = new PelagoPipelineScheduler({
        listEnabledDefinitions: async () => [def],
        countActiveRuns: async () => 0,
        startScheduledRun: async () => {
          coldRuns += 1
        },
        stateStore: {
          read: async () => {
            if (readThrows) {
              throw new Error('EBUSY')
            }
            return { 'retry-pipe': Math.floor(Date.UTC(2026, 5, 1, 9, 0, 0) / 60_000) }
          },
          write: async () => {}
        },
        now: () => Date.UTC(2026, 5, 1, 10, 0, 0)
      })
      await guarded.sync()
      expect(coldRuns).toBe(0)
      readThrows = false
      guarded.dispose()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
