// The folded part of a chat is short already and holds the handles to the record. The compaction near the limit of the
// window therefore works on the rest and gets the folded part back whole, instead of summarising overviews once more.
import type { ModelFabricIrMessage, ModelFabricIrPart } from '../../model-fabric/model-fabric-ir-types'
import { estimateIrMessageBytes } from '../pelago-direct-compaction-digest'
import { estimateIrMessageTokens } from '../pelago-direct-context-budget'

export const CHAT_FOLD_PREFIX = '[Pelago: earlier parts of this chat, folded]'

export const isChatFoldPart = (part: ModelFabricIrPart): boolean =>
  part.kind === 'text' && part.text.startsWith(CHAT_FOLD_PREFIX)

/** Puts the folded part ahead of a history; true when that took a message of its own. */
export function putChatFoldFirst(
  messages: ModelFabricIrMessage[],
  parts: readonly ModelFabricIrPart[]
): boolean {
  const first = messages[0]
  if (first?.role === 'user' && !first.parts.some(({ kind }) => kind === 'tool_result')) {
    messages[0] = { role: 'user', parts: [...parts, ...first.parts] }
    return false
  }
  messages.unshift({ role: 'user', parts: [...parts] })
  return true
}

type Limits = { overheadTokens?: number; maxTokens: number; maxBytes?: number; pinnedCurrentTurnIndex?: number }
type Compacted = {
  messages: ModelFabricIrMessage[]
  pinnedCurrentTurnIndex: number
  preTurnCheckpointMessages?: ModelFabricIrMessage[] | null
}

export async function compactBesidesChatFold<O extends Limits, R extends Compacted>(
  messages: readonly ModelFabricIrMessage[],
  options: O,
  compact: (messages: readonly ModelFabricIrMessage[], options: O) => Promise<R>
): Promise<R> {
  const folded = messages.flatMap(({ role, parts }) => (role === 'user' ? parts.filter(isChatFoldPart) : []))
  if (folded.length === 0) {
    return compact(messages, options)
  }
  const pinned = options.pinnedCurrentTurnIndex ?? messages.length - 1
  let pinnedRest = pinned
  const rest = messages.flatMap((message, index) => {
    const parts = message.parts.filter((part) => !isChatFoldPart(part))
    if (parts.length > 0) {
      return [parts.length === message.parts.length ? message : { role: message.role, parts }]
    }
    pinnedRest -= index < pinned ? 1 : 0
    return []
  })
  const carried: ModelFabricIrMessage = { role: 'user', parts: folded }
  const tokens = estimateIrMessageTokens(carried)
  const result = await compact(rest, {
    ...options,
    overheadTokens: (options.overheadTokens ?? 0) + tokens,
    maxTokens: Math.max(256, options.maxTokens - tokens),
    ...(options.maxBytes === undefined
      ? {}
      : { maxBytes: Math.max(512, options.maxBytes - estimateIrMessageBytes(carried)) }),
    pinnedCurrentTurnIndex: Math.max(0, pinnedRest)
  })
  const all = [...result.messages]
  const shift = putChatFoldFirst(all, folded) ? 1 : 0
  const checkpoint = result.preTurnCheckpointMessages ? [...result.preTurnCheckpointMessages] : null
  if (checkpoint) {
    putChatFoldFirst(checkpoint, folded)
  }
  return {
    ...result,
    messages: all,
    pinnedCurrentTurnIndex: result.pinnedCurrentTurnIndex + shift,
    ...(checkpoint ? { preTurnCheckpointMessages: checkpoint } : {})
  }
}
