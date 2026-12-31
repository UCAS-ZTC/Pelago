import { describe, expect, it } from 'vitest'
import type { Automation } from '../../../shared/automations/automation-definition'
import type { UnifiedRunItem } from '../../../shared/automations/unified-run-history'
import {
  buildUnifiedRangeSummary,
  computeConsecutiveFailingSchedules
} from './unified-run-briefing-stats'

function makeRunItem(
  automationId: string,
  id: string,
  outcome: UnifiedRunItem['outcome'],
  occurredAt: number
): UnifiedRunItem {
  return {
    id,
    kind: 'scheduled',
    title: id,
    botId: 'bot-1',
    botName: 'Zhou Ning',
    occurredAt,
    durationMs: 100,
    outcome,
    cost: { status: 'unknown' },
    deliverables: [],
    openTarget: { kind: 'automation_run', automationId, runId: id }
  }
}

function makeAutomation(id: string, name: string, enabled: boolean): Automation {
  return {
    id,
    name,
    enabled,
    botId: 'bot-1'
  } as unknown as Automation
}

describe('unified-run-briefing-stats range totals and consecutive schedule failure streaks', () => {
  it('counts exact done and failed runs inside [sinceMs, untilMs] while ignoring trials and skipped runs', () => {
    const items: UnifiedRunItem[] = []
    for (let i = 0; i < 120; i += 1) {
      items.push(makeRunItem('auto-1', `done-${i}`, 'done', 10_000 + i))
    }
    items.push(makeRunItem('auto-1', 'fail-1', 'failed', 10_500))
    items.push(makeRunItem('auto-1', 'fail-2', 'failed', 10_501))
    items.push(makeRunItem('auto-1', 'skip-1', 'skipped', 10_502))
    items.push(makeRunItem('auto-1', 'trial-1', 'trial', 10_503))
    items.push(makeRunItem('auto-1', 'too-old', 'failed', 5_000))
    items.push(makeRunItem('auto-1', 'too-new', 'done', 20_000))

    const summary = buildUnifiedRangeSummary({
      items,
      sinceMs: 10_000,
      untilMs: 15_000,
      truncated: false
    })
    expect(summary).toEqual({ done: 120, failed: 2 })
  })

  it('flags only enabled schedules with 2 or more consecutive latest failures and ignores recovered or disabled ones', () => {
    const autoById = new Map<string, Automation>([
      ['auto-bad', makeAutomation('auto-bad', 'Inventory sync', true)],
      ['auto-recovered', makeAutomation('auto-recovered', 'Daily report', true)],
      ['auto-once', makeAutomation('auto-once', 'Weekly digest', true)],
      ['auto-disabled', makeAutomation('auto-disabled', 'Paused sync', false)]
    ])

    const scheduledItems: UnifiedRunItem[] = [
      // auto-bad: skipped (ignored) -> 3 consecutive failures -> older done
      makeRunItem('auto-bad', 'r4', 'skipped', 4_000),
      makeRunItem('auto-bad', 'r3', 'failed', 3_000),
      makeRunItem('auto-bad', 'r2', 'failed', 2_000),
      makeRunItem('auto-bad', 'r1', 'failed', 1_000),
      makeRunItem('auto-bad', 'r0', 'done', 500),
      // auto-recovered: newest run succeeded -> streak broken
      makeRunItem('auto-recovered', 'rec3', 'done', 3_000),
      makeRunItem('auto-recovered', 'rec2', 'failed', 2_000),
      makeRunItem('auto-recovered', 'rec1', 'failed', 1_000),
      // auto-once: only 1 failure -> not flagged
      makeRunItem('auto-once', 'o1', 'failed', 1_000),
      // auto-disabled: 2 failures but disabled -> not flagged
      makeRunItem('auto-disabled', 'd2', 'failed', 2_000),
      makeRunItem('auto-disabled', 'd1', 'failed', 1_000)
    ]

    const failing = computeConsecutiveFailingSchedules(scheduledItems, autoById)
    expect(failing).toHaveLength(1)
    expect(failing[0]).toEqual({
      automationId: 'auto-bad',
      automationName: 'Inventory sync',
      botId: 'bot-1',
      botName: 'Zhou Ning',
      consecutiveFailures: 3,
      latestRunId: 'r3',
      latestOccurredAt: 3_000
    })
  })
})
