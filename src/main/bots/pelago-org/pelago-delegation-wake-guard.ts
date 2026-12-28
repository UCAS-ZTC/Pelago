// Delivery acceptance, idempotent wake keys, and stale/terminal queued wakeup withdrawal for Pelago delegations.
import { structuredAgentSessionPayloadFingerprint } from '../../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import type { Bot } from '../../../shared/bot-types'
import { isOrcaSessionId } from '../../../shared/agent-session/identity/orca-session-address'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { unsettledQueuedMessages } from '../../native-chat/agent-session-wire/delivery/structured-agent-session-queued-stop'
import type { QueuedMessageRow } from '../../native-chat/agent-session-journal/queued-messages/queued-message-table'
import { canonicalOrcaSessionId } from '../../runtime/orchestration/addressing/session-lineage/canonical-orca-session-id'
import { mintAgentSessionOperationId } from '../../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import type { StructuredSessionTurnOutcome } from '../../runtime/orchestration/turn-delivery/send-agent-turn'
import type { PelagoSuperiorWakeKind } from './pelago-delegation-prompts'

export const PELAGO_DELEGATION_WAKE_ID_PREFIX = 'pelago-wake:'

/** Both immediate sends (unless rejected) and busy-session queued turns count as delivered. */
export function isDeliveredTurnAccepted(outcome: StructuredSessionTurnOutcome): boolean {
  if (outcome.kind === 'queued') {
    return true
  }
  return outcome.kind === 'sent' && outcome.submission?.dispatchState !== 'rejected'
}

/** Deterministic operation/message id so retries or concurrent hooks never enqueue the same wake twice. */
export function buildDelegationWakeMessageId(
  delegationId: string,
  revisionCount: number,
  kind: PelagoSuperiorWakeKind
): string {
  return `${PELAGO_DELEGATION_WAKE_ID_PREFIX}${delegationId}:r${revisionCount}:${kind}`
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
  if (row.messageId.startsWith(`${PELAGO_DELEGATION_WAKE_ID_PREFIX}${delegationId}:`)) {
    return true
  }
  const text = extractQueuedRowText(row)
  if (!text.includes(delegationId)) {
    return false
  }
  return (
    text.includes(`[Pelago Delegation `) ||
    text.includes(`[Pelago Auto-Captured Report \u00b7 ${delegationId}`) ||
    text.includes(`[Pelago Late Batch Recovery \u00b7 `) ||
    text.includes(`[Pelago Escalation (`)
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
      const latestConv = host.deps.store.getConversation(sid)
      if (!latestConv) {
        break
      }
      const res = await host
        .queuedMessageDelete(
          { callerKey: 'pelago-delegation:wake-withdraw' },
          {
            envelope: {
              sessionId: sid,
              clientOperationId: mintAgentSessionOperationId(Date.now()),
              expectedRuntimeFence: latestConv.currentFence,
              payloadFingerprint: structuredAgentSessionPayloadFingerprint({
                method: 'agentSession.queuedMessageDelete',
                sessionId: sid,
                fields: { messageId }
              })
            },
            messageId
          }
        )
        .catch(() => null)
      if (res?.ok && res.value.deleted) {
        removed += 1
      }
    }
  }
  return removed
}
