// Record-based classifier for automatic post-restart recovery of work handed over to AI employees.
// Every decision rests strictly on durable structured records; unreadable or ambiguous records fail closed.

import { TOOL_RESULT_SOURCE } from '../../shared/ztc-bots/pelago-tool-result-notice-text'
import type { AgentJournalRenderItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import { isRestartContinuationMessageText } from '../../shared/agent-session/lifecycle/stopping/agent-session-restart-continuation'
import { botOfHomeWorkspace } from '../../shared/bots/bot-homes'
import { PELAGO_ACTIVE_DELEGATION_STATUSES } from '../../shared/ztc-bots/pelago-delegation-contract'
import {
  DELEGATION_UPDATE_SOURCE,
  MODEL_SUBRUN_UPDATE_SOURCE,
  pelagoWorkNotice
} from '../../shared/ztc-bots/pelago-work-notice'
import { requestTextOf } from './bot-request-text'
import { personSendsOf, typedInOrcaByPerson } from './bot-typed-in-orca'
import type {
  HandedWorkDelegationLookup,
  HandedWorkInterruptedTurnRead,
  HandedWorkPipelineLookup,
  HandedWorkRestartCandidateInput,
  HandedWorkRestartClassifierDeps,
  HandedWorkRestartDecision
} from './bot-handed-work-restart-types'

export type * from './bot-handed-work-restart-types'

/** Cap background handed-work auto-resumes so restarts never stampede CPU, accounts, or models. */
export const HANDED_WORK_AUTO_RESUME_CONCURRENCY = 2

function isRestartContinuationItem(
  item: AgentJournalRenderItem,
  isPerson: (itemId: string) => boolean
): boolean {
  if (item.body.kind !== 'message' || isPerson(item.itemId)) {
    return false
  }
  const { body } = item
  if (body.from || body.memorySource || body.asker || body.automationRun) {
    return false
  }
  const text = requestTextOf(body)
  return text !== null && isRestartContinuationMessageText(text)
}

export function mailNoticeMessageIds(messages: readonly Pick<AgentJournalRenderItem, 'body'>[]): string[] {
  const ids: string[] = []
  for (const item of messages) {
    if (item.body.kind !== 'message') {
      continue
    }
    const mail = item.body.from?.orchestration
    if (mail?.message === 'mail-notice') {
      for (const entry of mail.messages) {
        if (entry.messageId) {
          ids.push(entry.messageId)
        }
      }
    }
  }
  return [...new Set(ids)]
}

/** Classifies whether an interrupted chat belongs to active handed-over work that should auto-resume. */
export async function classifyHandedWorkRestartCandidate(
  candidate: HandedWorkRestartCandidateInput,
  deps: HandedWorkRestartClassifierDeps
): Promise<HandedWorkRestartDecision> {
  const record = deps.getSessionRecord(candidate.sessionId)
  if (!record) {
    return { kind: 'forbidden', reason: 'session-deleted' }
  }
  const usageLimit = await deps.readUsageLimitWait(candidate.sessionId).catch(() => 'unreadable' as const)
  if (usageLimit === 'waiting') {
    return { kind: 'forbidden', reason: 'usage-limit-waiting' }
  }
  if (usageLimit === 'unreadable') {
    return { kind: 'forbidden', reason: 'usage-limit-unreadable' }
  }
  if (!deps.botsEnabled()) {
    return { kind: 'manual-only', reason: 'bots-disabled' }
  }

  const pipeline = await deps
    .findLatestPipelineStepBySession(candidate.sessionId)
    .catch((): HandedWorkPipelineLookup => ({ kind: 'unreadable' }))
  if (pipeline.kind === 'unreadable') {
    return { kind: 'forbidden', reason: 'pipeline-record-unreadable' }
  }
  if (pipeline.kind === 'found') {
    return { kind: 'forbidden', reason: 'pipeline-step-managed-by-engine' }
  }

  const delegation = await deps
    .findLatestDelegationForSession(candidate.sessionId)
    .catch((): HandedWorkDelegationLookup => ({ kind: 'unreadable' }))
  if (delegation.kind === 'unreadable') {
    return { kind: 'forbidden', reason: 'delegation-record-unreadable' }
  }

  const allBots = deps.listBots()
  const homeBot = botOfHomeWorkspace(allBots, record.location.workspaceId)
  const personaBot =
    !homeBot && record.personaBotId
      ? (allBots.find((entry) => entry.id === record.personaBotId) ?? null)
      : null
  const bot = homeBot ?? personaBot
  if (!bot) {
    if (record.personaBotId || delegation.kind === 'found') {
      return { kind: 'forbidden', reason: 'bot-deleted' }
    }
    return { kind: 'manual-only', reason: 'not-bot-chat' }
  }
  if (bot.paused === true) {
    return { kind: 'forbidden', reason: 'bot-paused' }
  }

  if (delegation.kind === 'found') {
    if (delegation.record.assigneeBotId !== bot.id) {
      return { kind: 'forbidden', reason: 'delegation-bot-mismatch' }
    }
    if (!PELAGO_ACTIVE_DELEGATION_STATUSES.includes(delegation.record.status)) {
      return { kind: 'forbidden', reason: 'delegation-settled-or-canceled' }
    }
  }

  const turn = await deps
    .readInterruptedTurn(candidate.sessionId, candidate.work)
    .catch((): HandedWorkInterruptedTurnRead => ({ kind: 'unreadable' }))
  if (turn.kind === 'unreadable') {
    return { kind: 'manual-only', reason: 'journal-unreadable' }
  }
  if (turn.kind === 'missing' || turn.messages.length === 0) {
    return { kind: 'manual-only', reason: 'turn-opener-missing' }
  }

  const sends = personSendsOf(turn.submissions)
  if (turn.messages.some((item) => isRestartContinuationItem(item, sends))) {
    return { kind: 'manual-only', reason: 'already-restart-continuation' }
  }
  if (turn.messages.some((item) => typedInOrcaByPerson(item, sends))) {
    return { kind: 'manual-only', reason: 'owner-typed-turn' }
  }

  const opener = turn.messages[0]!
  if (opener.body.kind !== 'message') {
    return { kind: 'manual-only', reason: 'unattributed-turn' }
  }
  if (pelagoWorkNotice(opener.body)?.mark.origin === 'pipeline') {
    return { kind: 'forbidden', reason: 'pipeline-step-managed-by-engine' }
  }
  if (opener.body.automationRun !== undefined) {
    return { kind: 'manual-only', reason: 'automation-run' }
  }
  if (opener.body.asker !== undefined || (opener.body.origin === 'connector' && !opener.body.memorySource)) {
    return { kind: 'manual-only', reason: 'external-connector-turn' }
  }

  if (delegation.kind === 'found') {
    return {
      kind: 'handed-work',
      workKind: 'delegation',
      workKey: `delegation:${delegation.record.delegationId}:r${delegation.record.revisionCount}`
    }
  }

  const mailIds = mailNoticeMessageIds(turn.messages)
  if (mailIds.length > 0) {
    return classifyColleagueMailTurn(mailIds, bot.id, deps)
  }

  if (
    opener.body.memorySource === DELEGATION_UPDATE_SOURCE ||
    opener.body.memorySource === TOOL_RESULT_SOURCE ||
    opener.body.memorySource === MODEL_SUBRUN_UPDATE_SOURCE
  ) {
    return {
      kind: 'handed-work',
      workKind: 'delegation-update',
      workKey: `delegation-update:${opener.itemId}`
    }
  }

  return { kind: 'manual-only', reason: 'unattributed-turn' }
}

function classifyColleagueMailTurn(
  mailIds: readonly string[],
  botId: string,
  deps: Pick<HandedWorkRestartClassifierDeps, 'readBotRequestState' | 'readColleagueAnswerMessage'>
): HandedWorkRestartDecision {
  const openRequests: string[] = []
  let sawIncomingRequest = false
  for (const messageId of mailIds) {
    const state = deps.readBotRequestState(messageId)
    if (state.kind === 'unreadable') {
      return { kind: 'manual-only', reason: 'orchestration-record-unreadable' }
    }
    if (
      state.kind === 'found' &&
      state.toBotId === botId &&
      (state.purpose === 'handoff' || state.purpose === 'question')
    ) {
      sawIncomingRequest = true
      if (state.outcome === null) {
        openRequests.push(messageId)
      }
    }
  }
  if (openRequests.length > 0) {
    return {
      kind: 'handed-work',
      workKind: 'colleague-request',
      workKey: `bot-request:${[...openRequests].sort().join(',')}`
    }
  }
  if (sawIncomingRequest) {
    return { kind: 'manual-only', reason: 'bot-request-already-settled' }
  }
  const answerIds: string[] = []
  for (const messageId of mailIds) {
    const answer = deps.readColleagueAnswerMessage(messageId)
    if (answer.kind === 'unreadable') {
      return { kind: 'manual-only', reason: 'orchestration-record-unreadable' }
    }
    if (answer.kind === 'answer') {
      answerIds.push(messageId)
    }
  }
  if (answerIds.length > 0) {
    return {
      kind: 'handed-work',
      workKind: 'colleague-answer',
      workKey: `bot-answer:${[...answerIds].sort().join(',')}`
    }
  }
  return { kind: 'manual-only', reason: 'unattributed-turn' }
}
