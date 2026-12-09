// Replays Pelago Direct IR conversation history directly from `session.journal.reads` (zero handle files).
import { isRootAgentJournalItem } from '../../shared/agent-session/journal/agent-session-journal-producer'
import type {
  AgentJournalItemBody,
  AgentJournalMessageItem,
  AgentJournalRenderItem
} from '../../shared/agent-session/journal/agent-session-journal-types'
import { clampUtf8TextPrefix } from '../../shared/text/utf8-byte-limits'
import type { ModelFabricIrMessage, ModelFabricIrPart } from '../model-fabric/model-fabric-ir-types'
import type { AgentSessionJournalReads } from '../native-chat/agent-session-journal/journal-reads'
import { boundUtf8HeadTail } from './pelago-direct-output-sanitizer'

const DEFAULT_MAX_REPLAY_BYTES = 180 * 1024
const PER_MESSAGE_REPLAY_BYTES = 24 * 1024
const PER_TOOL_REPLAY_BYTES = 6 * 1024
const MAX_TOOL_ARGS_JSON_BYTES = 4 * 1024

type ReplayUnit = {
  messages: ModelFabricIrMessage[]
  bytes: number
}

function extractMessageText(body: AgentJournalMessageItem): string {
  const chunks: string[] = []
  for (const block of body.blocks) {
    if (block.type === 'text' && block.text) {
      chunks.push(block.text)
    }
  }
  return chunks.join('\n').trim()
}

function estimatePartBytes(part: ModelFabricIrPart): number {
  switch (part.kind) {
    case 'text':
      return Buffer.byteLength(part.text, 'utf8') + 16
    case 'thinking':
      return Buffer.byteLength(part.text, 'utf8') + 16
    case 'tool_call':
      return Buffer.byteLength(part.argsJson, 'utf8') + part.name.length + part.id.length + 32
    case 'tool_result':
      return Buffer.byteLength(part.text, 'utf8') + part.callId.length + 32
    default:
      return 64
  }
}

function estimateMessageBytes(msg: ModelFabricIrMessage): number {
  let bytes = 32
  for (const part of msg.parts) {
    bytes += estimatePartBytes(part)
  }
  return bytes
}

/** Always returns a valid JSON object string bounded to `MAX_TOOL_ARGS_JSON_BYTES` (never slices mid-JSON). */
function safeValidToolArgsJson(input: unknown): string {
  let obj: Record<string, unknown> | null = null
  if (typeof input === 'string') {
    const trimmed = input.trim()
    if (!trimmed) {
      return '{}'
    }
    try {
      const parsed: unknown = JSON.parse(trimmed)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        obj = Object.fromEntries(Object.entries(parsed))
      } else {
        return JSON.stringify({ _raw: clampUtf8TextPrefix(trimmed, 512) })
      }
    } catch {
      return JSON.stringify({ _raw: clampUtf8TextPrefix(trimmed, 512) })
    }
  } else if (input && typeof input === 'object' && !Array.isArray(input)) {
    obj = Object.fromEntries(Object.entries(input))
  } else if (input === undefined || input === null) {
    return '{}'
  } else {
    return JSON.stringify({ _raw: clampUtf8TextPrefix(String(input), 512) })
  }
  try {
    const serialized = JSON.stringify(obj)
    const byteLen = Buffer.byteLength(serialized, 'utf8')
    if (byteLen <= MAX_TOOL_ARGS_JSON_BYTES) {
      return serialized
    }
    const summary: Record<string, unknown> = { _truncated: true, _bytes: byteLen }
    if (typeof obj.path === 'string') {
      summary.path = clampUtf8TextPrefix(obj.path, 256)
    }
    if (typeof obj.command === 'string') {
      summary.command = clampUtf8TextPrefix(obj.command, 512)
    }
    if (typeof obj.pattern === 'string') {
      summary.pattern = clampUtf8TextPrefix(obj.pattern, 256)
    }
    return JSON.stringify(summary)
  } catch {
    return '{}'
  }
}

function pushMergedMessage(
  out: ModelFabricIrMessage[],
  role: 'user' | 'assistant',
  parts: readonly ModelFabricIrPart[]
): void {
  if (parts.length === 0) {
    return
  }
  const prev = out.at(-1)
  if (prev && prev.role === role) {
    prev.parts.push(...parts)
    return
  }
  out.push({ role, parts: [...parts] })
}

function uniqueCallId(base: string, itemId: string, seen: Set<string>): string {
  if (!seen.has(base)) {
    seen.add(base)
    return base
  }
  let candidate = `${base}_${itemId}`
  let n = 2
  while (seen.has(candidate)) {
    candidate = `${base}_${itemId}_${n}`
    n += 1
  }
  seen.add(candidate)
  return candidate
}

/** Converts an ordered list of post-floor root journal rows into valid alternating canonical IR messages. */
export function journalItemsToIrMessages(
  items: readonly Pick<AgentJournalRenderItem, 'itemId' | 'body' | 'agentId'>[],
  options: { maxBytes?: number; skipItemIds?: ReadonlySet<string> } = {}
): ModelFabricIrMessage[] {
  const maxBytes =
    options.maxBytes !== undefined && Number.isFinite(options.maxBytes)
      ? Math.max(64, Math.floor(options.maxBytes))
      : DEFAULT_MAX_REPLAY_BYTES
  const msgCap = Math.min(PER_MESSAGE_REPLAY_BYTES, Math.max(64, maxBytes - 48))
  const toolCap = Math.min(PER_TOOL_REPLAY_BYTES, Math.max(64, Math.floor((maxBytes - 96) / 2)))
  const units: ReplayUnit[] = []
  const seenCallIds = new Set<string>()

  for (const item of items) {
    if (options.skipItemIds?.has(item.itemId) || !isRootAgentJournalItem(item)) {
      continue
    }
    const body: AgentJournalItemBody = item.body
    if (body.kind === 'message') {
      if (body.command !== undefined || body.state === 'running') {
        continue
      }
      if (body.role === 'user' || body.role === 'assistant') {
        const text = extractMessageText(body)
        if (text) {
          const bounded = boundUtf8HeadTail(text, msgCap).text
          const msg: ModelFabricIrMessage = {
            role: body.role,
            parts: [{ kind: 'text', text: bounded }]
          }
          units.push({ messages: [msg], bytes: estimateMessageBytes(msg) })
        }
      }
    } else if (body.kind === 'tool-call' && body.state !== 'running') {
      const rawCallId = body.callId?.trim() || `replay_${item.itemId}`
      const callId = uniqueCallId(rawCallId, item.itemId, seenCallIds)
      const argsJson = safeValidToolArgsJson(body.input)
      const outputText = body.output?.head
        ? boundUtf8HeadTail(body.output.head, toolCap).text
        : body.state === 'failed'
          ? '(tool call failed)'
          : '(ok)'
      const callMsg: ModelFabricIrMessage = {
        role: 'assistant',
        parts: [{ kind: 'tool_call', id: callId, name: body.name, argsJson, callKind: 'function' }]
      }
      const resMsg: ModelFabricIrMessage = {
        role: 'user',
        parts: [
          {
            kind: 'tool_result',
            callId,
            name: body.name,
            callKind: 'function',
            text: outputText,
            isError: body.state === 'failed'
          }
        ]
      }
      units.push({
        messages: [callMsg, resMsg],
        bytes: estimateMessageBytes(callMsg) + estimateMessageBytes(resMsg)
      })
    }
  }

  // Trim oldest atomic units so `(tool_call, tool_result)` pairs are never split across the budget cut.
  const keptUnits: ReplayUnit[] = []
  let usedBytes = 0
  for (let i = units.length - 1; i >= 0; i -= 1) {
    const unit = units[i]!
    if (keptUnits.length > 0 && usedBytes + unit.bytes > maxBytes) {
      break
    }
    if (keptUnits.length === 0 && unit.bytes > maxBytes && unit.messages.length === 2) {
      continue
    }
    keptUnits.push(unit)
    usedBytes += unit.bytes
  }
  keptUnits.reverse()

  const flat = keptUnits.flatMap((u) => u.messages)
  while (flat.length > 0) {
    const first = flat[0]!
    if (first.role !== 'user' || first.parts.some((p) => p.kind === 'tool_result')) {
      flat.shift()
      continue
    }
    break
  }

  const merged: ModelFabricIrMessage[] = []
  for (const msg of flat) {
    pushMergedMessage(merged, msg.role, msg.parts)
  }
  return merged
}

/** Reads root journal rows strictly after `contextFloor()` in `sequence` order with full hydrated tool outputs. */
export async function replayJournalToIrMessages(
  reads: Pick<AgentSessionJournalReads, 'contextFloor' | 'visitItems'> &
    Partial<Pick<AgentSessionJournalReads, 'cursor'>>,
  options: { maxBytes?: number; signal?: AbortSignal; skipItemIds?: ReadonlySet<string> } = {}
): Promise<ModelFabricIrMessage[]> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const beforeEpoch = (await reads.cursor?.())?.epoch
    const floor = await reads.contextFloor()
    const floorSeq = floor && (!beforeEpoch || floor.epoch === beforeEpoch) ? floor.sequence : 0
    const collected: AgentJournalRenderItem[] = []
    await reads.visitItems(
      {
        kinds: ['message', 'tool-call'],
        ...(options.signal ? { signal: options.signal } : {})
      },
      (_itemId, sequence, _body, _attribution, item) => {
        if (floorSeq > 0 ? sequence > floorSeq : true) {
          collected.push(item)
        }
      }
    )
    const afterEpoch = (await reads.cursor?.())?.epoch
    if (beforeEpoch && afterEpoch && beforeEpoch !== afterEpoch && attempt === 0) {
      continue
    }
    collected.sort(
      (a, b) => a.sequence - b.sequence || (a.sequenceIndex ?? 0) - (b.sequenceIndex ?? 0)
    )
    return journalItemsToIrMessages(collected, options)
  }
  return []
}
