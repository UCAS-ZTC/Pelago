// Safe zero-tool-call auto-retry helper & non-folding turn-notice writer for Pelago Quota Failover.
import { randomUUID } from 'node:crypto'
import {
  agentJournalSubmissionKey,
  parseAgentJournalItemKey
} from '../../../shared/agent-session/journal/agent-session-journal-item-key'
import type { AgentJournalTypedBy } from '../../../shared/agent-session/journal/agent-journal-typed-by'
import {
  AGENT_JOURNAL_THREAD_SCOPE,
  type AgentJournalMessageItem,
  type AgentJournalRenderItem,
  type AgentJournalSubmission
} from '../../../shared/agent-session/journal/agent-session-journal-types'
import { AGENT_SESSION_TURN_NOTICE_PRESENTATION } from '../../../shared/agent-session/journal/agent-session-turn-notice'
import { readAgentJournalTurn } from '../../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import type { Bot, BotAgent } from '../../../shared/bot-types'
import { englishTranslate } from '../../../shared/i18n/english-translate'
import type { PelagoRoutableTier } from '../../../shared/ztc-bots/pelago-model-registry-schema'
import { getRuntimeDesktopSurface } from '../../runtime/construction/runtime-desktop-surface'
import type { StructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-host'
import { isSubagentProducerLinkage } from '../../native-chat/agent-session-wire/journal-ingress/pelago-assistant-message-attribution'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { runtimeBotChats } from '../bot-chat-session'
import { botGroupRoomOfSession } from '../bot-group-runtime'
import { isFailoverRetryMessageId, mintFailoverRetryMessageId } from './pelago-failover-retry-id'

export {
  extractTurnUsageStats,
  isRateLimitFailureText,
  isRoutableTier
} from './pelago-turn-usage-stats'

const MAX_AUTO_RETRY_PROMPT_CHARS = 32_000
const MAX_TRACKED_RETRY_KEYS = 2048

const autoRetriedKeys = new Set<string>()

export type FailoverAutoRetryContext = {
  promptText: string
  sourceKey: string
  /** It stays the owner's own message: a file they named in it is open to the next model as it was to the first. */
  typedBy?: AgentJournalTypedBy
}

export function resetQuotaFailoverRetryForTest(): void {
  autoRetriedKeys.clear()
}

function hasNonEmptyMessageText(body: AgentJournalMessageItem): boolean {
  return body.blocks.some(
    (block) => 'text' in block && typeof block.text === 'string' && block.text.trim().length > 0
  )
}

/** True only when `turnItemId` is the newest turn row present in `allItems`. */
export function isLatestJournalTurn(
  allItems: readonly AgentJournalRenderItem[],
  turnItemId: string
): boolean {
  const target = allItems.find((item) => item.itemId === turnItemId)
  if (!target) {
    return false
  }
  for (const item of allItems) {
    if (
      item.itemId !== turnItemId &&
      readAgentJournalTurn(item.body) !== null &&
      item.sequence > target.sequence
    ) {
      return false
    }
  }
  return true
}

function isDirectHostOwnerMessage(msg: AgentJournalMessageItem): boolean {
  if (
    msg.from ||
    msg.origin !== undefined ||
    msg.command ||
    msg.sentAs ||
    (msg.skills && msg.skills.length > 0) ||
    msg.asker ||
    (msg.carriedAskers && msg.carriedAskers.length > 0) ||
    (msg.carriedCards && msg.carriedCards.length > 0) ||
    msg.memorySource ||
    msg.automationRun ||
    msg.triggeredBy ||
    msg.connectorDelivery ||
    msg.connectorClaim ||
    msg.connectorConversation ||
    msg.tookOver ||
    msg.itemOwner
  ) {
    return false
  }
  if (msg.typedBy && msg.typedBy.by !== 'host') {
    return false
  }
  return true
}

function isAlreadyAutoRetriedTurn(
  turnItemId: string,
  openerItemId: string,
  submissions: readonly AgentJournalSubmission[]
): boolean {
  const parsed = parseAgentJournalItemKey(openerItemId)
  if (
    parsed &&
    parsed.provider === 'orca' &&
    isFailoverRetryMessageId(parsed.clientMessageId)
  ) {
    return true
  }
  for (const sub of submissions) {
    if (!isFailoverRetryMessageId(sub.clientMessageId)) {
      continue
    }
    if (
      sub.answeredInTurn?.turnItemId === turnItemId ||
      agentJournalSubmissionKey(sub.clientMessageId) === openerItemId ||
      sub.providerItemId === openerItemId
    ) {
      return true
    }
  }
  return false
}

/**
 * Extracts a safe auto-retry prompt ONLY when the failed turn had:
 * - ZERO tool calls / diffs / approvals / questions (no side effects),
 * - ZERO non-empty assistant output,
 * - NOT itself an auto-retry submission,
 * - A single direct host-owner plain-text user message (no external/connector/automation provenance).
 */
export function extractSafeFailoverRetryContext(input: {
  turnItemId: string
  turnItems: readonly AgentJournalRenderItem[]
  openerMessages: readonly AgentJournalRenderItem[]
  submissions: readonly AgentJournalSubmission[]
  allItems?: readonly AgentJournalRenderItem[]
}): FailoverAutoRetryContext | null {
  if (input.allItems && !isLatestJournalTurn(input.allItems, input.turnItemId)) {
    return null
  }
  for (const item of input.turnItems) {
    if (
      item.body.kind === 'tool-call' ||
      item.body.kind === 'diff' ||
      item.body.kind === 'approval' ||
      item.body.kind === 'question'
    ) {
      return null
    }
    if (
      item.body.kind === 'message' &&
      item.body.role === 'assistant' &&
      !isSubagentProducerLinkage(item) &&
      hasNonEmptyMessageText(item.body)
    ) {
      return null
    }
  }
  const userOpeners = input.openerMessages.filter(
    (item): item is AgentJournalRenderItem & { body: AgentJournalMessageItem } =>
      item.body.kind === 'message' && item.body.role === 'user' && !isSubagentProducerLinkage(item)
  )
  if (userOpeners.length !== 1) {
    return null
  }
  const opener = userOpeners[0]!
  if (isAlreadyAutoRetriedTurn(input.turnItemId, opener.itemId, input.submissions)) {
    return null
  }
  if (!isDirectHostOwnerMessage(opener.body)) {
    return null
  }
  if (opener.body.blocks.length === 0 || !opener.body.blocks.every((b) => b.type === 'text')) {
    return null
  }
  const promptText = opener.body.blocks
    .map((block) => (block.type === 'text' ? block.text : ''))
    .join('\n')
    .trim()
  if (!promptText || promptText.length > MAX_AUTO_RETRY_PROMPT_CHARS) {
    return null
  }
  const { typedBy } = opener.body
  return { promptText, sourceKey: input.turnItemId, ...(typedBy ? { typedBy } : {}) }
}

export function claimFailoverAutoRetrySlot(
  sessionId: string,
  retryContext: FailoverAutoRetryContext | undefined,
  actsForOwner: boolean,
  isGroupRoom: boolean
): FailoverAutoRetryContext | null {
  if (!retryContext || !actsForOwner || isGroupRoom) {
    return null
  }
  const dedupKey = `${sessionId}:${retryContext.sourceKey}`
  if (autoRetriedKeys.has(dedupKey)) {
    return null
  }
  if (autoRetriedKeys.size >= MAX_TRACKED_RETRY_KEYS) {
    const oldest = autoRetriedKeys.values().next().value
    if (oldest !== undefined) {
      autoRetriedKeys.delete(oldest)
    }
  }
  autoRetriedKeys.add(dedupKey)
  return retryContext
}

export function releaseFailoverAutoRetrySlot(sessionId: string, sourceKey: string): void {
  autoRetriedKeys.delete(`${sessionId}:${sourceKey}`)
}

export async function appendQuotaFailoverNotice(input: {
  host: StructuredAgentSessionHost | null
  sessionId: string
  failedAgent: BotAgent
  failedProviderId?: string
  nextAgent: BotAgent
  nextProviderId?: string
  nextModel?: string
  willAutoRetry: boolean
  customText?: string
}): Promise<void> {
  const fence = input.host?.deps.store.getRecord(input.sessionId)?.lease.runtimeFence
  const conv = input.host ? await input.host.conversation(input.sessionId).catch(() => null) : null
  if (!conv || fence === undefined) {
    return
  }
  const from = input.failedProviderId ?? input.failedAgent
  const to = input.nextModel ?? input.nextProviderId ?? input.nextAgent
  const translate = getRuntimeDesktopSurface().translateNotification ?? englishTranslate
  const notice =
    input.customText ??
    (input.willAutoRetry
      ? translate(
          'ztc.finops.failoverRetryingNotice',
          '{{from}} has no quota left right now. This chat uses {{to}} instead, and your message is being sent again.',
          { from, to }
        )
      : translate(
          'ztc.finops.failoverNotice',
          '{{from}} has no quota left right now. This chat uses {{to}} instead. Send your message again to go on.',
          { from, to }
        ))
  await conv.journal
    .appendItem(
      { provider: 'orca', clientMessageId: `pelago-failover:${randomUUID()}` },
      {
        kind: 'status',
        tone: 'notice',
        text: notice,
        presentation: AGENT_SESSION_TURN_NOTICE_PRESENTATION
      },
      { fence, turnScope: AGENT_JOURNAL_THREAD_SCOPE }
    )
    .catch(() => undefined)
}

async function sendFailoverAutoRetryTurn(
  runtime: OrcaRuntimeService,
  bot: Bot,
  sessionId: string,
  retry: FailoverAutoRetryContext
): Promise<boolean> {
  if (botGroupRoomOfSession(runtime, sessionId)) {
    return false
  }
  try {
    const delivered = await runtimeBotChats(runtime).sendToSession(
      bot.id,
      sessionId,
      retry.promptText,
      { messageId: mintFailoverRetryMessageId(Date.now()) },
      undefined,
      { typedBy: retry.typedBy }
    )
    const o = delivered.outcome
    return o.kind === 'queued' || (o.kind === 'sent' && o.submission?.dispatchState !== 'rejected')
  } catch {
    return false
  }
}

export async function finalizeFailoverNoticeAndRetry(input: {
  runtime: OrcaRuntimeService
  host: StructuredAgentSessionHost | null
  bot: Bot
  sessionId: string
  failedAgent: BotAgent
  failedProviderId?: string
  nextAgent: BotAgent
  nextProviderId?: string
  nextModel?: string
  tier: PelagoRoutableTier
  actsForOwner: boolean
  canAutoRetry: boolean
  retryContext?: FailoverAutoRetryContext
}): Promise<boolean> {
  const claimed = input.canAutoRetry
    ? claimFailoverAutoRetrySlot(
        input.sessionId,
        input.retryContext,
        input.actsForOwner,
        Boolean(botGroupRoomOfSession(input.runtime, input.sessionId))
      )
    : null
  await appendQuotaFailoverNotice({ ...input, willAutoRetry: claimed !== null })
  if (!claimed) {
    return false
  }
  const ok = await sendFailoverAutoRetryTurn(input.runtime, input.bot, input.sessionId, claimed)
  if (!ok) {
    releaseFailoverAutoRetrySlot(input.sessionId, claimed.sourceKey)
    await appendQuotaFailoverNotice({ ...input, willAutoRetry: false })
  }
  return ok
}
