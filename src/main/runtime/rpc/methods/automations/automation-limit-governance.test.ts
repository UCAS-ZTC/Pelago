// Tests matter-based governance for employee mutations to scheduled task limits:
// tightening/adding limits succeeds directly; loosening/removing or disabling overlap requires owner approval,
// executes & audits on approval, and restores prior limits on rollback across Direct/Antigravity/Codex.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Automation, AutomationUpdateInput } from '../../../../../shared/automations/automation-definition'
import { evaluateAutomationLimitChange } from '../../../../../shared/automations/automation-limits'
import type { Bot } from '../../../../../shared/bot-types'
import { inProcessPelagoOrg } from '../../../../bots/pelago-org/pelago-org-ops'
import { evaluatePelagoGovernanceAccess } from '../../../../bots/pelago-org/pelago-governance-gate'
import { PelagoOrgStore } from '../../../../bots/pelago-org/pelago-org-store'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import { setStructuredAgentSessionHost } from '../../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { attachBotCliAuthToContext } from '../../server/bot-cli-auth-tokens'
import {
  applyApprovedAutomationLimitsProposal,
  maybeProposeAutomationLimitLoosening,
  rollbackAutomationLimitsAudit
} from './automation-limit-governance'
import type { RpcContext } from '../../core'

function makeBot(id: string, agent: Bot['agent']): Bot {
  return {
    id,
    name: `Bot ${agent}`,
    folderWorkspaceId: `ws-${id}`,
    chatSessionId: `sess-${id}`,
    agent,
    paused: false,
    notifications: { couldNotFinish: true },
    createdAt: 1,
    updatedAt: 1
  } as unknown as Bot
}

function makeAutomation(overrides: Partial<Automation> = {}): Automation {
  return {
    id: 'auto-1',
    name: 'Daily Sync',
    prompt: 'Sync issues',
    precheck: null,
    projectId: '',
    executionTargetType: 'local',
    executionTargetId: 'local',
    schedulerOwner: 'local_host_service',
    agentId: 'claude',
    workspaceMode: 'existing',
    workspaceId: null,
    baseBranch: null,
    reuseSession: false,
    timezone: 'UTC',
    rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0',
    dtstart: 1000,
    missedRunPolicy: 'run_once_within_grace',
    missedRunGraceMinutes: 720,
    enabled: true,
    nextRunAt: 2000,
    lastRunAt: undefined,
    createdAt: 1000,
    updatedAt: 1000,
    maxRunCostUsd: 0.5,
    maxDailyCostUsd: 2,
    maxRunDurationMinutes: 15,
    preventOverlap: true,
    ...overrides
  }
}

describe('automation limit governance (tighten freely, loosen requires owner approval + rollback)', () => {
  let dir: string
  let orgStore: PelagoOrgStore

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'pelago-limit-gov-'))
    orgStore = PelagoOrgStore.open(join(dir, 'pelago-org.sqlite'))
  })

  afterEach(() => {
    setStructuredAgentSessionHost(null)
    orgStore.dispose()
    vi.restoreAllMocks()
    rmSync(dir, { recursive: true, force: true })
  })

  it('classifies adding or tightening limits as tighten, and raising/removing/disabling overlap as loosen', () => {
    const current = makeAutomation({
      maxRunCostUsd: 0.5,
      maxDailyCostUsd: 2,
      maxRunDurationMinutes: 15,
      preventOverlap: true
    })

    expect(evaluateAutomationLimitChange(current, { maxRunCostUsd: 0.25 }).kind).toBe('tighten')
    expect(evaluateAutomationLimitChange(current, { maxDailyCostUsd: 1.5 }).kind).toBe('tighten')
    expect(evaluateAutomationLimitChange(current, { maxRunDurationMinutes: 10 }).kind).toBe('tighten')
    expect(
      evaluateAutomationLimitChange(
        makeAutomation({ maxRunCostUsd: undefined, maxDailyCostUsd: undefined }),
        { maxRunCostUsd: 0.5, maxDailyCostUsd: 2 }
      ).kind
    ).toBe('tighten')

    expect(evaluateAutomationLimitChange(current, { maxRunCostUsd: 1 }).kind).toBe('loosen')
    expect(evaluateAutomationLimitChange(current, { maxDailyCostUsd: null }).kind).toBe('loosen')
    expect(evaluateAutomationLimitChange(current, { maxRunDurationMinutes: 30 }).kind).toBe('loosen')
    expect(evaluateAutomationLimitChange(current, { preventOverlap: false }).kind).toBe('loosen')
  })

  it.each(['pelago-direct', 'antigravity', 'codex'] as const)(
    'allows %s employee to tighten limits directly, requires owner approval to loosen, and supports clean rollback',
    async (agent) => {
      const bot = makeBot(`bot-${agent}`, agent)
      setStructuredAgentSessionHost({
        deps: {
          store: {
            getConversation: (sid: string) =>
              sid === bot.chatSessionId
                ? { location: { workspaceId: folderWorkspaceKey(bot.folderWorkspaceId) } }
                : null
          }
        }
      } as never)
      let current = makeAutomation({
        bot: { botId: bot.id, runsIn: 'chat', resultsTo: 'chat' }
      })
      const pelagoOrg = inProcessPelagoOrg(() => orgStore)

      const runtime = {
        bots: { list: () => [bot], enabled: () => true },
        lookAround: { botOfLook: () => null },
        pelagoOrg,
        showAutomation: (id: string) => {
          if (id !== current.id) {
            throw new Error('Not found')
          }
          return current
        },
        updateAutomation: async (_id: string, updates: AutomationUpdateInput) => {
          current = {
            ...current,
            ...(updates.maxRunCostUsd !== undefined
              ? { maxRunCostUsd: updates.maxRunCostUsd ?? undefined }
              : {}),
            ...(updates.maxDailyCostUsd !== undefined
              ? { maxDailyCostUsd: updates.maxDailyCostUsd ?? undefined }
              : {}),
            ...(updates.maxRunDurationMinutes !== undefined
              ? { maxRunDurationMinutes: updates.maxRunDurationMinutes ?? undefined }
              : {}),
            ...(updates.preventOverlap !== undefined
              ? { preventOverlap: updates.preventOverlap }
              : {})
          }
          return current
        },
        createAutomation: async () => current,
        deleteAutomation: async () => {}
      }

      const agentContext = {
        runtime,
        connectionId: 'conn-1',
        caller: { kind: 'local-cli' }
      } as unknown as RpcContext
      attachBotCliAuthToContext(agentContext, {
        kind: 'session',
        sessionId: bot.chatSessionId!
      })

      // 1. Tightening limits proceeds without creating a proposal.
      const tightenRes = await maybeProposeAutomationLimitLoosening(agentContext, {
        kind: 'update',
        callerSessionId: bot.chatSessionId!,
        current,
        updates: { maxRunCostUsd: 0.3, maxDailyCostUsd: 1.5 }
      })
      expect(tightenRes).toBeNull()

      // 2. Loosening owner limits (raising cap + turning off overlap) creates an owner proposal.
      const loosenUpdates: AutomationUpdateInput = { maxRunCostUsd: 2, preventOverlap: false }
      const loosenRes = await maybeProposeAutomationLimitLoosening(agentContext, {
        kind: 'update',
        callerSessionId: bot.chatSessionId!,
        current,
        updates: loosenUpdates,
        reason: 'Need larger budget for quarterly report'
      })
      expect(loosenRes?.pendingApproval).toBe(true)
      expect(loosenRes?.proposal.action).toBe('automation.limits.update')
      expect(current.maxRunCostUsd).toBe(0.5)
      expect(current.preventOverlap).toBe(true)

      // 3. Owner approves -> applies new limits and returns exact before/after snapshots.
      const payload = JSON.parse(loosenRes!.proposal.payloadJson) as Record<string, unknown>
      const applied = await applyApprovedAutomationLimitsProposal(
        runtime as never,
        loosenRes!.proposal,
        payload
      )
      expect(current.maxRunCostUsd).toBe(2)
      expect(current.preventOverlap).toBe(false)

      // 4. Rollback restores the owner's previous limits cleanly.
      const audit = await pelagoOrg.appendAudit({
        actorKind: 'bot',
        actorBotId: bot.id,
        actorBotName: bot.name,
        action: 'automation.limits.update',
        targetId: applied.auditTargetId,
        summary: 'Approved limit update',
        beforeJson: applied.beforeJson,
        afterJson: applied.afterJson
      })
      await rollbackAutomationLimitsAudit(
        runtime as never,
        audit,
        JSON.parse(applied.beforeJson) as Record<string, unknown>
      )
      expect(current.maxRunCostUsd).toBe(0.5)
      expect(current.maxDailyCostUsd).toBe(2)
      expect(current.maxRunDurationMinutes).toBe(15)
      expect(current.preventOverlap).toBe(true)
    }
  )

  it('allows the human owner to loosen or remove limits without creating a proposal', async () => {
    const current = makeAutomation()
    const pelagoOrg = inProcessPelagoOrg(() => orgStore)
    const ownerContext = {
      runtime: { bots: { list: () => [], enabled: () => true }, pelagoOrg },
      connectionId: 'conn-owner',
      caller: { kind: 'desktop' }
    } as unknown as RpcContext

    const res = await maybeProposeAutomationLimitLoosening(ownerContext, {
      kind: 'update',
      current,
      updates: { maxRunCostUsd: null, preventOverlap: false }
    })
    expect(res).toBeNull()
  })

  it('keeps strict approval policy and external (!actsForOwner) denials unchanged across all 3 engines', () => {
    for (const agent of ['pelago-direct', 'antigravity', 'codex'] as const) {
      const bot = makeBot(`bot-strict-${agent}`, agent)
      const strictDecision = evaluatePelagoGovernanceAccess({
        isOwnerCaller: false,
        callerBot: bot,
        turnActsForOwner: true,
        bots: [bot],
        departments: [],
        policy: 'approval',
        activeDelegation: null,
        request: {
          action: 'automation.limits.update'
        }
      })
      expect(strictDecision.verdict).toBe('propose')

      const externalDecision = evaluatePelagoGovernanceAccess({
        isOwnerCaller: false,
        callerBot: bot,
        turnActsForOwner: false,
        bots: [bot],
        departments: [],
        policy: 'balanced',
        activeDelegation: null,
        request: {
          action: 'automation.limits.update'
        }
      })
      expect(externalDecision.verdict).toBe('deny')
    }
  })
})
