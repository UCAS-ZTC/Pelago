// Integration tests for multi-time scheduling execution, offline catch-up with earlierMissedCount,
// same-minute single firing, unrecognized-rule safety, and atomic merge + full history + undo (Items 2, 3, 6).
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeTestStores, testState } from '../persistence/persistence-test-harness'
import { clearAutomationMergeUndoSnapshotsForTests } from '../persistence/scheduling-automations/automation-merge-operations'
import { storeWith } from './automation-launch.test-fixture'
import { runDueAutomations } from './automation-due-runs'
import { holdRestartCatchUp } from './dispatch/automation-restart-catch-up'
import { createAutomationRunWriter } from './run-history/run-writer'
import type { AutomationTriggerRunContext } from './automation-trigger-runs'
import type { Automation } from '../../shared/automations/automation-definition'

vi.mock('electron', () => ({
  app: { getPath: () => testState.dir },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (plaintext: string) => Buffer.from(`encrypted:${plaintext}`, 'utf-8'),
    decryptString: (ciphertext: Buffer) => ciphertext.toString('utf-8').slice('encrypted:'.length)
  }
}))

function makeDueContext(
  store: Awaited<ReturnType<typeof storeWith>>['store'],
  launched: { automationId: string; runId: string; scheduledFor: number; earlierMissedCount?: number }[]
): AutomationTriggerRunContext {
  const runs = createAutomationRunWriter(store, null)
  return {
    store,
    runs,
    wakeGateDelayMs: 0,
    inLane: async (_id, op) => op(),
    describeRefusal: async () => null,
    resolveTarget: () => ({ kind: 'local', workspaceId: 'r1::wt1' }) as never,
    dispatch: async (_automation, run) => run,
    launch: (automation, run, _target, afterCreate) => {
      launched.push({
        automationId: automation.id,
        runId: run.id,
        scheduledFor: run.scheduledFor,
        earlierMissedCount: run.earlierMissedCount
      })
      void afterCreate?.()
    },
    once: null
  }
}

describe('multi-time scheduler execution, catch-up counting, legacy safety, and atomic merge + undo', () => {
  beforeEach(() => {
    testState.dir = mkdtempSync(join(tmpdir(), 'pelago-multi-merge-'))
    clearAutomationMergeUndoSnapshotsForTests()
  })

  afterEach(async () => {
    vi.useRealTimers()
    clearAutomationMergeUndoSnapshotsForTests()
    await closeTestStores()
    vi.restoreAllMocks()
    rmSync(testState.dir, { recursive: true, force: true })
  })

  it('runs only once when two time rules hit the same minute', async () => {
    // Daily 09:00 and Weekdays 09:00 both land on Monday 2026-06-01 09:00 UTC.
    vi.useFakeTimers()
    vi.setSystemTime(Date.UTC(2026, 5, 1, 8, 0))
    const dtstart = Date.UTC(2026, 5, 1, 0, 0)
    const { store, automation } = await storeWith({
      rrule: '0 9 * * * | 0 9 * * 1-5',
      dtstart,
      timezone: 'UTC'
    })
    expect(automation.nextRunAt).toBe(Date.UTC(2026, 5, 1, 9, 0))
    const launched: { automationId: string; runId: string; scheduledFor: number; earlierMissedCount?: number }[] = []
    const ctx = makeDueContext(store, launched)

    // Pass at 09:05 UTC (after spread window) triggers the 09:00 slot once.
    await runDueAutomations({
      ctx,
      now: Date.UTC(2026, 5, 1, 9, 5),
      isActive: () => true,
      captureTarget: (a) => a
    })
    // A second pass right after must NOT launch a second run for the same minute.
    await runDueAutomations({
      ctx,
      now: Date.UTC(2026, 5, 1, 9, 6),
      isActive: () => true,
      captureTarget: (a) => a
    })

    expect(launched).toHaveLength(1)
    expect(launched[0]!.scheduledFor).toBe(Date.UTC(2026, 5, 1, 9, 0))
    expect(launched[0]!.earlierMissedCount).toBeUndefined()
    // Next run advances to Tuesday 09:00 UTC.
    const updated = store.listAutomations().find((a) => a.id === automation.id)!
    expect(updated.nextRunAt).toBe(Date.UTC(2026, 5, 2, 9, 0))
  })

  it('catches up only the latest missed time after offline gap and records earlierMissedCount', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(Date.UTC(2026, 5, 1, 8, 0))
    const dtstart = Date.UTC(2026, 5, 1, 0, 0)
    const { store, automation } = await storeWith({
      rrule: '30 9 * * * | 0 12 * * * | 45 18 * * *',
      dtstart,
      timezone: 'UTC',
      missedRunGraceMinutes: 60
    })
    // Created at 08:00 -> nextRunAt is 09:30. App goes offline and reopens at 19:00 (within 60m grace of 18:45).
    expect(automation.nextRunAt).toBe(Date.UTC(2026, 5, 1, 9, 30))
    const launched: { automationId: string; runId: string; scheduledFor: number; earlierMissedCount?: number }[] = []
    const ctx = makeDueContext(store, launched)

    await runDueAutomations({
      ctx,
      now: Date.UTC(2026, 5, 1, 19, 0),
      isActive: () => true,
      captureTarget: (a) => a
    })

    expect(launched).toHaveLength(1)
    expect(launched[0]!.scheduledFor).toBe(Date.UTC(2026, 5, 1, 18, 45))
    expect(launched[0]!.earlierMissedCount).toBe(2)

    const savedRun = store.listAutomationRuns(automation.id)[0]!
    expect(savedRun.earlierMissedCount).toBe(2)
  })

  it('records skipped_missed with earlierMissedCount when even the latest time is beyond grace', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(Date.UTC(2026, 5, 1, 8, 0))
    const dtstart = Date.UTC(2026, 5, 1, 0, 0)
    const { store, automation } = await storeWith({
      rrule: '30 9 * * * | 0 12 * * * | 45 18 * * *',
      dtstart,
      timezone: 'UTC',
      missedRunGraceMinutes: 30
    })
    expect(automation.nextRunAt).toBe(Date.UTC(2026, 5, 1, 9, 30))
    const launched: { automationId: string; runId: string; scheduledFor: number; earlierMissedCount?: number }[] = []
    const ctx = makeDueContext(store, launched)

    // Reopens at 20:30 (105m after 18:45, exceeding 30m grace).
    await runDueAutomations({
      ctx,
      now: Date.UTC(2026, 5, 1, 20, 30),
      isActive: () => true,
      captureTarget: (a) => a
    })

    expect(launched).toHaveLength(0)
    const runs = store.listAutomationRuns(automation.id)
    expect(runs).toHaveLength(1)
    expect(runs[0]!.status).toBe('skipped_missed')
    expect(runs[0]!.scheduledFor).toBe(Date.UTC(2026, 5, 1, 18, 45))
    expect(runs[0]!.earlierMissedCount).toBe(2)
  })

  it('does not crash or run wrong when encountering an unrecognized schedule expression (Item 3)', async () => {
    const dtstart = Date.UTC(2026, 5, 1, 0, 0)
    const { store, automation } = await storeWith({
      rrule: '0 9 * * *',
      dtstart,
      timezone: 'UTC'
    })
    // Simulate a future/corrupted persisted schedule expression directly on stored state.
    const stored = store.listAutomations().find((a) => a.id === automation.id) as Automation & { rrule: string; nextRunAt: number | null }
    stored.rrule = 'FUTURE_UNRECOGNIZED_FORMAT :: 9:30 & 18:45'
    stored.nextRunAt = Date.UTC(2026, 5, 1, 9, 0)

    const launched: { automationId: string; runId: string; scheduledFor: number }[] = []
    const ctx = makeDueContext(store, launched)

    expect(() => holdRestartCatchUp(store, false)).not.toThrow()
    await expect(
      runDueAutomations({
        ctx,
        now: Date.UTC(2026, 5, 1, 9, 5),
        isActive: () => true,
        captureTarget: (a) => a
      })
    ).resolves.toBeUndefined()
    // Must never launch a wrong/partial run for an unrecognized schedule.
    expect(launched).toHaveLength(0)
  })

  it('merges duplicate tasks atomically, preserves ALL historical runs without pruning, and fully restores on undo (Item 6)', async () => {
    const dtstart = Date.UTC(2026, 5, 1, 0, 0)
    const { store } = await storeWith({
      name: 'Seed',
      rrule: '0 6 * * *',
      dtstart,
      timezone: 'UTC'
    })
    const commonBot = { botId: 'bot-1', runsIn: 'new' as const, resultsTo: 'chat' as const }
    const t1 = store.createAutomation({
      name: 'Revenue 09:30',
      prompt: 'Check store revenue',
      agentId: 'pelago-direct',
      bot: commonBot,
      projectId: '',
      workspaceMode: 'existing',
      timezone: 'UTC',
      rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=30',
      dtstart,
      maxRunCostUsd: 2
    })
    const t2 = store.createAutomation({
      name: 'Revenue 12:00',
      prompt: 'Check store revenue',
      agentId: 'pelago-direct',
      bot: commonBot,
      projectId: '',
      workspaceMode: 'existing',
      timezone: 'UTC',
      rrule: 'FREQ=DAILY;BYHOUR=12;BYMINUTE=0',
      dtstart,
      maxRunCostUsd: 2
    })
    const t3 = store.createAutomation({
      name: 'Revenue 18:45',
      prompt: 'Check store revenue',
      agentId: 'pelago-direct',
      bot: commonBot,
      projectId: '',
      workspaceMode: 'existing',
      timezone: 'UTC',
      rrule: 'FREQ=DAILY;BYHOUR=18;BYMINUTE=45',
      dtstart,
      maxRunCostUsd: 2
    })

    // Seed historical runs across all three tasks.
    const r1 = store.createAutomationRun(t1, Date.UTC(2026, 5, 1, 9, 30), 'scheduled')
    const r2a = store.createAutomationRun(t2, Date.UTC(2026, 5, 1, 12, 0), 'scheduled')
    const r2b = store.createAutomationRun(t2, Date.UTC(2026, 5, 2, 12, 0), 'scheduled')
    const r3 = store.createAutomationRun(t3, Date.UTC(2026, 5, 1, 18, 45), 'scheduled')

    const merged = store.mergeAutomations({
      primaryId: t1.id,
      duplicateIds: [t2.id, t3.id]
    })
    expect(merged.mergedCount).toBe(3)
    expect(merged.preservedRunCount).toBe(4)
    expect(merged.automation.rrule).toBe('30 9 * * * | 0 12 * * * | 45 18 * * *')

    // Duplicates are removed; ALL 4 runs are now viewable on the merged primary task.
    const remainingIds = store.listAutomations().map((a) => a.id)
    expect(remainingIds).toContain(t1.id)
    expect(remainingIds).not.toContain(t2.id)
    expect(remainingIds).not.toContain(t3.id)

    const mergedRuns = store.listAutomationRuns(t1.id)
    expect(mergedRuns.map((r) => r.id).sort()).toEqual([r1.id, r2a.id, r2b.id, r3.id].sort())

    // Undo restores all three tasks and moves every run back to its original task and runNumber.
    const undone = store.undoMergeAutomations(merged.mergeId)
    expect(undone.restored).toBe(true)
    expect(undone.automations).toHaveLength(3)

    const restoredT1 = store.listAutomations().find((a) => a.id === t1.id)!
    const restoredT2 = store.listAutomations().find((a) => a.id === t2.id)!
    const restoredT3 = store.listAutomations().find((a) => a.id === t3.id)!
    expect(restoredT1.rrule).toBe('FREQ=DAILY;BYHOUR=9;BYMINUTE=30')
    expect(restoredT2.rrule).toBe('FREQ=DAILY;BYHOUR=12;BYMINUTE=0')
    expect(restoredT3.rrule).toBe('FREQ=DAILY;BYHOUR=18;BYMINUTE=45')
    expect(store.listAutomationRuns(t1.id).map((r) => r.id)).toEqual([r1.id])
    expect(store.listAutomationRuns(t2.id).map((r) => r.id).sort()).toEqual([r2a.id, r2b.id].sort())
    expect(store.listAutomationRuns(t3.id).map((r) => r.id)).toEqual([r3.id])
  })

  it('refuses merging tasks with conflicting cost limits, resultsTo, or enabled state', async () => {
    const dtstart = Date.UTC(2026, 5, 1, 0, 0)
    const { store } = await storeWith({ name: 'Seed', rrule: '0 6 * * *', dtstart, timezone: 'UTC' })
    const a = store.createAutomation({
      name: 'A',
      prompt: 'Check',
      agentId: 'pelago-direct',
      bot: { botId: 'bot-1', runsIn: 'new', resultsTo: 'chat' },
      projectId: '',
      workspaceMode: 'existing',
      timezone: 'UTC',
      rrule: '30 9 * * *',
      dtstart,
      maxRunCostUsd: 1
    })
    const b = store.createAutomation({
      name: 'B',
      prompt: 'Check',
      agentId: 'pelago-direct',
      bot: { botId: 'bot-1', runsIn: 'new', resultsTo: 'chat' },
      projectId: '',
      workspaceMode: 'existing',
      timezone: 'UTC',
      rrule: '0 12 * * *',
      dtstart,
      maxRunCostUsd: 5
    })
    expect(() => store.mergeAutomations({ primaryId: a.id, duplicateIds: [b.id] })).toThrow(
      /cannot merge/i
    )
  })
})
