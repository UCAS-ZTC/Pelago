// Builds per-origin colleague thread payloads, continuation work summaries, and merged turn timing.
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import { isQuietBotResult } from '../../../../../../shared/bot-quiet-result'
import type { NativeChatTurnStatus } from '../../../../../../shared/native-chat/transcript/turns/native-chat-turn-status'
import {
  nativeChatTurnFold,
  nativeChatTurnFoldRow
} from '../../../../../../shared/native-chat/transcript/folding/native-chat-turn-fold'
import {
  nativeChatRowRendersProse,
  nativeChatRowSpeaksOrActs
} from '../../../../../../shared/native-chat/transcript/folding/native-chat-trailing-run'
import { deriveNativeChatRowContent } from '../../../../../../shared/native-chat/transcript/row-content/native-chat-row-content'
import type { NativeChatTranscriptSlotsInput } from './native-chat-transcript-input'
import type {
  AttachedQuoteEntry,
  ColleagueThreadIndexResult
} from './native-chat-colleague-threads'
import { isContinuationAbsorbableRow } from './native-chat-colleague-slot-helpers'
import type {
  NativeChatColleagueContinuation,
  NativeChatColleaguePending,
  NativeChatColleagueThread,
  NativeChatColleagueThreadEntry
} from './native-chat-colleague-thread-types'

const QUOTE_ESTIMATE_PX = 96
const SUPERSEDED_ESTIMATE_PX = 28
const WAITING_ESTIMATE_PX = 36
const CONTINUATION_HEADER_PX = 24
/** Without a known state a colleague is said to be answering only this long after being asked. */
const UNKNOWN_STATE_WAIT_MS = 2 * 3_600_000
const EMPTY_EXPANDED: ReadonlySet<string> = new Set()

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
  input: NativeChatTranscriptSlotsInput,
  replyTurnKey: string,
  absorbedIds: ReadonlySet<string>,
  settledTurnKeys: ReadonlySet<string>,
  working: boolean
): {
  continuation: NativeChatColleagueContinuation
  absorbed: string[]
  hasFoldableWork: boolean
} {
  const { messages, turnKeys, receipts, liveTurnKey, botAnswers, liveReasoningId } = input
  const turnMessages: NativeChatMessage[] = []
  for (let i = 0; i < messages.length; i += 1) {
    if (turnKeys[i] === replyTurnKey) {
      turnMessages.push(messages[i]!)
    }
  }
  const foldRows = turnMessages.map((row) =>
    nativeChatTurnFoldRow(row, replyTurnKey, receipts.get(row.id), botAnswers)
  )
  const { foldedRows, foldedToolRows, foldableTurnKeys, foldedFailedToolCounts } =
    nativeChatTurnFold({
      rows: foldRows,
      settledTurnKeys,
      expandedTurnKeys: EMPTY_EXPANDED
    })

  const absorbed: string[] = []
  const orderedMessages: NativeChatMessage[] = []
  const workMessages: NativeChatMessage[] = []
  const answerMessageIds: string[] = []
  const foldedToolMessageIds: string[] = []
  let proseMessage: NativeChatMessage | null = null
  let latestTimestamp: number | null = null

  for (const [idx, row] of turnMessages.entries()) {
    if (
      absorbedIds.has(row.id) ||
      row.id === liveReasoningId ||
      receipts.has(row.id) ||
      !isContinuationAbsorbableRow(row)
    ) {
      continue
    }
    absorbed.push(row.id)
    orderedMessages.push(row)
    if (row.timestamp !== null) {
      latestTimestamp = row.timestamp
    }
    const isFolded = foldedRows.has(idx)
    if (isFolded) {
      workMessages.push(row)
      continue
    }
    answerMessageIds.push(row.id)
    if (foldedToolRows.has(idx)) {
      foldedToolMessageIds.push(row.id)
    }
    const content = deriveNativeChatRowContent(row.blocks)
    const isVisibleProse =
      row.role === 'assistant' &&
      ((content.markdown.trim().length > 0 && !isQuietBotResult(content.markdown)) ||
        content.hasImages)
    if (isVisibleProse) {
      proseMessage = row
    }
  }

  const trailingRow = orderedMessages.findLast((row) =>
    nativeChatRowSpeaksOrActs(row, nativeChatRowRendersProse(row), receipts)
  )
  const active = working && replyTurnKey === liveTurnKey
  const failedToolCount = foldedFailedToolCounts.get(replyTurnKey) ?? 0
  const hasFoldableWork =
    foldableTurnKeys.has(replyTurnKey) ||
    workMessages.length > 0 ||
    foldedToolMessageIds.length > 0

  return {
    continuation: {
      turnKey: replyTurnKey,
      message: proseMessage,
      workMessages,
      messages: orderedMessages,
      answerMessageIds,
      foldedToolMessageIds,
      trailingRowId: trailingRow?.id ?? null,
      timestamp: proseMessage?.timestamp ?? latestTimestamp,
      activeTurnIsWorking: active,
      trailingRun: active,
      failedToolCount
    },
    absorbed,
    hasFoldableWork
  }
}

export function estimateColleagueThreadExtraHeight(
  thread: NativeChatColleagueThread,
  scale: number
): number {
  let extra = 0
  for (const entry of thread.entries) {
    if (entry.kind === 'quote') {
      extra += (entry.quote.superseded ? SUPERSEDED_ESTIMATE_PX : QUOTE_ESTIMATE_PX) * scale
    } else if (entry.continuation.message) {
      const len = deriveNativeChatRowContent(entry.continuation.message.blocks).markdown.length
      const lines = Math.max(1, Math.ceil(len / 72))
      extra += (CONTINUATION_HEADER_PX + lines * 22) * scale
    }
  }
  extra += thread.pending.length * WAITING_ESTIMATE_PX * scale
  extra += (thread.canceled?.length ?? 0) * WAITING_ESTIMATE_PX * scale
  return extra
}

export type BuiltColleagueThreads = Readonly<{
  threads: Map<string, NativeChatColleagueThread>
  sameTurnQuotesByOrigin: Map<string, readonly AttachedQuoteEntry[]>
}>

export function buildColleagueOriginThreads(
  input: NativeChatTranscriptSlotsInput,
  index: ColleagueThreadIndexResult
): BuiltColleagueThreads {
  const threads = new Map<string, NativeChatColleagueThread>()
  const sameTurnQuotesByOrigin = new Map<string, readonly AttachedQuoteEntry[]>()
  const working = input.isWorking || input.lifecycleWorking
  const openById = input.colleagueReplies?.delegationOpenById
  const canceledIds = input.colleagueReplies?.canceledDelegationIds
  const now = Date.now()
  const settledTurnKeys = new Set(
    Object.entries(input.turnStatuses.completedByTurn)
      .filter(([, status]) => status.workedSeconds != null)
      .map(([turnKey]) => turnKey)
  )
  const originKeys = new Set<string>([
    ...index.quotesByOriginTurn.keys(),
    ...index.pendingByOriginTurn.keys()
  ])
  for (const originTurnKey of originKeys) {
    const allQuotes = index.quotesByOriginTurn.get(originTurnKey) ?? []
    const sameTurnQuotes = allQuotes.filter((item) => item.sameTurn)
    const endQuotes = allQuotes.filter((item) => !item.sameTurn)
    if (sameTurnQuotes.length > 0) {
      sameTurnQuotesByOrigin.set(originTurnKey, sameTurnQuotes)
    }
    const rawPending = index.pendingByOriginTurn.get(originTurnKey) ?? []
    const canceled: NativeChatColleaguePending[] = []
    const pending: NativeChatColleaguePending[] = []
    for (const item of rawPending) {
      if (canceledIds?.has(item.refId) || index.canceledRefIds.has(item.refId)) {
        canceled.push(item)
      } else if (isStillAwaited(item, openById, now)) {
        pending.push(item)
      }
    }
    if (endQuotes.length === 0 && pending.length === 0 && canceled.length === 0) {
      continue
    }
    const entries: NativeChatColleagueThreadEntry[] = []
    const absorbedSet = new Set<string>()
    const emittedContinuations = new Set<string>()
    let addedWorkedSeconds = 0
    let activeContinuationStatus: NativeChatTurnStatus | undefined
    let hasFoldableWork = false
    let foldedFailedToolCount = 0

    const appendContinuationFor = (replyTurnKey: string) => {
      if (emittedContinuations.has(replyTurnKey)) {
        return
      }
      emittedContinuations.add(replyTurnKey)
      const { continuation, absorbed, hasFoldableWork: contFolds } = replyTurnWorkSummary(
        input,
        replyTurnKey,
        index.absorbedMessageIds,
        settledTurnKeys,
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
      if (contFolds) {
        hasFoldableWork = true
        foldedFailedToolCount += continuation.failedToolCount
      }
      if (
        (continuation.messages?.length ?? 0) > 0 ||
        continuation.message !== null ||
        continuation.workMessages.length > 0 ||
        continuation.activeTurnIsWorking
      ) {
        entries.push({ kind: 'continuation', continuation })
      }
    }
    // Quotes remain in strict chronological arrival order (superseded quotes stay at their
    // original time and corrections append at arrival time), so continuations stay chronological.
    for (let i = 0; i < endQuotes.length; i += 1) {
      const item = endQuotes[i]!
      entries.push({ kind: 'quote', quote: item.quote })
      absorbedSet.add(item.quote.sourceMessageId)
      const nextSameReplyTurn = endQuotes[i + 1]?.replyTurnKey === item.replyTurnKey
      if (item.inline && !nextSameReplyTurn) {
        appendContinuationFor(item.replyTurnKey)
      }
    }
    const resolvedAnchor = index.originAnchorMessageId.get(originTurnKey)
    threads.set(originTurnKey, {
      originTurnKey,
      originMessageId: resolvedAnchor ?? `${originTurnKey}:colleague-thread`,
      entries,
      pending,
      ...(canceled.length > 0 ? { canceled } : {}),
      absorbedMessageIds: [...absorbedSet],
      addedWorkedSeconds,
      ...(activeContinuationStatus ? { activeContinuationStatus } : {}),
      hasFoldableWork,
      foldedFailedToolCount
    })
  }
  return { threads, sameTurnQuotesByOrigin }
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
