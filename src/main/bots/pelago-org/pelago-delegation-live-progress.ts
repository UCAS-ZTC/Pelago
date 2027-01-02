// Honest, localized live-progress derivation for delegations with O(1) cursor-cached journal tool reads.
import type { Bot } from '../../../shared/bot-types'
import { BoundedMap } from '../../../shared/collections/bounded-map'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDelegationLiveProgress, PelagoDelegationQuestionRecord } from '../../../shared/ztc-bots/pelago-delegation-question-contract'
import type { PelagoGovernanceProposalRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoDigestLocale } from '../../../shared/ztc-bots/pelago-operating-digest-rpc'
import type { JournalLatestToolActivity } from '../../native-chat/agent-session-journal/journal-domain-latest-tool-activity'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { collectActiveModelFabricVaultSecrets } from '../../pelago-direct/pelago-direct-model-catalog'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { fillOverviewCopy } from './pelago-company-overview-copy'
import { DELEGATION_PROGRESS_COPY, formatProgressNoteWithAge } from './pelago-delegation-progress-copy'
import { describeJournalToolActivity } from './pelago-delegation-tool-activity'
import { openProposalByTask, ownerWaitsBelow } from './pelago-owner-waits-below'
import { progressToResume } from './pelago-delegation-resume-progress'
import { readTasksToResume } from './pelago-tasks-to-resume'
import { resolveHostDigestLocale } from './pelago-operating-digest-labels'

type CachedToolActivity = {
  epoch: string
  sequence: number
  activity: JournalLatestToolActivity | null
}

const toolActivityCache = new BoundedMap<string, CachedToolActivity>({ maxEntries: 256 })

export function clearToolActivityCacheForTests(): void {
  toolActivityCache.clear()
}

/** O(1) cached read of the newest running or recent tool-call / diff item for a session. */
export async function readRecentSessionToolActivity(
  sessionId: string | null | undefined,
  locale: PelagoDigestLocale = 'en'
): Promise<{ note: string; updatedAt: number } | null> {
  if (!sessionId?.trim()) {
    return null
  }
  const host = getStructuredAgentSessionHost()
  if (!host || !host.hasSession(sessionId)) {
    return null
  }
  try {
    const { journal } = await host.conversation(sessionId)
    const cursor = typeof journal.cursor === 'function' ? journal.cursor() : null
    const cached = toolActivityCache.get(sessionId)
    let activity: JournalLatestToolActivity | null
    if (cursor && cached && cached.epoch === cursor.epoch && cached.sequence === cursor.sequence) {
      activity = cached.activity
    } else if (typeof journal.reads?.latestToolActivity === 'function') {
      activity = await journal.reads.latestToolActivity()
      if (cursor) {
        toolActivityCache.set(sessionId, {
          epoch: cursor.epoch,
          sequence: cursor.sequence,
          activity
        })
      }
    } else {
      return null
    }
    if (!activity) {
      return null
    }
    const note = describeJournalToolActivity(activity, locale)
    if (!note) {
      return null
    }
    return { note, updatedAt: activity.observedAt }
  } catch {
    return null
  }
}

function botLabel(botId: string | null, botNameById: ReadonlyMap<string, string>): string | null {
  if (!botId) {
    return null
  }
  return botNameById.get(botId) ?? botId
}

function settledStatusNote(
  status: PelagoDelegationRecord['status'],
  copy: (typeof DELEGATION_PROGRESS_COPY)[PelagoDigestLocale]
): string | null {
  switch (status) {
    case 'submitted':
      return copy.statusSubmitted
    case 'accepted':
      return copy.statusAccepted
    case 'canceled':
      return copy.statusCanceled
    case 'failed':
      return copy.statusFailed
    default:
      return null
  }
}

export function computeDelegationLiveProgress(args: {
  delegation: PelagoDelegationRecord
  botNameById: ReadonlyMap<string, string>
  openUpwardQuestion?: PelagoDelegationQuestionRecord | null
  pendingProposal?: PelagoGovernanceProposalRecord | null
  openChildren?: readonly PelagoDelegationRecord[]
  /** Not begun yet: it builds on what these are still at work on. */
  waitsFor?: readonly string[]
  ownerWaitBelow?: Omit<PelagoDelegationLiveProgress, 'elapsedMs'>
  toolActivity?: { note: string; updatedAt: number } | null
  scrub?: (s: string) => string
  locale?: PelagoDigestLocale
  now: number
}): PelagoDelegationLiveProgress {
  const { delegation, botNameById, openUpwardQuestion, pendingProposal, openChildren = [], waitsFor = [], toolActivity, now } = args
  const locale = args.locale ?? 'en'
  const copy = DELEGATION_PROGRESS_COPY[locale]
  const scrub = args.scrub ?? ((s: string) => s)
  const elapsedMs = Math.max(0, now - delegation.createdAt)

  if (openUpwardQuestion && openUpwardQuestion.status === 'open') {
    const targetName = botLabel(openUpwardQuestion.currentTargetBotId, botNameById)
    const waitingOnKind = openUpwardQuestion.currentTargetBotId ? 'answer' : 'owner_answer'
    const shortQ = scrub(openUpwardQuestion.questionText).replace(/\s+/g, ' ').trim().slice(0, 100)
    const note = targetName
      ? fillOverviewCopy(copy.waitingAnswerEmployee, { name: targetName, question: shortQ })
      : fillOverviewCopy(copy.waitingAnswerOwner, { question: shortQ })
    return {
      note,
      updatedAt: openUpwardQuestion.updatedAt,
      source: 'waiting_answer',
      waitingOnKind,
      waitingOnBotId: openUpwardQuestion.currentTargetBotId,
      waitingOnName: targetName,
      waitingSinceAt: openUpwardQuestion.createdAt,
      openQuestionId: openUpwardQuestion.questionId,
      openQuestionText: shortQ,
      elapsedMs
    }
  }

  if (pendingProposal && pendingProposal.status === 'pending') {
    const approverName = botLabel(pendingProposal.approverBotId ?? null, botNameById)
    return {
      note: approverName
        ? fillOverviewCopy(copy.waitingApprovalManager, { name: approverName })
        : copy.waitingApprovalOwner,
      updatedAt: pendingProposal.createdAt,
      source: 'waiting_approval',
      waitingOnKind: 'approval',
      waitingOnBotId: pendingProposal.approverBotId ?? null,
      waitingOnName: approverName,
      waitingSinceAt: pendingProposal.createdAt,
      elapsedMs
    }
  }

  // Handed in or over: what the employee last noted while working no longer says where the task stands.
  const statusNote = settledStatusNote(delegation.status, copy)
  if (statusNote) {
    return { note: statusNote, updatedAt: delegation.lastActivityAt, source: 'status', elapsedMs }
  }
  if (args.ownerWaitBelow) {
    return { ...args.ownerWaitBelow, elapsedMs }
  }

  if (waitsFor.length > 0) {
    const names = [...new Set(waitsFor)].map((id) => botLabel(id, botNameById) ?? id).join(', ')
    return {
      note: fillOverviewCopy(copy.waitingSubordinate, { names }),
      updatedAt: delegation.lastActivityAt,
      source: 'waiting_subordinate',
      waitingOnKind: 'subordinate',
      waitingOnBotId: waitsFor[0]!,
      waitingOnName: names,
      waitingSinceAt: delegation.createdAt,
      elapsedMs
    }
  }

  const activeChildren = openChildren.filter(
    (c) => c.status === 'assigned' || c.status === 'in_progress' || c.status === 'rejected'
  )
  const childWaitNames = activeChildren
    .map((c) => botLabel(c.assigneeBotId, botNameById) ?? c.assigneeBotId)
    .filter((v, idx, arr) => arr.indexOf(v) === idx)
    .slice(0, 3)
  const childWaitMeta =
    childWaitNames.length > 0
      ? {
          waitingOnKind: 'subordinate' as const,
          waitingOnBotId: activeChildren[0]!.assigneeBotId,
          waitingOnName: childWaitNames.join(', '),
          waitingSinceAt: activeChildren[0]!.createdAt
        }
      : {}

  const rawExplicit = delegation.progressNote?.trim() ?? ''
  const explicitAt = delegation.progressUpdatedAt ?? delegation.lastActivityAt
  const toolAt = toolActivity?.updatedAt ?? 0

  // Compare freshness: if a tool call ran more recently than the employee's last explicit progress note, prefer it.
  const toolBeatsExplicit = Boolean(toolActivity && (!rawExplicit || toolAt > explicitAt))
  if (rawExplicit && !toolBeatsExplicit) {
    const baseNote = scrub(rawExplicit).slice(0, 200)
    return {
      note: formatProgressNoteWithAge(baseNote, explicitAt, now, locale),
      updatedAt: explicitAt,
      source: 'explicit',
      ...childWaitMeta,
      elapsedMs
    }
  }

  const latestChildCreatedAt = activeChildren.reduce(
    (max, child) => Math.max(max, child.createdAt),
    0
  )
  if (activeChildren.length > 0 && (!toolActivity || latestChildCreatedAt >= toolAt)) {
    const names = childWaitNames.join(', ')
    return {
      note: fillOverviewCopy(copy.waitingSubordinate, { names }),
      updatedAt: activeChildren[0]!.lastActivityAt,
      source: 'waiting_subordinate',
      ...childWaitMeta,
      elapsedMs
    }
  }

  if (toolActivity) {
    const baseNote = scrub(toolActivity.note)
    return {
      note: formatProgressNoteWithAge(baseNote, toolActivity.updatedAt, now, locale),
      updatedAt: toolActivity.updatedAt,
      source: 'tool_activity',
      ...childWaitMeta,
      elapsedMs
    }
  }

  // Active tasks with no real progress leave note empty so cards/overviews omit filler copy.
  const fallbackNote =
    delegation.status === 'escalated'
      ? copy.statusEscalated
      : delegation.status === 'stalled'
        ? copy.statusStalled
        : ''
  return { note: fallbackNote, updatedAt: delegation.lastActivityAt, source: 'status', elapsedMs }
}

export async function enrichDelegationsWithLiveProgress(
  runtime: OrcaRuntimeService,
  delegations: readonly PelagoDelegationRecord[],
  now = Date.now(),
  localeOverride?: PelagoDigestLocale
): Promise<PelagoDelegationRecord[]> {
  if (delegations.length === 0) {
    return []
  }
  const locale = localeOverride ?? resolveHostDigestLocale(runtime)
  const bots: readonly Bot[] = runtime.bots?.list?.() ?? []
  const botNameById = new Map(bots.map((b) => [b.id, b.name]))
  const [openQuestions, pendingProposals, vaultSecrets, tasksBefore, toResume] = await Promise.all([
    runtime.pelagoOrg
      .listDelegationQuestions?.({ openOnly: true, direction: 'upward', limit: 200 })
      .catch(() => []) ?? Promise.resolve([]),
    runtime.pelagoOrg.listProposals?.('pending', 200).catch(() => []) ?? Promise.resolve([]),
    collectActiveModelFabricVaultSecrets().catch(() => []),
    runtime.pelagoOrg.listTaskWaits?.().catch(() => []) ?? Promise.resolve([]),
    readTasksToResume(runtime)
  ])
  const scrub = (s: string) => scrubDirectToolText(s, vaultSecrets)
  const questionByDel = new Map<string, PelagoDelegationQuestionRecord>()
  for (const q of openQuestions) {
    if (q.delegationId && !questionByDel.has(q.delegationId)) {
      questionByDel.set(q.delegationId, q)
    }
  }
  const proposalByDel = openProposalByTask(pendingProposals)
  const waits = { tasks: delegations, questions: openQuestions, proposals: pendingProposals }
  const waitsBelow = ownerWaitsBelow(waits, botNameById, locale)
  const childrenByParent = new Map<string, PelagoDelegationRecord[]>()
  for (const d of delegations) {
    if (d.parentDelegationId) {
      const list = childrenByParent.get(d.parentDelegationId) ?? []
      list.push(d)
      childrenByParent.set(d.parentDelegationId, list)
    }
  }

  return Promise.all(
    delegations.map(async (delegation) => {
      const openQ = questionByDel.get(delegation.delegationId) ?? null
      const pendingP = proposalByDel.get(delegation.delegationId) ?? null
      const children = childrenByParent.get(delegation.delegationId) ?? []
      const isActive =
        delegation.status === 'assigned' ||
        delegation.status === 'in_progress' ||
        delegation.status === 'rejected'
      // Always check O(1) cursor-cached tool activity for active tasks so fresher tool calls beat stale progressNote.
      const toolActivity =
        !openQ && !pendingP && isActive
          ? await readRecentSessionToolActivity(delegation.assigneeSessionId, locale)
          : null
      const liveProgress = computeDelegationLiveProgress({
        delegation,
        botNameById,
        openUpwardQuestion: openQ,
        pendingProposal: pendingP,
        openChildren: children,
        waitsFor: tasksBefore.filter((one) => one.delegationId === delegation.delegationId).map(({ botId }) => botId),
        ownerWaitBelow: waitsBelow.get(delegation.delegationId),
        toolActivity,
        scrub,
        locale,
        now
      })
      return { ...delegation, liveProgress: progressToResume(liveProgress, toResume.get(delegation.delegationId), botNameById, locale) }
    })
  )
}
