// Unit construction, argument sanitization, and message merging helpers for Pelago Direct journal replay.
import { isRootAgentJournalItem } from '../../shared/agent-session/journal/agent-session-journal-producer'
import type {
  AgentJournalItemBody,
  AgentJournalMessageItem,
  AgentJournalRenderItem
} from '../../shared/agent-session/journal/agent-session-journal-types'
import {
  isStructuredAgentSessionStopNote,
  STOP_NOTE_CANCELLATION_REQUESTED
} from '../../shared/agent-session/view/structured-agent-session-stop-note-identity'
import { getRuntimePathBasename } from '../../shared/file-access/cross-platform-path'
import { untrustedContent } from '../../shared/quoted-text-fence'
import { clampUtf8TextPrefix } from '../../shared/text/utf8-byte-limits'
import { hasForbiddenJsonKey } from '../../shared/ztc-bots/pelago-company-snapshot-json-guard'
import { isPelagoControlledBrowserToolName } from '../../shared/ztc-bots/pelago-controlled-browser-contract'
import type { ModelFabricIrMessage, ModelFabricIrPart } from '../model-fabric/model-fabric-ir-types'
import { estimateIrMessageTokens } from './pelago-direct-context-budget'
import { estimateIrMessageBytes } from './pelago-direct-context-compaction'
import { boundUtf8HeadTail } from './pelago-direct-output-sanitizer'
import { isPelagoDirectVaultProxyToolName } from './pelago-direct-vault-tool-defs'
import { isPelagoDirectWebToolName } from './pelago-direct-web-tool-defs'

export const DEFAULT_MAX_REPLAY_BYTES = 180 * 1024
export const PER_MESSAGE_REPLAY_BYTES = 24 * 1024
export const PER_TOOL_REPLAY_BYTES = 6 * 1024
export const MAX_TOOL_ARGS_JSON_BYTES = 4 * 1024
const UNSAFE_LABEL_RE = /[\p{Cc}\u200e\u200f\u202a-\u202e\u2066-\u2069[\]]+/gu
const REPLAY_RICH_OR_EXTERNAL_DOC_RE =
  /\.(?:pdf|docx|xlsx|pptx)$|(?:^|[\\/])(?:vault-downloads|im-attachments)(?:[\\/]|$)/i
const REPLAY_A2A_TOOL_NAMES = new Set(['a2a_list_peers', 'a2a_delegate', 'a2a_send_task'])

function extractToolInputPath(input: unknown): string {
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    const rec = input as Record<string, unknown>
    const raw = typeof rec.path === 'string' ? rec.path : typeof rec.file_path === 'string' ? rec.file_path : ''
    return raw.trim()
  }
  if (typeof input === 'string') {
    try {
      const parsed: unknown = JSON.parse(input)
      return extractToolInputPath(parsed)
    } catch {
      return ''
    }
  }
  return ''
}

function resolveReplayUntrustedLabel(body: {
  name: string
  input: unknown
  untrustedSourceLabel?: string
}): string | null {
  if (typeof body.untrustedSourceLabel === 'string' && body.untrustedSourceLabel.trim()) {
    return clampUtf8TextPrefix(body.untrustedSourceLabel.replace(UNSAFE_LABEL_RE, ' ').trim(), 180)
  }
  if (
    isPelagoDirectWebToolName(body.name) ||
    isPelagoDirectVaultProxyToolName(body.name) ||
    isPelagoControlledBrowserToolName(body.name) ||
    body.name.startsWith('mcp__') ||
    REPLAY_A2A_TOOL_NAMES.has(body.name) ||
    body.name === 'extract_grounded'
  ) {
    return `Replayed external ${body.name} output`
  }
  if (body.name === 'read_file') {
    const p = extractToolInputPath(body.input)
    if (p && (REPLAY_RICH_OR_EXTERNAL_DOC_RE.test(p) || /^(?:\/|[A-Za-z]:[\\/])/.test(p))) {
      return `Replayed untrusted document (${clampUtf8TextPrefix(p, 120)})`
    }
  }
  return null
}

function neutralizeReplayFenceSpoofing(raw: string): string {
  return raw
    .replace(/>{3,}/g, '>>')
    .replace(/<{3,}/g, '<<')
    .replace(/\[(Orca|Pelago):/gi, '[$1 -')
}

export type ReplayUnit = {
  messages: ModelFabricIrMessage[]
  tokens: number
  bytes: number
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

export function pushMergedMessage(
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

/** Without this the model sees half-done work and nothing about the Stop, and goes on with it in the next turn.
 *  A message sent in place of the running reply stops it too, hence the last words. */
const STOPPED_HERE =
  '[Pelago: the user stopped you here. What you were doing is over. Take it up again only if their next message is about it.]'

export function isReplayedStop({
  itemId,
  body
}: Pick<AgentJournalRenderItem, 'itemId' | 'body'>): boolean {
  return (
    body.kind === 'status' &&
    body.text === STOP_NOTE_CANCELLATION_REQUESTED &&
    isStructuredAgentSessionStopNote(itemId)
  )
}

function textUnit(role: 'user' | 'assistant', text: string): ReplayUnit {
  const msg: ModelFabricIrMessage = { role, parts: [{ kind: 'text', text }] }
  return {
    messages: [msg],
    tokens: estimateIrMessageTokens(msg),
    bytes: estimateIrMessageBytes(msg)
  }
}

/** Converts root journal rows into atomic replay units while recording pre-compaction user texts. */
export function buildReplayUnitsFromJournalItems(
  items: readonly Pick<AgentJournalRenderItem, 'itemId' | 'body' | 'agentId'>[],
  caps: {
    msgCap: number
    toolCap: number
    toolArgsCap: number
    skipItemIds?: ReadonlySet<string>
  }
): { units: ReplayUnit[]; postFloorUserTexts: string[] } {
  const units: ReplayUnit[] = []
  const seenCallIds = new Set<string>()
  const postFloorUserTexts: string[] = []

  for (const item of items) {
    if (caps.skipItemIds?.has(item.itemId) || !isRootAgentJournalItem(item)) {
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
          units.push(textUnit(body.role, boundUtf8HeadTail(text, caps.msgCap).text))
        }
      }
    } else if (isReplayedStop(item)) {
      units.push(textUnit('user', STOPPED_HERE))
    } else if (body.kind === 'tool-call' && body.state !== 'running') {
      const rawCallId = body.callId?.trim() || `replay_${item.itemId}`
      const callId = uniqueCallId(rawCallId, item.itemId, seenCallIds)
      const argsJson = safeValidToolArgsJson(body.input, caps.toolArgsCap)
      const rawOutputText = body.output?.head
        ? boundUtf8HeadTail(body.output.head, caps.toolCap).text
        : body.state === 'failed'
          ? '(tool call failed)'
          : '(ok)'
      const replayUntrustedLabel = body.output?.head ? resolveReplayUntrustedLabel(body) : null
      const outputText = replayUntrustedLabel
        ? untrustedContent(replayUntrustedLabel, neutralizeReplayFenceSpoofing(rawOutputText))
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

  return { units, postFloorUserTexts }
}
