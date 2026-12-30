// `events.rules.upsert` says which wait a rule gets, also while the change waits for approval.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ authorizePelagoGovernance: vi.fn() }))
vi.mock('../../../bots/pelago-org/pelago-governance-runtime-auth', () => ({
  authorizePelagoGovernance: mocks.authorizePelagoGovernance,
  resolveCallerBotFromRpc: () => ({ isAgent: true, callerBot: null })
}))

import { ZtcEventsStore } from '../../../bots/ztc-events/ztc-events-store'
import { ZTC_EVENT_RULE_METHODS } from './ztc-events-rule-methods'

const upsert = ZTC_EVENT_RULE_METHODS.find(({ name }) => name === 'events.rules.upsert')!
const RULE = {
  id: 'backup',
  name: 'Backup done',
  eventTypes: ['backup.done'],
  routes: [
    { id: 'r1', name: 'Wake', action: { kind: 'wake_bot', botId: 'ada', promptTemplate: 'Look.' } }
  ]
}

let store: ZtcEventsStore
let proposed: { payloadJson: string }[]
let runtime: unknown

const save = (rule: Record<string, unknown>) =>
  upsert.handler(rule as never, { runtime } as never) as Promise<{
    rule: { cooldownMs: number } | null
    cooldownMs?: number
  }>

beforeEach(() => {
  store = ZtcEventsStore.open(':memory:')
  proposed = []
  runtime = {
    bots: { list: () => [{ id: 'ada', name: 'Ada' }] },
    ztcEvents: {
      engine: {
        listRules: async () => store.listRules(),
        upsertRule: async (rule: never) => store.upsertRule(rule)
      }
    },
    pelagoOrg: {
      createProposal: async (input: { payloadJson: string }) => {
        proposed.push(input)
        return { proposalId: 'P-1' }
      },
      recordAudit: async () => ({})
    }
  }
  mocks.authorizePelagoGovernance.mockResolvedValue({ verdict: 'allow', actorKind: 'owner' })
})

describe('events.rules.upsert and the wait', () => {
  it('answers with 30 seconds for a new rule and keeps a named or saved wait', async () => {
    expect((await save(RULE)).rule?.cooldownMs).toBe(30_000)
    expect((await save({ ...RULE, cooldownMs: 0 })).rule?.cooldownMs).toBe(0)
    expect((await save({ ...RULE, name: 'Renamed' })).rule?.cooldownMs).toBe(0)
  })

  it('names the wait in the request for approval, and leaves a saved rule its own', async () => {
    mocks.authorizePelagoGovernance.mockResolvedValue({
      verdict: 'propose',
      actorKind: 'bot',
      actorBot: { id: 'ada', name: 'Ada' },
      authorizedByBotId: null,
      delegationId: null
    })
    expect((await save(RULE)).cooldownMs).toBe(30_000)
    expect(JSON.parse(proposed[0]!.payloadJson).cooldownMs).toBe(30_000)

    store.upsertRule({ ...RULE, cooldownMs: 0 } as never)
    expect((await save({ ...RULE, name: 'Renamed' })).cooldownMs).toBe(0)
    expect(JSON.parse(proposed[1]!.payloadJson)).not.toHaveProperty('cooldownMs')
  })
})
