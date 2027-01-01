// Core execution of delegation_ask across Pelago Direct, Antigravity, and Codex.
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type {
  PelagoDelegationQuestionHop,
  PelagoDelegationQuestionRecord
} from '../../../shared/ztc-bots/pelago-delegation-question-contract'
import { isOrgAncestor } from '../../../shared/ztc-bots/pelago-org-tree'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import {
  didDelegationReadExternalContent,
  hasTurnReadExternalContent,
  markDelegationReadExternalContent
} from '../../pelago-direct/pelago-direct-turn-external-reads'
import { BOT_ORCA_CLI } from '../bot-cli-command'
import { callsPelagoTools } from '../ztc-shared/pelago-calls-tools'
import {
  cleanQuestionOptions,
  forwardOpenQuestionUpward,
  matchPriorDelegationQuestion,
  tryAutoForwardMatchingChildQuestion
} from './pelago-delegation-question-forward'
import {
  collectQuestionCycleBlockedBotIds,
  detectApprovalRequestInQuestion,
  normalizeQuestionForDedup
} from './pelago-delegation-question-guards'
import {
  deliverQuestionToCurrentTargetOrEscalate,
  resolveNextUpwardTarget,
  resolveOriginOwnerSessionId
} from './pelago-delegation-question-routing'
import {
  askAssigneeDownward,
  askUpwardForPipelineStep,
  questionTargetDisplayName
} from './pelago-delegation-question-subflows'
import { noteTurnAsks } from './pelago-delegation-answer-behind-turn'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'
import { RECOVERABLE_DELEGATION_STATUSES } from './pelago-delegation-wake'

export {
  answerDelegationQuestion,
  type AnswerDelegationQuestionResult
} from './pelago-delegation-question-answer'
export { recordDelegationProgress } from './pelago-delegation-question-forward'

const RECOVERABLE_SET = new Set<string>(RECOVERABLE_DELEGATION_STATUSES)

export type AskDelegationQuestionResult = {
  ok: boolean
  redirectedToApproval?: boolean
  redirectedToNeedsOwner?: boolean
  deduplicated?: boolean
  alreadyOpen?: boolean
  reusedAnswer?: boolean
  escalated?: boolean
  cycleBroken?: boolean
  direction?: 'upward' | 'downward'
  question?: PelagoDelegationQuestionRecord
  answerText?: string | null
  waitingOn?: string | null
  message: string
}

export async function askDelegationQuestion(
  deps: PelagoSupervisorDeps,
  now: number,
  input: {
    callerBot: Bot | null
    callerSessionId?: string
    delegationId?: string
    questionId?: string
    question: string
    options?: readonly string[]
  }
): Promise<AskDelegationQuestionResult> {
  const store = deps.store()
  const bots = deps.listBots()
  const departments = deps.listDepartments ? await deps.listDepartments() : undefined
  const vaultSecrets = deps.collectVaultSecrets
    ? await deps.collectVaultSecrets().catch(() => [])
    : []
  const scrub = (s: string) => scrubDirectToolText(s, vaultSecrets)
  const safeQuestion = scrub(input.question).trim()
  if (!safeQuestion) {
    throw new Error('Question text cannot be empty.')
  }
  const safeOptions = cleanQuestionOptions(input.options, scrub)
  const callerAgent = input.callerBot?.agent ?? 'pelago-direct'

  const approvalHint = detectApprovalRequestInQuestion(safeQuestion, callerAgent, input.callerSessionId)
  if (input.callerBot && input.callerSessionId && deps.checkBlockedApprovalForQuestion) {
    const blocked = await deps
      .checkBlockedApprovalForQuestion({
        bot: input.callerBot,
        sessionId: input.callerSessionId,
        question: safeQuestion
      })
      .catch(() => null)
    if (blocked?.blocked) {
      return { ok: false, redirectedToApproval: true, message: blocked.message }
    }
  }
  const withHint = (msg: string): string =>
    approvalHint ? `${msg}\n${approvalHint.reminder}` : msg
  const callerTainted = Boolean(
    input.callerSessionId && hasTurnReadExternalContent(input.callerSessionId)
  )

  if (input.questionId) {
    return forwardOpenQuestionUpward(deps, now, {
      callerBot: input.callerBot,
      questionId: input.questionId,
      safeQuestion,
      callerTainted,
      bots
    })
  }

  if (input.callerSessionId) {
    noteTurnAsks(input.callerSessionId)
  }
  let targetDelegation: PelagoDelegationRecord | null = null
  if (input.delegationId) {
    targetDelegation = await store.getDelegation(input.delegationId)
    if (!targetDelegation) {
      throw new Error(`Delegation not found: ${input.delegationId}`)
    }
    if (!RECOVERABLE_SET.has(targetDelegation.status)) {
      throw new Error('This task has already ended and cannot accept new questions.')
    }
    const isAssignee = Boolean(input.callerBot && targetDelegation.assigneeBotId === input.callerBot.id)
    const isIssuerOrAncestor =
      (!input.callerBot && targetDelegation.issuerBotId === null) ||
      (input.callerBot !== null &&
        (targetDelegation.issuerBotId === input.callerBot.id ||
          isOrgAncestor(bots, input.callerBot.id, targetDelegation.assigneeBotId, departments)))
    if (!isAssignee && isIssuerOrAncestor) {
      return askAssigneeDownward(deps, now, {
        delegation: targetDelegation,
        callerBot: input.callerBot,
        callerSessionId: input.callerSessionId ?? null,
        safeQuestion,
        safeOptions,
        callerTainted,
        bots
      })
    }
    if (!isAssignee) {
      throw new Error('You can only ask questions on your own active task or a task you issued.')
    }
  }

  if (!input.callerBot) {
    throw new Error('Specify a delegation ID when asking an employee a follow-up question.')
  }

  const forwardedChild = await tryAutoForwardMatchingChildQuestion(deps, now, {
    callerBot: input.callerBot,
    safeQuestion,
    safeOptions,
    callerTainted,
    bots
  })
  if (forwardedChild) {
    return forwardedChild
  }

  if (!targetDelegation && input.callerSessionId) {
    const found = await store.findActiveDelegationBySession(input.callerSessionId)
    if (found && found.assigneeBotId === input.callerBot.id && RECOVERABLE_SET.has(found.status)) {
      targetDelegation = found
    }
  }

  if (!targetDelegation) {
    const pipeStep = input.callerSessionId
      ? await deps.findActivePipelineStepBySession?.(input.callerSessionId).catch(() => null)
      : null
    if (pipeStep) {
      const pipeRes = await askUpwardForPipelineStep(deps, now, {
        callerBot: input.callerBot,
        callerSessionId: input.callerSessionId!,
        step: pipeStep,
        safeQuestion,
        safeOptions,
        callerTainted,
        bots,
        departments
      })
      return { ...pipeRes, message: withHint(pipeRes.message) }
    }
    const isScheduled = Boolean(
      input.callerSessionId && deps.isScheduledAutomationSession?.(input.callerSessionId)
    )
    if (isScheduled) {
      const how =
        callsPelagoTools(callerAgent, input.callerSessionId)
          ? 'call `run_result` with `result: "needs-owner"` and a short `summary`'
          : `run \`${BOT_ORCA_CLI} bot run-result --result needs-owner --summary "<what needs the owner>"\``
      return {
        ok: false,
        redirectedToNeedsOwner: true,
        message: `Scheduled tasks have no delegator to ask. Use the existing owner hand-off instead: ${how}.`
      }
    }
    throw new Error('You can only ask a question while working on an active delegated task or workflow step.')
  }

  const priorHit = await matchPriorDelegationQuestion(
    deps,
    targetDelegation.delegationId,
    safeQuestion,
    safeOptions,
    bots
  )
  if (priorHit) {
    return priorHit
  }

  const readExternalContent = Boolean(
    callerTainted ||
      didDelegationReadExternalContent(targetDelegation.delegationId) ||
      (targetDelegation.assigneeSessionId &&
        hasTurnReadExternalContent(targetDelegation.assigneeSessionId))
  )
  if (readExternalContent) {
    markDelegationReadExternalContent(targetDelegation.delegationId)
  }

  const originOwnerSessionId = await resolveOriginOwnerSessionId(deps, targetDelegation, bots)
  const allOpen = await store.listDelegationQuestions({ openOnly: true, limit: 200 })
  const blocked = collectQuestionCycleBlockedBotIds({
    askerBotId: input.callerBot.id,
    openQuestions: allOpen
  })
  const directIssuerBlocked = Boolean(
    targetDelegation.issuerBotId && blocked.has(targetDelegation.issuerBotId)
  )
  const initialTarget = await resolveNextUpwardTarget({
    deps,
    bots,
    departments,
    currentDelegationId: targetDelegation.delegationId,
    currentBotId: input.callerBot.id,
    askerBotId: input.callerBot.id,
    blockedBotIds: blocked,
    originOwnerSessionId
  })

  const firstHop: PelagoDelegationQuestionHop = {
    botId: initialTarget.targetBot?.id ?? null,
    sessionId: initialTarget.targetSessionId,
    delegationId: initialTarget.targetDelegationId,
    askedAt: now,
    ...(directIssuerBlocked ? { escalatedReason: 'cycle_detected' } : {})
  }
  const created = await store.createDelegationQuestion(
    {
      direction: 'upward',
      sourceKind: 'delegation',
      delegationId: targetDelegation.delegationId,
      taskTitle: targetDelegation.title,
      askerBotId: input.callerBot.id,
      askerSessionId: input.callerSessionId ?? targetDelegation.assigneeSessionId,
      questionText: safeQuestion,
      questionNorm: normalizeQuestionForDedup(safeQuestion),
      options: safeOptions,
      readExternalContent,
      currentTargetBotId: initialTarget.targetBot?.id ?? null,
      currentTargetSessionId: initialTarget.targetSessionId,
      currentDelegationId: initialTarget.targetDelegationId,
      originOwnerSessionId,
      hopChain: [firstHop],
      targetAssignedAt: now
    },
    now
  )

  // Preserve lastActivityAt and start waitingStartedAt only on the first open question (never double-count).
  const updatedDel =
    (await store.updateDelegation(
      targetDelegation.delegationId,
      {
        status: 'in_progress',
        stallNotifiedAt: null,
        lastActivityAt: targetDelegation.lastActivityAt,
        waitingStartedAt: targetDelegation.waitingStartedAt ?? now
      },
      now,
      RECOVERABLE_DELEGATION_STATUSES
    )) ?? targetDelegation
  const delivered = await deliverQuestionToCurrentTargetOrEscalate(deps, created, now, {
    escalationNote: directIssuerBlocked
      ? 'Routed past a mutual waiting loop so nobody waits in circles.'
      : null
  })
  await deps.syncDelegationBriefingCard?.(updatedDel).catch(() => undefined)
  const waitingOn = questionTargetDisplayName(bots, delivered.currentTargetBotId)
  return {
    ok: true,
    cycleBroken: directIssuerBlocked,
    direction: 'upward',
    question: delivered,
    waitingOn,
    message: withHint(
      `Question sent to ${waitingOn}. Task stays in progress while waiting - finish any unaffected parts, then pause for the answer.`
    )
  }
}
