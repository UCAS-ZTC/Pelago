import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ authorizePelagoGovernance: vi.fn() }))
vi.mock('../pelago-org/pelago-governance-runtime-auth', () => ({
  authorizePelagoGovernance: mocks.authorizePelagoGovernance,
  resolveCallerBotFromRpc: () => ({ isAgent: false, callerBot: null })
}))

import { ZtcEventsStore } from './ztc-events-store'
import { ZTC_EVENT_RULE_METHODS } from '../../runtime/rpc/methods/ztc-events-rule-methods'
import { applyApprovedPelagoProposal } from '../pelago-org/pelago-governance-executor'

const upsert = ZTC_EVENT_RULE_METHODS.find(({ name }) => name === 'events.rules.upsert')!

function makeRule(botId: string) {
  return {
    id: 'rule-target-check',
    name: 'Target Check',
    eventTypes: ['custom.alert'],
    routes: [
      { id: 'r1', name: 'Wake', action: { kind: 'wake_bot', botId, promptTemplate: 'Handle this.' } }
    ]
  }
}

describe('event rules upsert target bot validation (RPC & post-approval)', () => {
  let store: ZtcEventsStore
  let bots: { id: string; name: string; paused?: boolean; org?: Record<string, unknown> }[]
  let departments: { deptId: string; name: string; headBotId: string | null }[]

  const makeRuntime = () => ({
    bots: { list: () => bots },
    ztcEvents: {
      engine: {
        listRules: async () => store.listRules(),
        upsertRule: async (rule: never) => store.upsertRule(rule)
      }
    },
    pelagoOrg: {
      listDepartments: async () => departments,
      createProposal: async (input: unknown) => ({ proposalId: 'P-1', input }),
      recordAudit: async (input: unknown) => input
    }
  })

  beforeEach(() => {
    store = ZtcEventsStore.open(':memory:')
    bots = [
      { id: 'ada', name: 'Ada', paused: false, org: { role: 'member' } },
      { id: 'idle', name: 'Idle', paused: true, org: { role: 'member' } }
    ]
    departments = [{ deptId: 'dept-ops', name: 'Ops', headBotId: null }]
    mocks.authorizePelagoGovernance.mockResolvedValue({ verdict: 'allow', actorKind: 'owner' })
  })

  it('rejects saving when target employee does not exist or was deleted, listing available employees', async () => {
    await expect(
      upsert.handler(makeRule('ghost-bot') as never, { runtime: makeRuntime() } as never)
    ).rejects.toThrow(/Ada/)
    expect(store.listRules()).toHaveLength(0)
  })

  it('allows saving a paused employee with a clear warning that it will not run while paused', async () => {
    const res = (await upsert.handler(
      makeRule('idle') as never,
      { runtime: makeRuntime() } as never
    )) as { rule: { id: string }; warnings?: string[] }
    expect(res.rule.id).toBe('rule-target-check')
    expect(res.warnings?.length).toBeGreaterThan(0)
    expect(res.warnings![0]).toMatch(/paused|\u6682\u505c/i)
  })

  it('allows dynamic targets ($manager, $chief, dept:...) and warns when currently unresolved', async () => {
    const chiefRes = (await upsert.handler(
      makeRule('$chief') as never,
      { runtime: makeRuntime() } as never
    )) as { rule: { id: string }; warnings?: string[] }
    expect(chiefRes.rule.id).toBe('rule-target-check')
    expect(chiefRes.warnings?.length).toBeGreaterThan(0)

    const managerRes = (await upsert.handler(
      makeRule('$manager') as never,
      { runtime: makeRuntime() } as never
    )) as { rule: { id: string }; warnings?: string[] }
    expect(managerRes.warnings?.length).toBeGreaterThan(0)

    const deptRes = (await upsert.handler(
      makeRule('dept:Ops') as never,
      { runtime: makeRuntime() } as never
    )) as { rule: { id: string }; warnings?: string[] }
    expect(deptRes.warnings?.length).toBeGreaterThan(0)
  })

  it('also rejects on post-approval apply if the target employee was deleted before approval', async () => {
    const runtime = makeRuntime()
    await expect(
      applyApprovedPelagoProposal(runtime as never, {
        proposalId: 'P-del',
        actorBotId: 'ada',
        actorBotName: 'Ada',
        authorizedByBotId: null,
        approverBotId: null,
        delegationId: null,
        action: 'event_rule.upsert',
        targetId: 'rule-target-check',
        summary: 'Add rule',
        reason: null,
        payloadJson: JSON.stringify(makeRule('deleted-employee')),
        status: 'approved',
        decisionNote: null,
        createdAt: 1,
        decidedAt: 2
      })
    ).rejects.toThrow(/Ada/)
    expect(store.listRules()).toHaveLength(0)
  })
})
