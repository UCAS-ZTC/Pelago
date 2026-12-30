// Scopes, scrubs, and renders post-restart self-check results for Company/Team Overview.
import type { Automation } from '../../../shared/automations/automation-definition'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import type { PelagoGovernanceProposalRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import { normalizeBotOrg } from '../../../shared/ztc-bots/pelago-org-tree'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineRun
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type {
  PelagoRestartCheckFinding,
  PelagoRestartCheckReport
} from '../../../shared/ztc-bots/pelago-restart-check-contract'
import type { ZtcEventRule } from '../../../shared/ztc-events/ztc-event-types'
import {
  formatRestartCheckFindingHost,
  formatRestartCheckUncheckedLabelsHost
} from '../pelago-restart-check/pelago-restart-check-host-copy'
import {
  overviewSafeText,
  pipelineInOverviewScope,
  type OverviewScopeFilter
} from './pelago-company-overview-sections'
import type {
  OverviewRestartCheckItem,
  OverviewRestartCheckSection
} from './pelago-company-overview-types'

export const OVERVIEW_RESTART_CHECK_MAX_ITEMS = 3

function resolveSubordinateDeptIds(
  callerBotId: string,
  allBots: readonly Bot[],
  subordinateIds: ReadonlySet<string>,
  departments: readonly PelagoDepartmentRecord[]
): Set<string> {
  const ownedParents = new Set<string>()
  const subDeptIds = new Set<string>()
  for (const dept of departments) {
    if (dept.headBotId === callerBotId) {
      ownedParents.add(dept.deptId)
    }
    if (dept.headBotId && subordinateIds.has(dept.headBotId)) {
      subDeptIds.add(dept.deptId)
      ownedParents.add(dept.deptId)
    }
  }
  for (const bot of allBots) {
    if (!subordinateIds.has(bot.id)) { continue }
    const deptId = normalizeBotOrg(bot).departmentId
    if (deptId) {
      subDeptIds.add(deptId)
      ownedParents.add(deptId)
    }
  }
  // Include child departments nested under a department headed by the caller or a subordinate.
  let grew = true
  while (grew) {
    grew = false
    for (const dept of departments) {
      if (dept.parentDeptId && ownedParents.has(dept.parentDeptId) && !subDeptIds.has(dept.deptId)) {
        subDeptIds.add(dept.deptId)
        ownedParents.add(dept.deptId)
        grew = true
      }
    }
  }
  return subDeptIds
}

function readGatePipelineId(payloadJson: string): string | null {
  try {
    const parsed: unknown = JSON.parse(payloadJson)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const id = (parsed as { pipelineId?: unknown }).pipelineId
      if (typeof id === 'string' && id.trim()) { return id.trim() }
    }
  } catch {
    // Malformed payload JSON falls through to targetId lookup.
  }
  return null
}

function eventRuleInSubordinateScope(
  rule: ZtcEventRule,
  ctx: {
    allBots: readonly Bot[]
    departments: readonly PelagoDepartmentRecord[]
    subordinateIds: ReadonlySet<string>
    subordinateDeptIds: ReadonlySet<string>
    subordinateDeptNames: ReadonlySet<string>
    pipelinesById: ReadonlyMap<string, PelagoPipelineDefinition>
    automationsById: ReadonlyMap<string, Automation>
  }
): boolean {
  const liveByName = new Map(ctx.allBots.map((b) => [b.name.trim().toLowerCase(), b.id]))
  const liveIds = new Set(ctx.allBots.map((b) => b.id))
  const liveDeptById = new Set(ctx.departments.map((d) => d.deptId))
  const liveDeptByName = new Map(ctx.departments.map((d) => [d.name.trim().toLowerCase(), d.deptId]))
  let touchesSubordinate = false
  for (const route of rule.routes) {
    const { action } = route
    if (action.kind === 'wake_bot') {
      const raw = action.botId.trim()
      const lower = raw.toLowerCase()
      if (lower.startsWith('dept:')) {
        const sel = raw.slice(5).trim()
        const resolvedDeptId = liveDeptById.has(sel) ? sel : liveDeptByName.get(sel.toLowerCase())
        if (ctx.subordinateDeptIds.has(sel) || ctx.subordinateDeptNames.has(sel)) {
          touchesSubordinate = true
        } else if (resolvedDeptId && !ctx.subordinateDeptIds.has(resolvedDeptId)) {
          return false
        }
        continue
      }
      if (lower === '$chief') { return false }
      const resolved = liveIds.has(raw) ? raw : liveByName.get(lower)
      if (resolved) {
        if (ctx.subordinateIds.has(resolved)) { touchesSubordinate = true }
        else { return false }
      }
    } else if (action.kind === 'run_pipeline') {
      const ownerId = ctx.pipelinesById.get(action.pipelineId)?.ownerBotId
      if (ownerId) {
        if (ctx.subordinateIds.has(ownerId)) { touchesSubordinate = true }
        else { return false }
      }
    } else if (action.kind === 'run_automation') {
      const botId = ctx.automationsById.get(action.automationId)?.bot?.botId
      if (botId) {
        if (ctx.subordinateIds.has(botId)) { touchesSubordinate = true }
        else { return false }
      }
    } else if (action.kind === 'upsert_card' || action.kind === 'patch_card') {
      if (action.shared) { return false }
      if (action.ownerBotId && liveIds.has(action.ownerBotId)) {
        if (ctx.subordinateIds.has(action.ownerBotId)) { touchesSubordinate = true }
        else { return false }
      }
    }
  }
  return touchesSubordinate
}

function findingInOverviewScope(
  finding: PelagoRestartCheckFinding,
  ctx: {
    callerBotId: string
    scope: OverviewScopeFilter
    allBots: readonly Bot[]
    departments: readonly PelagoDepartmentRecord[]
    subordinateDeptIds: ReadonlySet<string>
    delegationsById: ReadonlyMap<string, PelagoDelegationRecord>
    automationsById: ReadonlyMap<string, Automation>
    rulesById: ReadonlyMap<string, ZtcEventRule>
    pipelinesById: ReadonlyMap<string, PelagoPipelineDefinition>
    pipelineRunsById: ReadonlyMap<string, PelagoPipelineRun>
    proposalsById: ReadonlyMap<string, PelagoGovernanceProposalRecord>
  }
): boolean {
  if (ctx.scope.isCompanyWide) { return true }
  const { actionTarget } = finding
  switch (actionTarget.kind) {
    case 'storage_settings':
      return false
    case 'org_employee':
      return ctx.scope.subordinateIds.has(actionTarget.botId)
    case 'org_department':
      return ctx.subordinateDeptIds.has(actionTarget.deptId)
    case 'delegation': {
      const del = ctx.delegationsById.get(actionTarget.delegationId)
      if (!del) { return false }
      return (
        ctx.scope.subordinateIds.has(del.assigneeBotId) ||
        del.issuerBotId === ctx.callerBotId ||
        Boolean(del.issuerBotId && ctx.scope.subordinateIds.has(del.issuerBotId))
      )
    }
    case 'automation': {
      const auto = ctx.automationsById.get(actionTarget.automationId)
      return Boolean(auto?.bot?.botId && ctx.scope.subordinateIds.has(auto.bot.botId))
    }
    case 'event_rule': {
      const rule = ctx.rulesById.get(actionTarget.ruleId)
      if (!rule) { return false }
      return eventRuleInSubordinateScope(rule, {
        allBots: ctx.allBots,
        departments: ctx.departments,
        subordinateIds: ctx.scope.subordinateIds,
        subordinateDeptIds: ctx.subordinateDeptIds,
        subordinateDeptNames: ctx.scope.subordinateDeptNames,
        pipelinesById: ctx.pipelinesById,
        automationsById: ctx.automationsById
      })
    }
    case 'workflow': {
      const run = actionTarget.runId ? ctx.pipelineRunsById.get(actionTarget.runId) : undefined
      return pipelineInOverviewScope(
        actionTarget.pipelineId,
        run?.initiatedByBotId,
        ctx.pipelinesById,
        ctx.scope
      )
    }
    case 'approval': {
      const proposal = ctx.proposalsById.get(actionTarget.proposalId)
      if (!proposal) { return false }
      if (ctx.scope.subordinateIds.has(proposal.actorBotId)) { return true }
      const matchedRun = ctx.pipelineRunsById.get(proposal.targetId)
      const gatePipelineId =
        matchedRun?.pipelineId ?? readGatePipelineId(proposal.payloadJson) ?? proposal.targetId
      const gateInitiator =
        matchedRun?.initiatedByBotId ?? (proposal.actorBotId !== 'system' ? proposal.actorBotId : undefined)
      return pipelineInOverviewScope(gatePipelineId, gateInitiator, ctx.pipelinesById, ctx.scope)
    }
  }
}

export function buildRestartCheckSection(input: {
  report: PelagoRestartCheckReport | null
  callerBotId: string
  allBots: readonly Bot[]
  departments: readonly PelagoDepartmentRecord[]
  delegations: readonly PelagoDelegationRecord[]
  automations: readonly Automation[]
  rules: readonly ZtcEventRule[]
  pipelinesById: ReadonlyMap<string, PelagoPipelineDefinition>
  pipelineRuns: readonly PelagoPipelineRun[]
  pendingProposals: readonly PelagoGovernanceProposalRecord[]
  scope: OverviewScopeFilter
}): OverviewRestartCheckSection {
  if (input.report === null) {
    return { status: 'unread', total: 0, items: [], uncheckedLabels: [] }
  }
  if (input.report.status === 'pending') {
    return { status: 'pending', total: 0, items: [], uncheckedLabels: [] }
  }

  const subordinateDeptIds = input.scope.isCompanyWide
    ? new Set<string>()
    : resolveSubordinateDeptIds(
        input.callerBotId,
        input.allBots,
        input.scope.subordinateIds,
        input.departments
      )
  const filterCtx = {
    callerBotId: input.callerBotId,
    scope: input.scope,
    allBots: input.allBots,
    departments: input.departments,
    subordinateDeptIds,
    delegationsById: new Map(input.delegations.map((d) => [d.delegationId, d])),
    automationsById: new Map(input.automations.map((a) => [a.id, a])),
    rulesById: new Map(input.rules.map((r) => [r.id, r])),
    pipelinesById: input.pipelinesById,
    pipelineRunsById: new Map(input.pipelineRuns.map((r) => [r.runId, r])),
    proposalsById: new Map(input.pendingProposals.map((p) => [p.proposalId, p]))
  }

  // Exclude findings already dismissed ("Got it") even if a caller constructs a synthetic report.
  const activeScoped = input.report.findings.filter(
    (item) => item.dismissed !== true && findingInOverviewScope(item, filterCtx)
  )
  // Managers never see host-wide database findings, so skip DB-only unchecked parts in team scope.
  const scopedUnchecked = input.scope.isCompanyWide
    ? input.report.uncheckedParts
    : input.report.uncheckedParts.filter((part) => part.source !== 'databases')
  const scopedSkippedDbs = input.scope.isCompanyWide ? input.report.skippedDatabases : []
  const uncheckedLabels = formatRestartCheckUncheckedLabelsHost(
    scopedUnchecked,
    scopedSkippedDbs,
    input.scope.locale
  )

  if (activeScoped.length > 0) {
    const clean = (raw: string | null | undefined, max = 80): string =>
      overviewSafeText(raw, input.scope, max)
    const items: OverviewRestartCheckItem[] = activeScoped
      .slice(0, OVERVIEW_RESTART_CHECK_MAX_ITEMS)
      .map((finding) => {
        const copy = formatRestartCheckFindingHost(finding, clean, input.scope.locale)
        return {
          id: finding.id,
          subject: copy.subject,
          problem: copy.problem,
          whereToFix: copy.whereToFix
        }
      })
    return {
      status: 'issues',
      total: activeScoped.length,
      items,
      uncheckedLabels
    }
  }

  if (uncheckedLabels.length > 0 || (input.report.status === 'incomplete' && input.scope.isCompanyWide)) {
    return {
      status: 'incomplete',
      total: 0,
      items: [],
      uncheckedLabels
    }
  }

  return { status: 'clean', total: 0, items: [], uncheckedLabels: [] }
}
