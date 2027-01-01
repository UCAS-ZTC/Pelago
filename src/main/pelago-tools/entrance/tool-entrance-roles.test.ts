// A tool of another role is refused by the service behind it, so it does not matter which door the call came through.
import { expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import { TOOL_CARDS } from '../index'
import { executeDirectCollabTool } from '../../pelago-direct/pelago-direct-collab-executor'
import { createPelagoDirectCollabServices } from '../../pelago-direct/pelago-direct-collab-services'
import { isPelagoDirectCollabToolName } from '../../pelago-direct/pelago-direct-collab-tool-defs'
import { inProcessPelagoOrg } from '../../bots/pelago-org/pelago-org-ops'
import { PelagoDelegationSupervisor } from '../../bots/pelago-org/pelago-delegation-supervisor'
import { PelagoOrgStore } from '../../bots/pelago-org/pelago-org-store'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'

vi.mock('../../bots/bot-turn-for', () => ({ botTurnFor: async () => 'owner' }))
vi.mock('../../bots/bot-conversation-owner', () => ({ conversationActsForOwner: () => true }))
vi.mock('../../bots/bot-session-tabs', async (original) => ({
  ...(await original<object>()),
  botOfSession: () => MEMBER,
  botOfSessionOrPersona: () => MEMBER
}))

const MEMBER = { id: 'eve', name: 'Eve', agent: 'codex', org: { role: 'member', managerBotId: 'max' } } as Bot
const COLLEAGUE = { id: 'bob', name: 'Bob', agent: 'codex', org: { role: 'member', managerBotId: 'max' } } as Bot
const MANAGER = { id: 'max', name: 'Max', agent: 'codex', org: { role: 'chief' } } as Bot

const CALLS: Record<string, Record<string, unknown>> = {
  delegation_dispatch: { to_bot: 'Bob', title: 'T', body: 'B' },
  delegation_action: { delegation_id: 'D-1', action: 'accept' },
  approval_decide: { proposal_id: 'P-1', decision: 'approve' },
  company_overview: {},
  company_checkup: {},
  subordinate_inspect: { bot: 'Bob' },
  subordinate_write: { bot: 'Bob', target: 'description', text: 'x' },
  automation_emergency_stop: { action: 'resume' }
}

it('has a call for every tool that only some roles get', () => {
  const limited = TOOL_CARDS.filter(({ descriptor }) => descriptor.managerOnly).map(({ name }) => name)
  expect(Object.keys(CALLS)).toEqual(expect.arrayContaining(limited))
})

it.each(Object.entries(CALLS))('%s is refused to an employee without that role', async (name, args) => {
  const org = PelagoOrgStore.open(':memory:')
  const ops = inProcessPelagoOrg(() => org)
  const bots = [MEMBER, COLLEAGUE, MANAGER]
  const task = org.createDelegation(
    { issuerBotId: 'max', assigneeBotId: 'bob', title: 'T', body: 'B', notifyPolicy: 'each', grantScopes: [] } as never,
    1
  )
  const started = vi.fn(async () => 'new-chat')
  const supervisor = new PelagoDelegationSupervisor({
    store: () => ops,
    listBots: () => bots,
    listDepartments: async () => [],
    readPolicy: async () => ({ policy: 'balanced', defaultTimeoutMinutes: 15 }),
    startSubordinateSession: started,
    sendToBotSession: async () => undefined,
    emitEvent: async () => undefined,
    notifyChanged: () => undefined
  } as never)
  const runtime = {
    bots: { assertEnabled: () => {}, enabled: () => true, list: () => bots },
    lookAround: { botOfLook: () => null, botOfTidyUp: () => null },
    pelagoOrg: new Proxy(
      {
        supervisor,
        store: () => ops,
        listDepartments: async () => [],
        armStallWatchdog: () => {},
        findActiveDelegationForSession: async () => null
      } as object, {
      get: (own, key) => Reflect.get(own, key) ?? Reflect.get(ops, key)
    })
  } as unknown as OrcaRuntimeService
  try {
    expect(isPelagoDirectCollabToolName(name)).toBe(true)
    const answer = await executeDirectCollabTool(
      name as never,
      name === 'delegation_action' ? { ...args, delegation_id: task.delegationId } : args,
      { sessionId: 'chat-eve', initialBotId: 'eve', services: createPelagoDirectCollabServices(runtime), secrets: [] }
    )
    expect(answer.isError, answer.text).toBe(true)
    expect(answer.text).not.toMatch(/is not a function|undefined|null/)
    expect(started).not.toHaveBeenCalled()
    expect(org.getDelegation(task.delegationId)?.status).toBe(task.status)
  } finally {
    org.dispose()
  }
})
