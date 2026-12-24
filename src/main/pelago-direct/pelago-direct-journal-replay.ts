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
import { estimateIrMessageTokens } from './pelago-direct-context-budget'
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
  tokens: number
  bytes: number
}

export type DirectJournalReplayResult = {
  messages: ModelFabricIrMessage[]
  compactedMessages: number
  /** Canonical floor key observed during the exact replay read (eliminates TOCTOU). */
  floorKey?: string
  /** Highest compacted-message count already recorded in a post-floor compaction divider (avoids duplicate dividers on restart). */
  priorCompactionCount?: number
  /** Post-floor root user message texts captured BEFORE compaction (preserves attachment allowlists). */
  postFloorUserTexts?: string[]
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
function safeValidToolArgsJson(input: unknown, maxArgsBytes = MAX_TOOL_ARGS_JSON_BYTES): string {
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
    if (byteLen <= maxArgsBytes) {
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
  options: {
    maxBytes?: number
    maxTokens?: number
    perMessageMaxBytes?: number
    perToolMaxBytes?: number
    digestMaxBytes?: number
    skipItemIds?: ReadonlySet<string>
  } = {}
): DirectJournalReplayResult {
  const tokenLimit =
    options.maxTokens !== undefined && Number.isFinite(options.maxTokens) && options.maxTokens > 0
      ? Math.max(128, Math.floor(options.maxTokens))
      : null
  const maxBytes =
    options.maxBytes !== undefined && Number.isFinite(options.maxBytes)
      ? Math.max(64, Math.floor(options.maxBytes))
      : tokenLimit === null
        ? DEFAULT_MAX_REPLAY_BYTES
        : Math.max(512, tokenLimit * 4)
  const byteLimit =
    options.maxBytes !== undefined && Number.isFinite(options.maxBytes)
      ? Math.max(64, Math.floor(options.maxBytes))
      : tokenLimit === null
        ? DEFAULT_MAX_REPLAY_BYTES
        : null
  const baseMsgCap = options.perMessageMaxBytes ?? PER_MESSAGE_REPLAY_BYTES
  const baseToolCap = options.perToolMaxBytes ?? PER_TOOL_REPLAY_BYTES
  const tokenMsgCap = tokenLimit !== null ? Math.max(192, Math.floor(tokenLimit * 2)) : baseMsgCap
  const tokenToolCap = tokenLimit !== null ? Math.max(128, Math.floor(tokenLimit * 0.8)) : baseToolCap
  const msgCap = Math.min(baseMsgCap, tokenMsgCap, Math.max(64, maxBytes - 48))
  const toolCap = Math.min(baseToolCap, tokenToolCap, Math.max(64, Math.floor((maxBytes - 96) / 2)))
  const toolArgsCap = Math.min(MAX_TOOL_ARGS_JSON_BYTES, Math.max(256, toolCap))
  const maxDigestBytes = options.digestMaxBytes ?? DEFAULT_COMPACTION_DIGEST_MAX_BYTES
  const units: ReplayUnit[] = []
  const seenCallIds = new Set<string>()
  const postFloorUserTexts: string[] = []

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
          if (body.role === 'user') {
            postFloorUserTexts.push(text)
          }
          const bounded = boundUtf8HeadTail(text, msgCap).text
          const msg: ModelFabricIrMessage = {
            role: body.role,
            parts: [{ kind: 'text', text: bounded }]
          }
          units.push({
            messages: [msg],
            tokens: estimateIrMessageTokens(msg),
            bytes: estimateIrMessageBytes(msg)
          })
        }
      }
    } else if (body.kind === 'tool-call' && body.state !== 'running') {
      const rawCallId = body.callId?.trim() || `replay_${item.itemId}`
      const callId = uniqueCallId(rawCallId, item.itemId, seenCallIds)
      const argsJson = safeValidToolArgsJson(body.input, toolArgsCap)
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
        tokens: estimateIrMessageTokens(callMsg) + estimateIrMessageTokens(resMsg),
        bytes: estimateIrMessageBytes(callMsg) + estimateIrMessageBytes(resMsg)
      })
    }
  }

  const totalTokens = units.reduce((acc, u) => acc + u.tokens, 0)
  const totalBytes = units.reduce((acc, u) => acc + u.bytes, 0)
  const exceeded =
    (tokenLimit !== null && totalTokens > tokenLimit) ||
    (byteLimit !== null && totalBytes > byteLimit)
  const refLimitBytes = byteLimit ?? (tokenLimit! * 3)
  const digestBudgetBytes = exceeded
    ? Math.min(maxDigestBytes, Math.floor(refLimitBytes * 0.25))
    : 0
  const recentTokBudget =
    tokenLimit !== null
      ? Math.max(64, tokenLimit - (exceeded ? Math.min(Math.floor(tokenLimit * 0.25), Math.ceil(digestBudgetBytes / 3)) : 0))
      : null
  const recentByteBudget =
    byteLimit !== null ? Math.max(64, byteLimit - (exceeded ? digestBudgetBytes : 0)) : null

  const keptUnits: ReplayUnit[] = []
  let usedTokens = 0
  let usedBytes = 0
  let cutIndex = units.length
  for (let i = units.length - 1; i >= 0; i -= 1) {
    const unit = units[i]!
    const wouldExceed =
      (recentTokBudget !== null && usedTokens + unit.tokens > recentTokBudget) ||
      (recentByteBudget !== null && usedBytes + unit.bytes > recentByteBudget)
    if (keptUnits.length > 0 && wouldExceed) {
      break
    }
    if (keptUnits.length === 0 && wouldExceed && unit.messages.length === 2) {
      break
    }
    keptUnits.push(unit)
    usedTokens += unit.tokens
    usedBytes += unit.bytes
    cutIndex = i
  }
  keptUnits.reverse()

  const droppedMessages = units.slice(0, cutIndex).flatMap((u) => u.messages)
  const flat = keptUnits.flatMap((u) => u.messages)
  const willCompact = droppedMessages.length > 0 && digestBudgetBytes >= 128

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
    droppedMessages.length > 0 && digestBudgetBytes >= 128
      ? buildCompactedHistoryDigest(droppedMessages, digestBudgetBytes)
      : null

  const merged: ModelFabricIrMessage[] = []
  if (digestText) {
    pushMergedMessage(merged, 'user', [{ kind: 'text', text: digestText }])
  }
  for (const msg of flat) {
    pushMergedMessage(merged, msg.role, msg.parts)
  }
  return {
    messages: merged,
    compactedMessages: digestText ? droppedMessages.length : 0,
    postFloorUserTexts
  }
}

export function journalItemsToIrMessages(
  items: readonly Pick<AgentJournalRenderItem, 'itemId' | 'body' | 'agentId'>[],
  options: {
    maxBytes?: number
    maxTokens?: number
    perMessageMaxBytes?: number
    perToolMaxBytes?: number
    digestMaxBytes?: number
    skipItemIds?: ReadonlySet<string>
  } = {}
): ModelFabricIrMessage[] {
  return journalItemsToIrMessagesWithMeta(items, options).messages
}

/** Reads root journal rows strictly after `contextFloor()` in `sequence` order with compaction stats. */
export async function replayJournalToIrMessagesWithMeta(
  reads: Pick<AgentSessionJournalReads, 'contextFloor' | 'visitItems'> &
    Partial<Pick<AgentSessionJournalReads, 'cursor'>>,
  options: {
    maxBytes?: number
    maxTokens?: number
    perMessageMaxBytes?: number
    perToolMaxBytes?: number
    digestMaxBytes?: number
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
    let priorCompactionCount = 0
    await reads.visitItems(
      { kinds: ['message', 'tool-call', 'status'], ...(options.signal ? { signal: options.signal } : {}) },
      (_itemId, sequence, body, _attribution, item) => {
        if (floorSeq > 0 && sequence <= floorSeq) {
          return
        }
        if (body.kind === 'status') {
          if (isRootAgentJournalItem(item) && body.presentation === 'compaction') {
            const match = /\b(\d+)\s+earlier\s+(?:session\s+)?message/i.exec(body.text)
            const count = match?.[1] ? Math.max(1, Number(match[1])) : 1
            if (count > priorCompactionCount) {
              priorCompactionCount = count
            }
          }
          return
        }
        collected.push(item)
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
    const floorKey = floorSeq > 0 && floor ? `${floor.epoch}:${floor.sequence}` : '0'
    if (options.imageReplay && result.messages.length > 0) {
      const usedReplayTok = result.messages.reduce((s, m) => s + estimateIrMessageTokens(m), 0)
      const maxImgByBudget =
        options.maxTokens !== undefined && Number.isFinite(options.maxTokens) && options.maxTokens > 0
          ? Math.max(0, Math.floor((options.maxTokens - usedReplayTok) / 1_600))
          : options.imageReplay.maxImages ?? 2
      const effectiveMaxImages = Math.min(options.imageReplay.maxImages ?? 2, maxImgByBudget)
      if (effectiveMaxImages > 0) {
        await hydrateRecentReplayImages({
          items: collected,
          messages: result.messages,
          skipItemIds: options.skipItemIds,
          imageReplay: {
            ...options.imageReplay,
            maxImages: effectiveMaxImages,
            signal: options.imageReplay.signal ?? options.signal
          }
        })
      }
    }
    return { ...result, floorKey, ...(priorCompactionCount > 0 ? { priorCompactionCount } : {}) }
  }
  return { messages: [], compactedMessages: 0, floorKey: '0', postFloorUserTexts: [] }
}

export async function replayJournalToIrMessages(
  reads: Pick<AgentSessionJournalReads, 'contextFloor' | 'visitItems'> &
    Partial<Pick<AgentSessionJournalReads, 'cursor'>>,
  options: { maxBytes?: number; signal?: AbortSignal; skipItemIds?: ReadonlySet<string> } = {}
): Promise<ModelFabricIrMessage[]> {
  return (await replayJournalToIrMessagesWithMeta(reads, options)).messages
}
