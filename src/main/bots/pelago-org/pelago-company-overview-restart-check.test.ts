// Tests for post-restart self-check integration in Company/Team Overview:
// all 4 statuses, runIfMissing: false, manager subordinate scoping, dismissals, and secret masking.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import type { PelagoGovernanceProposalRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoModelCatalogEntry } from '../../../shared/ztc-bots/pelago-model-registry-schema'
import type { PelagoPipelineDefinition, PelagoPipelineRun } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  emptyPelagoRestartCheckReport,
  type PelagoRestartCheckFinding,
  type PelagoRestartCheckReport
} from '../../../shared/ztc-bots/pelago-restart-check-contract'
import type { ZtcEventRule } from '../../../shared/ztc-events/ztc-event-types'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import {
  disposePelagoRestartCheck,
  initPelagoRestartCheck
} from '../pelago-restart-check/pelago-restart-check-host-api'
import { PelagoRestartCheckService } from '../pelago-restart-check/pelago-restart-check-service'
import { collectCompanyOverview, type CollectCompanyOverviewDeps } from './pelago-company-overview'

const NOW = new Date(2026, 5, 15, 10, 0, 0, 0).getTime()
const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  vi.restoreAllMocks()
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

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

function sectionBlock(text: string, prefix: string): string {
  const lines = text.split('\n')
  const start = lines.findIndex((line) => line.startsWith(prefix))
  if (start === -1) { return '' }
  let end = lines.length
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^\d+\.\s/.test(lines[i]!)) {
      end = i
      break
    }
  }
  return lines.slice(start, end).join('\n')
}

function createHarness(opts: {
  bots?: Bot[]
  departments?: PelagoDepartmentRecord[]
  delegations?: PelagoDelegationRecord[]
  proposals?: PelagoGovernanceProposalRecord[]
  pipelines?: PelagoPipelineDefinition[]
  pipelineRuns?: PelagoPipelineRun[]
  rules?: ZtcEventRule[]
  restartCheckReport?: PelagoRestartCheckReport
  vaultSecrets?: string[]
} = {}) {
  const chief = makeBot('chief', '幕僚长', 'chief')
  const sub = makeBot('sub-1', '小王', 'member', { managerBotId: 'chief' })
  const bots = opts.bots ?? [chief, sub]
  const ledger = {
    summarizeUsage: vi.fn(async () => ({ measuredCostUsd: 0, estimatedCostUsd: 0, byBot: [] })),
    readCompanySpendTotals: vi.fn(async () => ({ dailyUsd: 0, weeklyUsd: 0, dailyQuotaUnits: 0 })),
    readAllSpendTotalsSnapshot: vi.fn(async () => ({
      company: { dailyUsd: 0, weeklyUsd: 0, dailyQuotaUnits: 0 },
      byBot: {},
      rows: []
    }))
  }
  const runtime = {
    store: { getSettings: () => ({ uiLanguage: 'zh' }) },
    bots: { enabled: () => true, list: () => bots, assertEnabled: () => undefined },
    pelagoOrg: {
      listDepartments: vi.fn(async () => opts.departments ?? []),
      listOwnerProposals: vi.fn(async () => opts.proposals ?? []),
      listDelegations: vi.fn(async () => opts.delegations ?? [])
    },
    pelagoPipelines: {
      listDefinitions: vi.fn(async () => opts.pipelines ?? []),
      listRuns: vi.fn(async () => opts.pipelineRuns ?? []),
      listDrafts: vi.fn(async () => [])
    },
    ztcEvents: {
      engine: {
        listRules: vi.fn(async () => opts.rules ?? []),
        listEvents: vi.fn(async () => []),
        latestRuleRuns: vi.fn(async () => ({}))
      }
    },
    listAutomationsForScope: vi.fn(() => ({ automations: [] })),
    listAutomationRunsByAutomation: vi.fn(() => new Map()),
    getAgentStatusSnapshotFn: vi.fn(() => []),
    imBridge: null
  }
  const deps: CollectCompanyOverviewDeps = {
    listCompanyTools: vi.fn(async () => []),
    buildModelCatalog: vi.fn(async () => ({
      entries: [makeModel('eco', 'economy'), makeModel('bal', 'balanced'), makeModel('pro', 'frontier')]
    })),
    listPendingExternalAsks: vi.fn(() => []),
    readCompanyPolicy: vi.fn(async () => null),
    readLedger: vi.fn(() => ledger as never),
    readVaultSecrets: vi.fn(async () => opts.vaultSecrets ?? []),
    readGovernancePolicy: vi.fn(async () => 'balanced' as const),
    readRestartCheckReport: vi.fn(async () => opts.restartCheckReport ?? emptyPelagoRestartCheckReport('clean', NOW))
  }
  return { runtime, deps }
}

describe('company overview restart self-check integration', () => {
  it('handles all four restart self-check statuses (clean, pending, incomplete, issues) and uses runIfMissing: false', async () => {
    // 1. clean -> section omitted
    const hClean = createHarness({ restartCheckReport: emptyPelagoRestartCheckReport('clean', NOW) })
    const rClean = await collectCompanyOverview(
      hClean.runtime as unknown as OrcaRuntimeService,
      { callerBotId: 'chief', actsForOwner: true, now: NOW },
      hClean.deps
    )
    expect(rClean.text).not.toContain('重启后发现的问题')

    // 2. pending via real getPelagoRestartCheckReport (must NOT trigger a fresh check!)
    const hPending = createHarness()
    delete hPending.deps.readRestartCheckReport
    const healthCheckSpy = vi.fn()
    const pendingRuntime = {
      ...hPending.runtime,
      listAutomations: () => [],
      pelagoStorage: { healthCheck: healthCheckSpy },
      notifyBotsChanged: vi.fn()
    } as unknown as OrcaRuntimeService
    initPelagoRestartCheck(pendingRuntime)
    try {
      const rPending = await collectCompanyOverview(
        pendingRuntime,
        { callerBotId: 'chief', actsForOwner: true, now: NOW },
        hPending.deps
      )
      expect(rPending.text).toContain('8. 重启后发现的问题：重启自检还没跑完')
      expect(healthCheckSpy).not.toHaveBeenCalled()
      expect(hPending.runtime.pelagoOrg.listDepartments).toHaveBeenCalledTimes(1)
    } finally {
      disposePelagoRestartCheck(pendingRuntime)
    }

    // 3. incomplete -> lists which parts could not be checked, never writes 正常 or raw filenames
    const incompleteReport: PelagoRestartCheckReport = {
      checkedAt: NOW,
      status: 'incomplete',
      findings: [],
      allFindings: [],
      uncheckedParts: [
        { source: 'delegations', reason: 'read_failed', detail: 'sessions' },
        { source: 'databases', reason: 'timeout', detail: 'bot-pipelines.sqlite' }
      ],
      skippedDatabases: [
        { name: 'bot-pipelines.sqlite', dbArea: 'pipelines', reason: 'timeout', elapsedMs: 5000 }
      ],
      counts: { total: 0, brokenReferences: 0, stuckWork: 0, database: 0, dismissed: 0 }
    }
    const hInc = createHarness({ restartCheckReport: incompleteReport })
    const rInc = await collectCompanyOverview(
      hInc.runtime as unknown as OrcaRuntimeService,
      { callerBotId: 'chief', actsForOwner: true, now: NOW },
      hInc.deps
    )
    const incSec = sectionBlock(rInc.text, '8. 重启后发现的问题：')
    expect(incSec).toContain('委派任务')
    expect(incSec).toContain('工作流程数据')
    expect(incSec).toContain('没查成')
    expect(incSec).not.toContain('正常')
    expect(incSec).not.toContain('bot-pipelines.sqlite')

    // 4. issues -> total count, caps at 3 items, says who/what/where, scrubs secrets
    const fakeSecret = ['sk', 'restart', 'mask', '987654321'].join('-')
    const findings: PelagoRestartCheckFinding[] = [
      {
        id: 'f-1', fingerprint: 'fp-1', category: 'database', kind: 'db_integrity_failed',
        subjectName: 'pelago-org.sqlite', dbArea: 'company-org',
        actionTarget: { kind: 'storage_settings' }, detectedAt: NOW
      },
      {
        id: 'f-2', fingerprint: 'fp-2', category: 'stuck_work', kind: 'stuck_delegation_paused_employee',
        subjectName: `核对账单 ${fakeSecret}`, relatedName: '小王',
        actionTarget: { kind: 'delegation', delegationId: 'D-1' }, detectedAt: NOW
      },
      {
        id: 'f-3', fingerprint: 'fp-3', category: 'broken_reference', kind: 'workflow_step_missing_employee',
        subjectName: '周报流程', stepName: `汇总 ${fakeSecret}`,
        actionTarget: { kind: 'workflow', pipelineId: 'pipe-1' }, detectedAt: NOW
      },
      {
        id: 'f-4', fingerprint: 'fp-4', category: 'broken_reference', kind: 'reporting_missing_manager',
        subjectName: '第四条被折叠员工',
        actionTarget: { kind: 'org_employee', botId: 'sub-1' }, detectedAt: NOW
      }
    ]
    const hIssues = createHarness({
      vaultSecrets: [fakeSecret],
      restartCheckReport: {
        checkedAt: NOW,
        status: 'issues',
        findings,
        allFindings: findings,
        uncheckedParts: [],
        skippedDatabases: [],
        counts: { total: 4, brokenReferences: 2, stuckWork: 1, database: 1, dismissed: 0 }
      }
    })
    const rIssues = await collectCompanyOverview(
      hIssues.runtime as unknown as OrcaRuntimeService,
      { callerBotId: 'chief', actsForOwner: true, now: NOW },
      hIssues.deps
    )
    const issueSec = sectionBlock(rIssues.text, '8. 重启后发现的问题：')
    expect(issueSec).toContain('共 4 项')
    expect(issueSec).toContain('公司与团队数据')
    expect(issueSec).toContain('去「设置 -> 高级」')
    expect(issueSec).toContain('委派任务「核对账单')
    expect(issueSec).toContain('去「组织架构 -> 待我处理」')
    expect(issueSec).toContain('工作流程「周报流程」')
    expect(issueSec).toContain('去「工作流程」')
    expect(issueSec).toContain('还有 1 项')
    expect(issueSec).not.toContain('第四条被折叠员工')
    expect(rIssues.text).not.toContain(fakeSecret)
    expect(JSON.stringify(rIssues.snapshot)).not.toContain(fakeSecret)
  })

  it('scopes restart self-check findings strictly to manager subordinates and hides host DB / sibling team issues', async () => {
    const chief = makeBot('chief', '幕僚长', 'chief')
    const leadA = makeBot('lead-a', '研发主管', 'lead', { managerBotId: 'chief', departmentId: 'dept-a' })
    const subA = makeBot('sub-a', '小研', 'member', { managerBotId: 'lead-a', departmentId: 'dept-a' })
    const leadB = makeBot('lead-b', '市场主管', 'lead', { managerBotId: 'chief', departmentId: 'dept-b' })
    const subB = makeBot('sub-b', '小市', 'member', { managerBotId: 'lead-b', departmentId: 'dept-b' })
    const departments = [
      { deptId: 'dept-a', name: '研发部', headBotId: 'lead-a' } as PelagoDepartmentRecord,
      { deptId: 'dept-b', name: '市场部', headBotId: 'lead-b' } as PelagoDepartmentRecord
    ]
    const delegations = [
      { delegationId: 'D-a', issuerBotId: 'lead-a', assigneeBotId: 'sub-a', title: '研发任务', status: 'in_progress', lastActivityAt: NOW, updatedAt: NOW, timeoutMs: 60_000 } as PelagoDelegationRecord,
      { delegationId: 'D-b', issuerBotId: 'lead-b', assigneeBotId: 'sub-b', title: '市场任务', status: 'in_progress', lastActivityAt: NOW, updatedAt: NOW, timeoutMs: 60_000 } as PelagoDelegationRecord
    ]
    const pipelines = [
      { pipelineId: 'pipe-a', name: '研发流程', ownerBotId: 'sub-a' } as PelagoPipelineDefinition,
      { pipelineId: 'pipe-b', name: '市场流程', ownerBotId: 'sub-b' } as PelagoPipelineDefinition
    ]
    const findings: PelagoRestartCheckFinding[] = [
      {
        id: 'db-1', fingerprint: 'fp-db', category: 'database', kind: 'db_integrity_failed',
        subjectName: 'pelago-org.sqlite', dbArea: 'company-org',
        actionTarget: { kind: 'storage_settings' }, detectedAt: NOW
      },
      {
        id: 'emp-a', fingerprint: 'fp-ea', category: 'broken_reference', kind: 'reporting_missing_department',
        subjectName: '小研', actionTarget: { kind: 'org_employee', botId: 'sub-a' }, detectedAt: NOW
      },
      {
        id: 'del-a', fingerprint: 'fp-da', category: 'stuck_work', kind: 'stuck_delegation_missing_session',
        subjectName: '研发任务', actionTarget: { kind: 'delegation', delegationId: 'D-a' }, detectedAt: NOW
      },
      {
        id: 'emp-b', fingerprint: 'fp-eb', category: 'broken_reference', kind: 'reporting_missing_department',
        subjectName: '小市', actionTarget: { kind: 'org_employee', botId: 'sub-b' }, detectedAt: NOW
      },
      {
        id: 'del-b', fingerprint: 'fp-db2', category: 'stuck_work', kind: 'stuck_delegation_missing_session',
        subjectName: '市场任务', actionTarget: { kind: 'delegation', delegationId: 'D-b' }, detectedAt: NOW
      },
      {
        id: 'wf-b', fingerprint: 'fp-wfb', category: 'broken_reference', kind: 'workflow_owner_missing_employee',
        subjectName: '市场流程', actionTarget: { kind: 'workflow', pipelineId: 'pipe-b' }, detectedAt: NOW
      }
    ]
    const report: PelagoRestartCheckReport = {
      checkedAt: NOW,
      status: 'issues',
      findings,
      allFindings: findings,
      uncheckedParts: [{ source: 'databases', reason: 'timeout' }],
      skippedDatabases: [],
      counts: { total: findings.length, brokenReferences: 3, stuckWork: 2, database: 1, dismissed: 0 }
    }
    const h = createHarness({
      bots: [chief, leadA, subA, leadB, subB],
      departments,
      delegations,
      pipelines,
      restartCheckReport: report
    })

    const chiefRes = await collectCompanyOverview(
      h.runtime as unknown as OrcaRuntimeService,
      { callerBotId: 'chief', actsForOwner: true, now: NOW },
      h.deps
    )
    expect(sectionBlock(chiefRes.text, '8. 重启后发现的问题：')).toContain('共 6 项')
    expect(sectionBlock(chiefRes.text, '8. 重启后发现的问题：')).toContain('公司与团队数据')

    const leadARes = await collectCompanyOverview(
      h.runtime as unknown as OrcaRuntimeService,
      { callerBotId: 'lead-a', actsForOwner: true, now: NOW },
      h.deps
    )
    const leadASec = sectionBlock(leadARes.text, '8. 重启后发现的问题：')
    expect(leadASec).toContain('共 2 项')
    expect(leadASec).toContain('员工「小研」')
    expect(leadASec).toContain('委派任务「研发任务」')
    expect(leadASec).not.toContain('小市')
    expect(leadASec).not.toContain('市场任务')
    expect(leadASec).not.toContain('市场流程')
    expect(leadASec).not.toContain('公司与团队数据')
    expect(leadASec).not.toContain('本地数据文件')

    // Manager with zero subordinate findings and only DB unchecked -> section omitted completely
    const onlyOtherAndDb: PelagoRestartCheckReport = {
      ...report,
      findings: findings.filter((f) => f.id === 'db-1' || f.id === 'emp-b'),
      allFindings: findings.filter((f) => f.id === 'db-1' || f.id === 'emp-b'),
      counts: { total: 2, brokenReferences: 1, stuckWork: 0, database: 1, dismissed: 0 }
    }
    const hNone = createHarness({
      bots: [chief, leadA, subA, leadB, subB],
      departments,
      restartCheckReport: onlyOtherAndDb
    })
    const leadANone = await collectCompanyOverview(
      hNone.runtime as unknown as OrcaRuntimeService,
      { callerBotId: 'lead-a', actsForOwner: true, now: NOW },
      hNone.deps
    )
    expect(leadANone.text).not.toContain('重启后发现的问题')
  })

  it('excludes items already acknowledged ("知道了") by the boss', async () => {
    const dir = makeTempDir('pelago-ov-dismiss-')
    const chief = makeBot('chief', '幕僚长', 'chief')
    const subA = makeBot('sub-a', '员工甲', 'member', { managerBotId: 'ghost-1' })
    const subB = makeBot('sub-b', '员工乙', 'member', { managerBotId: 'ghost-2' })
    const svc = new PelagoRestartCheckService({
      dismissedFilePath: () => join(dir, 'dismissed.json'),
      listBots: () => [chief, subA, subB],
      listDepartments: async () => [],
      listEventRules: async () => [],
      listAutomations: () => [],
      listPipelines: async () => [],
      listDelegations: async () => [],
      listPipelineRuns: async () => [],
      listPendingPipelineProposals: async () => [],
      getPipelineRun: async () => null,
      sessionExists: async () => true,
      isPipelineRunActive: () => false,
      discoverDatabases: async () => [],
      checkDatabase: async () => { throw new Error('unused') },
      notifyChanged: () => {},
      now: () => NOW
    })

    try {
      const initial = await svc.runCheck()
      expect(initial.findings).toHaveLength(2)

      const h = createBaseHarnessForDismiss(chief, subA, subB, svc)
      const before = await collectCompanyOverview(
        h.runtime as unknown as OrcaRuntimeService,
        { callerBotId: 'chief', actsForOwner: true, now: NOW },
        h.deps
      )
      expect(before.text).toContain('共 2 项')
      expect(before.text).toContain('员工「员工甲」')
      expect(before.text).toContain('员工「员工乙」')

      const findingA = initial.findings.find((f) => f.subjectName === '员工甲')!
      await svc.dismissFinding(findingA.id, findingA.fingerprint)
      const afterOne = await collectCompanyOverview(
        h.runtime as unknown as OrcaRuntimeService,
        { callerBotId: 'chief', actsForOwner: true, now: NOW },
        h.deps
      )
      expect(afterOne.text).toContain('共 1 项')
      expect(afterOne.text).not.toContain('员工「员工甲」')
      expect(afterOne.text).toContain('员工「员工乙」')

      const findingB = initial.findings.find((f) => f.subjectName === '员工乙')!
      await svc.dismissFinding(findingB.id, findingB.fingerprint)
      const afterAll = await collectCompanyOverview(
        h.runtime as unknown as OrcaRuntimeService,
        { callerBotId: 'chief', actsForOwner: true, now: NOW },
        h.deps
      )
      expect(afterAll.text).not.toContain('重启后发现的问题')
    } finally {
      svc.dispose()
    }
  })
})

function createBaseHarnessForDismiss(
  chief: Bot,
  subA: Bot,
  subB: Bot,
  svc: PelagoRestartCheckService
) {
  const h = createHarness({ bots: [chief, subA, subB] })
  h.deps.readRestartCheckReport = async () => svc.getReport({ runIfMissing: false })
  return h
}
