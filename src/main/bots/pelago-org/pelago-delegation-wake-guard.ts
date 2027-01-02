// Delivery acceptance, idempotent wake keys, and stale/terminal queued wakeup withdrawal for Pelago delegations.
import { createHash } from 'node:crypto'
import { AGENT_SESSION_MAX_NEW_OPERATION_AGE_MS } from '../../../shared/agent-session/lifecycle/operations/agent-session-host-authority'
import { structuredAgentSessionPayloadFingerprint } from '../../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import type { Bot } from '../../../shared/bot-types'
import { isOrcaSessionId } from '../../../shared/agent-session/identity/orca-session-address'
import type { StructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-host'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { unsettledQueuedMessages } from '../../native-chat/agent-session-wire/delivery/structured-agent-session-queued-stop'
import type { QueuedMessageRow } from '../../native-chat/agent-session-journal/queued-messages/queued-message-table'
import { canonicalOrcaSessionId } from '../../runtime/orchestration/addressing/session-lineage/canonical-orca-session-id'
import { mintAgentSessionOperationId } from '../../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import type { StructuredSessionTurnOutcome } from '../../runtime/orchestration/turn-delivery/send-agent-turn'
import {
  currentRecordedTurnOfSession,
  didDelegationReadExternalContent,
  hasTurnReadExternalContent,
  markNextTurnReadExternalContent
} from '../../pelago-direct/pelago-direct-turn-external-reads'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoSuperiorWakeKind } from './pelago-delegation-prompts'
import { markAnswerBehindTurn } from './pelago-delegation-answer-behind-turn'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'

/** Both immediate sends (unless rejected) and busy-session queued turns count as delivered. */
export function isDeliveredTurnAccepted(outcome: StructuredSessionTurnOutcome): boolean {
  if (outcome.kind === 'queued') {
    return true
  }
  return outcome.kind === 'sent' && outcome.submission?.dispatchState !== 'rejected'
}

function hex16(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 16)
}

/** Deterministic operation/message id so retries or concurrent hooks never enqueue the same wake twice.
 *  The chat host refuses any id that is not `<13-digit time>-<32 hex>` with a time of the last day, so the
 *  time is the delegation's own; the first 16 hex digits name the delegation. */
export function buildDelegationWakeMessageId(
  delegation: Pick<
    PelagoDelegationRecord,
    'delegationId' | 'revisionCount' | 'settledAt' | 'updatedAt'
  >,
  kind: PelagoSuperiorWakeKind,
  now: number,
  targetKey?: string
): string {
  const changedAt = delegation.settledAt ?? delegation.updatedAt
  const admissible =
    changedAt <= now && now - changedAt < AGENT_SESSION_MAX_NEW_OPERATION_AGE_MS / 2
  const { delegationId, revisionCount } = delegation
  const suffix = targetKey ? `:${targetKey}` : ''
  return `${String(admissible ? changedAt : now).padStart(13, '0')}-${hex16(delegationId)}${hex16(`${delegationId}:r${revisionCount}:${kind}${suffix}`)}`
}

/** The request a manager is asked to answer, one id per manager. Built like a delegation wake, so
 *  `withdrawQueuedDelegationWakesForBot` finds it by the request's own id. */
export function buildApprovalWakeMessageId(
  proposalId: string,
  managerBotId: string,
  now: number
): string {
  return `${String(now).padStart(13, '0')}-${hex16(proposalId)}${hex16(`${proposalId}:ask:${managerBotId}`)}`
}

/** The same wake for the superior's Home Chat, once its own session refused it: one id cannot name two sends. */
export function homeChatWakeMessageId(messageId: string): string {
  return `${messageId.slice(0, -16)}${hex16(`home:${messageId}`)}`
}

function extractQueuedRowText(row: QueuedMessageRow): string {
  const blocks = row.body?.blocks
  if (!Array.isArray(blocks)) {
    return ''
  }
  return blocks
    .map((block) =>
      block && typeof block === 'object' && 'text' in block && typeof block.text === 'string'
        ? block.text
        : ''
    )
    .join('\n')
}

export function isQueuedWakeForDelegation(row: QueuedMessageRow, delegationId: string): boolean {
  if (/^\d{13}-/.test(row.messageId) && row.messageId.slice(14, 30) === hex16(delegationId)) {
    return true
  }
  const text = extractQueuedRowText(row)
  if (!text.includes(delegationId)) {
    return false
  }
  return (
    text.includes(`[Pelago Delegation `) ||
    text.includes(`[Pelago Corrected Report \u00b7 `) ||
    text.includes(`[Pelago Auto-Captured Report \u00b7 `) ||
    text.includes(`[Pelago Late Batch Recovery \u00b7 `) ||
    text.includes(`[Pelago Review Reminder \u00b7 `) ||
    text.includes(`[Pelago Review Escalation \u00b7 `) ||
    text.includes(`[Pelago Batch Incomplete \u00b7 `) ||
    text.includes(`[Pelago Escalation (`) ||
    text.includes(`[Pelago Delegation Question`) ||
    text.includes(`[Pelago Delegation Answer`) ||
    text.includes(`[Pelago Issuer Question`) ||
    text.includes(`[Pelago Assignee Reply`)
  )
}

function collectCandidateSessionIds(bot: Pick<Bot, 'chatSessionId'>, sessionId: string | null): string[] {
  const ids = new Set<string>()
  for (const raw of [sessionId, bot.chatSessionId ?? null]) {
    if (!raw?.trim()) {
      continue
    }
    ids.add(raw)
    if (isOrcaSessionId(raw)) {
      const canonical = canonicalOrcaSessionId(raw)
      if (canonical) {
        ids.add(canonical)
      }
    }
  }
  return [...ids]
}

/**
 * Withdraws still-queued (not yet dispatched) delegation wakeup messages for `delegationId`
 * from the superior's bound session and Home Chat so superseded rounds or already-settled
 * delegations never wake the superior out of order.
 */
export async function withdrawQueuedDelegationWakesForBot(
  bot: Pick<Bot, 'chatSessionId'>,
  sessionId: string | null,
  delegationId: string,
  options?: { keepMessageId?: string }
): Promise<number> {
  const host = getStructuredAgentSessionHost()
  if (!host) {
    return 0
  }
  const candidateIds = collectCandidateSessionIds(bot, sessionId)
  let removed = 0
  for (const sid of candidateIds) {
    if (!host.hasSession(sid)) {
      continue
    }
    const conv = host.deps.store.getConversation(sid)
    if (!conv) {
      continue
    }
    let matchingIds: string[] = []
    try {
      const { journal } = await host.conversation(sid)
      const queued = await unsettledQueuedMessages(journal)
      matchingIds = queued
        .filter(
          (row) =>
            row.messageId !== options?.keepMessageId &&
            isQueuedWakeForDelegation(row, delegationId)
        )
        .map((row) => row.messageId)
    } catch {
      continue
    }
    for (const messageId of matchingIds) {
      if (await withdrawQueuedMessage(host, sid, messageId)) {
        removed += 1
      }
    }
  }
  return removed
}

/** True when the message still waited in the chat's queue and is gone from it. */
export async function withdrawQueuedMessage(
  host: Pick<StructuredAgentSessionHost, 'deps' | 'queuedMessageDelete'>,
  sessionId: string,
  messageId: string
): Promise<boolean> {
  const conversation = host.deps.store.getConversation(sessionId)
  if (!conversation) {
    return false
  }
  const res = await host
    .queuedMessageDelete(
      { callerKey: 'pelago-delegation:wake-withdraw' },
      {
        envelope: {
          sessionId,
          clientOperationId: mintAgentSessionOperationId(Date.now()),
          expectedRuntimeFence: conversation.currentFence,
          payloadFingerprint: structuredAgentSessionPayloadFingerprint({
            method: 'agentSession.queuedMessageDelete',
            sessionId,
            fields: { messageId }
          })
        },
        messageId
      }
    )
    .catch(() => null)
  return res?.ok === true && res.value.deleted
}

/** True when any listed delegation (or its live subordinate session) read external web or email content. */
export function delegationsReadExternalContent(
  delegations: readonly (Pick<PelagoDelegationRecord, 'delegationId' | 'assigneeSessionId'> | null | undefined)[],
  extraSessionId?: string | null
): boolean {
  if (extraSessionId && hasTurnReadExternalContent(extraSessionId)) {
    return true
  }
  return delegations.some(
    (entry) =>
      Boolean(entry) &&
      (didDelegationReadExternalContent(entry!.delegationId) ||
        Boolean(entry!.assigneeSessionId && hasTurnReadExternalContent(entry!.assigneeSessionId)))
  )
}

/** Sends a delegation wake and carries external-content taint onto the superior's woken turn. */
export async function sendDelegationWakeWithExternalTaint(
  deps: Pick<PelagoSupervisorDeps, 'sendToBotSession' | 'isTurnRunning'>,
  targetBot: Bot,
  targetSessionId: string | null,
  prompt: string,
  routing: { messageId?: string } | undefined,
  delegations: readonly (Pick<PelagoDelegationRecord, 'delegationId' | 'assigneeSessionId'> | null | undefined)[],
  extraSessionId?: string | null
): Promise<string | void> {
  const readExternalContent = delegationsReadExternalContent(delegations, extraSessionId)
  const fallbackSessionId = targetSessionId ?? targetBot.chatSessionId ?? null
  const priorTurnId =
    readExternalContent && fallbackSessionId
      ? currentRecordedTurnOfSession(fallbackSessionId)
      : null
  const mergedRouting =
    routing || readExternalContent
      ? { ...routing, ...(readExternalContent ? { readExternalContent: true } : {}) }
      : undefined
  const isBehindTurn = targetSessionId !== null && (deps.isTurnRunning?.(targetSessionId) ?? false)
  const delivered = await deps.sendToBotSession(targetBot, targetSessionId, prompt, mergedRouting)
  if (isBehindTurn && (typeof delivered !== 'string' || delivered === targetSessionId)) {
    // It opens the next turn, so the end of the running one is not the end of the manager's own task.
    markAnswerBehindTurn(targetSessionId)
  }
  if (readExternalContent) {
    const effectiveSessionId =
      (typeof delivered === 'string' && delivered.trim()) || fallbackSessionId
    if (effectiveSessionId) {
      markNextTurnReadExternalContent(effectiveSessionId, { priorTurnId })
    }
  }
  return delivered
}
