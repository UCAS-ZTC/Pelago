// Replays Pelago Direct IR conversation history directly from `session.journal.reads` with deterministic compaction.
import { isRootAgentJournalItem } from '../../shared/agent-session/journal/agent-session-journal-producer'
import { untrustedContent } from '../../shared/quoted-text-fence'
import { isPelagoDirectWebToolName } from './pelago-direct-web-tool-defs'
import { isPelagoControlledBrowserToolName } from '../../shared/ztc-bots/pelago-controlled-browser-contract'
import { isPelagoDirectVaultProxyToolName } from './pelago-direct-vault-tool-defs'
import type { AgentJournalItemBody, AgentJournalMessageItem, AgentJournalRenderItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import { getRuntimePathBasename } from '../../shared/file-access/cross-platform-path'
import { clampUtf8TextPrefix } from '../../shared/text/utf8-byte-limits'
import { hasForbiddenJsonKey } from '../../shared/ztc-bots/pelago-company-snapshot-json-guard'
import type { ModelFabricIrMessage, ModelFabricIrPart } from '../model-fabric/model-fabric-ir-types'
import type { AgentSessionJournalReads } from '../native-chat/agent-session-journal/journal-reads'
import { DEFAULT_COMPACTION_DIGEST_MAX_BYTES, buildCompactedHistoryDigest, estimateIrMessageBytes, scrubReplayedIrMessages } from './pelago-direct-context-compaction'
import { boundUtf8HeadTail } from './pelago-direct-output-sanitizer'
import { hydrateRecentReplayImages, type DirectJournalImageReplayOptions } from './pelago-direct-replay-images'

export { scrubReplayedIrMessages, type DirectJournalImageReplayOptions }

const DEFAULT_MAX_REPLAY_BYTES = 180 * 1024
const PER_MESSAGE_REPLAY_BYTES = 24 * 1024
const PER_TOOL_REPLAY_BYTES = 6 * 1024
const MAX_TOOL_ARGS_JSON_BYTES = 4 * 1024
const UNSAFE_LABEL_RE = /[\p{Cc}\u200e\u200f\u202a-\u202e\u2066-\u2069[\]]+/gu

type ReplayUnit = {
  messages: ModelFabricIrMessage[]
  bytes: number
}

export type DirectJournalReplayResult = {
  messages: ModelFabricIrMessage[]
  compactedMessages: number
}

function sanitizeImageLabel(raw: string): string {
  const clean = raw.replace(UNSAFE_LABEL_RE, ' ').replace(/\s+/g, ' ').trim()
  return clean ? clampUtf8TextPrefix(clean, 120) : 'image'
}

function extractMessageText(body: AgentJournalMessageItem): string {
  const chunks: string[] = []
  for (const block of body.blocks) {
    if (block.type === 'text' && block.text) {
      chunks.push(block.text)
    } else if (block.type === 'image-ref') {
      const base = block.path ? getRuntimePathBasename(block.path) : ''
      const label = sanitizeImageLabel(base || block.alt || 'image')
      chunks.push(`[Attached image: ${label}]`)
    }
  }
  return chunks.join('\n').trim()
}

/** Always returns a prototype-safe JSON object string bounded to `MAX_TOOL_ARGS_JSON_BYTES`. */
function safeValidToolArgsJson(input: unknown): string {
  let obj: Record<string, unknown> | null = null
  if (typeof input === 'string') {
    const trimmed = input.trim()
    if (!trimmed) {
      return '{}'
    }
    try {
      const parsed: unknown = JSON.parse(trimmed)
      if (
        parsed &&
        typeof parsed === 'object' &&
        !Array.isArray(parsed) &&
        !hasForbiddenJsonKey(parsed)
      ) {
        obj = Object.fromEntries(Object.entries(parsed))
      } else {
        return JSON.stringify({ _raw: clampUtf8TextPrefix(trimmed, 512) })
      }
    } catch {
      return JSON.stringify({ _raw: clampUtf8TextPrefix(trimmed, 512) })
    }
  } else if (
    input &&
    typeof input === 'object' &&
    !Array.isArray(input) &&
    !hasForbiddenJsonKey(input)
  ) {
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
    for (const k of ['path', 'command', 'pattern'] as const) {
      if (typeof obj[k] === 'string') {
        summary[k] = clampUtf8TextPrefix(obj[k], k === 'command' ? 512 : 256)
      }
    }
    return JSON.stringify(summary)
  } catch {
    return '{}'
  }
}

function pushMergedMessage(out: ModelFabricIrMessage[], role: 'user' | 'assistant', parts: readonly ModelFabricIrPart[]): void {
  if (parts.length === 0) { return }
  const prev = out.at(-1)
  if (prev && prev.role === role) { prev.parts.push(...parts); return }
  out.push({ role, parts: [...parts] })
}

function uniqueCallId(base: string, itemId: string, seen: Set<string>): string {
  if (!seen.has(base)) { seen.add(base); return base }
  let candidate = `${base}_${itemId}`
  let n = 2
  while (seen.has(candidate)) { candidate = `${base}_${itemId}_${n}`; n += 1 }
  seen.add(candidate)
  return candidate
}

/** Converts post-floor root journal rows into alternating canonical IR messages with deterministic compaction on overflow. */
export function journalItemsToIrMessagesWithMeta(
  items: readonly Pick<AgentJournalRenderItem, 'itemId' | 'body' | 'agentId'>[],
  options: { maxBytes?: number; skipItemIds?: ReadonlySet<string> } = {}
): DirectJournalReplayResult {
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
          units.push({ messages: [msg], bytes: estimateIrMessageBytes(msg) })
        }
      }
    } else if (body.kind === 'tool-call' && body.state !== 'running') {
      const rawCallId = body.callId?.trim() || `replay_${item.itemId}`
      const callId = uniqueCallId(rawCallId, item.itemId, seenCallIds)
      const argsJson = safeValidToolArgsJson(body.input)
      const rawOutputText = body.output?.head
        ? boundUtf8HeadTail(body.output.head, toolCap).text
        : body.state === 'failed'
          ? '(tool call failed)'
          : '(ok)'
      const needsUntrustedFence =
        Boolean(body.output?.head) &&
        (isPelagoDirectWebToolName(body.name) ||
          isPelagoDirectVaultProxyToolName(body.name) ||
          isPelagoControlledBrowserToolName(body.name) ||
          body.name.startsWith('mcp__'))
      const outputText = needsUntrustedFence
        ? untrustedContent(
            `Replayed external ${body.name} output`,
            rawOutputText.replace(/>{32,}/g, '>>>')
          )
        : rawOutputText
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
        bytes: estimateIrMessageBytes(callMsg) + estimateIrMessageBytes(resMsg)
      })
    }
  }

  const totalBytes = units.reduce((acc, u) => acc + u.bytes, 0)
  const digestBudget =
    totalBytes > maxBytes
      ? Math.min(DEFAULT_COMPACTION_DIGEST_MAX_BYTES, Math.floor(maxBytes * 0.25))
      : 0
  const recentBudget = Math.max(64, maxBytes - digestBudget)

  const keptUnits: ReplayUnit[] = []
  let usedBytes = 0
  let cutIndex = units.length
  for (let i = units.length - 1; i >= 0; i -= 1) {
    const unit = units[i]!
    if (keptUnits.length > 0 && usedBytes + unit.bytes > recentBudget) {
      break
    }
    if (keptUnits.length === 0 && unit.bytes > recentBudget && unit.messages.length === 2) {
      break
    }
    keptUnits.push(unit)
    usedBytes += unit.bytes
    cutIndex = i
  }
  keptUnits.reverse()

  const droppedMessages = units.slice(0, cutIndex).flatMap((u) => u.messages)
  const flat = keptUnits.flatMap((u) => u.messages)
  const willCompact = droppedMessages.length > 0 && digestBudget >= 128

  // When a compaction digest (user role) is prepended, kept assistant/tool pairs right after it are valid alternating IR.
  while (flat.length > 0) {
    const first = flat[0]!
    const isOrphanToolResult = first.parts.some((p) => p.kind === 'tool_result')
    if (isOrphanToolResult || (!willCompact && first.role !== 'user')) {
      droppedMessages.push(flat.shift()!)
      continue
    }
    break
  }

  const digestText =
    droppedMessages.length > 0 && digestBudget >= 128
      ? buildCompactedHistoryDigest(droppedMessages, digestBudget)
      : null

  const merged: ModelFabricIrMessage[] = []
  if (digestText) {
    pushMergedMessage(merged, 'user', [{ kind: 'text', text: digestText }])
  }
  for (const msg of flat) {
    pushMergedMessage(merged, msg.role, msg.parts)
  }
  return { messages: merged, compactedMessages: digestText ? droppedMessages.length : 0 }
}

export function journalItemsToIrMessages(
  items: readonly Pick<AgentJournalRenderItem, 'itemId' | 'body' | 'agentId'>[],
  options: { maxBytes?: number; skipItemIds?: ReadonlySet<string> } = {}
): ModelFabricIrMessage[] {
  return journalItemsToIrMessagesWithMeta(items, options).messages
}

/** Reads root journal rows strictly after `contextFloor()` in `sequence` order with compaction stats. */
export async function replayJournalToIrMessagesWithMeta(
  reads: Pick<AgentSessionJournalReads, 'contextFloor' | 'visitItems'> &
    Partial<Pick<AgentSessionJournalReads, 'cursor'>>,
  options: {
    maxBytes?: number
    signal?: AbortSignal
    skipItemIds?: ReadonlySet<string>
    imageReplay?: DirectJournalImageReplayOptions
  } = {}
): Promise<DirectJournalReplayResult> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const beforeEpoch = (await reads.cursor?.())?.epoch
    const floor = await reads.contextFloor()
    const floorSeq = floor && (!beforeEpoch || floor.epoch === beforeEpoch) ? floor.sequence : 0
    const collected: AgentJournalRenderItem[] = []
    await reads.visitItems(
      { kinds: ['message', 'tool-call'], ...(options.signal ? { signal: options.signal } : {}) },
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
    const result = journalItemsToIrMessagesWithMeta(collected, options)
    if (options.imageReplay && result.messages.length > 0) {
      await hydrateRecentReplayImages({
        items: collected,
        messages: result.messages,
        skipItemIds: options.skipItemIds,
        imageReplay: { ...options.imageReplay, signal: options.imageReplay.signal ?? options.signal }
      })
    }
    return result
  }
  return { messages: [], compactedMessages: 0 }
}

export async function replayJournalToIrMessages(
  reads: Pick<AgentSessionJournalReads, 'contextFloor' | 'visitItems'> &
    Partial<Pick<AgentSessionJournalReads, 'cursor'>>,
  options: { maxBytes?: number; signal?: AbortSignal; skipItemIds?: ReadonlySet<string> } = {}
): Promise<ModelFabricIrMessage[]> {
  return (await replayJournalToIrMessagesWithMeta(reads, options)).messages
}
