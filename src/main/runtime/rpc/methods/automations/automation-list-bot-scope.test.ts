// Tests for Finding #4 (RPC): automation.list --bot filtering, org-hierarchy read scope, and botName enrichment.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Automation } from '../../../../../shared/automations/automation-definition'
import type { Bot } from '../../../../../shared/bot-types'
import type * as BotTurnFor from '../../../../bots/bot-turn-for'
import type { RpcContext } from '../../core'
import { attachBotCliAuthToContext } from '../../server/bot-cli-auth-tokens'

const testState = vi.hoisted(() => ({
  turnFor: 'owner' as 'owner' | 'external' | 'none',
  bots: [] as Bot[],
  sessions: new Map<string, Bot>(),
  departments: [] as { id: string; name: string; headBotId: string | null; parentDepartmentId: string | null }[]
}))

vi.mock('../../../../bots/bot-turn-for', async (importOriginal) => {
  const actual = await importOriginal<typeof BotTurnFor>()
  return {
    ...actual,
    botTurnFor: vi.fn(async () => testState.turnFor)
  }
})
vi.mock('../../../../bots/bot-session-tabs', () => ({
  botOfSession: (_bots: unknown, sessionId: string) => testState.sessions.get(sessionId) ?? null
}))
vi.mock('../../../../bots/ztc-shared/ztc-shared-defaults-and-skills', () => ({
  readZtcSharedDefaults: vi.fn(async () => ({ governancePolicy: 'balanced' as const }))
}))

import { filterAndEnrichAutomationList } from './automation-list-bot-scope'

function makeBot(id: string, name: string, org: Bot['org']): Bot {
  return {
    id,
    name,
    agent: 'antigravity',
    folderWorkspaceId: `ws-${id}`,
    chatSessionId: `sess-${id}`,
    paused: false,
    org
  } as unknown as Bot
}

function makeAutomation(overrides: Partial<Automation> & { id: string; name: string }): Automation {
  return {
    prompt: 'Run check',
    agentId: 'codex',
    projectId: 'proj-1',
    workspaceMode: 'new_per_run',
    workspaceId: null,
    baseBranch: null,
    reuseSession: false,
    rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0',
    dtstart: Date.UTC(2025, 11, 1, 9, 0, 0),
    nextRunAt: Date.UTC(2025, 11, 4, 9, 0, 0),
    enabled: true,
    executionTargetType: 'local',
    executionTargetId: 'local',
    createdAt: Date.UTC(2025, 11, 1),
    updatedAt: Date.UTC(2025, 11, 1),
    ...overrides
  } as Automation
}

function makeContext(opts: {
  callerKind?: 'desktop' | 'local-cli'
  botCliSessionId?: string
  sharedToolProcess?: boolean
} = {}): RpcContext {
  const ctx = {
    caller: { kind: opts.callerKind ?? 'local-cli' },
    runtime: {
      bots: {
        assertEnabled: () => {},
        enabled: () => true,
        list: () => testState.bots
      },
      lookAround: {
        botOfLook: () => null,
        botOfTidyUp: () => null
      },
      pelagoOrg: {
        listDepartments: async () => testState.departments
      }
    }
  } as unknown as RpcContext
  if (opts.botCliSessionId) {
    attachBotCliAuthToContext(ctx, { kind: 'session', sessionId: opts.botCliSessionId })
  } else if (opts.sharedToolProcess) {
    attachBotCliAuthToContext(ctx, { kind: 'shared-tool-process', sessionId: null })
  }
  return ctx
}

describe('Finding #4 (RPC): automation.list --bot filter and org read scope', () => {
  let chief: Bot
  let lead: Bot
  let xOps: Bot
  let finIc: Bot
  let sampleAutomations: Automation[]

  beforeEach(() => {
    testState.turnFor = 'owner'
    chief = makeBot('chief', '幕僚长', { role: 'chief', managerBotId: null, departmentId: null })
    lead = makeBot('lead', '增长负责人', { role: 'lead', managerBotId: 'chief', departmentId: 'dept-g' })
    xOps = makeBot('x-ops', 'X运营专员', { role: 'member', managerBotId: 'lead', departmentId: 'dept-g' })
    finIc = makeBot('fin-1', '财务专员', { role: 'member', managerBotId: 'chief', departmentId: 'dept-f' })
    testState.bots = [chief, lead, xOps, finIc]
    testState.departments = [
      { id: 'dept-g', name: '增长部', headBotId: 'lead', parentDepartmentId: null },
      { id: 'dept-f', name: '财务部', headBotId: null, parentDepartmentId: null }
    ]
    testState.sessions = new Map([
      ['sess-chief', chief],
      ['sess-lead', lead],
      ['sess-xops', xOps],
      ['sess-fin', finIc]
    ])
    sampleAutomations = [
      makeAutomation({
        id: 'auto-xops-disabled',
        name: 'Daily X Digest',
        enabled: false,
        nextRunAt: Date.UTC(2025, 11, 4, 9, 0, 0),
        bot: { botId: 'x-ops', runsIn: 'new', resultsTo: 'chat' }
      }),
      makeAutomation({
        id: 'auto-fin-enabled',
        name: 'Weekly Finance Sync',
        enabled: true,
        nextRunAt: Date.UTC(2026, 5, 10, 9, 0, 0),
        bot: { botId: 'fin-1', runsIn: 'new', resultsTo: 'chat' }
      }),
      makeAutomation({
        id: 'auto-ws',
        name: 'Repo Cleanup',
        enabled: true,
        nextRunAt: Date.UTC(2026, 5, 11, 9, 0, 0)
      })
    ]
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('filters by --bot name or id, enriches botName, and enforces org read hierarchy for bot callers', async () => {
    const listed = {
      automations: sampleAutomations,
      items: sampleAutomations.map((a) => ({ automationId: a.id, selector: { kind: 'self' as const } }))
    }

    // Owner filters by bot display name
    const ownerFiltered = await filterAndEnrichAutomationList(
      listed,
      { botId: 'X运营专员' },
      makeContext({ callerKind: 'desktop' })
    )
    expect(ownerFiltered.automations.map((a) => a.id)).toEqual(['auto-xops-disabled'])
    expect(ownerFiltered.automations[0]?.botName).toBe('X运营专员')
    expect(ownerFiltered.botNames).toEqual({ 'x-ops': 'X运营专员' })

    // Chief on owner turn sees subordinate via --bot
    const chiefCtx = makeContext({ botCliSessionId: 'sess-chief' })
    const chiefFiltered = await filterAndEnrichAutomationList(listed, { botId: 'x-ops' }, chiefCtx)
    expect(chiefFiltered.automations.map((a) => a.id)).toEqual(['auto-xops-disabled'])

    // Lead sees in-subtree subordinate, denied other branch
    const leadCtx = makeContext({ botCliSessionId: 'sess-lead' })
    const leadAllowed = await filterAndEnrichAutomationList(listed, { botId: 'x-ops' }, leadCtx)
    expect(leadAllowed.automations.map((a) => a.id)).toEqual(['auto-xops-disabled'])
    await expect(
      filterAndEnrichAutomationList(listed, { botId: 'fin-1' }, leadCtx)
    ).rejects.toThrow(/Access denied/)

    // Unscoped list for Lead omits FinanceIC's automation
    const leadUnscoped = await filterAndEnrichAutomationList(listed, {}, leadCtx)
    expect(leadUnscoped.automations.map((a) => a.id)).toEqual(['auto-xops-disabled', 'auto-ws'])

    // External turn denies Chief cross-bot --bot filter
    testState.turnFor = 'external'
    await expect(
      filterAndEnrichAutomationList(listed, { botId: 'x-ops' }, chiefCtx)
    ).rejects.toThrow(/owner turn provenance/)
  })

  it('fails closed on unscoped list for unmapped botCliAuth session, deleted bot session, shared-tool-process, and non-bot local agent callerSessionId', async () => {
    const listed = {
      automations: sampleAutomations,
      items: sampleAutomations.map((a) => ({ automationId: a.id, selector: { kind: 'self' as const } }))
    }

    // Unmapped botCliAuth session must never see other bots' automations
    const unmappedRes = await filterAndEnrichAutomationList(
      listed,
      {},
      makeContext({ botCliSessionId: 'sess-unmapped-bot' })
    )
    expect(unmappedRes.automations.map((a) => a.id)).toEqual(['auto-ws'])

    // Deleted bot session must never see other bots' automations
    testState.sessions.delete('sess-xops')
    const deletedRes = await filterAndEnrichAutomationList(
      listed,
      {},
      makeContext({ botCliSessionId: 'sess-xops' })
    )
    expect(deletedRes.automations.map((a) => a.id)).toEqual(['auto-ws'])

    // shared-tool-process must never see any bot's automations
    const sharedRes = await filterAndEnrichAutomationList(
      listed,
      {},
      makeContext({ sharedToolProcess: true })
    )
    expect(sharedRes.automations.map((a) => a.id)).toEqual(['auto-ws'])

    // Non-bot local workspace coding agent carrying callerSessionId must see zero bot automations and be denied --bot
    const localCliCtx = makeContext({ callerKind: 'local-cli' })
    const nonBotRes = await filterAndEnrichAutomationList(
      listed,
      { callerSessionId: 'sess-workspace-agent' },
      localCliCtx
    )
    expect(nonBotRes.automations.map((a) => a.id)).toEqual(['auto-ws'])
    await expect(
      filterAndEnrichAutomationList(
        listed,
        { botId: 'x-ops', callerSessionId: 'sess-workspace-agent' },
        localCliCtx
      )
    ).rejects.toThrow(/inspect its automations/)

    // Pure human local CLI (no botCliAuth, no callerSessionId) still sees all automations
    const ownerRes = await filterAndEnrichAutomationList(listed, {}, localCliCtx)
    expect(ownerRes.automations.map((a) => a.id)).toEqual([
      'auto-xops-disabled',
      'auto-fin-enabled',
      'auto-ws'
    ])
  })
})
