import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import type { PelagoModelPolicy } from '../../../../shared/ztc-bots/pelago-model-registry-schema'
import type * as LedgerStoreModule from '../../../bots/pelago-model-routing/pelago-model-ledger-store'
import { PelagoModelLedgerStore } from '../../../bots/pelago-model-routing/pelago-model-ledger-store'

const mocks = vi.hoisted(() => ({
  ledger: null as PelagoModelLedgerStore | null,
  companyPolicy: null as PelagoModelPolicy | null,
  callerResolution: { isAgent: false, callerBot: null as Bot | null }
}))

vi.mock('../../../bots/pelago-model-routing/pelago-model-ledger-store', async (importOriginal) => {
  const actual = await importOriginal<typeof LedgerStoreModule>()
  return {
    ...actual,
    getHostModelLedgerStore: () => mocks.ledger!
  }
})
vi.mock('../../../bots/pelago-model-routing/pelago-model-registry-store', () => ({
  readCompanyModelPolicy: async () => mocks.companyPolicy
}))
vi.mock('../../../bots/pelago-org/pelago-governance-runtime-auth', () => ({
  resolveCallerBotFromRpc: () => mocks.callerResolution
}))

import { PELAGO_MODEL_FINOPS_METHOD } from './pelago-model-finops-method'

function makeBot(id: string, name: string, departmentId?: string): Bot {
  return {
    id,
    name,
    hostId: 'local',
    agent: 'pelago-direct',
    ...(departmentId ? { org: { role: 'member', departmentId } } : {})
  } as unknown as Bot
}

function makeDept(
  deptId: string,
  name: string,
  parentDeptId: string | null,
  budget?: PelagoModelPolicy['budget']
): PelagoDepartmentRecord {
  return {
    deptId,
    name,
    kind: 'department',
    kindLabel: null,
    parentDeptId,
    headBotId: null,
    linkedGroupId: null,
    autoSyncChannel: false,
    charter: null,
    accentToken: 'primary',
    sortOrder: 0,
    modelPolicy: budget ? { budget } : null,
    createdAt: 1,
    updatedAt: 1
  }
}

beforeEach(() => {
  mocks.ledger = PelagoModelLedgerStore.open(':memory:')
  mocks.companyPolicy = null
  mocks.callerResolution = { isAgent: false, callerBot: null }
})

afterEach(() => {
  mocks.ledger?.close()
  mocks.ledger = null
})

describe('PELAGO_MODEL_FINOPS_METHOD company & department-subtree budgetAlerts', () => {
  it('emits company-level and department-subtree alerts when aggregate spend approaches or exceeds configured budgets', async () => {
    const now = Date.now()
    const botA = makeBot('bot-a', 'Web Dev', 'dept-web')
    const botB = makeBot('bot-b', 'Core Dev', 'div-eng')
    const departments = [
      makeDept('div-eng', 'Engineering', null, { dailyHardUsd: 10 }),
      makeDept('dept-web', 'Web', 'div-eng')
    ]
    mocks.companyPolicy = { budget: { dailyHardUsd: 10 } }

    // Each individual bot spends $4.50 (< $10), but Engineering subtree & Company total = $9.00 (>= 80% of $10 hard cap).
    mocks.ledger!.recordUsageEvent({
      id: 'e1',
      botId: 'bot-a',
      deptId: 'dept-web',
      sessionId: 's1',
      agent: 'pelago-direct',
      tier: 'balanced',
      billingKind: 'api',
      quotaWeight: 1,
      inputTokens: 1000,
      outputTokens: 500,
      costUsd: 4.5,
      costBasis: 'measured',
      routingSource: 'user',
      createdAt: now
    })
    mocks.ledger!.recordUsageEvent({
      id: 'e2',
      botId: 'bot-b',
      deptId: 'div-eng',
      sessionId: 's2',
      agent: 'pelago-direct',
      tier: 'balanced',
      billingKind: 'api',
      quotaWeight: 1,
      inputTokens: 1000,
      outputTokens: 500,
      costUsd: 4.5,
      costBasis: 'measured',
      routingSource: 'user',
      createdAt: now
    })

    const context = {
      caller: { kind: 'desktop' },
      plugin: null,
      runtime: {
        pelagoOrg: { listDepartments: async () => departments },
        bots: { enabled: () => true, list: () => [botA, botB] }
      }
    }

    const approaching = await PELAGO_MODEL_FINOPS_METHOD.handler(
      { windowDays: 7 },
      context as never
    )
    expect(approaching.budgetAlerts.map((a) => ({ id: a.botId, level: a.level }))).toEqual([
      { id: 'company', level: 'soft_warn' },
      { id: 'dept:div-eng', level: 'soft_warn' }
    ])

    // Push Engineering subtree + Company over $10 hard cap ($11 total).
    mocks.ledger!.recordUsageEvent({
      id: 'e3',
      botId: 'bot-a',
      deptId: 'dept-web',
      sessionId: 's1',
      agent: 'pelago-direct',
      tier: 'balanced',
      billingKind: 'api',
      quotaWeight: 1,
      inputTokens: 1000,
      outputTokens: 500,
      costUsd: 2,
      costBasis: 'measured',
      routingSource: 'user',
      createdAt: now
    })

    const exceeded = await PELAGO_MODEL_FINOPS_METHOD.handler({ windowDays: 7 }, context as never)
    expect(
      exceeded.budgetAlerts.map((a) => ({ id: a.botId, level: a.level, hardLocked: a.hardLocked }))
    ).toEqual([
      { id: 'company', level: 'hard_locked', hardLocked: true },
      { id: 'dept:div-eng', level: 'hard_locked', hardLocked: true }
    ])
  })

  it('never leaks company or department-wide budget alerts to non-owner bot callers', async () => {
    const now = Date.now()
    const botA = makeBot('bot-a', 'Web Dev', 'dept-web')
    const botB = makeBot('bot-b', 'Core Dev', 'div-eng')
    const departments = [
      makeDept('div-eng', 'Engineering', null, { dailyHardUsd: 5 }),
      makeDept('dept-web', 'Web', 'div-eng')
    ]
    mocks.companyPolicy = { budget: { dailyHardUsd: 5 } }
    mocks.callerResolution = { isAgent: true, callerBot: botA }
    mocks.ledger!.recordUsageEvent({
      id: 'e-other',
      botId: 'bot-b',
      deptId: 'div-eng',
      sessionId: 's2',
      agent: 'pelago-direct',
      tier: 'balanced',
      billingKind: 'api',
      quotaWeight: 1,
      inputTokens: 1000,
      outputTokens: 500,
      costUsd: 6,
      costBasis: 'measured',
      routingSource: 'user',
      createdAt: now
    })

    const context = {
      caller: { kind: 'agent' },
      plugin: null,
      runtime: {
        pelagoOrg: { listDepartments: async () => departments },
        bots: { enabled: () => true, list: () => [botA, botB] }
      }
    }

    const res = await PELAGO_MODEL_FINOPS_METHOD.handler({ windowDays: 7 }, context as never)
    expect(res.budgetAlerts).toEqual([])
  })

  it('does not trigger false soft_warn at $0.00 spend for tiny hard caps (< $0.00625) (BUG-L1)', async () => {
    const botA = makeBot('bot-a', 'Web Dev', 'dept-web')
    const departments = [makeDept('dept-web', 'Web', null, { dailyHardUsd: 0.005 })]
    mocks.companyPolicy = { budget: { dailyHardUsd: 0.005 } }
    const context = {
      caller: { kind: 'desktop' },
      plugin: null,
      runtime: {
        pelagoOrg: { listDepartments: async () => departments },
        bots: { enabled: () => true, list: () => [botA] }
      }
    }

    const zeroSpend = await PELAGO_MODEL_FINOPS_METHOD.handler({ windowDays: 7 }, context as never)
    expect(zeroSpend.budgetAlerts).toEqual([])

    mocks.ledger!.recordUsageEvent({
      id: 'e-tiny',
      botId: 'bot-a',
      deptId: 'dept-web',
      sessionId: 's-tiny',
      agent: 'pelago-direct',
      tier: 'economy',
      billingKind: 'api',
      quotaWeight: 1,
      inputTokens: 100,
      outputTokens: 50,
      costUsd: 0.0045,
      costBasis: 'measured',
      routingSource: 'user',
      createdAt: Date.now()
    })

    const nearCap = await PELAGO_MODEL_FINOPS_METHOD.handler({ windowDays: 7 }, context as never)
    expect(nearCap.budgetAlerts.map((a) => ({ id: a.botId, level: a.level }))).toEqual([
      { id: 'company', level: 'soft_warn' },
      { id: 'dept:dept-web', level: 'soft_warn' }
    ])
  })
})
