// Trilingual (en / zh / zh-Hant) verification for Company Overview and Restart Self-Check host copy:
// table completeness, placeholder parity, CJK/Simplified hygiene, locale resolution, unread-vs-empty
// distinction, and exact numeric parity across all three languages for identical input data.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentStatusIpcPayload } from '../../../shared/agent-status/contracts/agent-status-ipc-payload'
import type { UnifiedApprovalAsk } from '../../../shared/approvals/unified-approval-ask'
import type { Automation } from '../../../shared/automations/automation-definition'
import type { AutomationRun } from '../../../shared/automations/history/automation-run'
import type { Bot } from '../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import pelagoEn from '../../../shared/i18n/pelago-en.json'
import pelagoZhHant from '../../../shared/i18n/pelago-zh-Hant.json'
import pelagoZh from '../../../shared/i18n/pelago-zh.json'
import type { PelagoCompanyToolRow } from '../../../shared/ztc-bots/pelago-company-tool'
import { PELAGO_COMPUTER_PROBLEMS } from '../../../shared/ztc-bots/pelago-computer-words'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import type { PelagoGovernanceProposalRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import type {
  PelagoModelCatalogEntry,
  PelagoModelPolicy
} from '../../../shared/ztc-bots/pelago-model-registry-schema'
import type { PelagoDigestLocale } from '../../../shared/ztc-bots/pelago-operating-digest-rpc'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineRun
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  emptyPelagoRestartCheckReport,
  type PelagoRestartCheckActionTarget,
  type PelagoRestartCheckFinding,
  type PelagoRestartCheckKind,
  type PelagoRestartCheckReport
} from '../../../shared/ztc-bots/pelago-restart-check-contract'
import type { PelagoStorageDatabaseCategory } from '../../../shared/ztc-bots/pelago-storage-reclaim-contract'
import type { PelagoWorkflowDraft } from '../../../shared/ztc-bots/pelago-workflow-plan'
import type {
  ZtcEventEnvelope,
  ZtcEventRule,
  ZtcEventRuleLastRuns
} from '../../../shared/ztc-events/ztc-event-types'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import {
  formatRestartCheckFindingHost,
  formatRestartCheckUncheckedLabelsHost
} from '../pelago-restart-check/pelago-restart-check-host-copy'
import { RESTART_CHECK_HOST_COPY } from '../pelago-restart-check/pelago-restart-check-host-tables'
import { collectCompanyOverview, type CollectCompanyOverviewDeps } from './pelago-company-overview'
import { COMPANY_OVERVIEW_COPY } from './pelago-company-overview-copy'
import { formatCompanyOverview } from './pelago-company-overview-format'
import {
  normalizeHostDigestLocale,
  resolveHostDigestLocale
} from './pelago-operating-digest-labels'

const NOW = new Date(2026, 5, 15, 10, 0, 0, 0).getTime()
const HOUR_MS = 60 * 60 * 1000
const HAN_RE = /[\u3400-\u9fff]/
const PLACEHOLDER_RE = /\{\{[^}]+\}\}/g
const FORBIDDEN_LEGACY_RE =
  /\b(?:Orca|Magpie|Model Fabric)\b|\u6a21\u578b(?:\u7ec7[\u7f51\u7269]|\u7e54[\u7db2\u7269])|\u4fbf\u5b9c/
// Strictly Simplified-only characters that never appear in standard Traditional Chinese copy.
const OBVIOUS_SIMPLIFIED_RE =
  /[\u4eec\u4e2a\u8fd9\u4e3a\u53d1\u52a8\u6001\u603b\u89c8\u52a1\u5458\u957f\u5c5e\u56e2\u961f\u5ba1\u786e\u8ba4\u5355\u8bf7\u5173\u8fd0\u8bb0\u5f55\u8d25\u89c4\u5219\u5f52\u6ca1\u8bfb\u95ee\u9879\u9875\u5904\u8fd8\u6570\u636e\u7f16\u53f7\u65f6\u95f4\u949f\u8fdb\u9a8c\u8fde\u94a5\u7f51\u8111\u8f6f\u5907\u8054\u7ea7\u8bbe\u4f59\u8fbe\u6682\u5c97\u8f6e\u542f\u9519\u7eed\u89e6\u574f\u50a8\u6863\u8230\u8d39\u9884\u590d\u5220\u72ec\u4ec5\u56f4\u5386\u5e94\u534f\u4ece\u4f17\u4f18\u4f1a\u4f1f\u4f20\u4f24\u4f26\u4f2a\u4f53\u7b80\u62a5\u6c47\u7ed9\u8be5\u5bf9\u5f00\u95ed\u89c1\u8d1d\u8f66\u9a6c\u9c7c\u9e1f\u98ce\u4e66\u4e70\u4e71\u4e89\u4ea7\u4eb2\u4ed3\u4eea\u4ef7\u65e0\u70b9\u4e0e\u6765\u7ecf\u673a\u73b0\u8bf4\u8ba9\u8bdd\u6807]/

afterEach(() => {
  vi.restoreAllMocks()
})

function flattenStrings(node: unknown, prefix = '', out = new Map<string, string>()): Map<string, string> {
  if (typeof node === 'string') {
    out.set(prefix, node)
    return out
  }
  if (node && typeof node === 'object' && !Array.isArray(node)) {
    for (const [k, v] of Object.entries(node)) {
      flattenStrings(v, prefix ? `${prefix}.${k}` : k, out)
    }
  }
  return out
}

function placeholdersOf(text: string): string[] {
  return [...new Set(text.match(PLACEHOLDER_RE) ?? [])].toSorted()
}

function extractNumbers(text: string): string[] {
  return text.match(/\d+(?:\.\d+)?/g) ?? []
}

function makeBot(
  id: string,
  name: string,
  role: 'chief' | 'lead' | 'member',
  opts: { managerBotId?: string; departmentId?: string; paused?: boolean } = {}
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
      ...(opts.departmentId ? { departmentId: opts.departmentId } : {})
    },
    createdAt: 1,
    updatedAt: 1
  }
}

function makeModel(
  key: string,
  tier: 'economy' | 'balanced' | 'frontier',
  overrides: Partial<PelagoModelCatalogEntry> = {}
): PelagoModelCatalogEntry {
  return {
    key,
    tier,
    agent: 'pelago-direct',
    providerId: 'prov-1',
    modelId: key,
    displayName: key,
    installed: true,
    health: 'healthy',
    specialties: [],
    ...overrides
  } as PelagoModelCatalogEntry
}

function createRichHarness(uiLanguage: string, opts: { unreadModels?: boolean; clean?: boolean } = {}) {
  const chief = makeBot('chief', 'Chief', 'chief')
  const alice = makeBot('alice', 'Alice', 'member', { managerBotId: 'chief', departmentId: 'dept-eng' })
  const bob = makeBot('bob', 'Bob', 'member', { managerBotId: 'chief', departmentId: 'dept-eng', paused: true })
  const departments: PelagoDepartmentRecord[] = [
    { deptId: 'dept-eng', name: 'Engineering', headBotId: 'chief' } as PelagoDepartmentRecord
  ]
  const proposals: PelagoGovernanceProposalRecord[] = opts.clean
    ? []
    : [
        {
          proposalId: 'P-1', actorBotId: 'alice', actorBotName: 'Alice', authorizedByBotId: null,
          delegationId: null, action: 'bot.configure', targetId: 'alice', summary: 'Update profile',
          reason: null, payloadJson: '{}', status: 'pending', decisionNote: null,
          createdAt: NOW - 3 * HOUR_MS - 15 * 60_000, decidedAt: null
        },
        {
          proposalId: 'P-2', actorBotId: 'alice', actorBotName: 'Alice', authorizedByBotId: null,
          delegationId: null, action: 'company_tool.save', targetId: 'crm', summary: 'Save CRM API',
          reason: null, payloadJson: '{}', status: 'pending', decisionNote: null,
          createdAt: NOW - 45 * 60_000, decidedAt: null
        },
        {
          proposalId: 'P-3', actorBotId: 'system', actorBotName: 'Weekly Digest', authorizedByBotId: null,
          delegationId: null, action: 'pipeline.gate_approval', targetId: 'run-gate-1',
          summary: 'Approve final draft', payloadJson: JSON.stringify({ runId: 'run-gate-1', pipelineId: 'pipe-1' }),
          reason: null, status: 'pending', decisionNote: null, createdAt: NOW - 30 * 60_000, decidedAt: null
        }
      ]
  const externalAsks: UnifiedApprovalAsk[] = opts.clean
    ? []
    : [
        { askId: 'ask-1', botId: 'alice', botName: 'Alice', agent: 'codex', toolName: 'shell', title: 'Run deploy script', createdAt: NOW - 20 * 60_000 } as unknown as UnifiedApprovalAsk
      ]
  const drafts: PelagoWorkflowDraft[] = opts.clean
    ? []
    : [
        { pipelineId: 'draft-1', name: 'Daily Brief', createdByBotId: 'alice', updatedAt: NOW - 10 * 60_000 } as unknown as PelagoWorkflowDraft
      ]
  const delegations: PelagoDelegationRecord[] = opts.clean
    ? []
    : [
        {
          delegationId: 'D-1', batchId: null, parentDelegationId: null, issuerBotId: 'chief',
          issuerSessionId: 'sess-chief', assigneeBotId: 'alice', assigneeSessionId: 'sess-alice',
          title: 'Draft report', body: 'body', acceptanceCriteria: null, notifyPolicy: 'each',
          grantScopes: [], depth: 1, status: 'in_progress', revisionCount: 0, maxRevisions: 2,
          timeoutMs: 30 * 60_000, summary: null, resultJson: null, autoCaptured: false, feedback: null, lastError: null,
          createdAt: NOW - 20 * 60_000, updatedAt: NOW - 5 * 60_000, lastActivityAt: NOW - 5 * 60_000, stallNotifiedAt: null, settledAt: null
        },
        {
          delegationId: 'D-2', batchId: null, parentDelegationId: null, issuerBotId: 'chief',
          issuerSessionId: 'sess-chief', assigneeBotId: 'alice', assigneeSessionId: 'sess-alice',
          title: 'Audit pricing', body: 'body', acceptanceCriteria: null, notifyPolicy: 'each',
          grantScopes: [], depth: 1, status: 'in_progress', revisionCount: 0, maxRevisions: 2,
          timeoutMs: 30 * 60_000, summary: null, resultJson: null, autoCaptured: false, feedback: null, lastError: null,
          createdAt: NOW - 3 * HOUR_MS, updatedAt: NOW - 2 * HOUR_MS, lastActivityAt: NOW - 2 * HOUR_MS, stallNotifiedAt: null, settledAt: null
        },
        {
          delegationId: 'D-3', batchId: null, parentDelegationId: null, issuerBotId: 'chief',
          issuerSessionId: 'sess-chief', assigneeBotId: 'alice', assigneeSessionId: 'sess-alice',
          title: 'Monthly summary', body: 'body', acceptanceCriteria: null, notifyPolicy: 'each',
          grantScopes: [], depth: 1, status: 'submitted', revisionCount: 0, maxRevisions: 2,
          timeoutMs: 30 * 60_000, summary: null, resultJson: null, autoCaptured: false, feedback: null, lastError: null,
          createdAt: NOW - HOUR_MS, updatedAt: NOW - 10 * 60_000, lastActivityAt: NOW - 10 * 60_000, stallNotifiedAt: null, settledAt: null
        },
        {
          delegationId: 'D-4', batchId: null, parentDelegationId: null, issuerBotId: 'chief',
          issuerSessionId: 'sess-chief', assigneeBotId: 'alice', assigneeSessionId: 'sess-alice',
          title: 'Sync ledger', body: 'body', acceptanceCriteria: null, notifyPolicy: 'each',
          grantScopes: [], depth: 1, status: 'failed', revisionCount: 0, maxRevisions: 2,
          timeoutMs: 30 * 60_000, summary: null, resultJson: null, autoCaptured: false, feedback: null, lastError: 'HTTP 502',
          createdAt: NOW - 2 * 24 * HOUR_MS, updatedAt: NOW - 2 * 24 * HOUR_MS, lastActivityAt: NOW - 2 * 24 * HOUR_MS, stallNotifiedAt: null, settledAt: null
        },
        {
          delegationId: 'D-old', batchId: null, parentDelegationId: null, issuerBotId: 'chief',
          issuerSessionId: 'sess-chief', assigneeBotId: 'alice', assigneeSessionId: 'sess-alice',
          title: 'Old failure', body: 'body', acceptanceCriteria: null, notifyPolicy: 'each',
          grantScopes: [], depth: 1, status: 'failed', revisionCount: 0, maxRevisions: 2,
          timeoutMs: 30 * 60_000, summary: null, resultJson: null, autoCaptured: false, feedback: null, lastError: 'old',
          createdAt: NOW - 10 * 24 * HOUR_MS, updatedAt: NOW - 10 * 24 * HOUR_MS, lastActivityAt: NOW - 10 * 24 * HOUR_MS, stallNotifiedAt: null, settledAt: null
        }
      ]
  const automations: Automation[] = opts.clean
    ? []
    : [{ id: 'auto-1', name: 'Morning Digest', bot: { botId: 'alice' } } as unknown as Automation]
  const automationRunsById = new Map<string, AutomationRun[]>(
    opts.clean
      ? []
      : [
          [
            'auto-1',
            [
              { id: 'ar-1', status: 'dispatch_failed', error: 'timeout', startedAt: NOW - 2 * HOUR_MS, createdAt: NOW - 2 * HOUR_MS } as unknown as AutomationRun,
              { id: 'ar-2', status: 'dispatch_failed', error: 'timeout', startedAt: NOW - HOUR_MS, createdAt: NOW - HOUR_MS } as unknown as AutomationRun
            ]
          ]
        ]
  )
  const rules: ZtcEventRule[] = opts.clean
    ? []
    : [{ id: 'rule-1', name: 'Alert Rule', routes: [{ botTarget: 'alice', promptTemplate: 'x' }], circuitBroken: true, trippedAt: NOW - HOUR_MS, updatedAt: NOW - HOUR_MS } as unknown as ZtcEventRule]
  const latestRuleRuns: ZtcEventRuleLastRuns = opts.clean
    ? {}
    : { 'rule-1': { ok: false, at: NOW - HOUR_MS, error: 'busy' } }
  const pipelines: PelagoPipelineDefinition[] = opts.clean
    ? []
    : [{ pipelineId: 'pipe-1', name: 'Weekly Digest', ownerBotId: 'alice' } as unknown as PelagoPipelineDefinition]
  const pipelineRuns: PelagoPipelineRun[] = opts.clean
    ? []
    : [
        { runId: 'run-gate-1', pipelineId: 'pipe-1', pipelineName: 'Weekly Digest', status: 'input-required', pausedReason: 'human_approval', initiatedByBotId: 'alice', cursor: { pendingApprovalProposalId: 'P-3' }, updatedAt: NOW - 30 * 60_000 } as unknown as PelagoPipelineRun,
        { runId: 'run-fail-1', pipelineId: 'pipe-1', pipelineName: 'Weekly Digest', status: 'failed', errorMessage: 'bad output', initiatedByBotId: 'alice', cursor: {}, updatedAt: NOW - 3 * HOUR_MS, settledAt: NOW - 3 * HOUR_MS } as unknown as PelagoPipelineRun
      ]
  const events: ZtcEventEnvelope[] = []
  const companyTools: PelagoCompanyToolRow[] = opts.clean
    ? []
    : [{ id: 'tool-1', name: 'CRM API', kind: 'web_service', state: 'fails', problem: 'secret_refused', detail: 'HTTP 401', forWhom: { who: 'everyone' } } as PelagoCompanyToolRow]
  const models: PelagoModelCatalogEntry[] = opts.clean
    ? [makeModel('eco-1', 'economy'), makeModel('bal-1', 'balanced'), makeModel('pro-1', 'frontier')]
    : [
        makeModel('eco-1', 'economy'),
        makeModel('bal-1', 'balanced', { displayName: 'Bal-Bad', health: 'rate_limited' })
      ]
  const restartFindings: PelagoRestartCheckFinding[] = opts.clean
    ? []
    : [
        { id: 'f-1', fingerprint: 'fp-1', category: 'database', kind: 'db_integrity_failed', subjectName: 'pelago-org.sqlite', dbArea: 'company-org', actionTarget: { kind: 'storage_settings' }, detectedAt: NOW },
        { id: 'f-2', fingerprint: 'fp-2', category: 'stuck_work', kind: 'stuck_delegation_paused_employee', subjectName: 'Invoice Check', relatedName: 'Bob', actionTarget: { kind: 'delegation', delegationId: 'D-9' }, detectedAt: NOW },
        { id: 'f-3', fingerprint: 'fp-3', category: 'broken_reference', kind: 'workflow_step_missing_employee', subjectName: 'Weekly Digest', stepName: 'Review', actionTarget: { kind: 'workflow', pipelineId: 'pipe-1' }, detectedAt: NOW },
        { id: 'f-4', fingerprint: 'fp-4', category: 'broken_reference', kind: 'reporting_missing_manager', subjectName: 'Alice', actionTarget: { kind: 'org_employee', botId: 'alice' }, detectedAt: NOW }
      ]
  const restartReport: PelagoRestartCheckReport = opts.clean
    ? emptyPelagoRestartCheckReport('clean', NOW)
    : {
        checkedAt: NOW,
        status: 'issues',
        findings: restartFindings,
        allFindings: restartFindings,
        uncheckedParts: [{ source: 'delegations', reason: 'read_failed' }],
        skippedDatabases: [],
        counts: { total: 4, brokenReferences: 2, stuckWork: 1, database: 1, dismissed: 0 }
      }

  const runtime = {
    store: { getSettings: () => ({ uiLanguage }) },
    bots: { enabled: () => true, list: () => (opts.clean ? [chief, alice] : [chief, alice, bob]), assertEnabled: () => undefined },
    pelagoOrg: {
      listDepartments: async () => departments,
      listOwnerProposals: async () => proposals,
      listDelegations: async () => delegations
    },
    pelagoPipelines: {
      listDefinitions: async () => pipelines,
      listRuns: async () => pipelineRuns,
      listDrafts: async () => drafts
    },
    ztcEvents: {
      engine: {
        listRules: async () => rules,
        listEvents: async () => events,
        latestRuleRuns: async () => latestRuleRuns
      }
    },
    listAutomationsForScope: () => ({ automations }),
    listAutomationRunsByAutomation: () => automationRunsById,
    getAgentStatusSnapshotFn: () =>
      opts.clean ? [] : ([{ paneKey: 'session:sess-alice', state: 'working' }] as unknown as AgentStatusIpcPayload[]),
    imBridge: null
  } as unknown as OrcaRuntimeService

  const deps: CollectCompanyOverviewDeps = {
    listCompanyTools: async () => companyTools,
    buildModelCatalog: opts.unreadModels
      ? async () => { throw new Error('model catalog unavailable') }
      : async () => ({ entries: models }),
    listPendingExternalAsks: () => externalAsks,
    readCompanyPolicy: async () =>
      opts.clean ? null : ({ budget: { dailyHardUsd: 10, weeklyHardUsd: 50 } } as PelagoModelPolicy),
    readLedger: () =>
      ({
        summarizeUsage: async ({ windowDays }: { windowDays: number }) => ({
          measuredCostUsd: opts.clean ? 0 : windowDays === 1 ? 1.25 : 4.75,
          estimatedCostUsd: 0,
          byBot: [{ botId: 'alice', measuredCostUsd: opts.clean ? 0 : windowDays === 1 ? 1.25 : 4.75, estimatedCostUsd: 0 }]
        }),
        readCompanySpendTotals: async () => ({
          dailyUsd: opts.clean ? 0 : 1.25,
          weeklyUsd: opts.clean ? 0 : 12.5,
          dailyQuotaUnits: 0
        }),
        readAllSpendTotalsSnapshot: async () => ({
          company: { dailyUsd: 0, weeklyUsd: 0, dailyQuotaUnits: 0 },
          byBot: {},
          rows: []
        })
      }) as never,
    readVaultSecrets: async () => [],
    readGovernancePolicy: async () => 'balanced',
    readRestartCheckReport: async () => restartReport
  }
  return { runtime, deps }
}

describe('host trilingual tables (Company Overview + Restart Self-Check + Computer Try)', () => {
  it('verifies every key in COMPANY_OVERVIEW_COPY and RESTART_CHECK_HOST_COPY across en, zh, and zh-Hant', () => {
    const tables: readonly [string, Readonly<Record<PelagoDigestLocale, unknown>>][] = [
      ['COMPANY_OVERVIEW_COPY', COMPANY_OVERVIEW_COPY],
      ['RESTART_CHECK_HOST_COPY', RESTART_CHECK_HOST_COPY]
    ]
    for (const [name, table] of tables) {
      const enMap = flattenStrings(table.en)
      const zhMap = flattenStrings(table.zh)
      const hantMap = flattenStrings(table['zh-Hant'])
      expect(enMap.size, `${name} should have entries`).toBeGreaterThan(20)
      expect([...zhMap.keys()].toSorted(), `${name} zh keys`).toEqual([...enMap.keys()].toSorted())
      expect([...hantMap.keys()].toSorted(), `${name} zh-Hant keys`).toEqual([...enMap.keys()].toSorted())

      for (const [key, enVal] of enMap) {
        const zhVal = zhMap.get(key)!
        const hantVal = hantMap.get(key)!
        expect(enVal.trim().length, `${name}.${key} en non-empty`).toBeGreaterThan(0)
        expect(zhVal.trim().length, `${name}.${key} zh non-empty`).toBeGreaterThan(0)
        expect(hantVal.trim().length, `${name}.${key} zh-Hant non-empty`).toBeGreaterThan(0)

        const enPh = placeholdersOf(enVal)
        expect(placeholdersOf(zhVal), `${name}.${key} zh placeholders`).toEqual(enPh)
        expect(placeholdersOf(hantVal), `${name}.${key} zh-Hant placeholders`).toEqual(enPh)

        expect(HAN_RE.test(enVal), `${name}.${key} en must have no CJK: ${enVal}`).toBe(false)
        expect(
          OBVIOUS_SIMPLIFIED_RE.test(hantVal),
          `${name}.${key} zh-Hant must have no obvious Simplified chars: ${hantVal}`
        ).toBe(false)
        expect(hantVal, `${name}.${key} zh-Hant must use 金鑰 instead of 密钥/密鑰`).not.toMatch(/\u5bc6[\u94a5\u9470]/)

        for (const [loc, val] of [['en', enVal], ['zh', zhVal], ['zh-Hant', hantVal]] as const) {
          expect(
            FORBIDDEN_LEGACY_RE.test(val),
            `${name}.${key} (${loc}) contains forbidden term: ${val}`
          ).toBe(false)
        }
      }
    }
  })

  it('keeps RESTART_CHECK_HOST_COPY dbAreas and PELAGO_COMPUTER_PROBLEMS.no_command aligned with pelago-{en,zh,zh-Hant}.json', () => {
    expect(RESTART_CHECK_HOST_COPY.en.dbAreas).toEqual(pelagoEn.pelago.restartCheck.dbArea)
    expect(RESTART_CHECK_HOST_COPY.zh.dbAreas).toEqual(pelagoZh.pelago.restartCheck.dbArea)
    expect(RESTART_CHECK_HOST_COPY['zh-Hant'].dbAreas).toEqual(pelagoZhHant.pelago.restartCheck.dbArea)

    expect(pelagoEn.pelago.companyTool.problem.no_command).toBe(PELAGO_COMPUTER_PROBLEMS.no_command)
    expect(pelagoZh.pelago.companyTool.problem.no_command.trim().length).toBeGreaterThan(0)
    expect(pelagoZhHant.pelago.companyTool.problem.no_command.trim().length).toBeGreaterThan(0)
    expect(OBVIOUS_SIMPLIFIED_RE.test(pelagoZhHant.pelago.companyTool.problem.no_command)).toBe(false)
  })
})

describe('host UI language resolution (en / zh / zh-Hant / other / system)', () => {
  it('maps non-bundled UI languages to en and respects system locale when uiLanguage is system', () => {
    for (const other of ['ja', 'ko', 'fr', 'de', 'es', 'pt', 'ru', 'tr', 'plugin:community.pack/ja']) {
      expect(resolveHostDigestLocale({ store: { getSettings: () => ({ uiLanguage: other }) } })).toBe('en')
    }
    expect(normalizeHostDigestLocale('zh-Hans-TW')).toBe('zh')
    expect(normalizeHostDigestLocale('zh-Hant')).toBe('zh-Hant')
    expect(normalizeHostDigestLocale('zh-HK')).toBe('zh-Hant')
    expect(normalizeHostDigestLocale('zh-CN')).toBe('zh')

    const systemCases: readonly [string, PelagoDigestLocale][] = [
      ['en-US', 'en'],
      ['zh-CN', 'zh'],
      ['zh-TW', 'zh-Hant'],
      ['zh-HK', 'zh-Hant'],
      ['zh-Hans-TW', 'zh'],
      ['ja-JP', 'en']
    ]
    for (const [sysLocale, expected] of systemCases) {
      vi.spyOn(Intl, 'DateTimeFormat').mockReturnValue({
        resolvedOptions: () => ({ locale: sysLocale })
      } as unknown as Intl.DateTimeFormat)
      expect(
        resolveHostDigestLocale({ store: { getSettings: () => ({ uiLanguage: 'system' }) } }),
        `system locale ${sysLocale}`
      ).toBe(expected)
    }
  })
})

describe('collectCompanyOverview trilingual output & numeric parity', () => {
  it('emits identical numbers across en, zh, and zh-Hant for the same rich dataset, with clean script hygiene', async () => {
    const outputs = await Promise.all(
      (['en', 'zh', 'zh-Hant'] as const).map(async (lang) => {
        const { runtime, deps } = createRichHarness(lang)
        return [lang, await collectCompanyOverview(runtime, { callerBotId: 'chief', actsForOwner: true, now: NOW }, deps)] as const
      })
    )
    const byLang = Object.fromEntries(outputs) as Record<PelagoDigestLocale, Awaited<ReturnType<typeof collectCompanyOverview>>>

    const numsEn = extractNumbers(byLang.en.text)
    const numsZh = extractNumbers(byLang.zh.text)
    const numsHant = extractNumbers(byLang['zh-Hant'].text)
    expect(numsEn.length).toBeGreaterThan(25)
    expect(numsEn).toEqual(numsZh)
    expect(numsHant).toEqual(numsZh)

    expect(HAN_RE.test(byLang.en.text), `English overview leaked CJK:\n${byLang.en.text}`).toBe(false)
    expect(
      OBVIOUS_SIMPLIFIED_RE.test(byLang['zh-Hant'].text),
      `Traditional Chinese overview leaked Simplified chars:\n${byLang['zh-Hant'].text}`
    ).toBe(false)

    // Verify natural English singular/plural forms on the rich fixture.
    expect(byLang.en.text).toContain('2 approvals, 2 confirmations, 1 workflow gate')
    expect(byLang.en.text).toContain('1 older failure')
    expect(byLang.en.text).toContain('1 automation, 1 event rule, 1 workflow')
    expect(byLang.en.text).toContain('4 items')
    expect(byLang.en.text).toContain('1 more item, see Briefing > Needs your action')

    // Verify tight truncation preserves unread/count formatting in all three locales.
    for (const lang of ['en', 'zh', 'zh-Hant'] as const) {
      const tight = formatCompanyOverview(byLang[lang].snapshot, 300)
      expect(tight.length).toBeLessThanOrEqual(300)
      if (lang === 'en') {
        expect(HAN_RE.test(tight)).toBe(false)
      }
      if (lang === 'zh-Hant') {
        expect(OBVIOUS_SIMPLIFIED_RE.test(tight)).toBe(false)
      }
    }
  })

  it('preserves the unread ("没读到") vs truly empty ("正常/没有") distinction in all three languages', async () => {
    for (const [lang, expectedClear, expectedNoBudget, expectedUnread] of [
      ['en', 'all clear', 'no budget set', 'could not read'],
      ['zh', '正常', '没有设预算', '没读到'],
      ['zh-Hant', '正常', '沒有設預算', '沒讀到']
    ] as const) {
      const cleanH = createRichHarness(lang, { clean: true })
      const cleanRes = await collectCompanyOverview(
        cleanH.runtime,
        { callerBotId: 'chief', actsForOwner: true, now: NOW },
        cleanH.deps
      )
      expect(cleanRes.text).toContain(expectedClear)
      expect(cleanRes.text).toContain(expectedNoBudget)
      expect(cleanRes.text).not.toContain(expectedUnread)

      const unreadH = createRichHarness(lang, { clean: true, unreadModels: true })
      const unreadRes = await collectCompanyOverview(
        unreadH.runtime,
        { callerBotId: 'chief', actsForOwner: true, now: NOW },
        unreadH.deps
      )
      const modelLine = unreadRes.text.split('\n').find((line) => line.startsWith('5. ')) ?? ''
      expect(modelLine).toContain(expectedUnread)
      expect(modelLine).not.toContain(expectedClear)
    }
  })

  it('localizes thrown permission errors to en, zh, and zh-Hant', async () => {
    for (const [lang, ownerRe, pausedRe, mgrRe] of [
      ['en', /owner/i, /unpaused/i, /Chief of Staff or a manager/i],
      ['zh', /老板发起的轮次/, /未暂停的在岗员工/, /幕僚长或有下属的主管/],
      ['zh-Hant', /老闆發起的輪次/, /未暫停的在崗員工/, /幕僚長或有下屬的主管/]
    ] as const) {
      const { runtime, deps } = createRichHarness(lang)
      await expect(
        collectCompanyOverview(runtime, { callerBotId: 'chief', actsForOwner: false, now: NOW }, deps)
      ).rejects.toThrow(ownerRe)
      await expect(
        collectCompanyOverview(runtime, { callerBotId: 'bob', actsForOwner: true, now: NOW }, deps)
      ).rejects.toThrow(pausedRe)
      await expect(
        collectCompanyOverview(runtime, { callerBotId: 'alice', actsForOwner: true, now: NOW }, deps)
      ).rejects.toThrow(mgrRe)
    }
  })

  it('formats every restart-check finding kind and unchecked source cleanly in en, zh, and zh-Hant', () => {
    const clean = (raw: string | null | undefined) => (raw ?? '').trim()
    const kinds = Object.keys(RESTART_CHECK_HOST_COPY.en.problems) as PelagoRestartCheckKind[]
    const targets: readonly PelagoRestartCheckActionTarget[] = [
      { kind: 'event_rule', ruleId: 'r-1' },
      { kind: 'automation', automationId: 'a-1' },
      { kind: 'workflow', pipelineId: 'p-1' },
      { kind: 'workflow', pipelineId: 'p-1', runId: 'run-1' },
      { kind: 'delegation', delegationId: 'd-1' },
      { kind: 'approval', proposalId: 'pr-1' },
      { kind: 'org_department', deptId: 'dept-1' },
      { kind: 'org_employee', botId: 'bot-1' },
      { kind: 'storage_settings' }
    ]
    const dbAreas = Object.keys(RESTART_CHECK_HOST_COPY.en.dbAreas) as PelagoStorageDatabaseCategory[]

    for (const locale of ['en', 'zh', 'zh-Hant'] as const) {
      for (const [idx, kind] of kinds.entries()) {
        const finding: PelagoRestartCheckFinding = {
          id: `f-${idx}`,
          fingerprint: `fp-${idx}`,
          category: kind.startsWith('db_') ? 'database' : kind.startsWith('stuck_') || kind.startsWith('stale_') ? 'stuck_work' : 'broken_reference',
          kind,
          subjectName: 'Demo Item 12',
          stepName: 'Step 3',
          relatedName: 'Bob',
          dbArea: dbAreas[idx % dbAreas.length],
          actionTarget: targets[idx % targets.length]!,
          detectedAt: NOW
        }
        const formatted = formatRestartCheckFindingHost(finding, clean, locale)
        const combined = `${formatted.subject} ${formatted.problem} ${formatted.whereToFix}`
        expect(combined, `${locale}/${kind} leftover placeholder`).not.toMatch(PLACEHOLDER_RE)
        expect(FORBIDDEN_LEGACY_RE.test(combined), `${locale}/${kind} forbidden term`).toBe(false)
        if (locale === 'en') {
          expect(HAN_RE.test(combined), `en/${kind} leaked CJK: ${combined}`).toBe(false)
        }
        if (locale === 'zh-Hant') {
          expect(OBVIOUS_SIMPLIFIED_RE.test(combined), `zh-Hant/${kind} leaked Simplified: ${combined}`).toBe(false)
        }
      }

      const unchecked = formatRestartCheckUncheckedLabelsHost(
        [
          { source: 'bots', reason: 'read_failed' },
          { source: 'departments', reason: 'read_failed' },
          { source: 'event_rules', reason: 'read_failed' },
          { source: 'automations', reason: 'read_failed' },
          { source: 'workflows', reason: 'read_failed' },
          { source: 'delegations', reason: 'read_failed' },
          { source: 'workflow_runs', reason: 'read_failed' },
          { source: 'approvals', reason: 'read_failed' },
          { source: 'databases', reason: 'read_failed' }
        ],
        dbAreas.map((dbArea) => ({ name: `${dbArea}.sqlite`, dbArea, reason: 'unreadable' as const, elapsedMs: 12 })),
        locale
      )
      expect(unchecked.length).toBeGreaterThanOrEqual(8 + dbAreas.length)
      const joined = unchecked.join(' ')
      if (locale === 'en') {
        expect(HAN_RE.test(joined), `en unchecked leaked CJK: ${joined}`).toBe(false)
      }
      if (locale === 'zh-Hant') {
        expect(OBVIOUS_SIMPLIFIED_RE.test(joined), `zh-Hant unchecked leaked Simplified: ${joined}`).toBe(false)
      }
    }
  })
})
