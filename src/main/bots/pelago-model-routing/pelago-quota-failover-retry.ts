// Safe zero-tool-call auto-retry helper & non-folding turn-notice writer for Pelago Quota Failover.
import { randomUUID } from 'node:crypto'
import { AGENT_JOURNAL_THREAD_SCOPE } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { AGENT_SESSION_TURN_NOTICE_PRESENTATION } from '../../../shared/agent-session/journal/agent-session-turn-notice'
import type { Bot, BotAgent } from '../../../shared/bot-types'
import { englishTranslate } from '../../../shared/i18n/english-translate'
import type { PelagoRoutableTier } from '../../../shared/ztc-bots/pelago-model-registry-schema'
import { getRuntimeDesktopSurface } from '../../runtime/construction/runtime-desktop-surface'
import type { StructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-host'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { hasTurnReadExternalContent } from '../../pelago-direct/pelago-direct-turn-external-reads'
import { runtimeBotChats } from '../bot-chat-session'
import { botGroupRoomOfSession } from '../bot-group-runtime'
import type { FailoverAutoRetryContext } from './pelago-failover-retry-context'
import { mintFailoverRetryMessageId } from './pelago-failover-retry-id'

export {
  extractSafeFailoverRetryContext,
  isLatestJournalTurn,
  type FailoverAutoRetryContext
} from './pelago-failover-retry-context'

export {
  extractTurnUsageStats,
  isRateLimitFailureText,
  isRoutableTier
} from './pelago-turn-usage-stats'

const MAX_TRACKED_RETRY_KEYS = 2048

const autoRetriedKeys = new Set<string>()

export function resetQuotaFailoverRetryForTest(): void {
  autoRetriedKeys.clear()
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
  if (retryContext.memorySource && hasTurnReadExternalContent(sessionId)) {
    // The limits of that turn would not carry over to the new one.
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
      {
        messageId: mintFailoverRetryMessageId(Date.now()),
        ...(retry.memorySource ? { memorySource: retry.memorySource } : {})
      },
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
