// Journal turn-reply extractor (canonical opener + steered messages + prose) & verified owner turn sender.
import { randomUUID } from 'node:crypto'
import type { AgentJournalCursor } from '../../shared/agent-session/journal/agent-session-journal-identity'
import type {
  AgentJournalRenderItem,
  AgentJournalSubmission
} from '../../shared/agent-session/journal/agent-session-journal-types'
import type { NativeChatBlock } from '../../shared/native-chat/native-chat-types'
import { createStructuredAgentSessionOperationId } from '../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import { structuredAgentSessionTurnReply } from '../../shared/agent-session/requests/structured-agent-session-turn-reply'
import type { AgentSessionTurnCompletion } from '../../shared/agent-session/view/agent-session-turn-completion-wire'
import type { ConnectorMessageAsker } from '../../shared/connector-message-asker'
import type {
  ImBridgeChannelId,
  ImBridgeOwnerBinding
} from '../../shared/im-bridge/im-bridge-schemas'
import {
  endedChatTurnOpener,
  endedChatTurnRow,
  readEndedChatTurnOpener
} from '../external-conversations/external-conversation-turn-opener'
import type { JournalItemFilter } from '../native-chat/agent-session-journal/journal-reads'
import type { JournalItemLinkageVisitor } from '../native-chat/agent-session-journal/journal-store-contracts'
import {
  sendAgentTurn,
  type StructuredAgentTurnHost,
  type StructuredSessionTurnOutcome
} from '../runtime/orchestration/turn-delivery/send-agent-turn'

export type ImTurnJournalReader = {
  operationWindow: (input: {
    turnIds: string[]
    itemIds?: string[]
    anchorsOnly?: true
    withoutToolOutput: true
  }) => Promise<{
    snapshot: {
      cursor?: AgentJournalCursor
      items: readonly AgentJournalRenderItem[]
      submissions?: readonly AgentJournalSubmission[]
    }
  }>
  canonicalItemIds?: (
    itemIds: readonly string[]
  ) => Promise<readonly { itemId: string; canonicalItemId: string }[]>
  newestTurn?: () => Promise<{ turnId?: string; itemId?: string; state?: string; outcome?: string; steered?: boolean } | null>
  visitItems?: (filter: JournalItemFilter, visit: JournalItemLinkageVisitor) => Promise<void>
}

/** Builds a verified owner `ConnectorMessageAsker` ONLY after P2P pairing verification has succeeded. */
export function buildVerifiedOwnerImAsker(
  channel: ImBridgeChannelId,
  owner: ImBridgeOwnerBinding,
  messageId: string
): ConnectorMessageAsker {
  return {
    source: channel,
    userId: owner.ownerUserId,
    ...(owner.ownerDisplayName ? { name: owner.ownerDisplayName } : {}),
    role: 'owner',
    place: { kind: 'direct_message', id: owner.dmChatId },
    messageRef: `${channel}:${messageId}`
  }
}

export type CompletedImTurnRead =
  | { ok: false }
  | { ok: true; rawReply: string; matchedRefs: Set<string> }

function collectConnectorRef(
  item: AgentJournalRenderItem | null | undefined,
  out: Set<string>
): void {
  if (
    item &&
    item.body.kind === 'message' &&
    item.body.role === 'user' &&
    item.body.origin === 'connector' &&
    item.body.asker?.messageRef
  ) {
    out.add(item.body.asker.messageRef)
  }
}

/**
 * Resolves the exact completed turn's opener (including `turnScope: 'thread'` rows via `userItemId`
 * & alias maps), any steered mid-turn user messages, and canonical final assistant prose.
 */
export async function readCompletedImTurnSnapshot(
  journalReads: (sessionId: string) => Promise<ImTurnJournalReader>,
  sessionId: string,
  turnId: string,
  cursor?: AgentJournalCursor
): Promise<CompletedImTurnRead> {
  try {
    const reader = await journalReads(sessionId)
    const { snapshot } = await reader.operationWindow({
      turnIds: [turnId],
      itemIds: [turnId],
      anchorsOnly: true,
      withoutToolOutput: true
    })
    if (
      cursor &&
      snapshot.cursor &&
      (snapshot.cursor.epoch !== cursor.epoch || snapshot.cursor.sequence < cursor.sequence)
    ) {
      return { ok: false }
    }
    const items = cursor
      ? snapshot.items.filter((item) => item.sequence <= cursor.sequence)
      : snapshot.items
    const matchedRefs = new Set<string>()
    const turnRow = endedChatTurnRow(items, turnId)

    const opener = reader.canonicalItemIds
      ? await readEndedChatTurnOpener(
          async () => ({ canonicalItemIds: reader.canonicalItemIds! }),
          items,
          turnId
        )
      : endedChatTurnOpener({ items, openerIds: new Map() }, turnId)
    if (opener === undefined) {
      return { ok: false }
    }
    collectConnectorRef(opener, matchedRefs)

    if (turnRow?.body.kind === 'turn') {
      for (const item of items) {
        if (item.turnScope?.kind === 'turn' && item.turnScope.turnItemId === turnRow.itemId) {
          collectConnectorRef(item, matchedRefs)
        }
      }
      if (snapshot.submissions) {
        const joinedIds = new Set(
          snapshot.submissions
            .filter((s) => s.answeredInTurn?.turnItemId === turnRow.itemId)
            .map((s) => `orca:${s.clientMessageId}`)
        )
        for (const item of items) {
          if (joinedIds.has(item.itemId)) {
            collectConnectorRef(item, matchedRefs)
          }
        }
      }
      const reply = structuredAgentSessionTurnReply(items, turnRow.itemId)
      let rawReply = (reply.botProse || reply.prose).trim()
      if (!reply.botProse.trim() && turnRow.body.outcome && turnRow.body.outcome !== 'success') {
        const errStatus = items
          .toReversed()
          .find(
            (item) =>
              item.turnScope?.kind === 'turn' &&
              item.turnScope.turnItemId === turnRow.itemId &&
              item.body.kind === 'status' &&
              item.body.tone === 'error' &&
              item.body.text.trim().length > 0
          )
        if (errStatus?.body.kind === 'status') {
          const errText = errStatus.body.text.trim()
          // Do not slice before callers scrub secrets (avoids splitting secrets across a hard offset).
          rawReply = rawReply ? `${rawReply}\n\n${errText}` : errText
        }
      }
      return { ok: true, rawReply, matchedRefs }
    }
    return { ok: true, rawReply: '', matchedRefs }
  } catch {
    return { ok: false }
  }
}

export function formatCompletedImTurnText(
  completion: AgentSessionTurnCompletion,
  rawReply: string
): { text: string; failed: boolean } {
  const failed = completion.outcome !== 'success'
  const statusNote = failed
    ? `Turn ended (${completion.outcome})${completion.failure?.kind ? `: ${completion.failure.kind}` : '.'}`
    : completion.quiet
      ? '(Employee finished quietly with no new output.)'
      : '(Turn completed with no text output.)'
  const text = failed && rawReply ? `${rawReply}\n\n[${statusNote}]` : rawReply || statusNote
  return { text, failed }
}

export function sendVerifiedOwnerConnectorTurn(input: {
  host: StructuredAgentTurnHost
  sessionId: string
  channel: ImBridgeChannelId
  botId: string
  promptText: string
  blocks?: readonly NativeChatBlock[]
  asker: ConnectorMessageAsker
  runtimeFence: number
  turnOptions?: Readonly<Record<string, string>>
}): Promise<StructuredSessionTurnOutcome> {
  const blocks: NativeChatBlock[] =
    input.blocks && input.blocks.length > 0
      ? [...input.blocks]
      : [{ type: 'text', text: input.promptText }]
  return sendAgentTurn({
    kind: 'structured-session',
    host: input.host,
    sessionId: input.sessionId,
    callerKey: `pelago-im:${input.channel}:${input.botId}`,
    admissionOnly: true,
    turn: {
      body: {
        kind: 'message',
        role: 'user',
        blocks,
        origin: 'connector',
        asker: input.asker
      },
      operationId: createStructuredAgentSessionOperationId(randomUUID),
      expectedRuntimeFence: input.runtimeFence,
      delivery: 'queue',
      personsMessage: true,
      ...(input.turnOptions ? { options: input.turnOptions } : {})
    }
  })
}

export {
  deliverCompletedImReplies,
  PENDING_TURN_TTL_MS,
  prunePendingImDeliveries,
  removePendingImDelivery,
  type ImReplyDeliverFn,
  type PendingImDelivery
} from './im-bridge-turn-delivery'
