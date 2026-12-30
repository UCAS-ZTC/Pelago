// `company_overview` / `pelago bot overview` across Pelago Direct, Antigravity, and Codex:
// same host function, same output, zero approvals, strict manager & external-trigger gates.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot, BotAgent } from '../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import { PELAGO_EMPLOYEE_TOOL_RUN_METHOD } from '../../shared/ztc-bots/pelago-employee-tool-contract'
import {
  emptyPelagoRestartCheckReport,
  type PelagoRestartCheckReport
} from '../../shared/ztc-bots/pelago-restart-check-contract'
import { lookAroundCommandAllowed } from '../bots/bot-look-around-policy'
import * as convOwnerMod from '../bots/bot-conversation-owner'
import { botRulesBlock } from '../bots/bot-preamble'
import * as botSessionTabsMod from '../bots/bot-session-tabs'
import * as botTurnForMod from '../bots/bot-turn-for'
import * as overviewMod from '../bots/pelago-org/pelago-company-overview'
import { buildPelagoOrgRosterSection } from '../bots/ztc-shared/pelago-org-preamble'
import { getCollabCompanyOverview } from '../pelago-direct/pelago-direct-collab-company-tool'
import { selectDirectCollabToolsForSession } from '../pelago-direct/pelago-direct-collab-tool-defs'
import { isEmployeeToolCommand } from '../pelago-direct/pelago-direct-engine-commands'
import { dispatchDirectToolCall } from '../pelago-direct/pelago-direct-tool-dispatch'
import type { DirectToolDispatchContext } from '../pelago-direct/pelago-direct-tool-dispatch-helpers'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { assertLookAroundMayCall } from '../runtime/rpc/look-around-rpc-guard'
import { createEngineBench, type EngineBench } from './employee-engines.test-fixture'
import { runEmployeeTool } from './employee-native-tool-run'

const ENGINES: readonly BotAgent[] = ['pelago-direct', 'antigravity', 'codex']
const NOW = new Date(2026, 5, 15, 9, 30, 0, 0).getTime()

function makeBot(id: string, name: string, role: 'chief' | 'lead' | 'member', managerBotId?: string): Bot {
  return {
    id,
    name,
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
    chatSessionId: `sess-${id}`,
    org: { role, ...(managerBotId ? { managerBotId } : {}) },
    createdAt: 1,
    updatedAt: 1
  }
}

const CHIEF = makeBot('chief', '幕僚长', 'chief')
const MEMBER = makeBot('member-1', '小王', 'member', 'chief')

function makeFakeRuntime(): OrcaRuntimeService {
  return {
    store: { getSettings: () => ({ uiLanguage: 'zh' }) },
    bots: {
      enabled: () => true,
      list: () => [CHIEF, MEMBER],
      assertEnabled: () => undefined
    },
    pelagoOrg: {
      listDepartments: async () => [],
      listOwnerProposals: async () => [
        {
          proposalId: 'P-101',
          actorBotId: 'member-1',
          actorBotName: '小王',
          authorizedByBotId: null,
          delegationId: null,
          action: 'bot.configure',
          targetId: 'member-1',
          summary: '申请调整工作流配置',
          reason: null,
          payloadJson: '{}',
          status: 'pending',
          decisionNote: null,
          createdAt: NOW - 45 * 60_000,
          decidedAt: null
        }
      ],
      listDelegations: async () => [
        {
          delegationId: 'D-201',
          batchId: null,
          parentDelegationId: null,
          issuerBotId: 'chief',
          issuerSessionId: 'sess-chief',
          assigneeBotId: 'member-1',
          assigneeSessionId: 'sess-member-1',
          title: '核对客户续费名单',
          body: '核对名单',
          acceptanceCriteria: null,
          notifyPolicy: 'each',
          grantScopes: [],
          depth: 1,
          status: 'in_progress',
          revisionCount: 0,
          maxRevisions: 2,
          timeoutMs: 30 * 60_000,
          resultSummary: null,
          resultJson: null,
          feedback: null,
          lastError: null,
          createdAt: NOW - 20 * 60_000,
          updatedAt: NOW - 5 * 60_000,
          lastActivityAt: NOW - 5 * 60_000,
          settledAt: null
        }
      ]
    },
    pelagoPipelines: {
      listDefinitions: async () => [],
      listRuns: async () => [],
      listDrafts: async () => []
    },
    ztcEvents: {
      engine: {
        listRules: async () => [],
        listEvents: async () => [],
        latestRuleRuns: async () => ({})
      }
    },
    listAutomationsForScope: () => ({ automations: [] }),
    listAutomationRunsByAutomation: () => new Map(),
    getAgentStatusSnapshotFn: () => [],
    imBridge: null
  } as unknown as OrcaRuntimeService
}

let bench: EngineBench
let activeBot: Bot = CHIEF
let over: Partial<DirectToolDispatchContext> = {}

const hostRuntime = makeFakeRuntime()
let activeRestartReport: PelagoRestartCheckReport = emptyPelagoRestartCheckReport('clean', NOW)
let failAutomationsRunRead = false
const hostDeps = {
  listCompanyTools: async () => [],
  buildModelCatalog: async () => ({ entries: [] }),
  listPendingExternalAsks: () => [],
  readCompanyPolicy: async () => ({ budget: { dailyHardUsd: 10 } }),
  readLedger: () =>
    ({
      summarizeUsage: async ({ windowDays }: { windowDays: number }) => ({
        measuredCostUsd: windowDays === 1 ? 2.1 : 5.4,
        estimatedCostUsd: 0,
        byBot: [{ botId: 'member-1', measuredCostUsd: windowDays === 1 ? 2.1 : 5.4, estimatedCostUsd: 0 }]
      }),
      readCompanySpendTotals: async () => ({ dailyUsd: 2.1, weeklyUsd: 5.4, monthlyUsd: 5.4 }),
      readAllSpendTotalsSnapshot: async () => ({
        company: { dailyUsd: 2.1, weeklyUsd: 5.4, monthlyUsd: 5.4 },
        byBot: {},
        rows: []
      })
    }) as never,
  readVaultSecrets: async () => [],
  readGovernancePolicy: async () => 'balanced' as const,
  readRestartCheckReport: async () => activeRestartReport
}

const realCollectCompanyOverview = overviewMod.collectCompanyOverview
const getCompanyOverview = vi.fn(async (caller: { initialBotId: string }) => {
  const runtime = failAutomationsRunRead
    ? ({
        ...hostRuntime,
        listAutomationRunsByAutomation: () => {
          throw new Error('RAW_AUTOMATION_RUNS_SQLITE_FAIL_999')
        }
      } as unknown as OrcaRuntimeService)
    : hostRuntime
  const res = await realCollectCompanyOverview(
    runtime,
    { callerBotId: caller.initialBotId, actsForOwner: true, now: NOW },
    hostDeps
  )
  return { text: res.text }
})

const context = (actsForOwnerOverride?: boolean): DirectToolDispatchContext => {
  const ctx = bench.context()
  return {
    ...ctx,
    botId: activeBot.id,
    initialBotId: activeBot.id,
    ...(actsForOwnerOverride !== undefined ? { actsForOwner: actsForOwnerOverride } : {}),
    ...over,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test bridge only exposes used members.
    pelagoDirectCollab: { ...ctx.pelagoDirectCollab, getCompanyOverview } as never
  }
}

vi.mock('./employee-tool-context', () => ({
  employeeOfSession: () => ({ bot: activeBot, isIsolatedStep: false }),
  employeeToolContext: async () => context()
}))

beforeEach(async () => {
  bench = await createEngineBench()
  activeBot = CHIEF
  over = {}
  activeRestartReport = emptyPelagoRestartCheckReport('clean', NOW)
  failAutomationsRunRead = false
  getCompanyOverview.mockClear()
})
afterEach(() => bench.dispose())

async function invokeOverview(agent: BotAgent): Promise<{ text: string; isError: boolean }> {
  if (agent === 'pelago-direct') {
    const outcome = await dispatchDirectToolCall(
      { callId: 'c-ov', name: 'company_overview', argsJson: '{}' },
      context()
    )
    if (outcome.kind === 'interrupted' || outcome.part.kind !== 'tool_result') {
      throw new Error('no result')
    }
    return { text: outcome.part.text, isError: outcome.part.isError === true }
  }
  return runEmployeeTool(
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: mocked employeeToolContext reads none of it.
    { runtime: {}, collab: {}, readSessionActsForOwner: () => true, folderOf: async () => bench.home } as never,
    {
      bot: activeBot,
      sessionId: 'chat-1',
      permission: 'ask',
      tool: 'company_overview',
      args: {},
      signal: new AbortController().signal
    }
  )
}

describe('company_overview parity across Pelago Direct, Antigravity, and Codex', () => {
  it.each(['balanced', 'autonomous', 'approval'] as const)(
    'returns the exact same host overview across all three engines with zero approvals in %s mode',
    async (policy) => {
      bench.setPolicy(policy)
      const outputs = await Promise.all(ENGINES.map((agent) => invokeOverview(agent)))
      expect(outputs.every((out) => !out.isError)).toBe(true)
      expect(outputs[0]!.text).toBe(outputs[1]!.text)
      expect(outputs[0]!.text).toBe(outputs[2]!.text)
      expect(outputs[0]!.text).toContain('P-101')
      expect(outputs[0]!.text).toContain('D-201')
      expect(outputs[0]!.text).toContain('今日 $2.10，昨日 $3.30')
      expect(bench.sheets).toEqual([])
    }
  )

  it('returns identical unread-source notices and restart self-check findings across all three engines', async () => {
    failAutomationsRunRead = true
    activeRestartReport = {
      checkedAt: NOW,
      status: 'issues',
      findings: [
        {
          id: 'ref:reporting:member-1:manager',
          fingerprint: 'fp-1',
          category: 'broken_reference',
          kind: 'reporting_missing_manager',
          subjectName: '小王',
          actionTarget: { kind: 'org_employee', botId: 'member-1' },
          detectedAt: NOW
        }
      ],
      allFindings: [
        {
          id: 'ref:reporting:member-1:manager',
          fingerprint: 'fp-1',
          category: 'broken_reference',
          kind: 'reporting_missing_manager',
          subjectName: '小王',
          actionTarget: { kind: 'org_employee', botId: 'member-1' },
          detectedAt: NOW,
          dismissed: false
        },
        {
          id: 'ref:department:d-1:head',
          fingerprint: 'fp-2',
          category: 'broken_reference',
          kind: 'department_missing_head',
          subjectName: '已忽略部门',
          actionTarget: { kind: 'org_department', deptId: 'd-1' },
          detectedAt: NOW,
          dismissed: true
        }
      ],
      uncheckedParts: [],
      skippedDatabases: [],
      counts: { total: 1, brokenReferences: 1, stuckWork: 0, database: 0, dismissed: 1 }
    }
    const outputs = await Promise.all(ENGINES.map((agent) => invokeOverview(agent)))
    expect(outputs.every((out) => !out.isError)).toBe(true)
    expect(outputs[0]!.text).toBe(outputs[1]!.text)
    expect(outputs[0]!.text).toBe(outputs[2]!.text)
    expect(outputs[0]!.text).toContain('自动化的运行记录没读到')
    expect(outputs[0]!.text).not.toContain('RAW_AUTOMATION_RUNS_SQLITE_FAIL_999')
    expect(outputs[0]!.text).toContain('8. 重启后发现的问题：共 1 项')
    expect(outputs[0]!.text).toContain('员工「小王」')
    expect(outputs[0]!.text).not.toContain('已忽略部门')
  })

  it('rejects external triggers (actsForOwner: false) across all three engines with zero company content in the error', async () => {
    over = { actsForOwner: false }
    for (const agent of ENGINES) {
      const out = await invokeOverview(agent)
      expect(out.isError).toBe(true)
      for (const internal of ['P-101', 'D-201', '小王', '核对客户续费名单', '申请调整工作流配置', '2.10']) {
        expect(out.text).not.toContain(internal)
      }
    }
    expect(getCompanyOverview).not.toHaveBeenCalled()
    expect(bench.sheets).toEqual([])
  })

  it('rejects a regular employee with no subordinates across all three engines', async () => {
    activeBot = MEMBER
    for (const agent of ENGINES) {
      const out = await invokeOverview(agent)
      expect(out.isError).toBe(true)
      expect(out.text).toContain('幕僚长或有下属的主管')
    }
  })

  it('allows look-around read-only overview while keeping tidy-up and mutating employee tools blocked', () => {
    expect(isEmployeeToolCommand('pelago bot overview')).toBe(true)
    expect(isEmployeeToolCommand('pelago bot overview --json')).toBe(true)
    expect(isEmployeeToolCommand('pelago bot overview --force')).toBe(false)
    expect(isEmployeeToolCommand('pelago bot overview; rm a')).toBe(false)
    expect(lookAroundCommandAllowed('pelago bot overview')).toBe(true)
    expect(lookAroundCommandAllowed('pelago bot overview --json')).toBe(true)

    const lookRt = {
      lookAround: {
        botOfLook: (sid: string) => (sid === 'look-1' ? 'chief' : null),
        botOfTidyUp: (sid: string) => (sid === 'tidy-1' ? 'chief' : null)
      }
    }
    expect(() =>
      assertLookAroundMayCall(
        lookRt,
        { method: PELAGO_EMPLOYEE_TOOL_RUN_METHOD },
        undefined,
        { tool: 'company_overview', callerSessionId: 'look-1' }
      )
    ).not.toThrow()
    expect(() =>
      assertLookAroundMayCall(
        lookRt,
        { method: PELAGO_EMPLOYEE_TOOL_RUN_METHOD },
        undefined,
        { tool: 'vault_http_request', callerSessionId: 'look-1' }
      )
    ).toThrow()
    expect(() =>
      assertLookAroundMayCall(
        lookRt,
        { method: PELAGO_EMPLOYEE_TOOL_RUN_METHOD },
        undefined,
        { tool: 'company_overview', callerSessionId: 'tidy-1' }
      )
    ).toThrow()
  })

  it('exposes company_overview only to Chief and employees with subordinates, and guides Chief in preamble', async () => {
    const leadNoSubs = makeBot('lead-empty', '空主管', 'lead', 'chief')
    const select = (bot: Bot, extra?: { hasSubordinates?: boolean; interactionMode?: 'default' | 'plan' | 'ask' }) =>
      selectDirectCollabToolsForSession({
        bot,
        isBotHomeSession: true,
        actsForOwner: true,
        hasCollabServices: true,
        readOnlyMode: null,
        interactionMode: extra?.interactionMode ?? 'default',
        ...(extra?.hasSubordinates !== undefined ? { hasSubordinates: extra.hasSubordinates } : {})
      }).map((t) => t.name)

    expect(select(CHIEF, { hasSubordinates: false })).toContain('company_overview')
    expect(select(CHIEF, { interactionMode: 'ask' })).toContain('company_overview')
    expect(select(MEMBER, { hasSubordinates: true })).toContain('company_overview')
    expect(select(MEMBER, { hasSubordinates: false })).not.toContain('company_overview')
    expect(select(leadNoSubs, { hasSubordinates: false })).not.toContain('company_overview')

    expect(botRulesBlock('pelago-direct', false, 'chief')).not.toContain('company_overview')
    expect(botRulesBlock('antigravity', false, 'chief')).not.toContain('bot overview')
    expect(botRulesBlock('codex', false, 'chief')).not.toContain('bot overview')

    const directRoster = await buildPelagoOrgRosterSection({
      selfBotId: CHIEF.id,
      sessionAgent: 'pelago-direct',
      allBots: [CHIEF, MEMBER],
      policy: 'balanced',
      fs: { readText: async () => null },
      botsRoot: '/tmp/bots'
    })
    const antigravityRoster = await buildPelagoOrgRosterSection({
      selfBotId: CHIEF.id,
      sessionAgent: 'antigravity',
      allBots: [CHIEF, MEMBER],
      policy: 'balanced',
      fs: { readText: async () => null },
      botsRoot: '/tmp/bots'
    })
    const codexRoster = await buildPelagoOrgRosterSection({
      selfBotId: CHIEF.id,
      sessionAgent: 'codex',
      allBots: [CHIEF, MEMBER],
      policy: 'balanced',
      fs: { readText: async () => null },
      botsRoot: '/tmp/bots'
    })
    expect(directRoster).toContain('company_overview')
    expect(antigravityRoster).toContain('bot overview')
    expect(codexRoster).toContain('bot overview')
  })

  it('rejects external turns in getCollabCompanyOverview with zero company data, allows look-around, and denies tidy-up', async () => {
    const sessionBotSpy = vi
      .spyOn(botSessionTabsMod, 'botOfSession')
      .mockImplementation((_bots, sid) => (sid === 'sess-chief' ? CHIEF : null))
    const turnSpy = vi.spyOn(botTurnForMod, 'botTurnFor').mockResolvedValue('someone_else')
    const convSpy = vi.spyOn(convOwnerMod, 'conversationActsForOwner').mockReturnValue(true)
    const ovSpy = vi
      .spyOn(overviewMod, 'collectCompanyOverview')
      .mockImplementation((rt, input) => realCollectCompanyOverview(rt, { ...input, now: NOW }, hostDeps))
    const rt = {
      ...hostRuntime,
      lookAround: {
        botOfLook: (sid: string) => (sid === 'sess-look' ? CHIEF.id : null),
        botOfTidyUp: (sid: string) => (sid === 'sess-tidy' ? CHIEF.id : null)
      }
    } as unknown as OrcaRuntimeService
    try {
      let errText = ''
      try {
        await getCollabCompanyOverview(rt, { sessionId: 'sess-chief', initialBotId: CHIEF.id })
      } catch (error) {
        errText = error instanceof Error ? error.message : String(error)
      }
      expect(errText).toMatch(/external|owner/i)
      for (const internal of ['P-101', 'D-201', '小王', '核对客户续费名单', '2.10']) {
        expect(errText).not.toContain(internal)
      }

      const lookOut = await getCollabCompanyOverview(rt, { sessionId: 'sess-look', initialBotId: CHIEF.id })
      expect(String(lookOut.text)).toContain('P-101')

      await expect(
        getCollabCompanyOverview(rt, { sessionId: 'sess-tidy', initialBotId: CHIEF.id })
      ).rejects.toThrow(/tidy-up/i)
    } finally {
      sessionBotSpy.mockRestore()
      turnSpy.mockRestore()
      convSpy.mockRestore()
      ovSpy.mockRestore()
    }
  })
})
