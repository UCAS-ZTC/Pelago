// Pure row-state projection builder for useMobileNativeChatTurnDisclosure.
import type { NativeChatMessage } from '../../../../../../src/shared/native-chat/native-chat-types'
import { nativeChatReasoningDisclosureKey } from '../../../../../../src/shared/native-chat/transcript/row-content/native-chat-reasoning-row'
import { NATIVE_CHAT_STREAMING_ID } from '../../../../../../src/shared/native-chat/transcript/streaming/native-chat-streaming'
import type { NativeChatTurnStatus } from '../../../../../../src/shared/native-chat/transcript/turns/native-chat-turn-status'
import type { MobileNativeChatTurnRow } from '../projection/use-mobile-native-chat-row-props'

export function buildMobileNativeChatTurnRow(input: {
  listIndex: number
  message: NativeChatMessage
  indexById: ReadonlyMap<string, number> | null | undefined
  turnKeys: readonly (string | undefined)[]
  bars: ReadonlyMap<string, { index: number; above?: boolean }>
  enabled: boolean
  quietTurns: ReadonlySet<string> | undefined
  activeTurnKey: string | undefined
  active: NativeChatTurnStatus | null
  completedByTurn: Readonly<Record<string, NativeChatTurnStatus>>
  summaries: ReadonlyMap<string, MobileNativeChatTurnRow['turnDiff']>
  expandedTurnIds: ReadonlySet<string>
  foldableTurnKeys: ReadonlySet<string>
  foldedRows: ReadonlySet<number>
  foldedToolRows: ReadonlySet<number>
  undrawnRows: ReadonlySet<number>
  automationTurns: ReadonlySet<string>
  actingTurns: ReadonlySet<string>
  inLiveWorkingTurn: (index: number) => boolean
  isWorking: boolean
  trailingRunIndex: number
  rows: readonly NativeChatMessage[]
  workRunHeads: ReadonlyMap<number, readonly NativeChatMessage[]>
  workRunJoined: ReadonlySet<number>
  activityJoins: ReadonlyMap<number, NonNullable<MobileNativeChatTurnRow['activityJoin']>>
  lineYields: boolean
  latestAssistantId: string | null | undefined
  liveReasoningId: string | null | undefined
  expandedReasoning: ReadonlySet<string>
  onToggleReasoning: (key: string) => void
  openUserMessages: ReadonlySet<string>
  onToggleUserMessage: (id: string) => void
}): MobileNativeChatTurnRow {
  const { listIndex, message } = input
  const index = input.indexById?.get(message.id) ?? listIndex
  const turnKey = input.turnKeys[index]
  const bar = turnKey === undefined ? undefined : input.bars.get(turnKey)
  const turnStatus =
    input.enabled && turnKey !== undefined && bar?.index === index && !input.quietTurns?.has(turnKey)
      ? turnKey === input.activeTurnKey
        ? input.active
        : (input.completedByTurn[turnKey] ?? null)
      : null
  return {
    turnDiff: input.summaries.get(message.id),
    turnStatus,
    ...(bar?.above === true && turnStatus !== null ? { turnStatusAbove: true } : {}),
    turnExpanded: turnKey ? input.expandedTurnIds.has(turnKey) : false,
    turnKey: turnKey && input.foldableTurnKeys.has(turnKey) ? turnKey : undefined,
    ...(turnKey === message.id ? { opensTurn: true as const } : {}),
    ...(turnKey !== undefined && input.automationTurns.has(turnKey)
      ? { inAutomationTurn: true as const }
      : {}),
    ...(turnKey !== undefined && input.actingTurns.has(turnKey)
      ? { inActingTurn: true as const }
      : {}),
    ...(input.foldedRows.has(index) || input.undrawnRows.has(index)
      ? { foldedAway: true }
      : input.foldedToolRows.has(index)
        ? { foldedTools: true }
        : {}),
    activeTurnIsWorking: input.enabled
      ? input.inLiveWorkingTurn(index)
      : input.isWorking && message.id === NATIVE_CHAT_STREAMING_ID,
    trailingRun:
      index === input.trailingRunIndex ||
      (input.workRunHeads.get(index)?.includes(input.rows[input.trailingRunIndex]!) ?? false),
    ...(input.workRunHeads.has(index)
      ? { workRun: input.workRunHeads.get(index), openReasoning: input.expandedReasoning }
      : {}),
    ...(input.workRunJoined.has(index) ? { joinsWorkRun: true } : {}),
    ...(input.activityJoins.has(index) ? { activityJoin: input.activityJoins.get(index) } : {}),
    mayStillGrow: !input.lineYields && message.id === input.latestAssistantId,
    reasoningIsLive: message.id === input.liveReasoningId,
    reasoningExpanded:
      message.role === 'reasoning' &&
      input.expandedReasoning.has(nativeChatReasoningDisclosureKey(message.id)),
    onToggleReasoning: input.onToggleReasoning,
    userMessageOpen: message.role === 'user' && input.openUserMessages.has(message.id),
    onToggleUserMessage: input.onToggleUserMessage
  }
}
