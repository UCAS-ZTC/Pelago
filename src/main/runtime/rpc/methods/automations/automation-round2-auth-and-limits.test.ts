// Round-2 TDD tests for items 4, 5, 9:
// anonymous local-cli mutation refusal, workspace agent limit-loosening block,
// mixed edit splitting (non-limit edits apply immediately; proposal holds limit fields only),
// localized 4-line approval sheet (EN/ZH/ZH-Hant), stale-limit approval rejection, and strict limit validation.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getAutomationLimitFlags } from '../../../../../cli/automations/automation-limit-flags'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import type { Automation } from '../../../../../shared/automations/automation-definition'
import {
  AutomationCreate,
  AutomationUpdate
} from '../../../../../shared/rpc-contract/automations/automation-params'
import {
  formatApprovalFourLines,
  makeApprovalLocaleTranslate
} from '../../../../../shared/ztc-bots/pelago-approval-boundary-copy'
import type { Bot } from '../../../../../shared/bot-types'
import { inProcessPelagoOrg } from '../../../../bots/pelago-org/pelago-org-ops'
import { PelagoOrgStore } from '../../../../bots/pelago-org/pelago-org-store'
import { setStructuredAgentSessionHost } from '../../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import {
  applyAutomationLimitsPatch,
  storedAutomationLimitsForCreate
} from '../../../../persistence/scheduling-automations/automation-limits-fields'
import type { RpcContext } from '../../core'
import { attachBotCliAuthToContext } from '../../server/bot-cli-auth-tokens'
import { assertAutomationMutationCaller } from './automation-caller-auth'
import {
  applyApprovedAutomationLimitsProposal,
  maybeProposeAutomationLimitLoosening
} from './automation-limit-governance'
import { AUTOMATION_METHODS } from './automations'

function makeBot(id: string): Bot {
  return {
    id,
    name: 'Analyst',
    folderWorkspaceId: `ws-${id}`,
    chatSessionId: `sess-${id}`,
    agent: 'pelago-direct',
    paused: false,
    notifications: { couldNotFinish: true },
    createdAt: 1,
    updatedAt: 1
  } as unknown as Bot
}

function makeAutomation(overrides: Partial<Automation> = {}): Automation {
  return {
    id: 'auto-r2-1',
    name: 'Morning Report',
    prompt: 'Write morning report',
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
    createdAt: 1000,
    updatedAt: 1000,
    maxRunCostUsd: 0.5,
    maxDailyCostUsd: 2,
    maxRunDurationMinutes: 15,
    preventOverlap: true,
    ...overrides
  }
}

describe('Task F Round 2 authorization, split limit proposals, 4-line copy, and strict validation', () => {
  let tmpDir = ''

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'pelago-r2-auth-'))
  })

  afterEach(() => {
    setStructuredAgentSessionHost(null)
    rmSync(tmpDir, { recursive: true, force: true })
  })

  it('Item 4: blocks anonymous local-cli mutations while keeping read-only RPCs usable and blocks workspace agents from loosening limits', async () => {
    const bot = makeBot('bot-a')
    const current = makeAutomation({ bot: { botId: bot.id, runsIn: 'chat', resultsTo: 'chat' } })
    const runtime = {
      bots: { enabled: () => true, list: () => [bot] },
      lookAround: { botOfLook: () => null, botOfTidyUp: () => null },
      listAutomations: () => [current],
      listAutomationsForScope: () => ({ automations: [current] }),
      listAutomationRuns: () => [],
      showAutomation: () => current,
      automationOwnerPrecondition: () => null,
      updateAutomation: async (_id: string, patch: Partial<Automation>) => ({ ...current, ...patch })
    }

    const anonCliCtx = {
      runtime,
      caller: { kind: 'local-cli' },
      callerScope: { kind: 'owner' }
    } as unknown as RpcContext

    // Anonymous local-cli (no botCliAuth) MUST be rejected on every mutating action.
    for (const action of ['create', 'update', 'delete', 'runNow', 'cancelRun'] as const) {
      expect(() =>
        assertAutomationMutationCaller(anonCliCtx, {
          action,
          automationId: current.id,
          hasBotTarget: true,
          targetBotId: bot.id
        })
      ).toThrow(/owner|desktop|command line|authorized/i)
    }

    // Read-only RPCs remain usable from local-cli.
    const showMethod = AUTOMATION_METHODS.find((m) => m.name === 'automation.show')!
    const runsMethod = AUTOMATION_METHODS.find((m) => m.name === 'automation.runs')!
    expect(await showMethod.handler({ id: current.id } as never, anonCliCtx)).toMatchObject({
      automation: { id: current.id }
    })
    expect(await runsMethod.handler({ automationId: current.id } as never, anonCliCtx)).toEqual({
      runs: []
    })

    // Desktop owner still succeeds.
    const desktopCtx = {
      runtime,
      caller: { kind: 'desktop' },
      callerScope: { kind: 'owner' }
    } as unknown as RpcContext
    expect(() =>
      assertAutomationMutationCaller(desktopCtx, { action: 'update', automationId: current.id })
    ).not.toThrow()

    // Project-workspace ordinary agent session (botCliAuth with workspaceId, NO callerBot):
    // can mutate ordinary automation fields, MUST be blocked from loosening owner limits.
    setStructuredAgentSessionHost({
      deps: {
        store: {
          getConversation: (sid: string) =>
            sid === 'ws-agent-sess' ? { location: { workspaceId: 'repo::wt1' } } : undefined
        }
      }
    } as never)
    const workspaceAgentCtx = {
      runtime,
      caller: { kind: 'local-cli' },
      callerScope: { kind: 'bot-cli', sessionId: 'ws-agent-sess' }
    } as unknown as RpcContext
    attachBotCliAuthToContext(workspaceAgentCtx, { kind: 'session', sessionId: 'ws-agent-sess' })

    expect(() =>
      assertAutomationMutationCaller(workspaceAgentCtx, {
        action: 'update',
        automationId: current.id
      })
    ).not.toThrow()

    await expect(
      maybeProposeAutomationLimitLoosening(workspaceAgentCtx, {
        kind: 'update',
        callerSessionId: 'ws-agent-sess',
        current,
        updates: { maxRunCostUsd: 5 }
      })
    ).rejects.toThrow(/owner|limit|overlap/i)
  })

  it('Item 5: splits mixed edits (prompt saves directly, proposal carries limit fields only), formats 4-line trilingual sheet, and rejects stale approval', async () => {
    const bot = makeBot('bot-split')
    let live = makeAutomation({ bot: { botId: bot.id, runsIn: 'chat', resultsTo: 'chat' } })
    const orgStore = PelagoOrgStore.open(join(tmpDir, 'org-split.sqlite'))
    try {
      const remote = inProcessPelagoOrg(() => orgStore)
      setStructuredAgentSessionHost({
        captureAgentStartDestination: () => null,
        deps: {
          store: {
            getConversation: (sid: string) =>
              sid === bot.chatSessionId
                ? { location: { workspaceId: folderWorkspaceKey(bot.folderWorkspaceId) } }
                : undefined
          }
        }
      } as never)
      const runtime = {
        bots: { enabled: () => true, list: () => [bot] },
        lookAround: { botOfLook: () => null, botOfTidyUp: () => null },
        showAutomation: () => live,
        automationOwnerPrecondition: () => null,
        updateAutomation: async (_id: string, patch: Partial<Automation>) => {
          live = { ...live, ...patch }
          return live
        },
        pelagoOrg: {
          createProposal: (input: Parameters<typeof remote.createProposal>[0]) =>
            remote.createProposal(input)
        }
      }
      const agentCtx = {
        runtime,
        caller: { kind: 'local-cli' },
        callerScope: { kind: 'bot-cli', sessionId: bot.chatSessionId! }
      } as unknown as RpcContext
      attachBotCliAuthToContext(agentCtx, { kind: 'session', sessionId: bot.chatSessionId! })

      const updateMethod = AUTOMATION_METHODS.find((m) => m.name === 'automation.update')!
      const res = (await updateMethod.handler(
        {
          id: live.id,
          updates: {
            prompt: 'Updated prompt directly',
            maxRunCostUsd: 2,
            preventOverlap: false
          },
          reason: 'Need higher budget for quarterly report'
        } as never,
        agentCtx
      )) as {
        automation?: Automation
        pendingApproval?: boolean
        proposal?: { proposalId: string; payloadJson: string; actorBotName: string }
      }

      // Non-limit edit applied immediately; limit relaxation stayed pending in proposal ONLY.
      expect(live.prompt).toBe('Updated prompt directly')
      expect(live.maxRunCostUsd).toBe(0.5)
      expect(live.preventOverlap).toBe(true)
      expect(res.pendingApproval).toBe(true)
      expect(res.proposal).toBeDefined()

      const payload = JSON.parse(res.proposal!.payloadJson) as Record<string, unknown>
      expect(payload.updates).toBeUndefined()
      expect(payload.limitUpdates).toEqual({ maxRunCostUsd: 2, preventOverlap: false })
      expect(JSON.stringify(payload)).not.toContain('Updated prompt directly')

      // 4-line sheet works in EN / ZH / ZH-Hant with exact from -> to values (no raw English in ZH!).
      const enLines = formatApprovalFourLines(
        { actorName: 'Analyst', payload },
        makeApprovalLocaleTranslate('en')
      )
      const zhLines = formatApprovalFourLines(
        { actorName: 'Analyst', payload },
        makeApprovalLocaleTranslate('zh')
      )
      const zhHantLines = formatApprovalFourLines(
        { actorName: 'Analyst', payload },
        makeApprovalLocaleTranslate('zh-Hant')
      )
      expect(enLines).not.toBeNull()
      expect(enLines!.crossing).toContain('$0.50')
      expect(enLines!.crossing).toContain('$2.00')
      expect(zhLines!.crossing).toContain('单次费用上限')
      expect(zhLines!.crossing).toContain('$0.50')
      expect(zhLines!.crossing).toContain('$2.00')
      expect(zhLines!.crossing).not.toMatch(/raise |turn off/i)
      expect(zhHantLines!.crossing).toContain('單次費用上限')

      // If owner changed the cap before approving, approval MUST fail closed (stale check).
      live = { ...live, maxRunCostUsd: 1 }
      await expect(
        applyApprovedAutomationLimitsProposal(runtime as never, res.proposal as never, payload)
      ).rejects.toThrow(/changed|stale|no longer matches/i)
    } finally {
      orgStore.dispose()
    }
  })

  it('Item 9: rejects invalid limit inputs across CLI, RPC schemas, and persistence instead of silently dropping', () => {
    // CLI throws on negative, 0, over-max, non-numeric, fractional minutes.
    for (const bad of ['-1', '0', '10001', 'abc']) {
      expect(() =>
        getAutomationLimitFlags(new Map([['max-run-cost', bad]]), { allowClear: false })
      ).toThrow()
      expect(() =>
        getAutomationLimitFlags(new Map([['max-daily-cost', bad]]), { allowClear: false })
      ).toThrow()
    }
    for (const bad of ['-5', '0', '1.5', '1441', 'xyz']) {
      expect(() =>
        getAutomationLimitFlags(new Map([['max-duration', bad]]), { allowClear: false })
      ).toThrow()
    }

    // RPC Zod schemas reject invalid values.
    expect(
      AutomationCreate.safeParse({
        name: 'T',
        prompt: 'P',
        agentId: 'claude',
        workspaceMode: 'existing',
        rrule: 'FREQ=DAILY',
        dtstart: 1000,
        maxRunCostUsd: -1
      }).success
    ).toBe(false)
    expect(
      AutomationUpdate.safeParse({
        id: 'a1',
        updates: { maxDailyCostUsd: 0 }
      }).success
    ).toBe(false)
    expect(
      AutomationUpdate.safeParse({
        id: 'a1',
        updates: { maxRunDurationMinutes: 1500 }
      }).success
    ).toBe(false)

    // Persistence helpers MUST throw on invalid values instead of silently dropping them.
    expect(() =>
      storedAutomationLimitsForCreate({
        name: 'T',
        prompt: 'P',
        agentId: 'claude',
        projectId: 'r1',
        workspaceMode: 'existing',
        timezone: 'UTC',
        rrule: 'FREQ=DAILY',
        dtstart: 1000,
        maxRunCostUsd: -5
      })
    ).toThrow()
    expect(() => applyAutomationLimitsPatch(makeAutomation(), { maxDailyCostUsd: 0 })).toThrow()
    expect(() =>
      applyAutomationLimitsPatch(makeAutomation(), { maxRunDurationMinutes: 2000 })
    ).toThrow()
  })
})
