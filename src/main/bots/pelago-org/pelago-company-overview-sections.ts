// Pure section builders for approvals, delegations, and manager subtree scoping in company overview.
import type { UnifiedApprovalAsk } from '../../../shared/approvals/unified-approval-ask'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { isDelegationOpen, isDelegationToResume } from '../../../shared/ztc-bots/pelago-delegation-in-progress'
import type { PelagoDelegationQuestionRecord } from '../../../shared/ztc-bots/pelago-delegation-question-contract'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import type { PelagoGovernanceProposalRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import { normalizeBotOrg } from '../../../shared/ztc-bots/pelago-org-tree'
import { isTaskInTrouble, isTroubleOpen } from '../../../shared/ztc-bots/pelago-owner-attention'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineRun
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { PelagoWorkflowDraft } from '../../../shared/ztc-bots/pelago-workflow-plan'
import type { PelagoDigestLocale } from '../../../shared/ztc-bots/pelago-operating-digest-rpc'
import {
  COMPANY_OVERVIEW_COPY,
  fillOverviewCopy,
  formatOverviewDuration
} from './pelago-company-overview-copy'
import { cleanText } from './pelago-operating-digest-context'
import type {
  OverviewApprovalItem,
  OverviewApprovalKind,
  OverviewApprovalsSection,
  OverviewDelegationItem,
  OverviewDelegationsSection
} from './pelago-company-overview-types'

export const OVERVIEW_MAX_EXAMPLES = 5
const FAILED_DELEGATION_WINDOW_MS = 7 * 24 * 60 * 60 * 1000

export type OverviewScopeFilter = {
  isCompanyWide: boolean
  subordinateIds: ReadonlySet<string>
  subordinateNames: ReadonlySet<string>
  subordinateDeptNames: ReadonlySet<string>
  botNameById: ReadonlyMap<string, string>
  secrets: readonly string[]
  now: number
  windowStart: number
  locale: PelagoDigestLocale
}

export const overviewNameOf = (botId: string | null | undefined, scope: OverviewScopeFilter): string =>
  (botId ? scope.botNameById.get(botId) : undefined) ??
  botId ??
  COMPANY_OVERVIEW_COPY[scope.locale].builder.systemName

export const overviewSafeText = (
  raw: string | null | undefined,
  scope: OverviewScopeFilter,
  max = 100
): string => cleanText(raw, scope.secrets, max)

export function formatShortWait(ms: number, locale: PelagoDigestLocale = 'en'): string {
  return formatOverviewDuration(ms, locale, { minimumOneMinute: true })
}

export function pipelineInOverviewScope(
  pipelineId: string,
  initiatedByBotId: string | null | undefined,
  pipelinesById: ReadonlyMap<string, PelagoPipelineDefinition>,
  scope: OverviewScopeFilter
): boolean {
  if (scope.isCompanyWide) { return true }
  if (initiatedByBotId && scope.subordinateIds.has(initiatedByBotId)) { return true }
  const ownerId = pipelinesById.get(pipelineId)?.ownerBotId
  return Boolean(ownerId && scope.subordinateIds.has(ownerId))
}

function readGatePipelineId(payloadJson: string): string | null {
  try {
    const parsed = JSON.parse(payloadJson) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const id = (parsed as { pipelineId?: unknown }).pipelineId
      if (typeof id === 'string' && id.trim()) {
        return id.trim()
      }
    }
  } catch {
    // Ignore malformed payload JSON and fall back to run lookup.
  }
  return null
}

export function buildApprovalsSection(input: {
  pendingProposals: readonly PelagoGovernanceProposalRecord[]
  externalCliAsks: readonly UnifiedApprovalAsk[]
  workflowDrafts: readonly PelagoWorkflowDraft[]
  pipelineRuns: readonly PelagoPipelineRun[]
  pipelinesById: ReadonlyMap<string, PelagoPipelineDefinition>
  ownerQuestions?: readonly PelagoDelegationQuestionRecord[]
  scope: OverviewScopeFilter
}): OverviewApprovalsSection {
  const { scope, pipelinesById } = input
  const runsById = new Map(input.pipelineRuns.map((run) => [run.runId, run]))
  const items: OverviewApprovalItem[] = []
  const coveredRunIds = new Set<string>()
  const coveredProposalIds = new Set<string>()

  for (const proposal of input.pendingProposals) {
    const isGate = proposal.action === 'pipeline.gate_approval'
    const matchedRun = isGate ? runsById.get(proposal.targetId) : undefined
    const gatePipelineId = isGate
      ? (matchedRun?.pipelineId ?? readGatePipelineId(proposal.payloadJson) ?? proposal.targetId)
      : proposal.targetId
    const gateInitiator = isGate
      ? (matchedRun?.initiatedByBotId ?? (proposal.actorBotId !== 'system' ? proposal.actorBotId : undefined))
      : proposal.actorBotId
    const inScope = scope.isCompanyWide ||
      scope.subordinateIds.has(proposal.actorBotId) ||
      (isGate && pipelineInOverviewScope(gatePipelineId, gateInitiator, pipelinesById, scope))
    if (!inScope) { continue }
    // Align labels with UI: exec.* and company settings are approval; company_tool.save and workflow drafts are confirmation; gates are workflow_gate.
    const kind: OverviewApprovalKind = isGate
      ? 'workflow_gate'
      : proposal.action === 'company_tool.save'
        ? 'confirmation'
        : 'approval'
    if (isGate) {
      coveredRunIds.add(proposal.targetId)
    }
    coveredProposalIds.add(proposal.proposalId)
    const actorDisplay = isGate
      ? (gateInitiator ? overviewNameOf(gateInitiator, scope) : proposal.actorBotName)
      : (overviewNameOf(proposal.actorBotId, scope) || proposal.actorBotName)
    items.push({
      id: proposal.proposalId,
      kind,
      who: overviewSafeText(actorDisplay, scope, 40),
      what: overviewSafeText(proposal.summary || proposal.action, scope, 100),
      createdAt: proposal.createdAt,
      ...(isGate ? { command: `pelago bot pipeline status ${proposal.targetId}` } : {})
    })
  }

  for (const ask of input.externalCliAsks) {
    if (!scope.isCompanyWide && (!ask.botId || !scope.subordinateIds.has(ask.botId))) { continue }
    items.push({
      id: ask.askId,
      kind: 'approval',
      who: overviewSafeText(
        ask.botName || (ask.botId ? overviewNameOf(ask.botId, scope) : ask.agent || 'CLI'),
        scope,
        40
      ),
      what: overviewSafeText(ask.title || ask.toolName, scope, 100),
      createdAt: ask.createdAt
    })
  }

  for (const draft of input.workflowDrafts) {
    if (!scope.isCompanyWide && !scope.subordinateIds.has(draft.createdByBotId)) { continue }
    const what = fillOverviewCopy(COMPANY_OVERVIEW_COPY[scope.locale].builder.workflowPlanWhat, {
      name: draft.name
    })
    items.push({
      id: draft.pipelineId,
      kind: 'confirmation',
      who: overviewSafeText(overviewNameOf(draft.createdByBotId, scope), scope, 40),
      what: overviewSafeText(what, scope, 100),
      createdAt: draft.updatedAt,
      command: `pelago bot pipeline show ${draft.pipelineId}`
    })
  }

  for (const run of input.pipelineRuns) {
    if (
      run.status !== 'input-required' ||
      (run.pausedReason !== 'human_approval' && run.pausedReason !== 'gate_escalated')
    ) {
      continue
    }
    if (
      coveredRunIds.has(run.runId) ||
      (run.cursor.pendingApprovalProposalId && coveredProposalIds.has(run.cursor.pendingApprovalProposalId))
    ) {
      continue
    }
    if (!pipelineInOverviewScope(run.pipelineId, run.initiatedByBotId, pipelinesById, scope)) { continue }
    items.push({
      id: run.runId,
      kind: 'workflow_gate',
      who: overviewSafeText(
        run.initiatedByBotId ? overviewNameOf(run.initiatedByBotId, scope) : run.pipelineName,
        scope,
        40
      ),
      what: overviewSafeText(run.pipelineName, scope, 100),
      createdAt: run.updatedAt,
      command: `pelago bot pipeline status ${run.runId}`
    })
  }

  for (const q of input.ownerQuestions ?? []) {
    if (q.status !== 'open' || q.currentTargetBotId !== null) { continue }
    if (!scope.isCompanyWide && q.askerBotId && !scope.subordinateIds.has(q.askerBotId)) { continue }
    items.push({
      id: q.questionId,
      kind: 'confirmation',
      who: overviewSafeText(overviewNameOf(q.askerBotId, scope), scope, 40),
      what: overviewSafeText(q.questionText, scope, 100),
      createdAt: q.createdAt,
      command: `pelago bot delegation answer ${q.questionId} --text "..."`
    })
  }

  items.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
  const counts: Record<OverviewApprovalKind, number> = { approval: 0, confirmation: 0, workflow_gate: 0 }
  for (const item of items) { counts[item.kind] += 1 }
  const oldestWaitMs = items.length > 0 ? Math.max(0, scope.now - items[0]!.createdAt) : null
  return { total: items.length, counts, oldestWaitMs, items: items.slice(0, OVERVIEW_MAX_EXAMPLES) }
}

export function buildDelegationsSection(
  delegations: readonly PelagoDelegationRecord[],
  scope: OverviewScopeFilter
): OverviewDelegationsSection {
  const inProgress: OverviewDelegationItem[] = []
  const toResume: OverviewDelegationItem[] = []
  const overdue: OverviewDelegationItem[] = []
  const awaitingAcceptance: OverviewDelegationItem[] = []
  const recentFailed: { item: OverviewDelegationItem; at: number }[] = []
  let olderFailedCount = 0

  const scoped = delegations
    .filter((d) => scope.isCompanyWide || scope.subordinateIds.has(d.assigneeBotId))
    .toSorted((a, b) => a.lastActivityAt - b.lastActivityAt)

  for (const d of scoped) {
    if (isTaskInTrouble(d) && !isTroubleOpen(d)) {
      continue
    }
    const base: OverviewDelegationItem = {
      delegationId: d.delegationId,
      assignee: overviewSafeText(overviewNameOf(d.assigneeBotId, scope), scope, 40),
      title: overviewSafeText(d.title, scope, 90)
    }
    const waitingAnswer = d.liveProgress?.source === 'waiting_answer'
    if (isDelegationToResume(d)) {
      toResume.push({ ...base, detail: d.liveProgress!.note })
    } else if (
      !waitingAnswer &&
      (d.status === 'stalled' ||
        (isDelegationOpen(d) &&
          scope.now - d.lastActivityAt - (d.waitingPausedMs ?? 0) >= d.timeoutMs))
    ) {
      const wait = formatShortWait(Math.max(0, scope.now - d.lastActivityAt), scope.locale)
      overdue.push({
        ...base,
        detail: fillOverviewCopy(COMPANY_OVERVIEW_COPY[scope.locale].builder.silentPrefix, { wait })
      })
    } else if (isDelegationOpen(d)) {
      const elapsed = formatOverviewDuration(Math.max(0, scope.now - d.createdAt), scope.locale)
      const note =
        d.liveProgress?.note && d.liveProgress.source !== 'status'
          ? overviewSafeText(d.liveProgress.note, scope, 60)
          : d.progressNote
            ? overviewSafeText(d.progressNote, scope, 60)
            : ''
      const builderCopy = COMPANY_OVERVIEW_COPY[scope.locale].builder
      const waitName =
        d.liveProgress?.waitingOnName ??
        (d.liveProgress?.waitingOnKind === 'owner_answer' ? builderCopy.ownerWaitTarget : null)
      const waitPart =
        waitName && !note.includes(waitName)
          ? fillOverviewCopy(builderCopy.waitingOnName, { name: waitName })
          : ''
      const detail = [note, elapsed, waitPart].filter(Boolean).join(' · ')
      inProgress.push(detail ? { ...base, detail } : base)
    } else if (d.status === 'submitted') {
      awaitingAcceptance.push(base)
    } else if (d.status === 'failed' || d.status === 'escalated') {
      const activityAt = Math.max(d.lastActivityAt, d.updatedAt)
      if (scope.now - activityAt <= FAILED_DELEGATION_WINDOW_MS) {
        const err = overviewSafeText(d.lastError, scope, 70)
        recentFailed.push({ at: activityAt, item: { ...base, ...(err ? { detail: err } : {}) } })
      } else {
        olderFailedCount += 1
      }
    }
  }
  recentFailed.sort((a, b) => b.at - a.at)
  return {
    inProgress: { total: inProgress.length, items: inProgress.slice(0, OVERVIEW_MAX_EXAMPLES) },
    toResume: { total: toResume.length, items: toResume.slice(0, OVERVIEW_MAX_EXAMPLES) },
    overdue: { total: overdue.length, items: overdue.slice(0, OVERVIEW_MAX_EXAMPLES) },
    awaitingAcceptance: { total: awaitingAcceptance.length, items: awaitingAcceptance.slice(0, OVERVIEW_MAX_EXAMPLES) },
    failed: { total: recentFailed.length, items: recentFailed.slice(0, OVERVIEW_MAX_EXAMPLES).map((e) => e.item) },
    olderFailedCount
  }
}

export function resolveSubordinateDepartmentNames(
  allBots: readonly Bot[],
  subordinateIds: ReadonlySet<string>,
  departments: readonly PelagoDepartmentRecord[]
): Set<string> {
  const deptById = new Map(departments.map((d) => [d.deptId, d.name]))
  const names = new Set<string>()
  for (const dept of departments) {
    if (dept.headBotId && subordinateIds.has(dept.headBotId)) {
      names.add(dept.name)
    }
  }
  for (const bot of allBots) {
    if (!subordinateIds.has(bot.id)) { continue }
    const org = normalizeBotOrg(bot)
    if (org.departmentId && deptById.has(org.departmentId)) {
      names.add(deptById.get(org.departmentId)!)
    }
    if (org.department) {
      names.add(org.department)
    }
  }
  return names
}
