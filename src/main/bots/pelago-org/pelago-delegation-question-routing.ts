// Question target resolution and single-hop upward escalation across delegation and org trees.
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type {
  PelagoDelegationQuestionHop,
  PelagoDelegationQuestionRecord
} from '../../../shared/ztc-bots/pelago-delegation-question-contract'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { PELAGO_MAX_DELEGATION_DEPTH } from '../../../shared/ztc-bots/pelago-org-schema'
import { ancestorBotsOf, findChiefBot } from '../../../shared/ztc-bots/pelago-org-tree'
import { collectQuestionCycleBlockedBotIds } from './pelago-delegation-question-guards'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'

export {
  deliverQuestionToCurrentTargetOrEscalate,
  sendQuestionMessage,
  withdrawQuestionWakesForHops
} from './pelago-delegation-question-delivery'

/** Auto-escalate an unanswered employee question upward after 10 minutes. */
export const QUESTION_ESCALATE_MS = 10 * 60_000

export async function resolveOriginOwnerSessionId(
  deps: PelagoSupervisorDeps,
  delegation: PelagoDelegationRecord | null,
  bots: readonly Bot[]
): Promise<string | null> {
  if (!delegation) {
    return findChiefBot(bots, { activeOnly: true })?.chatSessionId ?? null
  }
  const store = deps.store()
  let root = delegation
  for (let hop = 0; hop < PELAGO_MAX_DELEGATION_DEPTH + 2 && root.parentDelegationId; hop += 1) {
    const parent = await store.getDelegation(root.parentDelegationId).catch(() => null)
    if (!parent) {
      break
    }
    root = parent
  }
  if (root.issuerBotId === null && root.issuerSessionId?.trim()) {
    return root.issuerSessionId.trim()
  }
  const rootIssuer = root.issuerBotId
    ? bots.find((entry) => entry.id === root.issuerBotId) ?? null
    : null
  for (const candidate of [
    root.issuerSessionId,
    rootIssuer?.chatSessionId ?? null,
    findChiefBot(bots, { activeOnly: true })?.chatSessionId ?? null,
    root.assigneeSessionId
  ]) {
    if (candidate?.trim()) {
      return candidate.trim()
    }
  }
  return null
}

export function isQuestionTargetChatReachable(
  deps: PelagoSupervisorDeps,
  bot: Bot | null,
  sessionId: string | null
): boolean {
  if (!bot || bot.paused) {
    return false
  }
  if (!deps.hasSession) {
    return true
  }
  if (sessionId) {
    return deps.hasSession(sessionId)
  }
  return Boolean(bot.chatSessionId && deps.hasSession(bot.chatSessionId))
}

export async function resolveNextUpwardTarget(args: {
  deps: PelagoSupervisorDeps
  bots: readonly Bot[]
  departments: readonly PelagoDepartmentRecord[] | undefined
  currentDelegationId: string | null
  currentBotId: string | null
  askerBotId: string | null
  blockedBotIds: ReadonlySet<string>
  originOwnerSessionId: string | null
}): Promise<{
  targetBot: Bot | null
  targetSessionId: string | null
  targetDelegationId: string | null
}> {
  const { deps, bots, departments, blockedBotIds, originOwnerSessionId } = args
  const store = deps.store()
  let cursorDelId = args.currentDelegationId
  const seenDel = new Set<string>()
  for (let hop = 0; hop < PELAGO_MAX_DELEGATION_DEPTH + 2 && cursorDelId; hop += 1) {
    if (seenDel.has(cursorDelId)) {
      break
    }
    seenDel.add(cursorDelId)
    const del = await store.getDelegation(cursorDelId).catch(() => null)
    if (!del) {
      break
    }
    if (del.issuerBotId === null) {
      return {
        targetBot: null,
        targetSessionId: del.issuerSessionId ?? originOwnerSessionId,
        targetDelegationId: null
      }
    }
    const issuer = bots.find((entry) => entry.id === del.issuerBotId) ?? null
    if (
      issuer &&
      !blockedBotIds.has(issuer.id) &&
      isQuestionTargetChatReachable(deps, issuer, del.issuerSessionId)
    ) {
      return {
        targetBot: issuer,
        targetSessionId: del.issuerSessionId,
        targetDelegationId: del.delegationId
      }
    }
    cursorDelId = del.parentDelegationId
  }

  const anchorBotId = args.currentBotId ?? args.askerBotId
  const ancestors = anchorBotId ? ancestorBotsOf(bots, anchorBotId, departments) : []
  const chief = findChiefBot(bots, { activeOnly: true })
  const candidates = chief ? [...ancestors, chief] : ancestors
  for (const candidate of candidates) {
    if (
      !blockedBotIds.has(candidate.id) &&
      isQuestionTargetChatReachable(deps, candidate, null)
    ) {
      return { targetBot: candidate, targetSessionId: null, targetDelegationId: null }
    }
  }
  return { targetBot: null, targetSessionId: originOwnerSessionId, targetDelegationId: null }
}

export async function advanceQuestionOneHop(
  deps: PelagoSupervisorDeps,
  question: PelagoDelegationQuestionRecord,
  now: number,
  options: { reason: string; note?: string | null; extraExternalTaint?: boolean }
): Promise<PelagoDelegationQuestionRecord | null> {
  const store = deps.store()
  const bots = deps.listBots()
  const departments = deps.listDepartments ? await deps.listDepartments() : undefined
  const openQuestions = await store.listDelegationQuestions({ openOnly: true, limit: 200 })
  const blocked = collectQuestionCycleBlockedBotIds({
    askerBotId: question.askerBotId,
    openQuestions,
    existingHops: question.hopChain
  })
  if (question.currentTargetBotId) {
    blocked.add(question.currentTargetBotId)
  }
  const currentDel = question.currentDelegationId
    ? await store.getDelegation(question.currentDelegationId).catch(() => null)
    : null
  const next = await resolveNextUpwardTarget({
    deps,
    bots,
    departments,
    currentDelegationId: currentDel?.parentDelegationId ?? null,
    currentBotId: question.currentTargetBotId,
    askerBotId: question.askerBotId,
    blockedBotIds: blocked,
    originOwnerSessionId: question.originOwnerSessionId
  })

  if (question.currentTargetBotId) {
    const prevBot = bots.find((entry) => entry.id === question.currentTargetBotId)
    if (prevBot) {
      await deps
        .withdrawQueuedDelegationWakes?.(
          prevBot,
          question.currentTargetSessionId,
          question.questionId
        )
        .catch(() => undefined)
    }
  }

  const nextHop: PelagoDelegationQuestionHop = {
    botId: next.targetBot?.id ?? null,
    sessionId: next.targetSessionId,
    delegationId: next.targetDelegationId,
    askedAt: now,
    escalatedReason: options.reason,
    ...(options.note ? { note: options.note } : {})
  }
  return store.updateDelegationQuestion(
    question.questionId,
    {
      currentTargetBotId: next.targetBot?.id ?? null,
      currentTargetSessionId: next.targetSessionId,
      currentDelegationId: next.targetDelegationId,
      hopChain: [...question.hopChain, nextHop],
      targetAssignedAt: now,
      ...(options.extraExternalTaint ? { readExternalContent: true } : {})
    },
    now,
    ['open']
  )
}
