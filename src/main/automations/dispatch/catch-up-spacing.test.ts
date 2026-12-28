import { describe, expect, it } from 'vitest'
import type { Automation } from '../../../shared/automations/automation-definition'
import type { AutomationRun } from '../../../shared/automations/history/automation-run'
import { SCHEDULED_START_WINDOW_MS } from '../../../shared/automations/scheduling/automation-schedule-spread'
import { CATCH_UP_SPACING_MS, holdsForCatchUpSpacing } from './catch-up-spacing'

const NOW = Date.UTC(2026, 11, 2, 8, 0, 0)
const HOUR = 3_600_000

const batch = (id: string, botId: string | null = 'poster', graceMinutes = 720) =>
  ({ id, missedRunGraceMinutes: graceMinutes, ...(botId ? { bot: { botId } } : {}) }) as Automation

function held(input: {
  automation: Automation
  others?: Automation[]
  runs?: Record<string, Partial<AutomationRun>[]>
  lateMs?: number
  wakeGateDelayMs?: number
}): boolean {
  const all = [input.automation, ...(input.others ?? [])]
  return holdsForCatchUpSpacing(
    {
      wakeGateDelayMs: input.wakeGateDelayMs ?? 0,
      store: {
        listAutomations: () => all,
        listAutomationRuns: (id?: string) => (input.runs?.[id ?? ''] ?? []) as AutomationRun[],
        getLatestAutomationOccurrence: () => NOW - (input.lateMs ?? 6 * HOUR),
        getAutomationScheduleSpreadMs: () => 0
      }
    },
    input.automation,
    NOW
  )
}

const started = (agoMs: number, extra: Partial<AutomationRun> = {}): Partial<AutomationRun> => ({
  trigger: 'scheduled',
  status: 'dispatched',
  createdAt: NOW - agoMs,
  scheduledFor: NOW - agoMs - 6 * HOUR,
  ...extra
})

describe('holdsForCatchUpSpacing', () => {
  const others = [batch('batch-1')]

  it('starts the first missed batch and holds the next one of the same bot', () => {
    expect(held({ automation: batch('batch-1') })).toBe(false)
    expect(held({ automation: batch('batch-2'), others, runs: { 'batch-1': [started(50)] } })).toBe(true)
  })

  it('lets the next one start once the gap has passed', () => {
    const runs = { 'batch-1': [started(CATCH_UP_SPACING_MS)] }
    expect(held({ automation: batch('batch-2'), others, runs })).toBe(false)
  })

  it('never holds a run on time, another bot, or one that will be recorded as missed', () => {
    const runs = { 'batch-1': [started(50)] }
    expect(held({ automation: batch('batch-2'), others, runs, lateMs: 30_000 })).toBe(false)
    expect(held({ automation: batch('batch-2', 'other-bot'), others, runs })).toBe(false)
    expect(held({ automation: batch('batch-2', null), others, runs })).toBe(false)
    expect(held({ automation: batch('batch-2', 'poster', 0), others, runs })).toBe(false)
  })

  it('ignores runs that started nothing or that the owner started', () => {
    for (const run of [started(50, { status: 'skipped_missed' }), started(50, { trigger: 'manual' })]) {
      expect(held({ automation: batch('batch-2'), others, runs: { 'batch-1': [run] } })).toBe(false)
    }
  })

  it('does not wait for a run that itself started on time', () => {
    const onTime = started(50, { scheduledFor: NOW - 50 - SCHEDULED_START_WINDOW_MS })
    expect(
      held({ automation: batch('daily'), others: [batch('frequent')], runs: { frequent: [onTime] } })
    ).toBe(false)
  })

  it('never holds a run whose grace would end before the gap does', () => {
    const runs = { 'batch-1': [started(60_000)] }
    const lateMs = HOUR
    // The gap ends 64 minutes after the occurrence.
    expect(held({ automation: batch('short', 'poster', 63), others, runs, lateMs })).toBe(false)
    expect(held({ automation: batch('long', 'poster', 64), others, runs, lateMs })).toBe(true)
  })

  it('counts the gap from the last of several late starts', () => {
    const several = { 'batch-1': [started(60_000)], 'batch-2': [started(4 * 60_000)] }
    const input = { others: [...others, batch('batch-2')], runs: several, lateMs: HOUR }
    expect(held({ automation: batch('short', 'poster', 63), ...input })).toBe(false)
    expect(held({ automation: batch('long', 'poster', 64), ...input })).toBe(true)
  })

  it('does not count the wake gate credit of this tick for the tick after the gap', () => {
    const runs = { 'batch-1': [started(0)] }
    const lateMs = HOUR
    const wakeGateDelayMs = 30 * 60_000
    expect(
      held({ automation: batch('short', 'poster', 40), others, runs, lateMs, wakeGateDelayMs })
    ).toBe(false)
  })
})
