// Single host-side status overview for Chief of Staff and managers with subordinates.
// Aggregates live data from existing host stores/readers with zero duplicate storage.
import type { AgentStatusIpcPayload } from '../../../shared/agent-status/contracts/agent-status-ipc-payload'
import type { UnifiedApprovalAsk } from '../../../shared/approvals/unified-approval-ask'
import type { Automation } from '../../../shared/automations/automation-definition'
import type { AutomationRun } from '../../../shared/automations/history/automation-run'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoCompanyToolRow } from '../../../shared/ztc-bots/pelago-company-tool'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import type {
  PelagoModelBudget,
  PelagoModelCatalogEntry,
  PelagoModelPolicy
} from '../../../shared/ztc-bots/pelago-model-registry-schema'
import { effectiveBotAuthority } from '../../../shared/ztc-bots/pelago-org-authority'
import { listSubtreeBotIds, normalizeBotOrg } from '../../../shared/ztc-bots/pelago-org-tree'
import type { ZtcEventRuleLastRuns } from '../../../shared/ztc-events/ztc-event-types'
import { agentHookServer } from '../../agent-hooks/server/agent-hook-server'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { botOfSession } from '../bot-session-tabs'
import { listCompanyTools } from '../pelago-company-tools/pelago-company-tool-list'
import { collectDepartmentSubtreeIds } from '../pelago-model-routing/pelago-layered-budget'
import { buildPelagoModelCatalog } from '../pelago-model-routing/pelago-model-catalog-aggregator'
import {
  computeDepartmentTotalsFromSnapshot,
  type ModelLedgerSpendTotals
} from '../pelago-model-routing/pelago-model-ledger-schema'
import { getHostModelLedgerRemote } from '../pelago-model-routing/pelago-model-ledger-store'
import { readCompanyModelPolicy } from '../pelago-model-routing/pelago-model-registry-store'
import { collectAllPelagoCredentialVaultSecrets } from '../pelago-vault/pelago-credential-vault-store'
import { readZtcSharedDefaults } from '../ztc-shared/ztc-shared-defaults-and-skills'
import { collectOperatingDigestSnapshot } from './pelago-operating-digest-context'
import { COMPANY_OVERVIEW_MAX_CHARS, formatCompanyOverview } from './pelago-company-overview-format'
import {
  buildCompanyToolsSection,
  buildEmployeesSection,
  buildFailures24hSection,
  buildModelsSection
} from './pelago-company-overview-ops-sections'
import {
  buildApprovalsSection,
  buildDelegationsSection,
  resolveSubordinateDepartmentNames,
  type OverviewScopeFilter
} from './pelago-company-overview-sections'
import type {
  CompanyOverviewResult,
  CompanyOverviewSnapshot,
  OverviewBudgetRemaining,
  OverviewSpendSection
} from './pelago-company-overview-types'

const DAY_MS = 24 * 60 * 60 * 1000
const roundUsd = (v: number): number => Math.round(Math.max(0, v) * 10_000) / 10_000

export type CollectCompanyOverviewInput = {
  callerBotId: string
  actsForOwner: boolean
  now?: number
  maxChars?: number
}

export type CollectCompanyOverviewDeps = {
  listCompanyTools?: (runtime: OrcaRuntimeService) => Promise<PelagoCompanyToolRow[]>
  buildModelCatalog?: (runtime: OrcaRuntimeService) => Promise<{ entries: PelagoModelCatalogEntry[] }>
  listPendingExternalAsks?: () => UnifiedApprovalAsk[]
  readCompanyPolicy?: () => Promise<PelagoModelPolicy | null>
  readLedger?: () => ReturnType<typeof getHostModelLedgerRemote>
  readVaultSecrets?: () => Promise<string[]>
  readGovernancePolicy?: () => Promise<'balanced' | 'autonomous' | 'approval'>
}

function startOfLocalDayMs(now: number): number {
  const date = new Date(now)
  date.setHours(0, 0, 0, 0)
  return date.getTime()
}

function collectBudgetItems(
  scopeLabel: string,
  budget: PelagoModelBudget | undefined,
  totals: ModelLedgerSpendTotals
): OverviewBudgetRemaining[] {
  if (!budget) { return [] }
  const out: OverviewBudgetRemaining[] = []
  const dailyLimit = budget.dailyHardUsd ?? budget.dailySoftUsd
  if (dailyLimit !== undefined) {
    out.push({
      scopeLabel,
      period: 'daily',
      spentUsd: roundUsd(totals.dailyUsd),
      limitUsd: dailyLimit,
      remainingUsd: roundUsd(Math.max(0, dailyLimit - totals.dailyUsd)),
      reached: totals.dailyUsd >= dailyLimit
    })
  }
  const weeklyLimit = budget.weeklyHardUsd ?? budget.weeklySoftUsd
  if (weeklyLimit !== undefined) {
    out.push({
      scopeLabel,
      period: 'weekly',
      spentUsd: roundUsd(totals.weeklyUsd),
      limitUsd: weeklyLimit,
      remainingUsd: roundUsd(Math.max(0, weeklyLimit - totals.weeklyUsd)),
      reached: totals.weeklyUsd >= weeklyLimit
    })
  }
  return out
}

async function readSpendSection(input: {
  actsForOwner: boolean
  isCompanyWide: boolean
  callerBot: Bot
  subordinateIds: ReadonlySet<string>
  departments: readonly PelagoDepartmentRecord[]
  now: number
  runtime: OrcaRuntimeService
  deps: CollectCompanyOverviewDeps
}): Promise<OverviewSpendSection> {
  if (!input.actsForOwner) { return { restricted: true } }
  const ledger =
    input.deps.readLedger?.() ??
    input.runtime.pelagoModelLedger ??
    getHostModelLedgerRemote()
  const anchor = startOfLocalDayMs(input.now) + DAY_MS
  const [todaySummary, twoDaySummary, companyPolicy] = await Promise.all([
    ledger.summarizeUsage({ windowDays: 1, scope: 'company', now: anchor }).catch(() => null),
    ledger.summarizeUsage({ windowDays: 2, scope: 'company', now: anchor }).catch(() => null),
    (input.deps.readCompanyPolicy?.() ?? readCompanyModelPolicy()).catch(() => null)
  ])
  const sumScope = (summary: typeof todaySummary): number => {
    if (!summary) { return 0 }
    if (input.isCompanyWide) {
      return roundUsd(summary.measuredCostUsd + summary.estimatedCostUsd)
    }
    return roundUsd(
      summary.byBot
        .filter((row) => input.subordinateIds.has(row.botId))
        .reduce((acc, row) => acc + row.measuredCostUsd + row.estimatedCostUsd, 0)
    )
  }
  const todayUsd = sumScope(todaySummary)
  const yesterdayUsd = roundUsd(Math.max(0, sumScope(twoDaySummary) - todayUsd))
  const budgets: OverviewBudgetRemaining[] = []

  if (input.isCompanyWide && companyPolicy?.budget) {
    const totals = await ledger.readCompanySpendTotals(input.now).catch(() => null)
    if (totals) { budgets.push(...collectBudgetItems('公司', companyPolicy.budget, totals)) }
  } else if (!input.isCompanyWide) {
    const headedDepts = input.departments.filter(
      (dept) => dept.headBotId === input.callerBot.id && Boolean(dept.modelPolicy?.budget)
    )
    if (headedDepts.length > 0) {
      const snapshot = await ledger.readAllSpendTotalsSnapshot(input.now).catch(() => null)
      if (snapshot) {
        const subList = [...input.subordinateIds]
        for (const dept of headedDepts) {
          const totals = computeDepartmentTotalsFromSnapshot(
            snapshot,
            collectDepartmentSubtreeIds(input.departments, dept.deptId),
            subList
          )
          budgets.push(...collectBudgetItems(dept.name, dept.modelPolicy?.budget, totals))
        }
      }
    }
  }
  return { restricted: false, todayUsd, yesterdayUsd, budgets }
}

/** Collects a single, secret-scrubbed, permission-scoped status overview for Chief or managers with subordinates. */
export async function collectCompanyOverview(
  runtime: OrcaRuntimeService,
  input: CollectCompanyOverviewInput,
  deps: CollectCompanyOverviewDeps = {}
): Promise<CompanyOverviewResult> {
  const now = input.now ?? Date.now()
  const allBots = runtime.bots.enabled() ? runtime.bots.list() : []
  const callerBot = allBots.find((b) => b.id === input.callerBotId) ?? null
  if (!callerBot || callerBot.paused) {
    throw new Error('只有未暂停的在岗员工才能查看态势总览。')
  }
  const [departments, governancePolicy] = await Promise.all([
    runtime.pelagoOrg.listDepartments().catch((): PelagoDepartmentRecord[] => []),
    (deps.readGovernancePolicy?.() ?? readZtcSharedDefaults().then((d) => d.governancePolicy)).catch(
      () => 'balanced' as const
    )
  ])
  const org = normalizeBotOrg(callerBot)
  const authority = effectiveBotAuthority(callerBot, governancePolicy)
  const subordinateList = listSubtreeBotIds(allBots, callerBot.id, departments)
  const isChief = org.role === 'chief' && authority.manageSubordinates
  if (org.authority.manageSubordinates === false || (!isChief && subordinateList.length === 0)) {
    throw new Error('只有幕僚长或有下属的主管才能查看公司/团队态势总览。')
  }

  const subordinateIds = new Set(subordinateList)
  const [digestSnap, workflowDrafts, latestRuleRuns, companyTools, modelCatalog, extraVaultSecrets, rawSpend] =
    await Promise.all([
      collectOperatingDigestSnapshot(runtime, 'daily', now, {
        proposalLimit: 200,
        includeProposals: input.actsForOwner,
        delegationLimit: 200,
        activeDelegationsOnly: true,
        pipelineRunLimit: 50,
        includeCards: false,
        includeFinops: false
      }),
      input.actsForOwner
        ? (runtime.pelagoPipelines?.listDrafts?.().catch(() => []) ?? Promise.resolve([]))
        : Promise.resolve([]),
      runtime.ztcEvents?.engine?.latestRuleRuns?.().catch((): ZtcEventRuleLastRuns => ({})) ??
        Promise.resolve({}),
      (deps.listCompanyTools?.(runtime) ?? listCompanyTools(runtime)).catch((): PelagoCompanyToolRow[] => []),
      (deps.buildModelCatalog?.(runtime) ?? buildPelagoModelCatalog(runtime, { includeExcluded: false })).catch(
        () => ({ entries: [] as PelagoModelCatalogEntry[] })
      ),
      (deps.readVaultSecrets?.() ?? collectAllPelagoCredentialVaultSecrets()).catch(() => [] as string[]),
      readSpendSection({
        actsForOwner: input.actsForOwner,
        isCompanyWide: isChief,
        callerBot,
        subordinateIds,
        departments,
        now,
        runtime,
        deps
      })
    ])

  const secrets = [...new Set([...digestSnap.secrets, ...extraVaultSecrets])]
  const spend: OverviewSpendSection = rawSpend.restricted
    ? rawSpend
    : {
        ...rawSpend,
        budgets: rawSpend.budgets.map((b) => ({ ...b, scopeLabel: scrubDirectToolText(b.scopeLabel, secrets) }))
      }
  const automations: readonly Automation[] = (() => {
    try { return runtime.listAutomationsForScope?.().automations ?? [] } catch { return [] }
  })()
  const automationRunsById: ReadonlyMap<string, readonly AutomationRun[]> = (() => {
    if (automations.length === 0) { return new Map() }
    try { return runtime.listAutomationRunsByAutomation?.(automations.map((a) => a.id)) ?? new Map() } catch { return new Map() }
  })()
  const externalCliAsks: readonly UnifiedApprovalAsk[] = input.actsForOwner
    ? (() => {
        try { return deps.listPendingExternalAsks?.() ?? agentHookServer.externalPreToolUseGate.listPendingAsks() } catch { return [] }
      })()
    : []
  const statusRows: readonly AgentStatusIpcPayload[] = (() => {
    try { return runtime.getAgentStatusSnapshotFn?.() ?? [] } catch { return [] }
  })()

  const botNameById = new Map(allBots.map((b) => [b.id, b.name]))
  const pipelinesById = new Map(digestSnap.pipelines.map((p) => [p.pipelineId, p]))
  const scope: OverviewScopeFilter = {
    isCompanyWide: isChief,
    subordinateIds,
    subordinateNames: new Set(subordinateList.map((id) => botNameById.get(id) ?? id)),
    subordinateDeptNames: resolveSubordinateDepartmentNames(allBots, subordinateIds, departments),
    botNameById,
    secrets,
    now,
    windowStart: now - DAY_MS
  }

  const snapshot: CompanyOverviewSnapshot = {
    generatedAt: now,
    scope: isChief ? 'company' : 'team',
    callerBotId: callerBot.id,
    callerName: scrubDirectToolText(callerBot.name, secrets),
    subordinateCount: subordinateList.length,
    actsForOwner: input.actsForOwner,
    approvals: buildApprovalsSection({
      actsForOwner: input.actsForOwner,
      pendingProposals: digestSnap.pendingProposals,
      externalCliAsks,
      workflowDrafts,
      pipelineRuns: digestSnap.pipelineRuns,
      pipelinesById,
      scope
    }),
    delegations: buildDelegationsSection(digestSnap.delegations, scope),
    failures24h: buildFailures24hSection({
      automations,
      automationRunsById,
      rules: digestSnap.rules,
      latestRuleRuns,
      pipelineRuns: digestSnap.pipelineRuns,
      pipelinesById,
      events: digestSnap.events,
      allBots,
      scope
    }),
    companyTools: buildCompanyToolsSection(companyTools, scope),
    models: buildModelsSection(modelCatalog.entries, scope),
    spend,
    employees: buildEmployeesSection({
      allBots,
      delegations: digestSnap.delegations,
      statusRows,
      sessionBotIdOf: (sessionId) => botOfSession(runtime.bots, sessionId)?.id ?? null,
      scope
    })
  }

  const rawText = formatCompanyOverview(snapshot, input.maxChars ?? COMPANY_OVERVIEW_MAX_CHARS)
  return { text: scrubDirectToolText(rawText, secrets), snapshot }
}
