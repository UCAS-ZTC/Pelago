// Unit tests for duplicate scheduled task detection, merge compatibility checks,
// refusal reasons, and non-blocking create-time merge suggestions (Items 5 & 6).
import { describe, expect, it } from 'vitest'
import type { Automation } from './automation-definition'
import {
  evaluateAutomationMergeCompatibility,
  findDuplicateAutomationGroups,
  findMatchingAutomationForMergeSuggestion
} from './automation-duplicates'

function makeTask(id: string, overrides: Partial<Automation> = {}): Automation {
  return {
    id,
    name: `Task ${id}`,
    prompt: 'Check store revenue and report anomalies',
    agentId: 'pelago-direct',
    bot: { botId: 'bot-ops', runsIn: 'new', resultsTo: 'chat' },
    projectId: '',
    workspaceMode: 'existing',
    workspaceId: null,
    reuseSession: false,
    timezone: 'Asia/Shanghai',
    rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=30',
    dtstart: Date.UTC(2026, 5, 1, 0, 0),
    enabled: true,
    missedRunGraceMinutes: 720,
    nextRunAt: Date.UTC(2026, 5, 2, 1, 30),
    createdAt: 1_000,
    updatedAt: 1_000,
    precheck: null,
    baseBranch: null,
    missedRunPolicy: 'skip',
    schedulerOwner: { kind: 'self' },
    executionTargetType: 'local',
    executionTargetId: 'local',
    ...overrides
  } as Automation
}

describe('duplicate scheduled task grouping and merge compatibility', () => {
  it('groups tasks with same employee and same content across different times as mergeable', () => {
    const morning = makeTask('a1', { rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=30', createdAt: 100 })
    const noon = makeTask('a2', {
      prompt: '  Check   store revenue\nand report anomalies  ',
      rrule: 'FREQ=DAILY;BYHOUR=12;BYMINUTE=0',
      createdAt: 200
    })
    const evening = makeTask('a3', { rrule: 'FREQ=DAILY;BYHOUR=18;BYMINUTE=45', createdAt: 300 })
    const otherBot = makeTask('b1', {
      bot: { botId: 'bot-other', runsIn: 'new', resultsTo: 'chat' },
      rrule: 'FREQ=DAILY;BYHOUR=10;BYMINUTE=0'
    })

    const groups = findDuplicateAutomationGroups([evening, morning, noon, otherBot])
    expect(groups).toHaveLength(1)
    expect(groups[0]!.automations.map((a) => a.id)).toEqual(['a1', 'a2', 'a3'])
    expect(groups[0]!.canMerge).toBe(true)
    expect(groups[0]!.combinedRrule).toBe('30 9 * * * | 0 12 * * * | 45 18 * * *')
    expect(groups[0]!.conflictReasons).toEqual([])
  })

  it('refuses merge with explicit reasons when cost limits, resultsTo, enabled, trial, or >24 rules differ', () => {
    const base = makeTask('a1', { rrule: '30 9 * * *', maxRunCostUsd: 1 })
    const diffCost = makeTask('a2', { rrule: '0 12 * * *', maxRunCostUsd: 5 })
    expect(evaluateAutomationMergeCompatibility([base, diffCost])).toMatchObject({
      canMerge: false,
      conflictReasons: ['cost_limits_differ']
    })

    const diffDest = makeTask('a3', {
      rrule: '0 12 * * *',
      maxRunCostUsd: 1,
      bot: { botId: 'bot-ops', runsIn: 'new', resultsTo: 'none' }
    })
    expect(evaluateAutomationMergeCompatibility([base, diffDest])).toMatchObject({
      canMerge: false,
      conflictReasons: ['results_to_differ']
    })

    const diffEnabled = makeTask('a4', { rrule: '0 12 * * *', maxRunCostUsd: 1, enabled: false })
    expect(evaluateAutomationMergeCompatibility([base, diffEnabled])).toMatchObject({
      canMerge: false,
      conflictReasons: ['enabled_differ']
    })

    const pendingTrial = makeTask('a5', {
      rrule: '0 12 * * *',
      maxRunCostUsd: 1,
      trial: { kind: 'edit', status: 'ready', createdAt: 1, updatedAt: 1 }
    })
    expect(evaluateAutomationMergeCompatibility([base, pendingTrial])).toMatchObject({
      canMerge: false,
      conflictReasons: ['pending_trial']
    })

    const manyA = makeTask('m1', {
      rrule: Array.from({ length: 15 }, (_, h) => `0 ${h} * * *`).join(' | ')
    })
    const manyB = makeTask('m2', {
      rrule: Array.from({ length: 10 }, (_, i) => `30 ${i} * * *`).join(' | ')
    })
    expect(evaluateAutomationMergeCompatibility([manyA, manyB])).toMatchObject({
      canMerge: false,
      conflictReasons: ['too_many_times']
    })
  })

  it('produces a non-blocking create-time merge suggestion when a matching task already exists', () => {
    const existing = makeTask('old-1', { name: 'Morning revenue', rrule: '30 9 * * *' })
    const newlyCreated = makeTask('new-1', { name: 'Evening revenue', rrule: '45 18 * * *' })
    const suggestion = findMatchingAutomationForMergeSuggestion([existing, newlyCreated], newlyCreated)
    expect(suggestion).not.toBeNull()
    expect(suggestion?.existingAutomationId).toBe('old-1')
    expect(suggestion?.combinedRrule).toBe('30 9 * * * | 45 18 * * *')
    expect(suggestion?.message).toContain('Morning revenue')
  })
})
