// Tests for unread-source honesty, missing-DB empty state, digest unreadSources,
// and char-limit preservation of "没读到" in Company/Team Overview.
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Automation } from '../../../shared/automations/automation-definition'
import type { Bot } from '../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import type { PelagoGovernanceProposalRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoModelCatalogEntry, PelagoModelPolicy } from '../../../shared/ztc-bots/pelago-model-registry-schema'
import { emptyPelagoRestartCheckReport } from '../../../shared/ztc-bots/pelago-restart-check-contract'
import * as profilePaths from '../../orca-profiles/profile-storage-paths'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import * as botHome from '../bot-home'
import { MODEL_POLICY_FILENAME } from '../pelago-model-routing/pelago-model-registry-store'
import { createRuntimePelagoPipelines } from '../pelago-pipelines/pelago-pipelines-host'
import { createRuntimeZtcEvents } from '../ztc-events/ztc-event-runtime-wiring'
import { ztcSharedBotsFolder } from '../ztc-shared/ztc-shared-bot-store'
import { collectCompanyOverview, type CollectCompanyOverviewDeps } from './pelago-company-overview'
import { COMPANY_OVERVIEW_MAX_CHARS, formatCompanyOverview } from './pelago-company-overview-format'
import { collectOperatingDigestSnapshot } from './pelago-operating-digest-context'
import { createRuntimePelagoOrg } from './pelago-org-host'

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

function createBaseHarness(opts: {
  bots?: Bot[]
  departments?: PelagoDepartmentRecord[]
  proposals?: PelagoGovernanceProposalRecord[]
} = {}) {
  const chief = makeBot('chief', '幕僚长', 'chief')
  const sub = makeBot('sub-1', '小王', 'member', { managerBotId: 'chief' })
  const bots = opts.bots ?? [chief, sub]
  const ledger = {
    summarizeUsage: vi.fn(async (_args?: { windowDays: number }) => ({
      measuredCostUsd: 0,
      estimatedCostUsd: 0,
      byBot: []
    })),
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
      listDelegations: vi.fn(async () => [])
    },
    pelagoPipelines: {
      listDefinitions: vi.fn(async () => []),
      listRuns: vi.fn(async () => []),
      listDrafts: vi.fn(async () => [])
    },
    ztcEvents: {
      engine: {
        listRules: vi.fn(async () => []),
        listEvents: vi.fn(async () => []),
        latestRuleRuns: vi.fn(async () => ({}))
      }
    },
    listAutomationsForScope: vi.fn(() => ({ automations: [] as Automation[] })),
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
    readVaultSecrets: vi.fn(async () => []),
    readGovernancePolicy: vi.fn(async () => 'balanced' as const),
    readRestartCheckReport: vi.fn(async () => emptyPelagoRestartCheckReport('clean', NOW))
  }
  return { runtime, deps, ledger }
}

describe('company overview unread sources honesty', () => {
  type FailureCase = {
    name: string
    sectionPrefixes: string[]
    setup: (h: ReturnType<typeof createBaseHarness>, rawErr: string) => void
  }

  const perSourceCases: FailureCase[] = [
    {
      name: 'pendingProposals (listOwnerProposals)',
      sectionPrefixes: ['1. 待老板处理：'],
      setup: (h, err) => { h.runtime.pelagoOrg.listOwnerProposals.mockRejectedValue(new Error(err)) }
    },
    {
      name: 'externalCliAsks (listPendingExternalAsks)',
      sectionPrefixes: ['1. 待老板处理：'],
      setup: (h, err) => { h.deps.listPendingExternalAsks = () => { throw new Error(err) } }
    },
    {
      name: 'workflowDrafts (pelagoPipelines.listDrafts)',
      sectionPrefixes: ['1. 待老板处理：'],
      setup: (h, err) => { h.runtime.pelagoPipelines.listDrafts.mockRejectedValue(new Error(err)) }
    },
    {
      name: 'pipelineRuns (pelagoPipelines.listRuns)',
      sectionPrefixes: ['1. 待老板处理：', '3. 自动化/事件规则/工作流程（近24小时）：'],
      setup: (h, err) => { h.runtime.pelagoPipelines.listRuns.mockRejectedValue(new Error(err)) }
    },
    {
      name: 'delegations (pelagoOrg.listDelegations)',
      sectionPrefixes: ['2. 委派：', '7. 员工：'],
      setup: (h, err) => { h.runtime.pelagoOrg.listDelegations.mockRejectedValue(new Error(err)) }
    },
    {
      name: 'automations (listAutomationsForScope)',
      sectionPrefixes: ['3. 自动化/事件规则/工作流程（近24小时）：'],
      setup: (h, err) => { h.runtime.listAutomationsForScope.mockImplementation(() => { throw new Error(err) }) }
    },
    {
      name: 'automationRuns (listAutomationRunsByAutomation)',
      sectionPrefixes: ['3. 自动化/事件规则/工作流程（近24小时）：'],
      setup: (h, err) => {
        h.runtime.listAutomationsForScope.mockReturnValue({
          automations: [{ id: 'a1', name: '早报', bot: { botId: 'sub-1' } } as unknown as Automation]
        })
        h.runtime.listAutomationRunsByAutomation.mockImplementation(() => { throw new Error(err) })
      }
    },
    {
      name: 'events (ztcEvents.engine.listEvents)',
      sectionPrefixes: ['3. 自动化/事件规则/工作流程（近24小时）：'],
      setup: (h, err) => { h.runtime.ztcEvents.engine.listEvents.mockRejectedValue(new Error(err)) }
    },
    {
      name: 'rules (ztcEvents.engine.listRules)',
      sectionPrefixes: ['3. 自动化/事件规则/工作流程（近24小时）：'],
      setup: (h, err) => { h.runtime.ztcEvents.engine.listRules.mockRejectedValue(new Error(err)) }
    },
    {
      name: 'latestRuleRuns (ztcEvents.engine.latestRuleRuns)',
      sectionPrefixes: ['3. 自动化/事件规则/工作流程（近24小时）：'],
      setup: (h, err) => { h.runtime.ztcEvents.engine.latestRuleRuns.mockRejectedValue(new Error(err)) }
    },
    {
      name: 'pipelines (pelagoPipelines.listDefinitions)',
      sectionPrefixes: ['3. 自动化/事件规则/工作流程（近24小时）：'],
      setup: (h, err) => { h.runtime.pelagoPipelines.listDefinitions.mockRejectedValue(new Error(err)) }
    },
    {
      name: 'companyTools (listCompanyTools)',
      sectionPrefixes: ['4. 公司工具：'],
      setup: (h, err) => { h.deps.listCompanyTools = async () => { throw new Error(err) } }
    },
    {
      name: 'modelCatalog (buildModelCatalog)',
      sectionPrefixes: ['5. 模型：'],
      setup: (h, err) => { h.deps.buildModelCatalog = async () => { throw new Error(err) } }
    },
    {
      name: 'spend today (ledger.summarizeUsage windowDays=1)',
      sectionPrefixes: ['6. 花费：'],
      setup: (h, err) => {
        h.ledger.summarizeUsage.mockImplementation(async (args?: { windowDays: number }) => {
          if (args?.windowDays === 1) { throw new Error(err) }
          return { measuredCostUsd: 0, estimatedCostUsd: 0, byBot: [] }
        })
      }
    },
    {
      name: 'spend yesterday (ledger.summarizeUsage windowDays=2)',
      sectionPrefixes: ['6. 花费：'],
      setup: (h, err) => {
        h.ledger.summarizeUsage.mockImplementation(async (args?: { windowDays: number }) => {
          if (args?.windowDays === 2) { throw new Error(err) }
          return { measuredCostUsd: 1, estimatedCostUsd: 0, byBot: [] }
        })
      }
    },
    {
      name: 'companyPolicy (readCompanyPolicy)',
      sectionPrefixes: ['6. 花费：'],
      setup: (h, err) => { h.deps.readCompanyPolicy = async () => { throw new Error(err) } }
    },
    {
      name: 'company budget totals (ledger.readCompanySpendTotals)',
      sectionPrefixes: ['6. 花费：'],
      setup: (h, err) => {
        h.deps.readCompanyPolicy = async () => ({ budget: { dailyHardUsd: 10 } } as PelagoModelPolicy)
        h.ledger.readCompanySpendTotals.mockRejectedValue(new Error(err))
      }
    },
    {
      name: 'departments (pelagoOrg.listDepartments)',
      sectionPrefixes: ['7. 员工：'],
      setup: (h, err) => { h.runtime.pelagoOrg.listDepartments.mockRejectedValue(new Error(err)) }
    },
    {
      name: 'agentStatus (getAgentStatusSnapshotFn)',
      sectionPrefixes: ['7. 员工：'],
      setup: (h, err) => { h.runtime.getAgentStatusSnapshotFn.mockImplementation(() => { throw new Error(err) }) }
    },
    {
      name: 'restartCheck (readRestartCheckReport)',
      sectionPrefixes: ['8. 重启后发现的问题：'],
      setup: (h, err) => { h.deps.readRestartCheckReport = async () => { throw new Error(err) } }
    }
  ]

  it.each(perSourceCases)(
    'reports 没读到 without 正常 or raw error text when $name fails',
    async ({ name, sectionPrefixes, setup }) => {
      const rawError = `RAW_INTERNAL_ERR_${name.replace(/[^a-z0-9]/gi, '_')}_DO_NOT_LEAK`
      const h = createBaseHarness()
      setup(h, rawError)

      const res = await collectCompanyOverview(
        h.runtime as unknown as OrcaRuntimeService,
        { callerBotId: 'chief', actsForOwner: true, now: NOW },
        h.deps
      )

      expect(res.text).not.toContain(rawError)
      for (const prefix of sectionPrefixes) {
        const sec = sectionBlock(res.text, prefix)
        expect(sec, `expected section starting with ${prefix}`).not.toBe('')
        expect(sec).toContain('没读到')
        expect(sec).not.toContain('正常')
      }
    }
  )

  it('reports team-scope budget totals and department failures without 正常 or raw error text', async () => {
    const chief = makeBot('chief', '幕僚长', 'chief')
    const lead = makeBot('lead-a', '研发主管', 'lead', { managerBotId: 'chief', departmentId: 'dept-a' })
    const subA = makeBot('sub-a', '小研', 'member', { managerBotId: 'lead-a', departmentId: 'dept-a' })
    const deptA = { deptId: 'dept-a', name: '研发部', headBotId: 'lead-a', modelPolicy: { budget: { dailyHardUsd: 8 } } } as PelagoDepartmentRecord

    const h1 = createBaseHarness({ bots: [chief, lead, subA], departments: [deptA] })
    h1.ledger.readAllSpendTotalsSnapshot.mockRejectedValue(new Error('SQLITE_BUSY_SNAPSHOT_ERR'))
    const r1 = await collectCompanyOverview(
      h1.runtime as unknown as OrcaRuntimeService,
      { callerBotId: 'lead-a', actsForOwner: true, now: NOW },
      h1.deps
    )
    expect(sectionBlock(r1.text, '6. 花费：')).toContain('没读到')
    expect(r1.text).not.toContain('SQLITE_BUSY_SNAPSHOT_ERR')

    const h2 = createBaseHarness({ bots: [chief, lead, subA], departments: [deptA] })
    h2.runtime.pelagoOrg.listDepartments.mockRejectedValue(new Error('ORG_DEPT_EACCES_ERR'))
    const r2 = await collectCompanyOverview(
      h2.runtime as unknown as OrcaRuntimeService,
      { callerBotId: 'lead-a', actsForOwner: true, now: NOW },
      h2.deps
    )
    for (const prefix of ['4. 公司工具：', '6. 花费：', '7. 员工：']) {
      const sec = sectionBlock(r2.text, prefix)
      expect(sec).toContain('没读到')
      expect(sec).not.toContain('正常')
    }
    expect(r2.text).not.toContain('ORG_DEPT_EACCES_ERR')
  })

  it('writes "没读到，稍后再问一次" when all sources of a section fail and exposes unreadSources in digest snapshot', async () => {
    const h = createBaseHarness()
    h.runtime.pelagoOrg.listOwnerProposals.mockRejectedValue(new Error('err-prop'))
    h.deps.listPendingExternalAsks = () => { throw new Error('err-ask') }
    h.runtime.pelagoPipelines.listDrafts.mockRejectedValue(new Error('err-draft'))
    h.runtime.pelagoPipelines.listRuns.mockRejectedValue(new Error('err-run'))
    h.runtime.pelagoOrg.listDelegations.mockRejectedValue(new Error('err-del'))
    h.runtime.listAutomationsForScope.mockImplementation(() => { throw new Error('err-auto') })
    h.runtime.ztcEvents.engine.listEvents.mockRejectedValue(new Error('err-ev'))
    h.runtime.ztcEvents.engine.listRules.mockRejectedValue(new Error('err-rule'))
    h.runtime.ztcEvents.engine.latestRuleRuns.mockRejectedValue(new Error('err-lr'))
    h.deps.listCompanyTools = async () => { throw new Error('err-tool') }
    h.deps.buildModelCatalog = async () => { throw new Error('err-model') }
    h.ledger.summarizeUsage.mockRejectedValue(new Error('err-usage'))
    h.deps.readCompanyPolicy = async () => { throw new Error('err-pol') }

    const res = await collectCompanyOverview(
      h.runtime as unknown as OrcaRuntimeService,
      { callerBotId: 'chief', actsForOwner: true, now: NOW },
      h.deps
    )
    expect(res.text).toContain('1. 待老板处理：没读到，稍后再问一次')
    expect(res.text).toContain('2. 委派：没读到，稍后再问一次')
    expect(res.text).toContain('3. 自动化/事件规则/工作流程（近24小时）：没读到，稍后再问一次')
    expect(res.text).toContain('4. 公司工具：没读到，稍后再问一次')
    expect(res.text).toContain('5. 模型：没读到，稍后再问一次')
    expect(res.text).toContain('6. 花费：没读到，稍后再问一次')
    expect(res.text).not.toContain('正常')

    const digest = await collectOperatingDigestSnapshot(
      h.runtime as unknown as OrcaRuntimeService,
      'daily',
      NOW,
      { includeCards: false, includeFinops: false }
    )
    expect(digest.degraded).toBe(true)
    expect(digest.unreadSources).toEqual(
      expect.arrayContaining(['pendingProposals', 'delegations', 'pipelineRuns', 'events', 'rules'])
    )
  })

  it('treats not-yet-created DB files as genuinely empty ("正常") without creating SQLite files, while flagging corrupt model-policy.json', async () => {
    const profileDir = makeTempDir('pelago-ov-empty-profile-')
    const botsDir = join(profileDir, 'bots')
    mkdirSync(botsDir, { recursive: true })
    vi.spyOn(profilePaths, 'getProfileUserDataPath').mockReturnValue(profileDir)
    vi.spyOn(botHome, 'botsRootFolder').mockReturnValue(botsDir)

    const chief = makeBot('chief', '幕僚长', 'chief')
    const sub = makeBot('sub-1', '小王', 'member', { managerBotId: 'chief' })
    const poisonedDb = {
      org: () => { throw new Error('must not open missing pelago-org.sqlite') },
      pipelines: () => { throw new Error('must not open missing bot-pipelines.sqlite') },
      events: () => { throw new Error('must not open missing ztc-events.sqlite') }
    }
    const fakeCards = { setActionEventListener: () => {} }
    const pelagoOrg = createRuntimePelagoOrg({} as OrcaRuntimeService, poisonedDb as never, () => {})
    const pelagoPipelines = createRuntimePelagoPipelines({} as OrcaRuntimeService, poisonedDb as never, () => {})
    const ztcEvents = createRuntimeZtcEvents({} as OrcaRuntimeService, poisonedDb as never, fakeCards as never, () => {})
    const runtime = {
      store: { getSettings: () => ({ uiLanguage: 'zh' }) },
      bots: { enabled: () => true, list: () => [chief, sub], assertEnabled: () => undefined },
      pelagoOrg,
      pelagoPipelines,
      ztcEvents,
      pelagoModelLedger: {
        summarizeUsage: async () => { throw new Error('must not open missing pelago-model-ledger.sqlite') },
        readCompanySpendTotals: async () => { throw new Error('must not open missing pelago-model-ledger.sqlite') },
        readAllSpendTotalsSnapshot: async () => { throw new Error('must not open missing pelago-model-ledger.sqlite') }
      },
      listAutomationsForScope: () => ({ automations: [] }),
      listAutomationRunsByAutomation: () => new Map(),
      getAgentStatusSnapshotFn: () => [],
      imBridge: null
    } as unknown as OrcaRuntimeService

    try {
      const res = await collectCompanyOverview(
        runtime,
        { callerBotId: 'chief', actsForOwner: true, now: NOW },
        {
          listCompanyTools: async () => [],
          buildModelCatalog: async () => ({
            entries: [makeModel('eco', 'economy'), makeModel('bal', 'balanced'), makeModel('pro', 'frontier')]
          }),
          listPendingExternalAsks: () => [],
          readVaultSecrets: async () => [],
          readGovernancePolicy: async () => 'balanced',
          readRestartCheckReport: async () => emptyPelagoRestartCheckReport('clean', NOW)
        }
      )
      expect(res.text).toContain('1. 待老板处理：正常')
      expect(res.text).toContain('2. 委派：正常')
      expect(res.text).toContain('3. 自动化/事件规则/工作流程（近24小时）：正常')
      expect(res.text).toContain('4. 公司工具：正常')
      expect(res.text).toContain('5. 模型：正常')
      expect(res.text).toContain('6. 花费：今日 $0.00，昨日 $0.00；没有设预算')
      expect(res.text).toContain('7. 员工：正常')
      expect(res.text).not.toContain('没读到')
      expect(readdirSync(profileDir).filter((f) => f.endsWith('.sqlite'))).toEqual([])

      // Corrupt model-policy.json on disk must surface as 没读到 (not "没有设预算").
      const sharedDir = ztcSharedBotsFolder(botsDir)
      mkdirSync(sharedDir, { recursive: true })
      writeFileSync(join(sharedDir, MODEL_POLICY_FILENAME), '{corrupt-json-SECRET_PARSE_ERR', 'utf8')
      const resCorrupt = await collectCompanyOverview(
        runtime,
        { callerBotId: 'chief', actsForOwner: true, now: NOW },
        {
          listCompanyTools: async () => [],
          buildModelCatalog: async () => ({ entries: [makeModel('eco', 'economy')] }),
          listPendingExternalAsks: () => [],
          readVaultSecrets: async () => [],
          readGovernancePolicy: async () => 'balanced',
          readRestartCheckReport: async () => emptyPelagoRestartCheckReport('clean', NOW)
        }
      )
      expect(sectionBlock(resCorrupt.text, '6. 花费：')).toContain('公司预算设置没读到')
      expect(resCorrupt.text).not.toContain('SECRET_PARSE_ERR')
    } finally {
      pelagoOrg.dispose()
      pelagoPipelines.dispose()
      await ztcEvents.dispose()
    }
  })

  it('preserves "没读到" even when output is trimmed to tight character limits', async () => {
    const chief = makeBot('chief', '幕僚长', 'chief')
    const bots = [chief, ...Array.from({ length: 8 }, (_, i) => makeBot(`b-${i}`, `员工${i}`, 'member', { managerBotId: 'chief', paused: i < 4 }))]
    const longSummary = '这是一条很长的审批描述用来把总览撑到字符上限'.repeat(4)
    const h = createBaseHarness({
      bots,
      proposals: Array.from({ length: 8 }, (_, i) => ({
        proposalId: `P-${i}`,
        actorBotId: 'b-0',
        actorBotName: '员工0',
        authorizedByBotId: null,
        delegationId: null,
        action: 'bot.configure',
        targetId: `t-${i}`,
        summary: `${longSummary}-${i}`,
        reason: null,
        payloadJson: '{}',
        status: 'pending',
        decisionNote: null,
        createdAt: NOW - (i + 1) * 60_000,
        decidedAt: null
      }))
    })
    h.deps.buildModelCatalog = async () => { throw new Error('MODEL_READ_ERR') }

    const res4k = await collectCompanyOverview(
      h.runtime as unknown as OrcaRuntimeService,
      { callerBotId: 'chief', actsForOwner: true, now: NOW },
      h.deps
    )
    expect(res4k.text.length).toBeLessThanOrEqual(COMPANY_OVERVIEW_MAX_CHARS)
    expect(res4k.text).toContain('没读到')

    const resStage2 = formatCompanyOverview(res4k.snapshot, 280)
    expect(resStage2.length).toBeLessThanOrEqual(280)
    expect(resStage2).toContain('没读到')

    const resMin = formatCompanyOverview(res4k.snapshot, 120)
    expect(resMin.length).toBeLessThanOrEqual(120)
    expect(resMin).toContain('没读到')
  })
})
