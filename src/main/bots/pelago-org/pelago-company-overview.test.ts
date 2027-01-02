// Comprehensive unit tests for host-side company/team status overview (sections, scoping, truncation, privacy).
import { describe, expect, it, vi } from 'vitest'
import type { AgentStatusIpcPayload } from '../../../shared/agent-status/contracts/agent-status-ipc-payload'
import type { UnifiedApprovalAsk } from '../../../shared/approvals/unified-approval-ask'
import type { Automation } from '../../../shared/automations/automation-definition'
import type { AutomationRun } from '../../../shared/automations/history/automation-run'
import type { Bot } from '../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import type { PelagoCompanyToolRow } from '../../../shared/ztc-bots/pelago-company-tool'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import type { PelagoGovernanceProposalRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoModelCatalogEntry, PelagoModelPolicy } from '../../../shared/ztc-bots/pelago-model-registry-schema'
import type { PelagoPipelineDefinition, PelagoPipelineRun } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  emptyPelagoRestartCheckReport,
  type PelagoRestartCheckReport
} from '../../../shared/ztc-bots/pelago-restart-check-contract'
import type { PelagoWorkflowDraft } from '../../../shared/ztc-bots/pelago-workflow-plan'
import type { ZtcEventEnvelope, ZtcEventRule, ZtcEventRuleLastRuns } from '../../../shared/ztc-events/ztc-event-types'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import {
  collectCompanyOverview,
  type CollectCompanyOverviewDeps
} from './pelago-company-overview'
import { COMPANY_OVERVIEW_MAX_CHARS, formatCompanyOverview } from './pelago-company-overview-format'

const NOW = new Date(2026, 5, 15, 10, 0, 0, 0).getTime()
const HOUR_MS = 60 * 60 * 1000

function makeBot(
  id: string,
  name: string,
  role: 'chief' | 'lead' | 'member',
  opts: {
    managerBotId?: string
    departmentId?: string
    paused?: boolean
    manageSubordinates?: boolean
  } = {}
): Bot {
  return {
    id,
    name,
    hostId: LOCAL_EXECUTION_HOST_ID,
    folder: id,
    folderWorkspaceId: `fw-${id}`,
    agent: 'pelago-direct',
    avatar: null,
    paused: opts.paused ?? false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: `sess-${id}`,
    org: {
      role,
      ...(opts.managerBotId ? { managerBotId: opts.managerBotId } : {}),
      ...(opts.departmentId ? { departmentId: opts.departmentId } : {}),
      ...(opts.manageSubordinates !== undefined
        ? { authority: { manageSubordinates: opts.manageSubordinates } }
        : {})
    },
    createdAt: 1,
    updatedAt: 1
  }
}

function makeProposal(overrides: Partial<PelagoGovernanceProposalRecord> & { proposalId: string; actorBotId: string }): PelagoGovernanceProposalRecord {
  return {
    actorBotName: overrides.actorBotId,
    authorizedByBotId: null,
    delegationId: null,
    action: 'bot.configure',
    targetId: 'target-1',
    summary: '调整员工配置',
    reason: null,
    payloadJson: '{}',
    status: 'pending',
    decisionNote: null,
    createdAt: NOW - 30 * 60_000,
    decidedAt: null,
    ...overrides
  }
}

function makeDelegation(
  overrides: Partial<PelagoDelegationRecord> & { delegationId: string; assigneeBotId: string }
): PelagoDelegationRecord {
  return {
    batchId: null,
    parentDelegationId: null,
    issuerBotId: 'chief',
    issuerSessionId: 'sess-chief',
    assigneeSessionId: `sess-${overrides.assigneeBotId}`,
    title: '默认任务',
    body: 'body',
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
    updatedAt: NOW - 10 * 60_000,
    lastActivityAt: NOW - 10 * 60_000,
    settledAt: null,
    ...overrides
  } as PelagoDelegationRecord
}

function makeModel(
  overrides: Partial<PelagoModelCatalogEntry> & { key: string; tier: 'economy' | 'balanced' | 'frontier' }
): PelagoModelCatalogEntry {
  return {
    agent: 'pelago-direct',
    providerId: 'prov-1',
    modelId: overrides.key,
    displayName: overrides.key,
    installed: true,
    health: 'healthy',
    specialties: [],
    ...overrides
  } as PelagoModelCatalogEntry
}

type FixtureData = {
  bots: Bot[]
  departments?: PelagoDepartmentRecord[]
  proposals?: PelagoGovernanceProposalRecord[]
  externalAsks?: UnifiedApprovalAsk[]
  drafts?: PelagoWorkflowDraft[]
  delegations?: PelagoDelegationRecord[]
  automations?: Automation[]
  automationRunsById?: Map<string, AutomationRun[]>
  rules?: ZtcEventRule[]
  latestRuleRuns?: ZtcEventRuleLastRuns
  pipelines?: PelagoPipelineDefinition[]
  pipelineRuns?: PelagoPipelineRun[]
  events?: ZtcEventEnvelope[]
  companyTools?: PelagoCompanyToolRow[]
  models?: PelagoModelCatalogEntry[]
  todayByBot?: { botId: string; cost: number }[]
  yesterdayByBot?: { botId: string; cost: number }[]
  companyPolicy?: PelagoModelPolicy | null
  companyTotals?: { dailyUsd: number; weeklyUsd: number; monthlyUsd: number }
  deptTotalsByBot?: Record<string, { dailyUsd: number; weeklyUsd: number; monthlyUsd: number }>
  statusRows?: AgentStatusIpcPayload[]
  vaultSecrets?: string[]
  restartCheckReport?: PelagoRestartCheckReport
}

function createHarness(data: FixtureData): {
  runtime: OrcaRuntimeService
  deps: CollectCompanyOverviewDeps
} {
  const todayRows = (data.todayByBot ?? []).map((r) => ({
    botId: r.botId,
    measuredCostUsd: r.cost,
    estimatedCostUsd: 0,
    calls: 1,
    inputTokens: 100,
    outputTokens: 50
  }))
  const twoDayMap = new Map<string, number>()
  for (const r of data.todayByBot ?? []) { twoDayMap.set(r.botId, (twoDayMap.get(r.botId) ?? 0) + r.cost) }
  for (const r of data.yesterdayByBot ?? []) { twoDayMap.set(r.botId, (twoDayMap.get(r.botId) ?? 0) + r.cost) }
  const twoDayRows = [...twoDayMap.entries()].map(([botId, cost]) => ({
    botId,
    measuredCostUsd: cost,
    estimatedCostUsd: 0,
    calls: 2,
    inputTokens: 200,
    outputTokens: 100
  }))

  const ledger = {
    summarizeUsage: vi.fn(async (input: { windowDays: number }) => {
      const byBot = input.windowDays === 1 ? todayRows : twoDayRows
      const total = byBot.reduce((acc, r) => acc + r.measuredCostUsd, 0)
      return { measuredCostUsd: total, estimatedCostUsd: 0, byBot }
    }),
    readCompanySpendTotals: vi.fn(async () => data.companyTotals ?? { dailyUsd: 0, weeklyUsd: 0, monthlyUsd: 0 }),
    readAllSpendTotalsSnapshot: vi.fn(async () => ({
      company: data.companyTotals ?? { dailyUsd: 0, weeklyUsd: 0, monthlyUsd: 0 },
      byBot: data.deptTotalsByBot ?? {},
      rows: Object.entries(data.deptTotalsByBot ?? {}).map(([botId, totals]) => {
        const bot = data.bots.find((b) => b.id === botId)
        return {
          botId,
          deptId: bot?.org?.departmentId ?? null,
          dailyUsd: totals.dailyUsd,
          weeklyUsd: totals.weeklyUsd,
          dailyQuotaUnits: 0
        }
      })
    }))
  }

  const runtime = {
    store: { getSettings: () => ({ uiLanguage: 'zh' }) },
    bots: {
      enabled: () => true,
      list: () => data.bots,
      assertEnabled: () => undefined
    },
    pelagoOrg: {
      listDepartments: async () => data.departments ?? [],
      listOwnerProposals: async () => data.proposals ?? [],
      listDelegations: async (filter?: { activeOnly?: boolean }) => {
        const all = data.delegations ?? []
        if (!filter?.activeOnly) { return all }
        return all.filter((d) => d.status !== 'accepted' && d.status !== 'canceled')
      }
    },
    pelagoPipelines: {
      listDefinitions: async () => data.pipelines ?? [],
      listRuns: async () => data.pipelineRuns ?? [],
      listDrafts: async () => data.drafts ?? []
    },
    ztcEvents: {
      engine: {
        listRules: async () => data.rules ?? [],
        listEvents: async () => data.events ?? [],
        latestRuleRuns: async () => data.latestRuleRuns ?? {}
      }
    },
    listAutomationsForScope: () => ({ automations: data.automations ?? [] }),
    listAutomationRunsByAutomation: () => data.automationRunsById ?? new Map(),
    getAgentStatusSnapshotFn: () => data.statusRows ?? [],
    imBridge: null
  } as unknown as OrcaRuntimeService

  const deps: CollectCompanyOverviewDeps = {
    listCompanyTools: async () => data.companyTools ?? [],
    buildModelCatalog: async () => ({ entries: data.models ?? [] }),
    listPendingExternalAsks: () => data.externalAsks ?? [],
    readCompanyPolicy: async () => data.companyPolicy ?? null,
    readLedger: () => ledger as unknown as ReturnType<NonNullable<CollectCompanyOverviewDeps['readLedger']>>,
    readVaultSecrets: async () => data.vaultSecrets ?? [],
    readGovernancePolicy: async () => 'balanced',
    readRestartCheckReport: async () =>
      data.restartCheckReport ?? emptyPelagoRestartCheckReport('clean', NOW)
  }
  return { runtime, deps }
}

describe('collectCompanyOverview', () => {
  it('renders a single "正常" line for every section when there are no issues or spend', async () => {
    const chief = makeBot('chief', '幕僚长', 'chief')
    const sub = makeBot('sub-1', '小王', 'member', { managerBotId: 'chief' })
    const { runtime, deps } = createHarness({
      bots: [chief, sub],
      models: [
        makeModel({ key: 'eco-1', tier: 'economy' }),
        makeModel({ key: 'bal-1', tier: 'balanced' }),
        makeModel({ key: 'pro-1', tier: 'frontier' })
      ]
    })

    const res = await collectCompanyOverview(runtime, { callerBotId: 'chief', actsForOwner: true, now: NOW }, deps)
    expect(res.snapshot.scope).toBe('company')
    expect(res.text).toContain('1. 待老板处理：正常')
    expect(res.text).toContain('2. 委派：正常')
    expect(res.text).toContain('3. 自动化/事件规则/工作流程（近24小时）：正常')
    expect(res.text).toContain('4. 公司工具：正常')
    expect(res.text).toContain('5. 模型：正常（经济档 1、均衡档 1、旗舰档 1）')
    expect(res.text).toContain('6. 成本：今日 $0.00，昨日 $0.00；没有设预算')
    expect(res.text).toContain('7. 员工：正常')
    expect(res.text.length).toBeLessThanOrEqual(COMPANY_OVERVIEW_MAX_CHARS)
  })

  it('aggregates all 7 sections with counts, oldest wait, top-5 caps, IDs/commands, and excludes stale (>24h) failures', async () => {
    const chief = makeBot('chief', '幕僚长', 'chief')
    const alice = makeBot('alice', '阿丽', 'member', { managerBotId: 'chief' })
    const bob = makeBot('bob', '阿博', 'member', { managerBotId: 'chief', paused: true })
    const { runtime, deps } = createHarness({
      bots: [chief, alice, bob],
      proposals: [
        makeProposal({ proposalId: 'P-app-1', actorBotId: 'alice', action: 'bot.configure', summary: '修改研究员人设', createdAt: NOW - 3 * HOUR_MS }),
        makeProposal({ proposalId: 'P-exec-1', actorBotId: 'alice', action: 'exec.shell', summary: '运行脚本检查', createdAt: NOW - HOUR_MS }),
        makeProposal({ proposalId: 'P-tool-1', actorBotId: 'alice', action: 'company_tool.save', summary: '保存CRM工具', createdAt: NOW - 40 * 60_000 }),
        makeProposal({
          proposalId: 'P-gate-1',
          actorBotId: 'system',
          actorBotName: '周报流程',
          action: 'pipeline.gate_approval',
          targetId: 'run-gate-1',
          summary: '终稿待老板拍板',
          payloadJson: JSON.stringify({ runId: 'run-gate-1', pipelineId: 'pipe-1' }),
          createdAt: NOW - 2 * HOUR_MS
        })
      ],
      externalAsks: [
        { askId: 'ask-1', botId: 'alice', botName: '阿丽', agent: 'codex', toolName: 'shell', title: '确认运行部署命令', createdAt: NOW - 20 * 60_000 } as unknown as UnifiedApprovalAsk
      ],
      drafts: [
        { pipelineId: 'draft-1', name: '竞品日报流程', createdByBotId: 'alice', updatedAt: NOW - 15 * 60_000 } as unknown as PelagoWorkflowDraft
      ],
      delegations: [
        makeDelegation({ delegationId: 'D-prog', assigneeBotId: 'alice', title: '整理用户访谈', status: 'in_progress', lastActivityAt: NOW - 5 * 60_000, timeoutMs: 30 * 60_000 }),
        makeDelegation({ delegationId: 'D-over', assigneeBotId: 'alice', title: '抓竞品价格', status: 'in_progress', lastActivityAt: NOW - 2 * HOUR_MS, timeoutMs: 30 * 60_000 }),
        makeDelegation({ delegationId: 'D-sub', assigneeBotId: 'alice', title: '月度总结初稿', status: 'submitted' }),
        makeDelegation({ delegationId: 'D-fail', assigneeBotId: 'alice', title: '同步财务表', status: 'failed', lastError: '接口超时', lastActivityAt: NOW - 2 * 24 * HOUR_MS, updatedAt: NOW - 2 * 24 * HOUR_MS }),
        makeDelegation({ delegationId: 'D-fail-old-1', assigneeBotId: 'alice', title: '两周前旧失败A', status: 'failed', lastError: '旧故障', lastActivityAt: NOW - 10 * 24 * HOUR_MS, updatedAt: NOW - 10 * 24 * HOUR_MS }),
        makeDelegation({ delegationId: 'D-fail-old-2', assigneeBotId: 'alice', title: '两周前旧失败B', status: 'escalated', lastError: '旧升级', lastActivityAt: NOW - 12 * 24 * HOUR_MS, updatedAt: NOW - 12 * 24 * HOUR_MS }),
        makeDelegation({ delegationId: 'D-done', assigneeBotId: 'alice', title: '已完成任务', status: 'accepted' })
      ],
      automations: [
        { id: 'auto-1', name: '早报推送', bot: { botId: 'alice' } } as unknown as Automation,
        { id: 'auto-old', name: '三天前旧任务', bot: { botId: 'alice' } } as unknown as Automation
      ],
      automationRunsById: new Map([
        ['auto-1', [{ id: 'ar-1', status: 'dispatch_failed', error: '飞书群超时', startedAt: NOW - 2 * HOUR_MS, createdAt: NOW - 2 * HOUR_MS } as unknown as AutomationRun]],
        ['auto-old', [{ id: 'ar-old', status: 'dispatch_failed', error: '很久以前的错误', startedAt: NOW - 48 * HOUR_MS, createdAt: NOW - 48 * HOUR_MS } as unknown as AutomationRun]]
      ]),
      rules: [
        { id: 'rule-1', name: '异常告警规则', routes: [{ botTarget: 'alice', promptTemplate: 'x' }], circuitBroken: true, trippedAt: NOW - HOUR_MS, updatedAt: NOW - HOUR_MS } as unknown as ZtcEventRule
      ],
      latestRuleRuns: {
        'rule-1': { ok: false, at: NOW - HOUR_MS, error: '目标会话繁忙' }
      },
      pipelines: [
        { pipelineId: 'pipe-1', name: '周报流程', ownerBotId: 'alice' } as unknown as PelagoPipelineDefinition
      ],
      pipelineRuns: [
        { runId: 'run-gate-1', pipelineId: 'pipe-1', pipelineName: '周报流程', status: 'input-required', pausedReason: 'human_approval', initiatedByBotId: 'alice', cursor: { pendingApprovalProposalId: 'P-gate-1' }, updatedAt: NOW - 2 * HOUR_MS } as unknown as PelagoPipelineRun,
        { runId: 'run-fail-1', pipelineId: 'pipe-1', pipelineName: '周报流程', status: 'failed', errorMessage: '步骤2输出不合规', initiatedByBotId: 'alice', cursor: {}, updatedAt: NOW - 3 * HOUR_MS, settledAt: NOW - 3 * HOUR_MS } as unknown as PelagoPipelineRun,
        { runId: 'run-fail-old', pipelineId: 'pipe-1', pipelineName: '旧失败流程', status: 'failed', errorMessage: '旧错误', initiatedByBotId: 'alice', cursor: {}, updatedAt: NOW - 30 * HOUR_MS, settledAt: NOW - 30 * HOUR_MS } as unknown as PelagoPipelineRun
      ],
      companyTools: [
        { id: 'tool-ok', name: '正常接口', kind: 'web_service', state: 'works', forWhom: { who: 'everyone' } } as PelagoCompanyToolRow,
        { id: 'tool-bad', name: 'CRM接口', kind: 'web_service', state: 'fails', problem: 'secret_refused', detail: '401', forWhom: { who: 'everyone' } } as PelagoCompanyToolRow
      ],
      models: [
        makeModel({ key: 'eco-ok', tier: 'economy', health: 'healthy' }),
        makeModel({ key: 'bal-bad', tier: 'balanced', displayName: '均衡B', health: 'rate_limited' }),
        makeModel({ key: 'pro-ok', tier: 'frontier', health: 'healthy' }),
        makeModel({ key: 'pro-bad', tier: 'frontier', displayName: '旗舰C', health: 'unauthenticated' })
      ],
      todayByBot: [{ botId: 'alice', cost: 1.25 }],
      yesterdayByBot: [{ botId: 'alice', cost: 3.5 }],
      companyPolicy: { budget: { dailyHardUsd: 10, weeklyHardUsd: 50 } } as PelagoModelPolicy,
      companyTotals: { dailyUsd: 1.25, weeklyUsd: 12.5, monthlyUsd: 20 },
      statusRows: [
        { paneKey: 'session:sess-alice', state: 'working', prompt: 'SECRET_PRIVATE_CHAT_TEXT', lastAgentMessage: 'ANOTHER_PRIVATE_MSG' } as unknown as AgentStatusIpcPayload
      ]
    })

    const res = await collectCompanyOverview(runtime, { callerBotId: 'chief', actsForOwner: true, now: NOW }, deps)
    const { text, snapshot } = res
    // 1. Approvals: exec.* + settings + external asks = 审批 (3); company_tool.save + drafts = 确认单 (2); gate = 工作流程关口 (1)
    expect(snapshot.approvals.total).toBe(6)
    expect(snapshot.approvals.counts).toEqual({ approval: 3, confirmation: 2, workflow_gate: 1 })
    expect(text).toContain('共 6 项（审批 3、确认单 2、工作流程关口 1；最久已等 3小时）')
    expect(text).toContain('[审批] 阿丽：修改研究员人设（编号 P-app-1）')
    expect(text).toContain('[审批] 阿丽：运行脚本检查（编号 P-exec-1）')
    expect(text).toContain('[确认单] 阿丽：保存CRM工具（编号 P-tool-1）')
    // Alice started it, so the chief cannot open this one run; the history lists it.
    expect(text).toContain('pelago bot runs --kind workflow --outcome needs_owner')
    expect(text).toContain('还有 1 项')
    // 2. Delegations: recent 7d failures listed, older >7d counted without examples
    expect(text).toContain('进行中 1、超期未动 1、等验收 1、失败 1（另有 2 项更早的失败）')
    expect(text).toContain('D-over')
    expect(text).toContain('D-fail')
    expect(text).toContain('D-sub')
    expect(text).toContain('D-prog')
    expect(text).not.toContain('D-fail-old-1')
    expect(text).not.toContain('两周前旧失败A')
    expect(text).not.toContain('D-fail-old-2')
    expect(text).not.toContain('D-done')
    // 3. 24h failures (excludes >24h)
    expect(text).toContain('自动化 1、事件规则 1、工作流程 1')
    expect(text).toContain('pelago automations runs --id auto-1')
    expect(text).toContain('pelago event rules list')
    expect(text).toContain('run-fail-1')
    expect(text).toContain('pelago bot runs --kind workflow --outcome failed')
    expect(text).not.toContain('auto-old')
    expect(text).not.toContain('run-fail-old')
    // 4. Broken company tools
    expect(text).toContain('1 个用不了')
    expect(text).toContain('CRM接口')
    expect(text).toContain('密码或密钥被拒绝')
    expect(text).not.toContain('正常接口')
    // 5. Models
    expect(text).toContain('经济档 健康 1/不健康 0')
    expect(text).toContain('均衡档 健康 0/不健康 1')
    expect(text).toContain('旗舰档 健康 1/不健康 1')
    expect(text).toContain('均衡B')
    expect(text).toContain('旗舰C')
    // 6. Spend & budget
    expect(text).toContain('今日 $1.25，昨日 $3.50')
    expect(text).toContain('公司日预算剩余 $8.75 / $10.00')
    expect(text).toContain('公司周预算剩余 $37.50 / $50.00')
    // 7. Employees (paused + busy, zero private chat leakage)
    expect(text).toContain('暂停 1 人、正在忙 1 人')
    expect(text).toContain('阿博')
    expect(text).toContain('阿丽')
    expect(text).not.toContain('SECRET_PRIVATE_CHAT_TEXT')
    expect(text).not.toContain('ANOTHER_PRIVATE_MSG')
  })

  it('scopes team overview strictly to the manager subordinate subtree', async () => {
    const chief = makeBot('chief', '幕僚长', 'chief')
    const leadA = makeBot('lead-a', '研发主管', 'lead', { managerBotId: 'chief', departmentId: 'dept-a' })
    const subA = makeBot('sub-a', '小研', 'member', { managerBotId: 'lead-a', departmentId: 'dept-a' })
    const leadB = makeBot('lead-b', '市场主管', 'lead', { managerBotId: 'chief', departmentId: 'dept-b' })
    const subB = makeBot('sub-b', '小市', 'member', { managerBotId: 'lead-b', departmentId: 'dept-b', paused: true })
    const depts: PelagoDepartmentRecord[] = [
      { deptId: 'dept-a', name: '研发部', headBotId: 'lead-a', modelPolicy: { budget: { dailyHardUsd: 5 } } } as PelagoDepartmentRecord,
      { deptId: 'dept-b', name: '市场部', headBotId: 'lead-b', modelPolicy: { budget: { dailyHardUsd: 20 } } } as PelagoDepartmentRecord
    ]

    const { runtime, deps } = createHarness({
      bots: [chief, leadA, subA, leadB, subB],
      departments: depts,
      proposals: [
        makeProposal({ proposalId: 'P-sub-a', actorBotId: 'sub-a', summary: '研发部审批' }),
        makeProposal({ proposalId: 'P-sub-b', actorBotId: 'sub-b', summary: '市场部秘密审批' }),
        makeProposal({
          proposalId: 'P-gate-a',
          actorBotId: 'system',
          actorBotName: '研发发布流',
          action: 'pipeline.gate_approval',
          targetId: 'run-a',
          summary: '研发流关口',
          payloadJson: JSON.stringify({ runId: 'run-a', pipelineId: 'pipe-a' })
        }),
        makeProposal({
          proposalId: 'P-gate-b',
          actorBotId: 'system',
          actorBotName: '市场投放流',
          action: 'pipeline.gate_approval',
          targetId: 'run-b',
          summary: '市场流关口',
          payloadJson: JSON.stringify({ runId: 'run-b', pipelineId: 'pipe-b' })
        })
      ],
      pipelines: [
        { pipelineId: 'pipe-a', name: '研发发布流', ownerBotId: 'sub-a' } as PelagoPipelineDefinition,
        { pipelineId: 'pipe-b', name: '市场投放流', ownerBotId: 'sub-b' } as PelagoPipelineDefinition
      ],
      delegations: [
        makeDelegation({ delegationId: 'D-sub-a', assigneeBotId: 'sub-a', title: '修编译错', status: 'failed', lastError: '缺库' }),
        makeDelegation({ delegationId: 'D-sub-b', assigneeBotId: 'sub-b', title: '投放广告', status: 'failed', lastError: '预算不足' })
      ],
      companyTools: [
        { id: 'tool-a', name: '研发CI机', kind: 'computer', state: 'fails', problem: 'unreachable', forWhom: { who: 'departments', ids: ['d-rd'], names: ['研发部'] } } as PelagoCompanyToolRow,
        { id: 'tool-b', name: '市场投放API', kind: 'web_service', state: 'fails', problem: 'unreachable', forWhom: { who: 'departments', ids: ['d-mk'], names: ['市场部'] } } as PelagoCompanyToolRow
      ],
      todayByBot: [
        { botId: 'sub-a', cost: 1.5 },
        { botId: 'sub-b', cost: 9.9 }
      ],
      yesterdayByBot: [
        { botId: 'sub-a', cost: 0.5 },
        { botId: 'sub-b', cost: 8.8 }
      ],
      deptTotalsByBot: { 'sub-a': { dailyUsd: 1.5, weeklyUsd: 2, monthlyUsd: 2 } }
    })

    const res = await collectCompanyOverview(runtime, { callerBotId: 'lead-a', actsForOwner: true, now: NOW }, deps)
    expect(res.snapshot.scope).toBe('team')
    expect(res.snapshot.subordinateCount).toBe(1)
    expect(res.text).toContain('研发主管 下属范围')
    expect(res.text).toContain('P-sub-a')
    expect(res.text).toContain('P-gate-a')
    expect(res.text).toContain('D-sub-a')
    expect(res.text).toContain('研发CI机')
    expect(res.text).toContain('今日 $1.50，昨日 $0.50')
    expect(res.text).toContain('研发部日预算剩余 $3.50 / $5.00')
    // Must NEVER leak sibling team data
    expect(res.text).not.toContain('P-sub-b')
    expect(res.text).not.toContain('P-gate-b')
    expect(res.text).not.toContain('市场部秘密审批')
    expect(res.text).not.toContain('D-sub-b')
    expect(res.text).not.toContain('市场投放API')
    expect(res.text).not.toContain('小市')
    expect(res.text).not.toContain('$9.90')
  })

  it('rejects non-managers, leads without subordinates, paused callers, and revoked authority; allows members who have subordinates', async () => {
    const chiefPaused = makeBot('chief-paused', '暂停幕僚长', 'chief', { paused: true })
    const chiefRevoked = makeBot('chief-revoked', '降权幕僚长', 'chief', { manageSubordinates: false })
    const loneLead = makeBot('lone-lead', '光杆主管', 'lead')
    const member = makeBot('mem', '普通员工', 'member')
    const memberMgr = makeBot('mem-mgr', '带人专员', 'member')
    const junior = makeBot('junior', '实习生', 'member', { managerBotId: 'mem-mgr' })

    const { runtime, deps } = createHarness({
      bots: [chiefPaused, chiefRevoked, loneLead, member, memberMgr, junior]
    })

    for (const id of ['chief-paused', 'chief-revoked', 'lone-lead', 'mem', 'missing-bot']) {
      await expect(
        collectCompanyOverview(runtime, { callerBotId: id, actsForOwner: true, now: NOW }, deps)
      ).rejects.toThrow()
    }

    const ok = await collectCompanyOverview(runtime, { callerBotId: 'mem-mgr', actsForOwner: true, now: NOW }, deps)
    expect(ok.snapshot.scope).toBe('team')
    expect(ok.snapshot.subordinateCount).toBe(1)
  })

  it('shows "<档位>没有模型" instead of "健康 0/不健康 0" when a tier has zero models', async () => {
    const chief = makeBot('chief', '幕僚长', 'chief')
    const sub = makeBot('sub', '小王', 'member', { managerBotId: 'chief' })

    const healthyNoFrontier = createHarness({
      bots: [chief, sub],
      models: [
        makeModel({ key: 'eco-1', tier: 'economy', health: 'healthy' }),
        makeModel({ key: 'bal-1', tier: 'balanced', health: 'healthy' })
      ]
    })
    const res1 = await collectCompanyOverview(
      healthyNoFrontier.runtime,
      { callerBotId: 'chief', actsForOwner: true, now: NOW },
      healthyNoFrontier.deps
    )
    expect(res1.text).toContain('5. 模型：正常（经济档 1、均衡档 1、旗舰档没有模型）')
    expect(res1.text).not.toContain('健康 0/不健康 0')

    const mixedNoFrontier = createHarness({
      bots: [chief, sub],
      models: [
        makeModel({ key: 'eco-1', tier: 'economy', health: 'healthy' }),
        makeModel({ key: 'bal-bad', tier: 'balanced', displayName: '均衡挂了', health: 'rate_limited' })
      ]
    })
    const res2 = await collectCompanyOverview(
      mixedNoFrontier.runtime,
      { callerBotId: 'chief', actsForOwner: true, now: NOW },
      mixedNoFrontier.deps
    )
    expect(res2.text).toContain('5. 模型：经济档 健康 1/不健康 0；均衡档 健康 0/不健康 1；旗舰档没有模型')
    expect(res2.text).not.toContain('健康 0/不健康 0')

    const noneConfigured = createHarness({ bots: [chief, sub], models: [] })
    const res3 = await collectCompanyOverview(
      noneConfigured.runtime,
      { callerBotId: 'chief', actsForOwner: true, now: NOW },
      noneConfigured.deps
    )
    expect(res3.text).toContain('5. 模型：经济档没有模型；均衡档没有模型；旗舰档没有模型')
    expect(res3.text).not.toContain('健康 0/不健康 0')
  })

  it('rejects external triggers (actsForOwner: false) without leaking any company data', async () => {
    const chief = makeBot('chief', '幕僚长', 'chief')
    const sub = makeBot('sub', '小王', 'member', { managerBotId: 'chief' })
    const { runtime, deps } = createHarness({
      bots: [chief, sub],
      proposals: [makeProposal({ proposalId: 'P-secret-99', actorBotId: 'sub', summary: '机密合同审批' })],
      externalAsks: [{ askId: 'ask-secret', botId: 'sub', title: '机密外部命令', createdAt: NOW - 10_000 } as unknown as UnifiedApprovalAsk],
      delegations: [makeDelegation({ delegationId: 'D-secret-title', assigneeBotId: 'sub', title: '机密收购方案', status: 'in_progress' })],
      todayByBot: [{ botId: 'sub', cost: 42.75 }],
      yesterdayByBot: [{ botId: 'sub', cost: 18.25 }],
      companyPolicy: { budget: { dailyHardUsd: 100 } } as PelagoModelPolicy,
      companyTotals: { dailyUsd: 42.75, weeklyUsd: 90, monthlyUsd: 90 }
    })

    let caught = ''
    try {
      await collectCompanyOverview(runtime, { callerBotId: 'chief', actsForOwner: false, now: NOW }, deps)
    } catch (error) {
      caught = error instanceof Error ? error.message : String(error)
    }
    expect(caught).toContain('老板')
    for (const leaked of ['P-secret-99', '机密合同审批', 'ask-secret', 'D-secret-title', '机密收购方案', '小王', '42.75', '18.25']) {
      expect(caught).not.toContain(leaked)
    }
  })

  it('trims examples first and then sections to stay within 4000 chars with "还有 N 项，用 <命令> 看"', async () => {
    const chief = makeBot('chief', '幕僚长', 'chief')
    const bots = [chief, ...Array.from({ length: 12 }, (_, i) => makeBot(`bot-${i}`, `员工${i}`, 'member', { managerBotId: 'chief', paused: i < 6 }))]
    const longText = '这是一段很长的任务说明用于验证超出字符上限时会先裁掉示例再裁掉部分'.repeat(4)
    const { runtime, deps } = createHarness({
      bots,
      proposals: Array.from({ length: 12 }, (_, i) =>
        makeProposal({ proposalId: `P-big-${i}`, actorBotId: 'bot-0', summary: `${longText}-${i}`, createdAt: NOW - (i + 1) * 60_000 })
      ),
      delegations: [
        ...Array.from({ length: 10 }, (_, i) => makeDelegation({ delegationId: `D-ov-${i}`, assigneeBotId: 'bot-6', title: `${longText}-${i}`, status: 'stalled' })),
        ...Array.from({ length: 10 }, (_, i) => makeDelegation({ delegationId: `D-fl-${i}`, assigneeBotId: 'bot-7', title: `${longText}-${i}`, status: 'failed', lastError: longText })),
        ...Array.from({ length: 10 }, (_, i) => makeDelegation({ delegationId: `D-sb-${i}`, assigneeBotId: 'bot-8', title: `${longText}-${i}`, status: 'submitted' })),
        ...Array.from({ length: 10 }, (_, i) => makeDelegation({ delegationId: `D-ip-${i}`, assigneeBotId: 'bot-9', title: `${longText}-${i}`, status: 'in_progress' }))
      ],
      automations: Array.from({ length: 8 }, (_, i) => ({ id: `auto-${i}`, name: `自动任务-${i}-${longText.slice(0, 20)}`, bot: { botId: 'bot-6' } }) as unknown as Automation),
      automationRunsById: new Map(
        Array.from({ length: 8 }, (_, i) => [`auto-${i}`, [{ id: `r-${i}`, status: 'dispatch_failed', error: longText, startedAt: NOW - 60_000, createdAt: NOW - 60_000 } as unknown as AutomationRun]])
      ),
      companyTools: Array.from({ length: 8 }, (_, i) => ({
        id: `tool-${i}`, name: `故障工具-${i}`, kind: 'web_service', state: 'fails', problem: 'unreachable', detail: longText, forWhom: { who: 'everyone' }
      }) as PelagoCompanyToolRow),
      models: Array.from({ length: 8 }, (_, i) => makeModel({ key: `model-bad-${i}`, tier: 'balanced', displayName: `故障模型-${i}`, health: 'unauthenticated' }))
    })

    // Stage 1: trims examples first under default 4000-char limit while keeping all 7 sections
    const res4k = await collectCompanyOverview(runtime, { callerBotId: 'chief', actsForOwner: true, now: NOW }, deps)
    expect(res4k.text.length).toBeLessThanOrEqual(COMPANY_OVERVIEW_MAX_CHARS)
    expect(res4k.text).toMatch(/还有 \d+ 项，用 .+ 看/)
    expect(res4k.text).toContain('1. 待老板处理：')
    expect(res4k.text).toContain('7. 员工：')

    // Stage 2: when even 0 examples exceed limit, trims lowest-priority sections from the end
    const resTight = formatCompanyOverview(res4k.snapshot, 360)
    expect(resTight.length).toBeLessThanOrEqual(360)
    expect(resTight).toContain('已省略')
    expect(resTight).toMatch(/还有 \d+ 项，用 .+ 看/)
  })

  it('scrubs vault and runtime secrets from every section and snapshot field', async () => {
    const fakeSecretA = ['pv', 'secret', 'alpha', '987654321'].join('_')
    const fakeSecretB = ['bearer', 'tok', 'beta', '123456789'].join('-')
    const chief = makeBot('chief', '幕僚长', 'chief')
    const sub = makeBot('sub', '小王', 'member', { managerBotId: 'chief' })
    const { runtime, deps } = createHarness({
      bots: [chief, sub],
      proposals: [makeProposal({ proposalId: 'P-sec', actorBotId: 'sub', summary: `请求携带 ${fakeSecretA}` })],
      delegations: [makeDelegation({ delegationId: 'D-sec', assigneeBotId: 'sub', title: `排查 ${fakeSecretB}`, status: 'failed', lastError: fakeSecretA })],
      companyTools: [{ id: 'tool-sec', name: '内部系统', kind: 'web_service', state: 'fails', problem: 'secret_refused', detail: fakeSecretB, forWhom: { who: 'everyone' } } as PelagoCompanyToolRow],
      vaultSecrets: [fakeSecretA, fakeSecretB]
    })

    const res = await collectCompanyOverview(runtime, { callerBotId: 'chief', actsForOwner: true, now: NOW }, deps)
    const serialized = JSON.stringify(res.snapshot)
    expect(res.text).not.toContain(fakeSecretA)
    expect(res.text).not.toContain(fakeSecretB)
    expect(serialized).not.toContain(fakeSecretA)
    expect(serialized).not.toContain(fakeSecretB)
  })
})
