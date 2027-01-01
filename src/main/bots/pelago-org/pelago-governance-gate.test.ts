import { describe, expect, it } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { ZtcEventRoute } from '../../../shared/ztc-events/ztc-event-types'
import { evaluatePelagoGovernanceAccess } from './pelago-governance-gate'

function makeBot(id: string, name: string, org?: Bot['org']): Bot {
  return {
    id,
    name,
    hostId: 'local',
    folder: id,
    folderWorkspaceId: `fw-${id}`,
    agent: 'codex',
    avatar: null,
    chatSessionId: null,
    paused: false,
    members: [],
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    slack: null,
    linear: null,
    github: null,
    org,
    createdAt: 1,
    updatedAt: 1
  }
}

const CHIEF = makeBot('chief', 'Chief', { role: 'chief', managerBotId: null })
const LEAD = makeBot('lead', 'EngLead', { role: 'lead', managerBotId: 'chief' })
const WORKER = makeBot('fe', 'Frontend', { role: 'member', managerBotId: 'lead' })
const OTHER = makeBot('ops', 'Ops', { role: 'member', managerBotId: 'chief' })
const BOTS = [CHIEF, LEAD, WORKER, OTHER]

const WAKE_FE: ZtcEventRoute[] = [
  {
    id: 'r1',
    name: 'Wake FE',
    action: { kind: 'wake_bot', botId: 'fe', promptTemplate: 'check', target: 'chat' }
  }
]
const WAKE_OPS: ZtcEventRoute[] = [
  {
    id: 'r2',
    name: 'Wake Ops',
    action: { kind: 'wake_bot', botId: 'ops', promptTemplate: 'check', target: 'chat' }
  }
]
const SHELL_ROUTE: ZtcEventRoute[] = [
  {
    id: 'r3',
    name: 'Run Shell',
    action: { kind: 'run_command', command: 'echo hi' }
  }
]

function makeDelegation(
  grantScopes: PelagoDelegationRecord['grantScopes']
): PelagoDelegationRecord {
  return {
    delegationId: 'D-1',
    batchId: null,
    parentDelegationId: null,
    issuerBotId: 'chief',
    issuerSessionId: 'sess-chief',
    assigneeBotId: 'fe',
    assigneeSessionId: 'sess-fe',
    title: 'Configure own rules',
    body: 'Set up monitoring',
    acceptanceCriteria: null,
    notifyPolicy: 'each',
    grantScopes,
    status: 'in_progress',
    autoCaptured: false,
    depth: 1,
    revisionCount: 0,
    maxRevisions: 3,
    timeoutMs: 900_000,
    stallNotifiedAt: null,
    summary: null,
    resultJson: null,
    lastError: null,
    feedback: null,
    lastActivityAt: 1,
    createdAt: 1,
    updatedAt: 1,
    settledAt: null
  }
}

describe('pelago-governance-gate security boundaries', () => {
  it('blocks externally triggered turns even for Chief of Staff', () => {
    const res = evaluatePelagoGovernanceAccess({
      isOwnerCaller: false,
      callerBot: CHIEF,
      turnActsForOwner: false,
      bots: BOTS,
      policy: 'autonomous',
      activeDelegation: null,
      request: { action: 'shared_soul.set' }
    })
    expect(res.verdict).toBe('deny')
  })

  it('prevents bots from self-escalating governancePolicy or Chief privileges', () => {
    const res = evaluatePelagoGovernanceAccess({
      isOwnerCaller: false,
      callerBot: CHIEF,
      turnActsForOwner: true,
      bots: BOTS,
      policy: 'autonomous',
      activeDelegation: null,
      request: { action: 'shared_defaults.set', touchesPrivilegePolicy: true }
    })
    expect(res.verdict).toBe('deny')
  })

  it('enforces configurable Mode A (balanced), Mode B (autonomous), and Mode C (approval)', () => {
    // Mode A: Chief executes Shared Hub company settings directly ONLY on clean owner-in-chat turns;
    // unattended (ownerIsAsking !== true) or after external web/email reads stages a single approval.
    for (const action of ['shared_soul.set', 'shared_defaults.set', 'shared_memory.edit'] as const) {
      expect(
        evaluatePelagoGovernanceAccess({
          isOwnerCaller: false,
          callerBot: CHIEF,
          turnActsForOwner: true,
          ownerIsAsking: true,
          turnReadExternalContent: false,
          bots: BOTS,
          policy: 'balanced',
          activeDelegation: null,
          request: { action, removesSharedMemory: true }
        }).verdict
      ).toBe('allow')

      expect(
        evaluatePelagoGovernanceAccess({
          isOwnerCaller: false,
          callerBot: CHIEF,
          turnActsForOwner: true,
          ownerIsAsking: false,
          bots: BOTS,
          policy: 'balanced',
          activeDelegation: null,
          request: { action, removesSharedMemory: true }
        }).verdict
      ).toBe('propose')

      expect(
        evaluatePelagoGovernanceAccess({
          isOwnerCaller: false,
          callerBot: CHIEF,
          turnActsForOwner: true,
          ownerIsAsking: true,
          turnReadExternalContent: true,
          bots: BOTS,
          policy: 'balanced',
          activeDelegation: null,
          request: { action, removesSharedMemory: true }
        }).verdict
      ).toBe('propose')
    }

    // Notes for everybody are daily work: by the clock and after a web page too.
    for (const over of [{ ownerIsAsking: false }, { ownerIsAsking: true, turnReadExternalContent: true }]) {
      expect(
        evaluatePelagoGovernanceAccess({
          isOwnerCaller: false,
          callerBot: CHIEF,
          turnActsForOwner: true,
          bots: BOTS,
          policy: 'balanced',
          activeDelegation: null,
          request: { action: 'shared_memory.edit' },
          ...over
        }).verdict
      ).toBe('allow')
    }

    // Delegated manage_shared_hub in Mode A still stages shared_soul.set / shared_defaults.set with delegation metadata.
    const delegatedSharedSoul = evaluatePelagoGovernanceAccess({
      isOwnerCaller: false,
      callerBot: WORKER,
      turnActsForOwner: true,
      bots: BOTS,
      policy: 'balanced',
      activeDelegation: makeDelegation(['manage_shared_hub']),
      request: { action: 'shared_soul.set' }
    })
    expect(delegatedSharedSoul.verdict).toBe('propose')
    if (delegatedSharedSoul.verdict === 'propose') {
      expect(delegatedSharedSoul.authorizedByBotId).toBe('chief')
      expect(delegatedSharedSoul.delegationId).toBe('D-1')
    }

    expect(
      evaluatePelagoGovernanceAccess({
        isOwnerCaller: false,
        callerBot: CHIEF,
        turnActsForOwner: true,
        ownerIsAsking: true,
        bots: BOTS,
        policy: 'balanced',
        activeDelegation: null,
        request: { action: 'event_rule.upsert', eventRoutes: SHELL_ROUTE }
      }).verdict
    ).toBe('propose')

    // Mode B: Chief applies shared_soul.set, shared_defaults.set directly when owner asks in chat without external reads;
    // still asks once if unattended or after reading external web/email.
    expect(
      evaluatePelagoGovernanceAccess({
        isOwnerCaller: false,
        callerBot: CHIEF,
        turnActsForOwner: true,
        ownerIsAsking: true,
        turnReadExternalContent: false,
        bots: BOTS,
        policy: 'autonomous',
        activeDelegation: null,
        request: { action: 'shared_soul.set' }
      }).verdict
    ).toBe('allow')

    expect(
      evaluatePelagoGovernanceAccess({
        isOwnerCaller: false,
        callerBot: CHIEF,
        turnActsForOwner: true,
        ownerIsAsking: true,
        turnReadExternalContent: false,
        bots: BOTS,
        policy: 'autonomous',
        activeDelegation: null,
        request: { action: 'shared_defaults.set' }
      }).verdict
    ).toBe('allow')

    expect(
      evaluatePelagoGovernanceAccess({
        isOwnerCaller: false,
        callerBot: CHIEF,
        turnActsForOwner: true,
        ownerIsAsking: false,
        bots: BOTS,
        policy: 'autonomous',
        activeDelegation: null,
        request: { action: 'shared_soul.set' }
      }).verdict
    ).toBe('propose')

    expect(
      evaluatePelagoGovernanceAccess({
        isOwnerCaller: false,
        callerBot: CHIEF,
        turnActsForOwner: true,
        ownerIsAsking: true,
        bots: BOTS,
        policy: 'autonomous',
        activeDelegation: null,
        request: { action: 'event_rule.upsert', eventRoutes: SHELL_ROUTE }
      }).verdict
    ).toBe('allow')

    // Mode C: Shared soul, shared defaults, and shared memory edits all queue for owner approval even when owner asks
    expect(
      evaluatePelagoGovernanceAccess({
        isOwnerCaller: false,
        callerBot: CHIEF,
        turnActsForOwner: true,
        ownerIsAsking: true,
        bots: BOTS,
        policy: 'approval',
        activeDelegation: null,
        request: { action: 'shared_soul.set' }
      }).verdict
    ).toBe('propose')

    expect(
      evaluatePelagoGovernanceAccess({
        isOwnerCaller: false,
        callerBot: CHIEF,
        turnActsForOwner: true,
        ownerIsAsking: true,
        bots: BOTS,
        policy: 'approval',
        activeDelegation: null,
        request: { action: 'shared_defaults.set' }
      }).verdict
    ).toBe('propose')

    expect(
      evaluatePelagoGovernanceAccess({
        isOwnerCaller: false,
        callerBot: CHIEF,
        turnActsForOwner: true,
        ownerIsAsking: true,
        bots: BOTS,
        policy: 'approval',
        activeDelegation: null,
        request: { action: 'shared_memory.edit' }
      }).verdict
    ).toBe('propose')
  })

  it('scopes Team Leads strictly to their own subordinate subtree and honors delegated grants', () => {
    // Lead can configure FE (direct report) and rules waking FE, but NOT Ops (cross-branch)
    expect(
      evaluatePelagoGovernanceAccess({
        isOwnerCaller: false,
        callerBot: LEAD,
        turnActsForOwner: true,
        bots: BOTS,
        policy: 'balanced',
        activeDelegation: null,
        request: { action: 'event_rule.upsert', eventRoutes: WAKE_FE }
      }).verdict
    ).toBe('allow')

    expect(
      evaluatePelagoGovernanceAccess({
        isOwnerCaller: false,
        callerBot: LEAD,
        turnActsForOwner: true,
        bots: BOTS,
        policy: 'balanced',
        activeDelegation: null,
        request: { action: 'event_rule.upsert', eventRoutes: WAKE_OPS }
      }).verdict
    ).toBe('deny')

    // Worker without grant may only ask the owner for a rule waking itself; with `manage_own_rules` it sets one.
    // Never Ops or shell.
    const asked = (
      eventRoutes: typeof WAKE_FE,
      ownerIsAsking = false,
      policy: 'balanced' | 'approval' = 'balanced'
    ) =>
      evaluatePelagoGovernanceAccess({
        isOwnerCaller: false,
        callerBot: WORKER,
        turnActsForOwner: true,
        ownerIsAsking,
        bots: BOTS,
        policy,
        activeDelegation: null,
        request: { action: 'event_rule.upsert', eventRoutes }
      }).verdict
    expect(asked(WAKE_FE)).toBe('propose')
    expect(asked(WAKE_OPS)).toBe('deny')
    expect(asked(SHELL_ROUTE)).toBe('deny')
    // The owner asked for it in this chat: no second yes, unless the company wants one for everything.
    expect(asked(WAKE_FE, true)).toBe('allow')
    expect(asked(WAKE_FE, true, 'approval')).toBe('propose')
    expect(asked(WAKE_OPS, true)).toBe('deny')
    expect(asked(SHELL_ROUTE, true)).toBe('deny')

    const granted = evaluatePelagoGovernanceAccess({
      isOwnerCaller: false,
      callerBot: WORKER,
      turnActsForOwner: true,
      bots: BOTS,
      policy: 'balanced',
      activeDelegation: makeDelegation(['manage_own_rules']),
      request: { action: 'event_rule.upsert', eventRoutes: WAKE_FE }
    })
    expect(granted.verdict).toBe('allow')
    if (granted.verdict === 'allow') {
      expect(granted.authorizedByBotId).toBe('chief')
      expect(granted.delegationId).toBe('D-1')
    }

    expect(
      evaluatePelagoGovernanceAccess({
        isOwnerCaller: false,
        callerBot: WORKER,
        turnActsForOwner: true,
        bots: BOTS,
        policy: 'balanced',
        activeDelegation: makeDelegation(['manage_own_rules']),
        request: { action: 'event_rule.upsert', eventRoutes: WAKE_OPS }
      }).verdict
    ).toBe('deny')
  })

  it('blocks Lead subtree/role escapes, shared card/emit/automation rule bypasses, and global replay', () => {
    // Lead cannot promote a subordinate to lead or move them out of its subtree
    expect(
      evaluatePelagoGovernanceAccess({
        isOwnerCaller: false,
        callerBot: LEAD,
        turnActsForOwner: true,
        bots: BOTS,
        policy: 'balanced',
        activeDelegation: null,
        request: {
          action: 'bot.org.assign',
          targetBotId: 'fe',
          proposedRole: 'lead',
          proposedManagerBotId: 'lead'
        }
      }).verdict
    ).toBe('deny')

    expect(
      evaluatePelagoGovernanceAccess({
        isOwnerCaller: false,
        callerBot: LEAD,
        turnActsForOwner: true,
        bots: BOTS,
        policy: 'balanced',
        activeDelegation: null,
        request: {
          action: 'bot.org.assign',
          targetBotId: 'fe',
          proposedRole: 'member',
          proposedManagerBotId: 'chief'
        }
      }).verdict
    ).toBe('deny')

    // Scoped Lead / Worker rules cannot target shared cards, run_automation, or emit_event
    expect(
      evaluatePelagoGovernanceAccess({
        isOwnerCaller: false,
        callerBot: LEAD,
        turnActsForOwner: true,
        bots: BOTS,
        policy: 'balanced',
        activeDelegation: null,
        request: {
          action: 'event_rule.upsert',
          eventRoutes: [
            {
              id: 'r-shared',
              name: 'Write shared card',
              action: {
                kind: 'upsert_card',
                cardId: 'c1',
                shared: true,
                titleTemplate: 'T',
                markdownTemplate: 'M'
              }
            }
          ]
        }
      }).verdict
    ).toBe('deny')

    expect(
      evaluatePelagoGovernanceAccess({
        isOwnerCaller: false,
        callerBot: LEAD,
        turnActsForOwner: true,
        bots: BOTS,
        policy: 'balanced',
        activeDelegation: null,
        request: { action: 'event_rule.toggle', requireGlobalEventRules: true }
      }).verdict
    ).toBe('deny')
  })

  it('requires owner approval in Mode C (approval) even when temporary manage_own_soul grant exists', () => {
    const modeCResult = evaluatePelagoGovernanceAccess({
      isOwnerCaller: false,
      callerBot: WORKER,
      turnActsForOwner: true,
      bots: BOTS,
      policy: 'approval',
      activeDelegation: makeDelegation(['manage_own_soul']),
      request: {
        action: 'bot.configure',
        targetBotId: 'fe',
        touchesSoul: true
      }
    })
    expect(modeCResult.verdict).toBe('propose')
    if (modeCResult.verdict === 'propose') {
      expect(modeCResult.authorizedByBotId).toBe('chief')
      expect(modeCResult.delegationId).toBe('D-1')
    }

    // In balanced mode, the same temporary manage_own_soul grant still allows direct self-SOUL edits.
    const modeAResult = evaluatePelagoGovernanceAccess({
      isOwnerCaller: false,
      callerBot: WORKER,
      turnActsForOwner: true,
      bots: BOTS,
      policy: 'balanced',
      activeDelegation: makeDelegation(['manage_own_soul']),
      request: {
        action: 'bot.configure',
        targetBotId: 'fe',
        touchesSoul: true
      }
    })
    expect(modeAResult.verdict).toBe('allow')
  })

  it('asks for a second yes only when a workflow the owner asked for does more than pass work on', () => {
    const verdictFor = (
      callerBot: typeof LEAD,
      request: Omit<Parameters<typeof evaluatePelagoGovernanceAccess>[0]['request'], 'action'>,
      over: { ownerIsAsking?: boolean; policy?: 'balanced' | 'approval' } = {}
    ) =>
      evaluatePelagoGovernanceAccess({
        isOwnerCaller: false,
        callerBot,
        turnActsForOwner: true,
        ownerIsAsking: true,
        bots: BOTS,
        policy: 'balanced',
        activeDelegation: null,
        ...over,
        request: { action: 'pipeline.upsert', pipelineOwnerBotId: callerBot.id, pipelineBotTargets: [callerBot.id], ...request }
      }).verdict
    const plain = { pipelineContainsSchedule: true, pipelineContainsSharedSink: true, pipelineSharesOnlyCards: true }
    expect(verdictFor(CHIEF, plain)).toBe('allow')
    expect(verdictFor(LEAD, plain)).toBe('allow')
    expect(verdictFor(CHIEF, plain, { ownerIsAsking: false })).toBe('propose')
    expect(verdictFor(LEAD, plain, { ownerIsAsking: false })).toBe('deny')
    expect(verdictFor(CHIEF, plain, { policy: 'approval' })).toBe('propose')
    // The company's memory, commands, files, messages and other computers are more than that.
    expect(verdictFor(LEAD, { ...plain, pipelineSharesOnlyCards: false })).toBe('deny')
    for (const more of [
      { pipelineContainsShell: true },
      { pipelineContainsWriteFile: true },
      { pipelineContainsRemoteAgent: true },
      { pipelineContainsImSink: true },
      { pipelineHasUnresolvedSubpipeline: true }
    ]) {
      expect([more, verdictFor(CHIEF, { ...plain, ...more })]).toEqual([more, 'propose'])
      expect([more, verdictFor(LEAD, { ...plain, ...more })]).toEqual([more, 'deny'])
    }
    expect(verdictFor(LEAD, { ...plain, pipelineBotTargets: ['someone-elsewhere'] })).toBe('deny')
    // An employee without staff hands in a plan of their own, and it waits for the owner's yes.
    expect(verdictFor(WORKER, plain)).toBe('propose')
    expect(verdictFor(WORKER, plain, { ownerIsAsking: false })).toBe('deny')
  })

  it('asks before the chief drops a workflow others use, unless the owner asked for it', () => {
    const drop = (pipelineUsedByOthers: boolean, ownerIsAsking: boolean) =>
      evaluatePelagoGovernanceAccess({
        isOwnerCaller: false,
        callerBot: CHIEF,
        turnActsForOwner: true,
        ownerIsAsking,
        bots: BOTS,
        policy: 'balanced',
        activeDelegation: null,
        request: { action: 'pipeline.delete', pipelineUsedByOthers }
      }).verdict
    expect(drop(true, false)).toBe('propose')
    expect(drop(true, true)).toBe('allow')
    expect(drop(false, false)).toBe('allow')
  })
})
