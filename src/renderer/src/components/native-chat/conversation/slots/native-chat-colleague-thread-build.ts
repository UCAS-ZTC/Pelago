// Builds per-origin colleague thread payloads, continuation work summaries, and merged turn timing.
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import { isQuietBotResult } from '../../../../../../shared/bot-quiet-result'
import type { NativeChatTurnStatus } from '../../../../../../shared/native-chat/transcript/turns/native-chat-turn-status'
import { nativeChatToolRunOutcome } from '../../../../../../shared/native-chat/tools/native-chat-tool-run-outcome'
import { deriveNativeChatRowContent } from '../../../../../../shared/native-chat/transcript/row-content/native-chat-row-content'
import type { NativeChatTranscriptSlotsInput } from './native-chat-transcript-input'
import type { ColleagueThreadIndexResult } from './native-chat-colleague-threads'
import type {
  NativeChatColleagueContinuation,
  NativeChatColleaguePending,
  NativeChatColleagueThread,
  NativeChatColleagueThreadEntry
} from './native-chat-colleague-thread-types'

const QUOTE_ESTIMATE_PX = 96
const WAITING_ESTIMATE_PX = 36
const CONTINUATION_HEADER_PX = 24
/** Without a known state a colleague is said to be answering only this long after being asked. */
const UNKNOWN_STATE_WAIT_MS = 2 * 3_600_000

/** Cancelled work and mail nobody has to answer must not read "waiting" for ever. */
function isStillAwaited(
  pending: NativeChatColleaguePending,
  delegationOpenById: ReadonlyMap<string, boolean> | undefined,
  now: number
): boolean {
  return (
    delegationOpenById?.get(pending.refId) ??
    (pending.sentAt !== null && now - pending.sentAt < UNKNOWN_STATE_WAIT_MS)
  )
}

function replyTurnWorkSummary(
  messages: readonly NativeChatMessage[],
  turnKeys: readonly (string | undefined)[],
  replyTurnKey: string,
  absorbedIds: ReadonlySet<string>,
  liveTurnKey: string | undefined,
  working: boolean
): {
  continuation: NativeChatColleagueContinuation
  absorbed: string[]
} {
  const absorbed: string[] = []
  const workMessages: NativeChatMessage[] = []
  let proseMessage: NativeChatMessage | null = null
  let failedToolCount = 0
  let latestTimestamp: number | null = null
  for (let i = 0; i < messages.length; i += 1) {
    if (turnKeys[i] !== replyTurnKey) {
      continue
    }
    const row = messages[i]!
    absorbed.push(row.id)
    if (absorbedIds.has(row.id) || row.role === 'user') {
      continue
    }
    if (row.timestamp !== null) {
      latestTimestamp = row.timestamp
    }
    const content = deriveNativeChatRowContent(row.blocks)
    if (content.tools.length > 0) {
      failedToolCount += nativeChatToolRunOutcome(content.tools, {
        activeTurnIsWorking: false
      }).failedCallCount
    }
    const isVisibleProse =
      row.role === 'assistant' &&
      ((content.markdown.trim().length > 0 && !isQuietBotResult(content.markdown)) ||
        content.hasImages)
    if (isVisibleProse) {
      if (proseMessage) {
        workMessages.push(proseMessage)
      }
      proseMessage = row
      if (content.tools.length > 0 || content.backgroundTasks.length > 0) {
        workMessages.push(row)
      }
    } else if (
      row.role === 'reasoning' ||
      content.tools.length > 0 ||
      content.backgroundTasks.length > 0 ||
      content.subagentGroups.length > 0
    ) {
      workMessages.push(row)
    }
  }
  const active = working && replyTurnKey === liveTurnKey
  return {
    continuation: {
      turnKey: replyTurnKey,
      message: proseMessage,
      workMessages,
      timestamp: proseMessage?.timestamp ?? latestTimestamp,
      activeTurnIsWorking: active,
      trailingRun: active,
      failedToolCount
    },
    absorbed
  }
}

export function estimateColleagueThreadExtraHeight(
  thread: NativeChatColleagueThread,
  scale: number
): number {
  let extra = 0
  for (const entry of thread.entries) {
    if (entry.kind === 'quote') {
      extra += QUOTE_ESTIMATE_PX * scale
    } else if (entry.continuation.message) {
      const len = deriveNativeChatRowContent(entry.continuation.message.blocks).markdown.length
      const lines = Math.max(1, Math.ceil(len / 72))
      extra += (CONTINUATION_HEADER_PX + lines * 22) * scale
    }
  }
  extra += thread.pending.length * WAITING_ESTIMATE_PX * scale
  return extra
}

export function buildColleagueOriginThreads(
  input: NativeChatTranscriptSlotsInput,
  index: ColleagueThreadIndexResult
): Map<string, NativeChatColleagueThread> {
  const threads = new Map<string, NativeChatColleagueThread>()
  const working = input.isWorking || input.lifecycleWorking
  const openById = input.colleagueReplies?.delegationOpenById
  const now = Date.now()
  const originKeys = new Set<string>([
    ...index.quotesByOriginTurn.keys(),
    ...index.pendingByOriginTurn.keys()
  ])
  for (const originTurnKey of originKeys) {
    const quotes = index.quotesByOriginTurn.get(originTurnKey) ?? []
    const pending = (index.pendingByOriginTurn.get(originTurnKey) ?? []).filter((item) =>
      isStillAwaited(item, openById, now)
    )
    if (quotes.length === 0 && pending.length === 0) {
      continue
    }
    const entries: NativeChatColleagueThreadEntry[] = []
    const absorbedSet = new Set<string>()
    const emittedContinuations = new Set<string>()
    let addedWorkedSeconds = 0
    let activeContinuationStatus: NativeChatTurnStatus | undefined
    let hasFoldableWork = false
    let foldedFailedToolCount = 0

    const inlineReplyTurns = [...index.inlineMergedReplyTurns.entries()]
      .filter(([, target]) => target === originTurnKey)
      .map(([replyKey]) => replyKey)
    const appendContinuationFor = (replyTurnKey: string) => {
      if (emittedContinuations.has(replyTurnKey)) {
        return
      }
      emittedContinuations.add(replyTurnKey)
      const { continuation, absorbed } = replyTurnWorkSummary(
        input.messages,
        input.turnKeys,
        replyTurnKey,
        index.absorbedMessageIds,
        input.liveTurnKey,
        working
      )
      for (const id of absorbed) {
        absorbedSet.add(id)
      }
      const replyStatus =
        replyTurnKey === input.liveTurnKey
          ? input.turnStatuses.active
          : input.turnStatuses.completedByTurn[replyTurnKey]
      if (replyStatus?.workedSeconds != null) {
        addedWorkedSeconds += replyStatus.workedSeconds
      } else if (replyStatus && continuation.activeTurnIsWorking) {
        activeContinuationStatus = replyStatus
      }
      if (continuation.workMessages.length > 0) {
        hasFoldableWork = true
        foldedFailedToolCount += continuation.failedToolCount
      }
      if (
        continuation.message !== null ||
        continuation.workMessages.length > 0 ||
        continuation.activeTurnIsWorking
      ) {
        entries.push({ kind: 'continuation', continuation })
      }
    }
    for (let i = 0; i < quotes.length; i += 1) {
      const item = quotes[i]!
      entries.push({ kind: 'quote', quote: item.quote })
      absorbedSet.add(item.quote.sourceMessageId)
      const nextSameReplyTurn = quotes[i + 1]?.replyTurnKey === item.replyTurnKey
      if (item.inline && !nextSameReplyTurn) {
        appendContinuationFor(item.replyTurnKey)
      }
    }
    // Include any earlier inline turn whose quote was replaced in place by a Corrected Report.
    for (const replyTurnKey of inlineReplyTurns) {
      appendContinuationFor(replyTurnKey)
    }
    threads.set(originTurnKey, {
      originTurnKey,
      originMessageId: index.originAnchorMessageId.get(originTurnKey) ?? originTurnKey,
      entries,
      pending,
      absorbedMessageIds: [...absorbedSet],
      addedWorkedSeconds,
      ...(activeContinuationStatus ? { activeContinuationStatus } : {}),
      hasFoldableWork,
      foldedFailedToolCount
    })
  }
  return threads
}

export function mergeColleagueTurnStatus(
  base: NativeChatTurnStatus | undefined,
  thread: NativeChatColleagueThread
): NativeChatTurnStatus | undefined {
  if (!base) {
    return base
  }
  if (thread.activeContinuationStatus) {
    const priorSeconds = (base.workedSeconds ?? 0) + thread.addedWorkedSeconds
    const activeStart = thread.activeContinuationStatus.startedAt
    return {
      ...thread.activeContinuationStatus,
      startedAt: activeStart !== null ? activeStart - priorSeconds * 1000 : base.startedAt,
      workedSeconds: null
    }
  }
  if (base.workedSeconds == null || thread.addedWorkedSeconds === 0) {
    return base
  }
  return {
    ...base,
    workedSeconds: base.workedSeconds + thread.addedWorkedSeconds
  }
}
