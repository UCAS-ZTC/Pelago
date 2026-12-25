// Regression tests for 3-layer (Company -> Dept Subtree -> Bot) budgets, monotonic tightening & Gateway 429 lock.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import {
  CORRUPT_MODEL_POLICY_FAIL_CLOSED,
  lockModelPolicyFailClosed,
  resolveEffectiveModelPolicy
} from '../../../shared/ztc-bots/pelago-model-policy-resolution'
import { ModelFabricLoopbackGateway } from '../../model-fabric/model-fabric-loopback-gateway'
import { createModelFabricProviderStore } from '../../model-fabric/model-fabric-provider-store'
import {
  collectDepartmentSubtreeIds,
  evaluateLayeredBotBudgetStatus
} from './pelago-layered-budget'
import { PelagoModelLedgerStore } from './pelago-model-ledger-store'
import { isRateLimitFailureText } from './pelago-quota-failover'

const tempDirs: string[] = []
afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function makeBot(id: string, departmentId?: string): Bot {
  return {
    id,
    name: id,
    hostId: 'local',
    folder: '/tmp',
    folderWorkspaceId: 'ws_1',
    agent: 'pelago-direct',
    avatar: 'bot',
    paused: false,
    accent: 'blue',
    homeChannelId: 'ch_1',
    homeSessionId: 'sess_1',
    createdAt: 1,
    updatedAt: 1,
    ...(departmentId ? { org: { role: 'member', departmentId } } : {})
  } as unknown as Bot
}

function makeDept(
  deptId: string,
  name: string,
  parentDeptId: string | null,
  dailyHardUsd?: number
): PelagoDepartmentRecord {
  return {
    deptId,
    name,
    kind: 'department',
    kindLabel: null,
    parentDeptId,
    headBotId: null,
    charter: null,
    accentToken: 'chart-1',
    linkedGroupId: null,
    autoSyncChannel: false,
    sortOrder: 0,
    ...(dailyHardUsd !== undefined ? { modelPolicy: { budget: { dailyHardUsd } } } : {}),
    createdAt: 1,
    updatedAt: 1
  }
}

describe('pelago 3-layer aggregate budgets & monotonic clamping', () => {
  it('monotonically tightens child budgets so children cannot raise a parent cap', () => {
    const merged = resolveEffectiveModelPolicy({
      company: { budget: { dailyHardUsd: 10, weeklyHardUsd: 50 } },
      departmentChain: [{ budget: { dailyHardUsd: 25, weeklyHardUsd: 30 } }],
      bot: { budget: { dailyHardUsd: 100, dailySoftUsd: 5 } }
    })
    expect(merged.budget?.dailyHardUsd).toBe(10)
    expect(merged.budget?.weeklyHardUsd).toBe(30)
    expect(merged.budget?.dailySoftUsd).toBe(5)

    // lockModelPolicyFailClosed preserves the non-enumerable lock even across inheritParent: false.
    const locked = lockModelPolicyFailClosed({
      ...CORRUPT_MODEL_POLICY_FAIL_CLOSED,
      budget: { dailyHardUsd: 10 }
    })
    const attemptedEscape = resolveEffectiveModelPolicy({
      company: locked,
      bot: { inheritParent: false, maxTier: 'frontier', budget: { dailyHardUsd: 999 } }
    })
    expect(attemptedEscape.maxTier).toBe('economy')
    expect(attemptedEscape.budget?.dailyHardUsd).toBe(10)
  })

  it('enforces Company aggregate and ancestor Department subtree aggregate hard caps across multiple bots', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pelago-budget-'))
    tempDirs.push(dir)
    const ledger = PelagoModelLedgerStore.open(join(dir, 'ledger.sqlite'))
    try {
      const now = Date.now()
      const depts = [
        makeDept('div_eng', 'Engineering', null, 8),
        makeDept('dept_web', 'Web', 'div_eng'),
        makeDept('dept_ops', 'Ops', null)
      ]
      expect(collectDepartmentSubtreeIds(depts, 'div_eng').sort()).toEqual(['dept_web', 'div_eng'])

      ledger.recordUsageEvent({
        id: 'e1',
        botId: 'bot_a',
        deptId: 'dept_web',
        sessionId: 's1',
        agent: 'pelago-direct',
        model: 'gpt-4o',
        tier: 'balanced',
        billingKind: 'api',
        quotaWeight: 1,
        inputTokens: 100,
        outputTokens: 100,
        costUsd: 5,
        costBasis: 'measured',
        routingSource: 'user',
        createdAt: now
      })
      ledger.recordUsageEvent({
        id: 'e2',
        botId: 'bot_b',
        deptId: 'div_eng',
        sessionId: 's2',
        agent: 'pelago-direct',
        model: 'gpt-4o',
        tier: 'balanced',
        billingKind: 'api',
        quotaWeight: 1,
        inputTokens: 100,
        outputTokens: 100,
        costUsd: 4,
        costBasis: 'measured',
        routingSource: 'user',
        createdAt: now
      })

      // bot_a alone spent $5 (< $8), but ancestor division div_eng subtree spent $9 >= $8.
      const deptHit = await evaluateLayeredBotBudgetStatus({
        bot: makeBot('bot_a', 'dept_web'),
        companyPolicy: { budget: { dailyHardUsd: 20 } },
        departments: depts,
        ledger,
        now
      })
      expect(deptHit.hardLocked).toBe(true)
      expect(deptHit.reasons.join(' ')).toContain('[Dept: Engineering]')

      // bot_ops in another department spent $0, but total company spend is $9 >= $8 company cap.
      const companyHit = await evaluateLayeredBotBudgetStatus({
        bot: makeBot('bot_ops', 'dept_ops'),
        companyPolicy: { budget: { dailyHardUsd: 8 } },
        departments: depts,
        ledger,
        now
      })
      expect(companyHit.hardLocked).toBe(true)
      expect(companyHit.reasons.join(' ')).toContain('[Company]')

      // Standalone non-bot session (`bot: null`) still enforces Company aggregate cap.
      const standaloneHit = await evaluateLayeredBotBudgetStatus({
        bot: null,
        companyPolicy: { budget: { dailyHardUsd: 8 } },
        ledger,
        now
      })
      expect(standaloneHit.hardLocked).toBe(true)

      // Corrupt company policy & unavailable departments both fail closed.
      expect(
        (
          await evaluateLayeredBotBudgetStatus({
            bot: makeBot('bot_ops', 'dept_ops'),
            companyPolicy: CORRUPT_MODEL_POLICY_FAIL_CLOSED,
            ledger,
            now
          })
        ).hardLocked
      ).toBe(true)
      expect(
        (
          await evaluateLayeredBotBudgetStatus({
            bot: makeBot('bot_head_only'),
            companyPolicy: null,
            departmentsUnavailable: true,
            ledger,
            now
          })
        ).hardLocked
      ).toBe(true)
    } finally {
      ledger.close()
    }
  })

  it('rejects external CLI requests on Model Fabric Loopback Gateway with HTTP 403 (non-429) when budget hard-locked', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pelago-gw-budget-'))
    tempDirs.push(dir)
    const store = createModelFabricProviderStore({ dataDir: dir })
    const gateway = new ModelFabricLoopbackGateway(store, {
      checkBudgetLock: async (botId) =>
        botId === 'bot_locked' ? '[Company] Daily spend $10.00 >= hard cap $10' : null
    })
    try {
      const grant = await gateway.grantSession({
        sessionId: 's-cli',
        botId: 'bot_locked',
        agent: 'claude',
        providerId: 'openai',
        modelId: 'gpt-4o'
      })
      const res = await fetch(`${grant.baseUrl}/v1/messages`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${grant.token}`,
          'content-type': 'application/json'
        },
        body: JSON.stringify({ model: 'gpt-4o', messages: [{ role: 'user', content: 'hi' }] })
      })
      expect(res.status).toBe(403)
      const body = await res.text()
      expect(body).toContain('Pelago budget hard cap reached')
      expect(body).toContain('[Company]')
      expect(isRateLimitFailureText(body)).toBe(false)
    } finally {
      gateway.close()
    }
  })
})
