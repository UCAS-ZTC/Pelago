import { describe, expect, it, vi } from 'vitest'
import type { Automation } from '../../shared/automations/automation-definition'
import { automationRunFailure } from '../../shared/automations/history/automation-run-failure-copy'
import {
  runScheduledOccurrence,
  type AutomationTriggerRunContext
} from './automation-trigger-runs'

const BASE_TIME = Date.UTC(2026, 10, 29, 9, 0, 0)

function repeatingAutomation(): Automation {
  return {
    id: 'auto-repeat-1',
    name: 'Morning Digest',
    prompt: 'Summarize inbox',
    precheck: null,
    agentId: 'codex',
    runContext: null,
    projectId: 'repo-1',
    executionTargetType: 'local',
    executionTargetId: 'local',
    schedulerOwner: 'local_host_service',
    workspaceMode: 'existing',
    workspaceId: 'ws-1',
    baseBranch: null,
    reuseSession: false,
    timezone: 'UTC',
    rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0',
    dtstart: BASE_TIME,
    enabled: true,
    nextRunAt: BASE_TIME,
    missedRunPolicy: 'run_once_within_grace',
    missedRunGraceMinutes: 15,
    createdAt: BASE_TIME - 60_000,
    updatedAt: BASE_TIME - 60_000
  }
}

describe('global emergency stop holds repeating schedules silently before grace or refusal checks', () => {
  it('does not record missed runs, probe target refusals, or advance nextRunAt when past grace during emergency stop', async () => {
    const automation = repeatingAutomation()
    const createRun = vi.fn(async () => ({ id: 'missed-1', status: 'pending' }))
    const updateRun = vi.fn(async (patch: Record<string, unknown>) => ({ id: 'missed-1', ...patch }))
    const repeatSkip = vi.fn()
    const advanceNextRun = vi.fn()
    const describeRefusal = vi.fn(async () => automationRunFailure('wslMoveOwnedByHost'))
    const launch = vi.fn()

    const ctx = {
      store: {
        listAutomations: () => [automation],
        listAutomationRuns: () => [],
        getLatestAutomationOccurrence: () => BASE_TIME,
        getAutomationScheduleSpreadMs: () => 0,
        countEarlierMissedAutomationOccurrences: () => 2
      },
      runs: {
        createRun,
        updateRun,
        repeatSkip,
        advanceNextRun,
        foldEvent: vi.fn(),
        commitRun: vi.fn()
      },
      wakeGateDelayMs: 0,
      inLane: (_id: string, op: () => Promise<unknown>) => op(),
      describeRefusal,
      checkScheduledGuards: vi.fn(async () => automationRunFailure('emergencyStop')),
      resolveTarget: () => ({ kind: 'repo', workspaceId: 'ws-1' }),
      dispatch: vi.fn(),
      launch,
      once: null
    } as unknown as AutomationTriggerRunContext

    // 2 hours past scheduledFor (> 15m grace) while emergency stop is active.
    await runScheduledOccurrence(ctx, automation, BASE_TIME + 2 * 60 * 60_000)

    expect(createRun).not.toHaveBeenCalled()
    expect(updateRun).not.toHaveBeenCalled()
    expect(repeatSkip).not.toHaveBeenCalled()
    expect(advanceNextRun).not.toHaveBeenCalled()
    expect(describeRefusal).not.toHaveBeenCalled()
    expect(launch).not.toHaveBeenCalled()
  })

  it('does not probe target refusals or write repeatSkip when emergency stop state is unreadable', async () => {
    const automation = repeatingAutomation()
    const createRun = vi.fn()
    const repeatSkip = vi.fn(async () => ({ id: 'skip-1' }))
    const advanceNextRun = vi.fn()
    const describeRefusal = vi.fn(async () => ({
      error: 'WSL distro is stopped.',
      errorCode: 'wslDistroStopped'
    }))

    const ctx = {
      store: {
        listAutomations: () => [automation],
        listAutomationRuns: () => [],
        getLatestAutomationOccurrence: () => BASE_TIME,
        getAutomationScheduleSpreadMs: () => 0
      },
      runs: {
        createRun,
        updateRun: vi.fn(),
        repeatSkip,
        advanceNextRun,
        foldEvent: vi.fn(),
        commitRun: vi.fn()
      },
      wakeGateDelayMs: 0,
      inLane: (_id: string, op: () => Promise<unknown>) => op(),
      describeRefusal,
      checkScheduledGuards: vi.fn(async () => automationRunFailure('emergencyStopUnreadable')),
      resolveTarget: () => ({ kind: 'repo', workspaceId: 'ws-1' }),
      dispatch: vi.fn(),
      launch: vi.fn(),
      once: null
    } as unknown as AutomationTriggerRunContext

    await runScheduledOccurrence(ctx, automation, BASE_TIME + 5_000)

    expect(describeRefusal).not.toHaveBeenCalled()
    expect(repeatSkip).not.toHaveBeenCalled()
    expect(advanceNextRun).not.toHaveBeenCalled()
    expect(createRun).not.toHaveBeenCalled()
  })
})
