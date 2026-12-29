// Single host-side status overview for Chief of Staff and managers with subordinates.
// Aggregates live data from existing host stores/readers with zero duplicate storage.
import { effectiveBotAuthority } from '../../../shared/ztc-bots/pelago-org-authority'
import { listSubtreeBotIds, normalizeBotOrg } from '../../../shared/ztc-bots/pelago-org-tree'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { botOfSession } from '../bot-session-tabs'
import { collectAllPelagoCredentialVaultSecrets } from '../pelago-vault/pelago-credential-vault-store'
import { readZtcSharedDefaults } from '../ztc-shared/ztc-shared-defaults-and-skills'
import { COMPANY_OVERVIEW_MAX_CHARS, formatCompanyOverview } from './pelago-company-overview-format'
import {
  buildCompanyToolsSection,
  buildEmployeesSection,
  buildFailures24hSection,
  buildModelsSection
} from './pelago-company-overview-ops-sections'
import { buildRestartCheckSection } from './pelago-company-overview-restart-check'
import {
  buildApprovalsSection,
  buildDelegationsSection,
  resolveSubordinateDepartmentNames,
  type OverviewScopeFilter
} from './pelago-company-overview-sections'
import {
  readOrgDbSource,
  readOverviewAuxSources,
  type CollectCompanyOverviewDeps
} from './pelago-company-overview-sources'
import { readSpendSection } from './pelago-company-overview-spend'
import type {
  CompanyOverviewResult,
  CompanyOverviewSnapshot,
  OverviewSectionUnread,
  OverviewSpendSection
} from './pelago-company-overview-types'
import { collectOperatingDigestSnapshot } from './pelago-operating-digest-context'

export type { CollectCompanyOverviewDeps }

const DAY_MS = 24 * 60 * 60 * 1000

export type CollectCompanyOverviewInput = {
  callerBotId: string
  actsForOwner?: boolean
  now?: number
  maxChars?: number
}

function withUnread(labels: readonly string[], allUnread = false): OverviewSectionUnread {
  if (!allUnread && labels.length === 0) { return {} }
  return {
    ...(labels.length > 0 ? { unreadLabels: labels } : {}),
    ...(allUnread ? { allUnread: true } : {})
  }
}

/** Collects a single, secret-scrubbed, permission-scoped status overview for Chief or managers with subordinates. */
export async function collectCompanyOverview(
  runtime: OrcaRuntimeService,
  input: CollectCompanyOverviewInput,
  deps: CollectCompanyOverviewDeps = {}
): Promise<CompanyOverviewResult> {
  if (input.actsForOwner === false) {
    throw new Error('只有老板发起的轮次才能查看态势总览。')
  }
  const now = input.now ?? Date.now()
  const allBots = runtime.bots.enabled() ? runtime.bots.list() : []
  const callerBot = allBots.find((b) => b.id === input.callerBotId) ?? null
  if (!callerBot || callerBot.paused) {
    throw new Error('只有未暂停的在岗员工才能查看态势总览。')
  }
  const [departmentsRead, governancePolicy] = await Promise.all([
    readOrgDbSource(() => runtime.pelagoOrg.listDepartments()),
    (deps.readGovernancePolicy?.() ?? readZtcSharedDefaults().then((d) => d.governancePolicy)).catch(
      () => 'balanced' as const
    )
  ])
  const departments = departmentsRead.ok ? departmentsRead.value : []
  const departmentsUnread = !departmentsRead.ok
  const org = normalizeBotOrg(callerBot)
  const authority = effectiveBotAuthority(callerBot, governancePolicy)
  const subordinateList = listSubtreeBotIds(allBots, callerBot.id, departments)
  const isChief = org.role === 'chief' && authority.manageSubordinates
  if (org.authority.manageSubordinates === false || (!isChief && subordinateList.length === 0)) {
    throw new Error('只有幕僚长或有下属的主管才能查看公司/团队态势总览。')
  }

  const subordinateIds = new Set(subordinateList)
  const [digestSnap, aux, extraVaultSecrets, rawSpend] = await Promise.all([
    collectOperatingDigestSnapshot(runtime, 'daily', now, {
      includeDepartments: false,
      proposalLimit: 200,
      includeProposals: true,
      delegationLimit: 200,
      activeDelegationsOnly: true,
      pipelineRunLimit: 50,
      includeCards: false,
      includeFinops: false
    }),
    readOverviewAuxSources(runtime, deps),
    (deps.readVaultSecrets?.() ?? collectAllPelagoCredentialVaultSecrets()).catch(() => [] as string[]),
    readSpendSection({
      isCompanyWide: isChief,
      callerBot,
      subordinateIds,
      departments,
      departmentsUnread,
      now,
      runtime,
      deps
    })
  ])

  const secrets = [...new Set([...digestSnap.secrets, ...extraVaultSecrets])]
  const spend: OverviewSpendSection = {
    ...rawSpend,
    budgets: rawSpend.budgets.map((b) => ({ ...b, scopeLabel: scrubDirectToolText(b.scopeLabel, secrets) }))
  }

  const digestUnread = new Set(digestSnap.unreadSources)
  const proposalsUnread = digestUnread.has('pendingProposals')
  const delegationsUnread = digestUnread.has('delegations')
  const pipelinesUnread = digestUnread.has('pipelines')
  const pipelineRunsUnread = digestUnread.has('pipelineRuns')
  const eventsUnread = digestUnread.has('events')
  const rulesUnread = digestUnread.has('rules')

  const approvalUnread: string[] = []
  if (proposalsUnread) { approvalUnread.push('审批和确认单') }
  if (!aux.externalCliAsks.ok) { approvalUnread.push('外部工具确认请求') }
  if (!aux.workflowDrafts.ok) { approvalUnread.push('工作流程确认方案') }
  if (pipelineRunsUnread) { approvalUnread.push('工作流程关口') }
  else if (!isChief && pipelinesUnread) { approvalUnread.push('工作流程列表') }
  const approvalsAllUnread =
    proposalsUnread && !aux.externalCliAsks.ok && !aux.workflowDrafts.ok && pipelineRunsUnread

  const failureUnread: string[] = []
  if (!aux.automations.ok) { failureUnread.push('自动化列表') }
  else if (!aux.automationRunsById.ok) { failureUnread.push('自动化的运行记录') }
  if (eventsUnread) { failureUnread.push('自动化失败事件') }
  if (rulesUnread) { failureUnread.push('事件规则列表') }
  if (!aux.latestRuleRuns.ok) { failureUnread.push('事件规则的运行记录') }
  if (pipelineRunsUnread) { failureUnread.push('工作流程运行记录') }
  else if (pipelinesUnread) { failureUnread.push('工作流程列表') }
  const failuresAllUnread =
    (!aux.automations.ok || !aux.automationRunsById.ok) &&
    eventsUnread &&
    rulesUnread &&
    !aux.latestRuleRuns.ok &&
    pipelineRunsUnread

  const toolsUnread = !aux.companyTools.ok
    ? ['公司工具']
    : !isChief && departmentsUnread
      ? ['部门归属信息']
      : []

  const employeeUnread: string[] = []
  if (departmentsUnread) { employeeUnread.push('部门信息') }
  if (delegationsUnread) { employeeUnread.push('委派忙碌状态') }
  if (!aux.statusRows.ok) { employeeUnread.push('员工在忙状态') }

  const automations = aux.automations.ok ? aux.automations.value : []
  const automationRunsById = aux.automationRunsById.ok ? aux.automationRunsById.value : new Map()
  const externalCliAsks = aux.externalCliAsks.ok ? aux.externalCliAsks.value : []
  const workflowDrafts = aux.workflowDrafts.ok ? aux.workflowDrafts.value : []
  const latestRuleRuns = aux.latestRuleRuns.ok ? aux.latestRuleRuns.value : {}
  const companyTools = aux.companyTools.ok ? aux.companyTools.value : []
  const modelEntries = aux.modelCatalog.ok ? aux.modelCatalog.value.entries : []
  const statusRows = aux.statusRows.ok ? aux.statusRows.value : []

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
    approvals: {
      ...buildApprovalsSection({
        pendingProposals: digestSnap.pendingProposals,
        externalCliAsks,
        workflowDrafts,
        pipelineRuns: digestSnap.pipelineRuns,
        pipelinesById,
        scope
      }),
      ...withUnread(approvalUnread, approvalsAllUnread)
    },
    delegations: {
      ...buildDelegationsSection(digestSnap.delegations, scope),
      ...withUnread(delegationsUnread ? ['委派任务'] : [], delegationsUnread)
    },
    failures24h: {
      ...buildFailures24hSection({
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
      ...withUnread(failureUnread, failuresAllUnread)
    },
    companyTools: {
      ...buildCompanyToolsSection(companyTools, scope),
      ...withUnread(toolsUnread, !aux.companyTools.ok)
    },
    models: {
      ...buildModelsSection(modelEntries, scope),
      ...withUnread(!aux.modelCatalog.ok ? ['模型'] : [], !aux.modelCatalog.ok)
    },
    spend,
    employees: {
      ...buildEmployeesSection({
        allBots,
        delegations: digestSnap.delegations,
        statusRows,
        sessionBotIdOf: (sessionId) => botOfSession(runtime.bots, sessionId)?.id ?? null,
        scope
      }),
      ...withUnread(employeeUnread, false)
    },
    restartCheck: buildRestartCheckSection({
      report: aux.restartCheck.ok ? aux.restartCheck.value : null,
      callerBotId: callerBot.id,
      allBots,
      departments,
      delegations: digestSnap.delegations,
      automations,
      rules: digestSnap.rules,
      pipelinesById,
      pipelineRuns: digestSnap.pipelineRuns,
      pendingProposals: digestSnap.pendingProposals,
      scope
    })
  }

  const rawText = formatCompanyOverview(snapshot, input.maxChars ?? COMPANY_OVERVIEW_MAX_CHARS)
  return { text: scrubDirectToolText(rawText, secrets), snapshot }
}
