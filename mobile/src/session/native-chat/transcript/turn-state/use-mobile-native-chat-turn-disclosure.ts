import { useMobileNativeChatGeneratedImageAnswers } from '../message-content/use-mobile-native-chat-generated-image-answers'
import { useMobileNativeChatTurnDiffs } from './use-mobile-native-chat-turn-diffs'
import type { MobileNativeChatTurnRow } from '../projection/use-mobile-native-chat-row-props'
import { useCallback, useMemo } from 'react'
import { useMobileNativeChatScopedOpenKeys } from './use-mobile-native-chat-scoped-open-keys'
import { foldBotItemNotes } from '../../../../../../src/shared/bots/bot-item-note-runs'
import type { NativeChatMessage } from '../../../../../../src/shared/native-chat/native-chat-types'
import { nativeChatReasoningDisclosureKey } from '../../../../../../src/shared/native-chat/transcript/row-content/native-chat-reasoning-row'
import { mobileLiveLineGate, type LiveLineExtras } from './mobile-native-chat-live-line-gate'
import { buildMobileNativeChatTurnRow } from './mobile-native-chat-turn-row-builder'
import {
  nativeChatLiveLine,
  type NativeChatLiveLine
} from '../../../../../../src/shared/native-chat/transcript/row-content/native-chat-live-line'
import type {
  NativeChatSettledTurns,
  NativeChatTurnStatus
} from '../../../../../../src/shared/native-chat/transcript/turns/native-chat-turn-status'
import { isNativeChatRowInLiveWorkingTurn } from '../../../../../../src/shared/native-chat/transcript/turns/native-chat-live-turn-membership'
import {
  nativeChatTurnMembership,
  type NativeChatTurnJournal
} from '../../../../../../src/shared/native-chat/transcript/turns/native-chat-turn-membership'
import { nativeChatMessagesWaitingBehindLiveTurn } from '../../../../../../src/shared/native-chat/transcript/turns/native-chat-messages-waiting-behind-live-turn'
import type { NativeChatResolvedPrompt } from '../../../../../../src/shared/native-chat/input/questions/native-chat-resolution-receipt'
import { useMobileNativeChatTranscriptRows } from './use-mobile-native-chat-transcript-rows'
import type { MobileNativeChatRunPresentation } from '../projection/mobile-native-chat-run-descriptors'
import {
  nativeChatRowsInDrawOrder,
  nativeChatTurnBarRows
} from '../../../../../../src/shared/native-chat/transcript/turns/native-chat-turn-grouping'
import { useMobileNativeChatTurnStatus } from './use-mobile-native-chat-turn-status'
import { mobileNativeChatQuietTurns } from './mobile-native-chat-quiet-turns'
import { useMobileNativeChatQuietAnswers } from './use-mobile-native-chat-quiet-answers'
import { structuredAgentTurnOpeningSendPending } from '../../../../../../src/shared/agent-session/view/structured-agent-session-turn-timing'

const NO_TURN_KEYS: readonly undefined[] = []

export type MobileNativeChatLiveLine = NativeChatLiveLine & LiveLineExtras

export function useMobileNativeChatTurnDisclosure({
  messages,
  enabled,
  isWorking,
  workingStartedAt,
  settledTurns,
  turnJournal = null,
  thinking = false,
  activityText = null,
  stopping = false,
  lineYields = false,
  receipts,
  scopeKey,
  showsTurnDiffs = true
}: {
  messages: readonly NativeChatMessage[]
  enabled: boolean
  isWorking: boolean
  workingStartedAt?: number | null
  settledTurns?: NativeChatSettledTurns | null
  turnJournal?: NativeChatTurnJournal | null
  thinking?: boolean
  activityText?: string | null
  stopping?: boolean
  lineYields?: boolean
  receipts?: ReadonlyMap<string, NativeChatResolvedPrompt> | null
  scopeKey: string
  /** Off in a bot's chat, whose own edits are scratch files: its workers do the code work. */
  showsTurnDiffs?: boolean
}): {
  active: NativeChatTurnStatus | null
  presentation: MobileNativeChatRunPresentation
  activeActivityText: string | null
  onToggleTurn: (turnKey: string) => void
  resolveRow: (index: number, message: NativeChatMessage) => MobileNativeChatTurnRow
  listMessages: readonly NativeChatMessage[]
  waitingRows: readonly { item: NativeChatMessage; index: number }[]
  liveLine: MobileNativeChatLiveLine | null
  onToggleReasoning: (key: string) => void
} {
  const {
    rows: sourceRows,
    turnKeys,
    liveTurnKey,
    unresolvedRowIds,
    partialTurnKey
  } = useMemo(() => {
    if (!enabled) {
      return {
        rows: foldBotItemNotes(messages),
        turnKeys: NO_TURN_KEYS,
        liveTurnKey: undefined,
        unresolvedRowIds: undefined,
        partialTurnKey: undefined
      }
    }
    const membership = nativeChatTurnMembership(messages, turnJournal)
    const turnKeys = nativeChatRowsInDrawOrder(membership.turnKeys, membership.drawOrder)
    return {
      rows: foldBotItemNotes(nativeChatRowsInDrawOrder(messages, membership.drawOrder), turnKeys),
      turnKeys,
      liveTurnKey: membership.liveTurnKey,
      partialTurnKey: membership.partialTurnKey,
      unresolvedRowIds: membership.unresolvedRowIds
    }
  }, [enabled, messages, turnJournal])
  const turnStatuses = useMobileNativeChatTurnStatus({
    turnKeys,
    liveTurnKey,
    enabled,
    // The clock starts once the host has the opening message.
    isWorking:
      isWorking && !structuredAgentTurnOpeningSendPending(liveTurnKey, turnJournal?.submissions),
    workingStartedAt,
    settledTurns,
    thinking,
    scopeKey
  })
  const { active, activeTurnKey, completedByTurn } = turnStatuses
  const rows = useMobileNativeChatGeneratedImageAnswers(
    enabled,
    sourceRows,
    turnKeys,
    completedByTurn
  )
  const summaries = useMobileNativeChatTurnDiffs(
    rows,
    enabled,
    showsTurnDiffs,
    turnKeys,
    partialTurnKey
  )
  const quiet = useMemo(
    () => (enabled ? mobileNativeChatQuietTurns(rows, turnKeys, completedByTurn, summaries) : null),
    [completedByTurn, enabled, rows, summaries, turnKeys]
  )
  const waiting = useMemo(() => {
    const ids = enabled
      ? nativeChatMessagesWaitingBehindLiveTurn(
          rows,
          turnJournal?.items,
          stopping,
          turnJournal?.submissions,
          turnJournal ?? {}
        )
      : null
    if (!ids?.size && !quiet?.ids.size) {
      return { listMessages: rows, waitingRows: [], indexById: null }
    }
    return {
      // Rows merged into a later one are among the quiet ids, and draw inside it.
      listMessages: (quiet?.shown ?? rows).filter((m) => !ids?.has(m.id) && !quiet?.ids.has(m.id)),
      waitingRows: rows.flatMap((item, index) => (ids?.has(item.id) ? [{ item, index }] : [])),
      indexById: new Map(rows.map((message, index) => [message.id, index]))
    }
  }, [enabled, quiet, rows, stopping, turnJournal])
  const [expandedTurnIds, toggleExpandedTurn] = useMobileNativeChatScopedOpenKeys(scopeKey)
  const [expandedReasoning, toggleReasoning] = useMobileNativeChatScopedOpenKeys(scopeKey)
  const [openUserMessages, toggleUserMessage] = useMobileNativeChatScopedOpenKeys(scopeKey)
  const bars = useMemo(() => nativeChatTurnBarRows(rows, turnKeys), [rows, turnKeys])

  const inLiveWorkingTurn = useCallback(
    (index: number) =>
      isNativeChatRowInLiveWorkingTurn(
        turnKeys[index],
        liveTurnKey,
        enabled && isWorking,
        unresolvedRowIds?.has(rows[index]!.id)
      ),
    [enabled, isWorking, liveTurnKey, turnKeys, unresolvedRowIds, rows]
  )
  const answers = useMobileNativeChatQuietAnswers({ enabled, rows, turnKeys, inLiveWorkingTurn })
  const activeActivityText = enabled && isWorking ? (activityText ?? null) : null
  const gate = mobileLiveLineGate(enabled, isWorking, active, rows, liveTurnKey, turnKeys)
  const line = useMemo(
    () =>
      nativeChatLiveLine({
        draws: gate.working && !lineYields,
        thinking: active?.thinking === true,
        stopping,
        activityText: activeActivityText,
        messages: rows,
        inLiveWorkingTurn
      }),
    [active, activeActivityText, gate.working, inLiveWorkingTurn, lineYields, rows, stopping]
  )
  const liveReasoningId = line?.reasoning?.message.id
  const liveLine = useMemo<MobileNativeChatLiveLine | null>(
    () =>
      line && {
        ...line,
        awaitsAgent: gate.awaitsAgent,
        reasoningExpanded:
          line.reasoning !== null &&
          expandedReasoning.has(nativeChatReasoningDisclosureKey(line.reasoning.message.id))
      },
    [expandedReasoning, gate.awaitsAgent, line]
  )
  const { fold, trailingRunIndex, workRuns, activityJoins } = useMobileNativeChatTranscriptRows({
    enabled,
    rows,
    turnKeys,
    receipts,
    undrawnRows: answers.undrawnRows,
    completedByTurn,
    expandedTurnKeys: expandedTurnIds,
    liveReasoningId,
    turnDiffs: summaries,
    turnBars: { bars, quiet, active, activeTurnKey }
  })
  const presentation = useMemo(
    () => ({ rows, workRuns, turnKeys, receipts }),
    [rows, workRuns, turnKeys, receipts]
  )
  const latestAssistantId = useMemo(
    () => waiting.listMessages.findLast((row) => row.role === 'assistant')?.id ?? null,
    [waiting.listMessages]
  )
  const resolveRow = useCallback(
    (listIndex: number, message: NativeChatMessage): MobileNativeChatTurnRow =>
      buildMobileNativeChatTurnRow({
        listIndex,
        message,
        indexById: waiting.indexById,
        turnKeys,
        bars,
        enabled,
        quietTurns: quiet?.turns,
        activeTurnKey,
        active,
        completedByTurn,
        summaries,
        expandedTurnIds,
        foldableTurnKeys: fold.foldableTurnKeys,
        foldedRows: fold.foldedRows,
        foldedToolRows: fold.foldedToolRows,
        undrawnRows: answers.undrawnRows,
        automationTurns: answers.automationTurns,
        actingTurns: answers.actingTurns,
        inLiveWorkingTurn,
        isWorking,
        trailingRunIndex,
        rows,
        workRunHeads: workRuns.heads,
        workRunJoined: workRuns.joined,
        activityJoins,
        lineYields,
        latestAssistantId,
        liveReasoningId,
        expandedReasoning,
        onToggleReasoning: toggleReasoning,
        openUserMessages,
        onToggleUserMessage: toggleUserMessage
      }),
    [
      turnKeys,
      answers,
      summaries,
      waiting,
      quiet,
      bars,
      enabled,
      activeTurnKey,
      active,
      completedByTurn,
      expandedTurnIds,
      inLiveWorkingTurn,
      trailingRunIndex,
      workRuns,
      activityJoins,
      fold,
      rows,
      latestAssistantId,
      lineYields,
      liveReasoningId,
      expandedReasoning,
      toggleReasoning,
      isWorking,
      openUserMessages,
      toggleUserMessage
    ]
  )

  return {
    active,
    presentation,
    activeActivityText,
    onToggleTurn: toggleExpandedTurn,
    resolveRow,
    listMessages: waiting.listMessages,
    waitingRows: waiting.waitingRows,
    liveLine,
    onToggleReasoning: toggleReasoning
  }
}
