import { describe, expect, it } from 'vitest'
import type { Bot } from '../../../../../shared/bot-types'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineRun
} from '../../../../../shared/ztc-bots/pelago-pipeline-contract'
import type { ZtcEventRule } from '../../../../../shared/ztc-events/ztc-event-types'
import {
  briefingRows,
  nextBriefingAt,
  ruleRows,
  workflowRows,
  type AutomaticWorkWords
} from './automatic-work-rows'

const fill = (text: string, values: Record<string, unknown> = {}): string =>
  text.replace(/\{\{(\w+)\}\}/g, (_, key: string) => String(values[key] ?? ''))
const words: AutomaticWorkWords = {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the English default is all these tests read.
  t: ((_key: string, fallback: string, values?: Record<string, unknown>) =>
    fill(fallback, values)) as AutomaticWorkWords['t'],
  intlLocale: 'en'
}

const bot = (id: string, name: string): Bot =>
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: rows read only an employee's id, name and place.
  ({ id, name, paused: false }) as Bot
const bots = [bot('ada', 'Ada'), bot('ben', 'Ben')]

function workflow(change: Partial<PelagoPipelineDefinition> = {}): PelagoPipelineDefinition {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the fields a row reads.
  return {
    pipelineId: 'p1',
    name: 'Morning news',
    enabled: true,
    rootNode: {
      id: 'root',
      kind: 'sequence',
      steps: [
        { id: 's1', kind: 'agent_step', title: 'Collect', botTarget: 'ada' },
        { id: 's2', kind: 'agent_step', title: 'Write', botTarget: 'ben' },
        { id: 's3', kind: 'agent_step', title: 'Check', botTarget: 'ada' }
      ]
    },
    schedule: null,
    ...change
  } as PelagoPipelineDefinition
}

function rule(change: Partial<ZtcEventRule> = {}): ZtcEventRule {
  return {
    id: 'r1',
    name: 'Look into failures',
    enabled: true,
    eventTypes: ['automation.failed', 'worker.failed', 'bot.turn.failed'],
    matchMode: 'first',
    maxDepth: 4,
    cooldownMs: 0,
    routes: [
      { id: 'a', name: '', action: { kind: 'wake_bot', botId: 'ben', promptTemplate: '' } }
    ],
    failureCount: 0,
    circuitBroken: false,
    createdAt: 1,
    updatedAt: 1,
    ...change
  }
}

const NOW = new Date(2026, 11, 28, 8, 0).getTime() // a Monday

describe('workflows', () => {
  const rows = (
    pipelines: PelagoPipelineDefinition[],
    rules: ZtcEventRule[] = [],
    runs: PelagoPipelineRun[] = []
  ) => workflowRows({ pipelines, runs, rules, bots, now: NOW }, words)

  it('says the time in words, when it runs next and who takes part', () => {
    const [row] = rows([workflow({ schedule: { enabled: true, cron: '@weekdays' } })])
    expect(row?.when).toMatch(/^Weekdays at 9:00/)
    expect(row?.nextAt).toBe(new Date(2026, 11, 28, 9, 0).getTime())
    expect(row?.who).toBe('Ada and Ben')
  })

  it('never shows a time expression', () => {
    const [row] = rows([workflow({ schedule: { enabled: true, cron: '0 9 1,15 * *' } })])
    expect(row?.when).toBe('At times you set')
  })

  it('has no next run while it is off or its schedule is off', () => {
    const schedule = { enabled: true, cron: '@daily' }
    expect(rows([workflow({ enabled: false, schedule })])[0]?.nextAt).toBeNull()
    const [manual] = rows([workflow({ schedule: { ...schedule, enabled: false } })])
    expect(manual).toMatchObject({ nextAt: null, when: 'When you start it' })
  })

  it('names the rule that starts it', () => {
    const starts = rule({
      routes: [{ id: 'a', name: '', action: { kind: 'run_pipeline', pipelineId: 'p1' } }]
    })
    expect(rows([workflow()], [starts])[0]?.when).toBe('When the rule “Look into failures” applies')
    expect(rows([workflow()], [{ ...starts, enabled: false }])[0]?.when).toBe('When you start it')
  })

  it('shows its newest run', () => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the fields a row reads.
    const run = (settledAt: number, status: PelagoPipelineRun['status']) =>
      ({ pipelineId: 'p1', status, settledAt, pausedReason: null }) as PelagoPipelineRun
    const [row] = rows([workflow()], [], [run(50, 'failed'), run(40, 'completed')])
    expect(row?.last).toMatchObject({ at: 50, tone: 'failed' })
    expect(rows([workflow()])[0]?.last).toMatchObject({ tone: 'never' })
  })
})

describe('rules', () => {
  it('says what starts it and who is asked, without codes', () => {
    const [row] = ruleRows({ rules: [rule()], bots }, words)
    expect(row).toMatchObject({
      when: 'When one of 3 things happens, such as: Scheduled task failed',
      who: 'Ask Ben',
      on: true,
      problem: null
    })
    const [two] = ruleRows(
      { rules: [rule({ eventTypes: ['automation.failed', 'worker.failed'] })], bots },
      words
    )
    expect(two?.when).toBe('When: Scheduled task failed or Background task failed')
  })

  it('says that a rule stopped by itself, and shows it as off', () => {
    const [row] = ruleRows({ rules: [rule({ circuitBroken: true, failureCount: 3 })], bots }, words)
    expect(row).toMatchObject({ on: false, problem: 'Stopped after failing 3 times in a row' })
  })

  it('says when a rule last ran, and does not call an old host\'s silence "never"', () => {
    const last = (lastRuns?: Parameters<typeof ruleRows>[0]['lastRuns']) =>
      ruleRows({ rules: [rule()], bots, lastRuns }, words)[0]?.last
    const { id } = rule()
    expect(last({ [id]: { at: 5, ok: true } })).toEqual({ at: 5, tone: 'succeeded', statusLabel: 'Done' })
    expect(last({ [id]: { at: 6, ok: false } })).toMatchObject({ at: 6, tone: 'failed' })
    expect(last({})).toMatchObject({ at: null, tone: 'never' })
    expect(last()).toBeNull()
  })

  it('does not show the ID of an employee who left', () => {
    const [row] = ruleRows({ rules: [rule()], bots: [] }, words)
    expect(row?.who).toBe('An employee who is no longer here')
  })
})

describe('briefings', () => {
  const daily = { on: true, time: '08:30', lastAt: 0, lastFailed: false }
  const weekly = { on: false, day: 5, time: '17:00', lastAt: 0, lastFailed: false }

  it('finds the next time today, tomorrow or on the right weekday', () => {
    expect(nextBriefingAt(NOW, '08:30')).toBe(new Date(2026, 11, 28, 8, 30).getTime())
    expect(nextBriefingAt(NOW, '07:00')).toBe(new Date(2026, 11, 29, 7, 0).getTime())
    expect(nextBriefingAt(NOW, '17:00', 5)).toBe(new Date(2027, 0, 1, 17, 0).getTime())
    expect(nextBriefingAt(NOW, '08:00', 1)).toBe(new Date(2027, 0, 4, 8, 0).getTime())
  })

  it('is one row for Home and the chat apps together', () => {
    const channels = [{ name: 'Feishu', time: '09:00' }]
    const [row] = briefingRows({ daily, weekly, channels }, NOW, words)
    expect(row).toMatchObject({ on: true, who: 'Home and Feishu' })
    expect(row?.nextAt).toBe(new Date(2026, 11, 28, 8, 30).getTime())
  })

  it('still shows a briefing that only a chat app gets, at its own time', () => {
    const channels = [{ name: 'Feishu', time: '09:00' }]
    const [row] = briefingRows({ daily: { ...daily, on: false }, weekly, channels }, NOW, words)
    expect(row).toMatchObject({ on: true, who: 'Feishu' })
    expect(row?.nextAt).toBe(new Date(2026, 11, 28, 9, 0).getTime())
  })

  it('says when the last one could not be made', () => {
    const [row] = briefingRows(
      { daily: { ...daily, lastAt: 5, lastFailed: true }, weekly, channels: [] },
      NOW,
      words
    )
    expect(row?.last).toMatchObject({ tone: 'failed', statusLabel: 'Not made' })
  })
})
