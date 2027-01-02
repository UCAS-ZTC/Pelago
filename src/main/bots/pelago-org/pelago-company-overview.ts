// Single host-side status overview for Chief of Staff and managers with subordinates.
// Aggregates live data from existing host stores/readers with zero duplicate storage.
import { effectiveBotAuthority } from '../../../shared/ztc-bots/pelago-org-authority'
import { listSubtreeBotIds, normalizeBotOrg } from '../../../shared/ztc-bots/pelago-org-tree'
import type { PelagoDigestLocale } from '../../../shared/ztc-bots/pelago-operating-digest-rpc'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { botOfSession } from '../bot-session-tabs'
import { collectAllPelagoCredentialVaultSecrets } from '../pelago-vault/pelago-credential-vault-store'
import { readZtcSharedDefaults } from '../ztc-shared/ztc-shared-defaults-and-skills'
import { COMPANY_OVERVIEW_COPY } from './pelago-company-overview-copy'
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
import { enrichDelegationsWithLiveProgress } from './pelago-delegation-live-progress'
import { resolveHostDigestLocale } from './pelago-operating-digest-labels'

export type { CollectCompanyOverviewDeps }

const DAY_MS = 24 * 60 * 60 * 1000

export type CollectCompanyOverviewInput = {
  callerBotId: string
  actsForOwner?: boolean
  now?: number
  maxChars?: number
  locale?: PelagoDigestLocale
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
  const locale = input.locale ?? resolveHostDigestLocale(runtime)
  const copy = COMPANY_OVERVIEW_COPY[locale]
  if (input.actsForOwner === false) {
    throw new Error(copy.errors.ownerTurnOnly)
  }
  const now = input.now ?? Date.now()
  const allBots = runtime.bots.enabled() ? runtime.bots.list() : []
  const callerBot = allBots.find((b) => b.id === input.callerBotId) ?? null
  if (!callerBot || callerBot.paused) {
    throw new Error(copy.errors.activeEmployeeOnly)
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
    throw new Error(copy.errors.managerOnly)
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
      includeFinops: false,
      includeOpenCounts: false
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
      locale,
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
  const ul = copy.unreadLabels

  const approvalUnread: string[] = []
  if (proposalsUnread) { approvalUnread.push(ul.proposals) }
  if (!aux.externalCliAsks.ok) { approvalUnread.push(ul.externalCliAsks) }
  if (!aux.workflowDrafts.ok) { approvalUnread.push(ul.workflowDrafts) }
  if (pipelineRunsUnread) { approvalUnread.push(ul.workflowGates) }
  else if (!isChief && pipelinesUnread) { approvalUnread.push(ul.workflowList) }
  const approvalsAllUnread =
    proposalsUnread && !aux.externalCliAsks.ok && !aux.workflowDrafts.ok && pipelineRunsUnread

  const failureUnread: string[] = []
  if (!aux.automations.ok) { failureUnread.push(ul.automationsList) }
  else if (!aux.automationRunsById.ok) { failureUnread.push(ul.automationRuns) }
  if (eventsUnread) { failureUnread.push(ul.automationFailureEvents) }
  if (rulesUnread) { failureUnread.push(ul.eventRulesList) }
  if (!aux.latestRuleRuns.ok) { failureUnread.push(ul.eventRuleRuns) }
  if (pipelineRunsUnread) { failureUnread.push(ul.workflowRuns) }
  else if (pipelinesUnread) { failureUnread.push(ul.workflowList) }
  const failuresAllUnread =
    (!aux.automations.ok || !aux.automationRunsById.ok) &&
    eventsUnread &&
    rulesUnread &&
    !aux.latestRuleRuns.ok &&
    pipelineRunsUnread

  const toolsUnread = !aux.companyTools.ok
    ? [ul.companyTools]
    : !isChief && departmentsUnread
      ? [ul.departmentOwnership]
      : []

  const employeeUnread: string[] = []
  if (departmentsUnread) { employeeUnread.push(ul.departmentInfo) }
  if (delegationsUnread) { employeeUnread.push(ul.delegationBusyState) }
  if (!aux.statusRows.ok) { employeeUnread.push(ul.employeeBusyState) }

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
  const [enrichedDelegations, ownerQuestions] = await Promise.all([
    enrichDelegationsWithLiveProgress(runtime, digestSnap.delegations, now, locale).catch(
      () => digestSnap.delegations
    ),
    runtime.pelagoOrg
      .listDelegationQuestions?.({ openOnly: true, ownerOnly: true, limit: 50 })
      .catch(() => []) ?? Promise.resolve([])
  ])
  const scope: OverviewScopeFilter = {
    callerBotId: callerBot.id,
    isCompanyWide: isChief,
    subordinateIds,
    subordinateNames: new Set(subordinateList.map((id) => botNameById.get(id) ?? id)),
    subordinateDeptNames: resolveSubordinateDepartmentNames(allBots, subordinateIds, departments),
    botNameById,
    secrets,
    now,
    windowStart: now - DAY_MS,
    locale
  }

  const snapshot: CompanyOverviewSnapshot = {
    generatedAt: now,
    locale,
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
        ownerQuestions,
        scope
      }),
      ...withUnread(approvalUnread, approvalsAllUnread)
    },
    delegations: {
      ...buildDelegationsSection(enrichedDelegations, scope),
      ...withUnread(delegationsUnread ? [ul.delegations] : [], delegationsUnread)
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
      ...withUnread(!aux.modelCatalog.ok ? [ul.models] : [], !aux.modelCatalog.ok)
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

  const rawText = formatCompanyOverview(snapshot, input.maxChars ?? COMPANY_OVERVIEW_MAX_CHARS, locale)
  return { text: scrubDirectToolText(rawText, secrets), snapshot }
}
