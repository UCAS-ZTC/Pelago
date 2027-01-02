// Routes built-in engine ask-user tools (Codex, Antigravity, Pelago Direct) through the delegation
// question system when an employee is inside an active delegation, workflow step, or scheduled task.
// Keeps the employee's own chat with the owner untouched so built-in in-chat prompts behave as before.
import { isOrcaSessionId } from '../../../shared/agent-session/identity/orca-session-address'
import { PELAGO_ACTIVE_DELEGATION_STATUSES } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { employeeOfSession } from '../../employee-actions/employee-tool-context'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { canonicalOrcaSessionId } from '../../runtime/orchestration/addressing/session-lineage/canonical-orca-session-id'
import { notesInsteadOfAsking } from './pelago-ask-after-notes'
import {
  companyOf,
  findActivePipelineStepContextForSession
} from './pelago-delegation-question-runtime-deps'
import {
  registerDelegationQuestionWaiter,
  resolveDelegationQuestionWaiter
} from './pelago-delegation-question-waiters'
import { isRunningScheduledTask } from './pelago-unattended-work'

export type BuiltInEmployeeQuestionOutcome =
  | { handled: false }
  | { handled: true; kind: 'answered'; answerText: string }
  | { handled: true; kind: 'refused'; message: string }
  | { handled: true; kind: 'cancelled'; reason: string }

export type BuiltInEmployeeQuestionInput = {
  sessionId: string
  question: string
  options?: readonly string[]
  signal?: AbortSignal
}

const mainChat = (id: string): string => (isOrcaSessionId(id) ? canonicalOrcaSessionId(id) : id)

/** Whether somebody is at work on what was handed out in this chat. Their results come in as messages, and an open card
 *  holds the turn, so nobody would look at them until the card is clicked: two finished files lay there like that. */
async function colleaguesWorkFor(runtime: OrcaRuntimeService, botId: string, sessionId: string): Promise<boolean> {
  const tasks = (await runtime.pelagoOrg.listDelegations?.({ botId, activeOnly: true, limit: 200 }).catch(() => [])) ?? []
  return tasks.some(
    ({ issuerBotId, issuerSessionId, status }) =>
      issuerBotId === botId &&
      PELAGO_ACTIVE_DELEGATION_STATUSES.includes(status) &&
      issuerSessionId !== null &&
      (issuerSessionId === sessionId || mainChat(issuerSessionId) === mainChat(sessionId))
  )
}

const WRITE_IT =
  '[Pelago] No card was opened and nobody was asked yet: colleagues are at work for you, and an open card would hold back their results until your owner clicks it. Write the question with its choices in your message, say what goes on meanwhile, and end your turn. Your owner answers in this chat.'

/**
 * Intercepts a built-in ask-user prompt when the session is executing an assigned delegation,
 * a workflow step, or a scheduled task. Returns `{ handled: false }` in an employee's own chat
 * with the owner or in non-employee sessions so the engine's normal in-chat prompt runs unchanged, unless colleagues
 * are at work for that chat.
 */
export async function routeBuiltInEmployeeQuestion(
  runtime: OrcaRuntimeService,
  input: BuiltInEmployeeQuestionInput
): Promise<BuiltInEmployeeQuestionOutcome> {
  const questionText = input.question.trim()
  if (!questionText) {
    return { handled: false }
  }
  const employee = employeeOfSession(runtime, input.sessionId)
  if (!employee) {
    return { handled: false }
  }

  const [activeDelegation, activePipeline] = await Promise.all([
    runtime.pelagoOrg.findActiveDelegationForSession(input.sessionId).catch(() => null),
    findActivePipelineStepContextForSession(runtime, input.sessionId).catch(() => null)
  ])
  const isScheduled =
    !activeDelegation &&
    !activePipeline &&
    typeof runtime.listAutomationRuns === 'function' &&
    isRunningScheduledTask(runtime, input.sessionId)

  // Employee's own chat with the owner (no active delegation, workflow step, or scheduled run):
  // leave built-in in-chat question cards unchanged.
  if (!activeDelegation && !activePipeline && !isScheduled) {
    const notes = await companyOf(runtime)
      .then((company) =>
        notesInsteadOfAsking({
          bot: employee.bot,
          ...company,
          sessionId: input.sessionId,
          question: questionText
        })
      )
      .catch(() => null)
    if (notes) {
      return { handled: true, kind: 'refused', message: notes }
    }
    return (await colleaguesWorkFor(runtime, employee.bot.id, input.sessionId))
      ? { handled: true, kind: 'refused', message: WRITE_IT }
      : { handled: false }
  }

  const supervisor = runtime.pelagoOrg?.supervisor
  if (!supervisor?.askQuestion) {
    return { handled: false }
  }

  const cleanOptions = (input.options ?? [])
    .map((opt) => opt.trim())
    .filter(Boolean)
    .slice(0, 6)

  const asked = await supervisor.askQuestion({
    callerBot: employee.bot,
    callerSessionId: input.sessionId,
    ...(activeDelegation ? { delegationId: activeDelegation.delegationId } : {}),
    question: questionText,
    ...(cleanOptions.length > 0 ? { options: cleanOptions } : {})
  })

  if (asked.reusedAnswer && asked.answerText) {
    return { handled: true, kind: 'answered', answerText: asked.answerText }
  }
  if (!asked.ok) {
    return { handled: true, kind: 'refused', message: asked.message }
  }
  const created = asked.question
  if (!created) {
    return { handled: true, kind: 'cancelled', reason: 'question_unavailable' }
  }
  if (created.status === 'answered' && created.answerText) {
    return { handled: true, kind: 'answered', answerText: created.answerText }
  }

  if (activeDelegation && (await colleaguesWorkFor(runtime, employee.bot.id, input.sessionId))) {
    // The answer comes as a message of its own, like the results.
    return { handled: true, kind: 'refused', message: asked.message }
  }

  const waitPromise = registerDelegationQuestionWaiter(
    created.questionId,
    input.sessionId,
    input.signal
  )

  // Close the tiny race window where the question was answered before the waiter registered.
  const latest = await runtime.pelagoOrg.getDelegationQuestion?.(created.questionId).catch(() => null)
  if (latest?.status === 'answered' && latest.answerText) {
    resolveDelegationQuestionWaiter(created.questionId, {
      kind: 'answered',
      answerText: latest.answerText,
      readExternalContent: Boolean(latest.answerReadExternalContent)
    })
  } else if (latest && latest.status !== 'open') {
    resolveDelegationQuestionWaiter(created.questionId, {
      kind: 'closed',
      reason: latest.closeReason ?? latest.status
    })
  }

  const resolution = await waitPromise
  if (resolution.kind === 'answered') {
    return { handled: true, kind: 'answered', answerText: resolution.answerText }
  }
  return { handled: true, kind: 'cancelled', reason: resolution.reason }
}
