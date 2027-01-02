// Folds the earlier part of a chat while its journal is replayed for the model. The journal itself is only read.
import type { ModelFabricIrMessage } from '../../model-fabric/model-fabric-ir-types'
import { estimateTextTokens } from '../pelago-direct-context-budget'
import {
  buildReplayUnitsFromJournalItems,
  MAX_TOOL_ARGS_JSON_BYTES,
  PER_MESSAGE_REPLAY_BYTES,
  PER_TOOL_REPLAY_BYTES
} from '../pelago-direct-journal-replay-units'
import { putChatFoldFirst } from './chat-fold-carry'
import { foldChat } from './chat-folding'
import { matterHintText, mattersSpokenOf } from './chat-matter-hint'
import { chatTurns, messageText, type ChatRecordItem, type ChatTurn } from './chat-turns'

const ROOM_WITHOUT_A_LIMIT = 60_000
// Always the widest, whatever the model: the moments of folding must not move when the model changes. Read when needed,
// not when this file loads: it lies on a ring of imports, where the numbers can still be missing, and then nothing
// would ever be folded.
const widestCaps = () => ({
  msgCap: PER_MESSAGE_REPLAY_BYTES,
  toolCap: PER_TOOL_REPLAY_BYTES,
  toolArgsCap: MAX_TOOL_ARGS_JSON_BYTES
})

type ReplayLimits = { maxTokens?: number; maxBytes?: number }

export type FoldedReplay<T> = {
  /** What still goes to the model in full. */
  items: T[]
  text: string | null
  /** What the person wrote in the folded turns: they still stand for the files they named. */
  foldedUserTexts: string[]
  /** Says which folded matters a new message is about, if it plainly is about one. */
  hintFor: (message: string) => string | null
}

const notFolded = <T>(items: readonly T[]): FoldedReplay<T> => ({
  items: [...items],
  text: null,
  foldedUserTexts: [],
  hintFor: () => null
})

export function foldReplayedItems<T extends ChatRecordItem>(
  items: readonly T[],
  options: ReplayLimits & { turnsBefore: number; now: number; startsAfresh?: boolean }
): FoldedReplay<T> {
  const turns = chatTurns(items, options.turnsBefore)
  const tokensOf = (turn: ChatTurn): number =>
    buildReplayUnitsFromJournalItems(turn.items, widestCaps()).units.reduce((sum, { tokens }) => sum + tokens, 0)
  const fold = foldChat({ turns, tokensOf, room: options.maxTokens ?? ROOM_WITHOUT_A_LIMIT, now: options.now, startsAfresh: options.startsAfresh })
  if (!fold) {
    return notFolded(items)
  }
  const folded = new Set<ChatRecordItem>(turns.slice(0, fold.foldedTurns).flatMap((turn) => turn.items))
  return {
    items: items.filter((item) => !folded.has(item)),
    text: fold.text,
    foldedUserTexts: turns
      .slice(0, fold.foldedTurns)
      .flatMap(({ items: [first] }) =>
        first && first.body.kind === 'message' && first.body.role === 'user' ? [messageText(first.body)] : []
      ),
    hintFor: (message) => matterHintText(mattersSpokenOf(message, turns, fold.matters, fold.foldedTurns))
  }
}

/** What is left of the limits for the turns in full. */
export function limitsBesideFold<O extends ReplayLimits>(options: O, text: string | null): O {
  if (text === null) {
    return options
  }
  const { maxTokens, maxBytes } = options
  return {
    ...options,
    ...(maxTokens === undefined ? {} : { maxTokens: Math.max(128, maxTokens - estimateTextTokens(text)) }),
    ...(maxBytes === undefined ? {} : { maxBytes: Math.max(64, maxBytes - Buffer.byteLength(text, 'utf8')) })
  }
}

/** Replays what stays in full as ever, and puts the folded part ahead of it. */
export function replayBehindFold<
  T extends ChatRecordItem,
  O extends ReplayLimits & { foldEarlier?: boolean; skipItemIds?: ReadonlySet<string>; turnsBefore: number },
  R extends { messages: ModelFabricIrMessage[]; postFloorUserTexts?: string[] }
>(
  items: readonly T[],
  options: O,
  replay: (items: readonly T[], options: O) => R
): { result: R; items: T[]; hintFor: FoldedReplay<T>['hintFor'] } {
  // The switch is for measuring the one against the other; nobody else needs it.
  const isOn = options.foldEarlier === true && process.env.PELAGO_CHAT_FOLDING !== 'off'
  const fold = isOn
    ? foldReplayedItems(items.filter(({ itemId }) => !options.skipItemIds?.has(itemId)), { ...options, now: Date.now() })
    : notFolded(items)
  const result = replay(fold.items, limitsBesideFold(options, fold.text))
  if (fold.text !== null) {
    putChatFoldFirst(result.messages, [{ kind: 'text', text: fold.text }])
    result.postFloorUserTexts = [...fold.foldedUserTexts, ...(result.postFloorUserTexts ?? [])]
  }
  return { result, items: fold.items, hintFor: fold.hintFor }
}
