import { describe, expect, it } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import { analyzePelagoFinopsRoi } from '../../../../shared/ztc-bots/pelago-finops-roi'
import type { PelagoModelFinopsSummary } from '../../../../shared/ztc-bots/pelago-model-finops-types'
import { buildEffectiveFinopsMaxTierByBot } from './PelagoFinopsRoiCard'

function makeBot(id: string, overrides: Partial<Bot> = {}): Bot {
  return {
    id,
    name: `Bot ${id}`,
    hostId: LOCAL_EXECUTION_HOST_ID,
    folder: id,
    folderWorkspaceId: `fw-${id}`,
    agent: 'pelago-direct',
    avatar: null,
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: null,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

function makeDept(
  deptId: string,
  overrides: Partial<PelagoDepartmentRecord> = {}
): PelagoDepartmentRecord {
  return {
    deptId,
    name: deptId,
    kind: 'department',
    kindLabel: null,
    parentDeptId: null,
    headBotId: null,
    linkedGroupId: null,
    autoSyncChannel: true,
    charter: null,
    accentToken: 'primary',
    sortOrder: 0,
    modelPolicy: null,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

function makeFrontierHeavySummary(botIds: readonly string[]): PelagoModelFinopsSummary {
  return {
    windowDays: 7,
    generatedAt: 1000,
    totalCalls: botIds.length * 10,
    totalInputTokens: 1000,
    totalOutputTokens: 500,
    totalCacheReadTokens: 0,
    measuredCostUsd: 10,
    estimatedCostUsd: 0,
    frontierBaselineUsd: 10,
    estimatedSavingsUsd: 0,
    estimatedSavingsPercent: 0,
    totalQuotaUnits: 50,
    frontierBaselineQuotaUnits: 50,
    savedQuotaUnits: 0,
    failoverCalls: 0,
    byTier: [],
    byAgent: [],
    byBot: botIds.map((botId) => ({
      botId,
      calls: 10,
      measuredCostUsd: 10,
      estimatedCostUsd: 0,
      quotaUnits: 50,
      failoverCalls: 0,
      tierCalls: { economy: 1, balanced: 1, frontier: 8 },
      tierMeasuredCostUsd: { economy: 0.1, balanced: 0.9, frontier: 9 },
      tierEstimatedCostUsd: { economy: 0, balanced: 0, frontier: 0 },
      tierQuotaUnits: { economy: 0.5, balanced: 1, frontier: 40 }
    })),
    budgetAlerts: []
  }
}

describe('PelagoFinopsRoiCard effective 3-layer policy resolution', () => {
  it('suppresses false-positive Frontier Apply recommendations when capped at company or department/ancestor level', () => {
    const parentDept = makeDept('dept-root', { modelPolicy: { maxTier: 'balanced' } })
    const childDept = makeDept('dept-child', { parentDeptId: 'dept-root', modelPolicy: null })
    const uncappedDept = makeDept('dept-open', { modelPolicy: null })

    const botUnderDeptCap = makeBot('bot-dept-capped', {
      org: { role: 'member', departmentId: 'dept-child' }
    })
    const botOptOut = makeBot('bot-opt-out', {
      org: { role: 'member', departmentId: 'dept-child' },
      modelPolicy: { inheritParent: false }
    })
    const botUncapped = makeBot('bot-open', {
      org: { role: 'member', departmentId: 'dept-open' }
    })
    const bots = [botUnderDeptCap, botOptOut, botUncapped]
    const departments = [parentDept, childDept, uncappedDept]
    const summary = makeFrontierHeavySummary(bots.map((b) => b.id))

    // Without company cap: ancestor department cap suppresses bot-dept-capped, while bot-opt-out & bot-open stay flagged.
    const mapWithoutCompanyCap = buildEffectiveFinopsMaxTierByBot(bots, null, departments)
    expect(mapWithoutCompanyCap.get('bot-dept-capped')).toBe('balanced')
    expect(mapWithoutCompanyCap.get('bot-opt-out')).toBe('frontier')
    expect(mapWithoutCompanyCap.get('bot-open')).toBe('frontier')

    const reportDeptOnly = analyzePelagoFinopsRoi(summary, mapWithoutCompanyCap, undefined)
    expect(reportDeptOnly.recommendations.map((r) => r.botId)).toEqual(['bot-open', 'bot-opt-out'])

    // With company cap = balanced: bot-open and bot-dept-capped are suppressed; only inheritParent:false bot remains.
    const companyCap = { maxTier: 'balanced' as const }
    const mapWithCompanyCap = buildEffectiveFinopsMaxTierByBot(bots, companyCap, departments)
    expect(mapWithCompanyCap.get('bot-open')).toBe('balanced')
    const reportCompanyCap = analyzePelagoFinopsRoi(summary, mapWithCompanyCap, companyCap.maxTier)
    expect(reportCompanyCap.recommendations.map((r) => r.botId)).toEqual(['bot-opt-out'])
  })
})
