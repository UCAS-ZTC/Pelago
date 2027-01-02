// One-click legacy bot chat context rescue: validates ownership & `/clear` lineage, extracts a
// redacted excerpt, enqueues it in `<botHome>/.pelago/pelago-rescued-context.json`, and posts a notice.
import { randomUUID } from 'node:crypto'
import { isOrcaSessionId } from '../../shared/agent-session/identity/orca-session-address'
import { AGENT_JOURNAL_THREAD_SCOPE } from '../../shared/agent-session/journal/agent-session-journal-types'
import type { Bot } from '../../shared/bot-types'
import { isBotGroupMemberSession } from '../../shared/bots/bot-group'
import { botOfHomeWorkspace } from '../../shared/bots/bot-homes'
import { englishTranslate } from '../../shared/i18n/english-translate'
import { sliceAtCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'
import { getRuntimeDesktopSurface } from '../runtime/construction/runtime-desktop-surface'
import { buildStructuredAgentSessionProviderHandoffPayload } from '../native-chat/agent-session-wire/operations/structured-agent-session-provider-handoff'
import { createCanonicalOrcaSessionResolver } from '../runtime/orchestration/addressing/session-lineage/canonical-orca-session-id'
import {
  conversationRecordReader,
  resolveLineageRunningSession
} from '../runtime/orchestration/addressing/session-lineage/structured-session-lineage'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { InvalidArgumentError } from '../runtime/rpc/core'
import { isBotBackgroundRun } from './bot-background-run-records'
import { botHomeFolder } from './bot-home'
import {
  claimRescuedContextIds,
  consumePendingRescuedContext,
  enqueuePendingRescuedContext,
  readPendingRescuedContext,
  redactRescuedTokens,
  sanitizeRescuedTitle
} from './pelago-bot-rescued-context-store'
import { requireStructuredHost } from './bot-structured-host'

export {
  consumePendingRescuedContext,
  readPendingRescuedContext,
  type PendingRescuedContextRead
} from './pelago-bot-rescued-context-store'

const MAX_ENTRY_CHARS = 18_000

export type MergeLegacyBotChatResult = {
  ok: true
  sourceSessionId: string
  targetSessionId: string
  sourceTitle: string
  messageCount: number
  chars: number
}

function stripControlsKeepNewlines(value: string): string {
  return value.replace(/\p{Cc}/gu, (ch) => (ch === '\n' || ch === '\r' || ch === '\t' ? ch : ''))
}

/** Combines an existing turn note reader with any pending rescued historical context for `sessionId`. */
export async function readTurnWithRescue<T extends unknown[]>(
  stored: { botId: string; folder: string },
  sessionId: string,
  reader: (
    sessionId: string,
    botId: string,
    ...rest: T
  ) => Promise<{ text: string; given: () => void } | null>,
  ...rest: T
): Promise<{ text: string; given: () => void } | null> {
  const [unanswered, rescued] = await Promise.all([
    reader(sessionId, stored.botId, ...rest).catch(() => null),
    readPendingRescuedContext(stored.folder, sessionId).catch(() => null)
  ])
  if (!unanswered && !rescued) {
    return null
  }
  return {
    text: [unanswered?.text, rescued?.text].filter(Boolean).join('\n\n'),
    given: () => {
      unanswered?.given()
      if (rescued) {
        claimRescuedContextIds(rescued.ids)
        void consumePendingRescuedContext(stored.folder, rescued.ids)
      }
    }
  }
}

/** Extracts a redacted excerpt from a legacy side/closed chat and queues it into the bot's active Home Chat. */
export async function mergeLegacyBotChatContext(
  runtime: OrcaRuntimeService,
  bot: Bot,
  rawSourceSessionId: string
): Promise<MergeLegacyBotChatResult> {
  if (!isOrcaSessionId(rawSourceSessionId)) {
    throw new InvalidArgumentError('Invalid source chat session id.')
  }
  if (isBotGroupMemberSession(rawSourceSessionId)) {
    throw new InvalidArgumentError('Group channel sessions cannot be merged into Home Chat.')
  }
  if (!bot.chatSessionId || !isOrcaSessionId(bot.chatSessionId)) {
    throw new InvalidArgumentError('Open this bot’s Home Chat first before merging context.')
  }
  const host = await requireStructuredHost(runtime)
  const store = host.deps.store
  const reader = conversationRecordReader(store)
  const sourceLive = resolveLineageRunningSession(reader, rawSourceSessionId)
  const sourceSessionId =
    sourceLive.kind !== 'unverifiable' && isOrcaSessionId(sourceLive.sessionId)
      ? sourceLive.sessionId
      : rawSourceSessionId
  if (isBotGroupMemberSession(sourceSessionId)) {
    throw new InvalidArgumentError('Group channel sessions cannot be merged into Home Chat.')
  }
  const targetLive = resolveLineageRunningSession(reader, bot.chatSessionId)
  const targetSessionId =
    targetLive.kind !== 'unverifiable' && isOrcaSessionId(targetLive.sessionId)
      ? targetLive.sessionId
      : bot.chatSessionId
  const sourceRecord = store.getRecord(sourceSessionId)
  if (!sourceRecord || !botOfHomeWorkspace([bot], sourceRecord.location.workspaceId)) {
    throw new InvalidArgumentError('Source chat does not belong to this bot.')
  }
  if (isBotBackgroundRun(runtime.lookAround, sourceRecord)) {
    throw new InvalidArgumentError('Background look-around or tidy-up runs cannot be merged.')
  }
  const root = createCanonicalOrcaSessionResolver(reader)
  if (root(sourceSessionId) === root(targetSessionId)) {
    throw new InvalidArgumentError('Cannot merge Home Chat into itself.')
  }
  if (!store.getRecord(targetSessionId)) {
    throw new InvalidArgumentError('Home Chat record was not found on this host.')
  }
  const sourceConv = await host.conversation(sourceSessionId).catch(() => null)
  if (!sourceConv) {
    throw new InvalidArgumentError('Could not open source chat history.')
  }
  const payload = await buildStructuredAgentSessionProviderHandoffPayload(
    sourceConv.journal,
    '',
    sourceRecord.lease.runtimeFence
  )
  if (!payload || payload.messageCount === 0) {
    throw new InvalidArgumentError('No conversation messages found in the selected chat.')
  }
  const sanitizedBody = stripControlsKeepNewlines(redactRescuedTokens(payload.text)).trim()
  if (!sanitizedBody) {
    throw new InvalidArgumentError('No conversation messages found in the selected chat.')
  }
  const boundedText =
    sanitizedBody.length <= MAX_ENTRY_CHARS
      ? sanitizedBody
      : `${sliceAtCodeUnitLimit(sanitizedBody, MAX_ENTRY_CHARS).trim()}\n[truncated]`
  const sourceTitle = sanitizeRescuedTitle(sourceRecord.conversationName)
  const entry = {
    id: randomUUID(),
    targetSessionId,
    sourceSessionId,
    sourceTitle,
    messageCount: payload.messageCount,
    chars: boundedText.length,
    text: boundedText,
    mergedAt: Date.now()
  }
  await enqueuePendingRescuedContext(botHomeFolder(bot), entry)
  const homeConv = await host.conversation(targetSessionId).catch(() => null)
  if (homeConv) {
    const translate = getRuntimeDesktopSurface().translateNotification ?? englishTranslate
    const noticeText = translate(
      'ztc.modelSwitch.mergeContextSuccess',
      'Merged {{count}} messages from "{{title}}" into Home Chat. They will be included on your next message.',
      { count: entry.messageCount, title: sourceTitle }
    )
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const freshFence = store.getRecord(targetSessionId)?.lease.runtimeFence
      if (freshFence === undefined) {
        break
      }
      try {
        await homeConv.journal.appendItem(
          { provider: 'orca', clientMessageId: `pelago-rescue:${entry.id}` },
          { kind: 'status', tone: 'notice', text: noticeText },
          { fence: freshFence, turnScope: AGENT_JOURNAL_THREAD_SCOPE }
        )
        break
      } catch (error) {
        if (attempt === 1) {
          console.warn('[bots] could not append merged-context notice into Home Chat:', error)
        }
      }
    }
  }
  return {
    ok: true,
    sourceSessionId,
    targetSessionId,
    sourceTitle,
    messageCount: entry.messageCount,
    chars: entry.chars
  }
}
