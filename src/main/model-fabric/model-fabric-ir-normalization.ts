// Turn normalization, custom-tool wrapping, and reasoning-effort conversion for canonical IR.
import type {
  ModelFabricIrMessage,
  ModelFabricIrReasoningEffort,
  ModelFabricIrRequest,
  ModelFabricIrTool,
  ModelFabricIrToolCallPart,
  ModelFabricIrToolChoice,
  ModelFabricIrToolResultPart
} from './model-fabric-ir-types'
import { CrossProtocolUnsupportedError, isJsonRecord } from './model-fabric-ir-types'

const EFFORT_BUDGET_MAP: Readonly<Record<ModelFabricIrReasoningEffort, number>> = {
  none: 0,
  minimal: 1024,
  low: 2048,
  medium: 8192,
  high: 16384,
  xhigh: 24576,
  max: 32768
}

export const REASONING_EFFORT_VALUES: readonly ModelFabricIrReasoningEffort[] = [
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max'
]

export function parseReasoningEffort(raw: unknown): ModelFabricIrReasoningEffort | undefined {
  if (typeof raw !== 'string') {
    return undefined
  }
  const lower = raw.trim().toLowerCase()
  return REASONING_EFFORT_VALUES.find((v) => v === lower)
}

export function effortToThinkingBudget(
  effort: ModelFabricIrReasoningEffort | undefined
): number | undefined {
  if (!effort || effort === 'none') {
    return undefined
  }
  return EFFORT_BUDGET_MAP[effort]
}

export function thinkingBudgetToEffort(
  budget: number | undefined
): ModelFabricIrReasoningEffort | undefined {
  if (budget === undefined || budget <= 0) {
    return undefined
  }
  if (budget <= 1024) {
    return 'minimal'
  }
  if (budget <= 4096) {
    return 'low'
  }
  if (budget <= 12288) {
    return 'medium'
  }
  if (budget <= 20480) {
    return 'high'
  }
  return budget <= 28672 ? 'xhigh' : 'max'
}

/** Rejects stateful `previous_response_id` on cross-protocol translation paths. */
export function assertStatelessCrossProtocol(
  ir: Pick<ModelFabricIrRequest, 'previousResponseId'>
): void {
  if (ir.previousResponseId) {
    throw new CrossProtocolUnsupportedError(
      'previous_response_id is not supported on cross-protocol translation; resend full input with store: false.'
    )
  }
}

/** Drops or narrows `toolChoice` when stripped built-in tools leave no matching declarations. */
export function filterToolChoiceForNames(
  choice: ModelFabricIrToolChoice | undefined,
  declaredNames: ReadonlySet<string>
): ModelFabricIrToolChoice | undefined {
  if (!choice || declaredNames.size === 0) {
    return undefined
  }
  if (choice.kind === 'tool') {
    return declaredNames.has(choice.name) ? choice : undefined
  }
  if (choice.kind === 'allowed_tools') {
    const names = choice.names.filter((name) => declaredNames.has(name))
    return names.length > 0 ? { kind: 'allowed_tools', names, mode: choice.mode } : undefined
  }
  return choice
}

/** Merges consecutive same-role turns (handles split parallel `tool_use` turns). */
export function joinSplitAssistantCalls(
  messages: readonly ModelFabricIrMessage[]
): ModelFabricIrMessage[] {
  const out: ModelFabricIrMessage[] = []
  for (const msg of messages) {
    const prev = out.at(-1)
    if (prev && prev.role === msg.role) {
      out[out.length - 1] = { role: prev.role, parts: [...prev.parts, ...msg.parts] }
      continue
    }
    out.push({ role: msg.role, parts: [...msg.parts] })
  }
  return out
}

/** Ensures strict turn alternation, puts `tool_result` first in user turns, and heals orphaned tool pairs. */
export function normalizeIrTurnPairs(
  messages: readonly ModelFabricIrMessage[]
): ModelFabricIrMessage[] {
  const merged = joinSplitAssistantCalls(messages)
  const out: ModelFabricIrMessage[] = []

  for (let i = 0; i < merged.length; i += 1) {
    const msg = merged[i]!
    if (msg.role === 'assistant') {
      const prevOut = out.at(-1)
      if (prevOut && prevOut.role === 'assistant') {
        prevOut.parts.push(...msg.parts)
      } else {
        out.push({ role: 'assistant', parts: [...msg.parts] })
      }
      const calls = out
        .at(-1)!
        .parts.filter(
          (p): p is ModelFabricIrToolCallPart => p.kind === 'tool_call' && p.callKind !== 'server'
        )
      if (calls.length > 0) {
        const next = i + 1 < merged.length ? merged[i + 1]! : null
        const answered = new Set(
          next && next.role === 'user'
            ? next.parts
                .filter((p): p is ModelFabricIrToolResultPart => p.kind === 'tool_result')
                .map((p) => p.callId)
            : []
        )
        const stubs: ModelFabricIrToolResultPart[] = calls
          .filter((call) => !answered.has(call.id))
          .map((call) => ({
            kind: 'tool_result',
            callId: call.id,
            name: call.name,
            ...(call.callKind === 'custom' ? { callKind: 'custom' } : {}),
            text: '[tool execution interrupted]',
            isError: true
          }))
        if (stubs.length > 0) {
          if (next && next.role === 'user') {
            merged[i + 1] = { role: 'user', parts: [...stubs, ...next.parts] }
          } else {
            out.push({ role: 'user', parts: stubs })
          }
        }
      }
      continue
    }

    const prev = out.at(-1)
    const validCallIds = new Set(
      prev && prev.role === 'assistant'
        ? prev.parts
            .filter(
              (p): p is ModelFabricIrToolCallPart =>
                p.kind === 'tool_call' && p.callKind !== 'server'
            )
            .map((p) => p.id)
        : []
    )
    const seenResultIds = new Set<string>()
    const results: ModelFabricIrMessage['parts'] = []
    const others: ModelFabricIrMessage['parts'] = []
    for (const part of msg.parts) {
      if (part.kind === 'tool_result') {
        if (validCallIds.has(part.callId) && !seenResultIds.has(part.callId)) {
          seenResultIds.add(part.callId)
          results.push(part)
        }
      } else {
        others.push(part)
      }
    }
    const ordered = [...results, ...others]
    if (ordered.length > 0) {
      out.push({ role: 'user', parts: ordered })
    }
  }
  return out
}

/** Safe JSON-object parser returning `{}` for non-object or malformed tool-call arguments. */
export function parseToolArgsObject(argsJson: string): Record<string, unknown> {
  const trimmed = argsJson.trim()
  if (!trimmed) {
    return {}
  }
  try {
    const parsed: unknown = JSON.parse(trimmed)
    return isJsonRecord(parsed) ? parsed : { value: parsed }
  } catch {
    return {}
  }
}

/** Wraps Codex `type: 'custom'` freeform tools into a 1-field `{ input: string }` function schema. */
export function wrapCustomToolSchema(tool: ModelFabricIrTool): Record<string, unknown> {
  if (tool.kind !== 'custom') {
    return tool.inputSchema
  }
  return {
    type: 'object',
    properties: {
      input: {
        type: 'string',
        description: 'Raw freeform tool input payload.'
      }
    },
    required: ['input'],
    additionalProperties: false
  }
}

/** Extracts raw string input for a Codex `custom_tool_call` from wrapped function JSON arguments. */
export function unwrapCustomToolInput(argsJson: string): string {
  const trimmed = argsJson.trim()
  if (!trimmed) {
    return ''
  }
  try {
    const parsed: unknown = JSON.parse(trimmed)
    if (typeof parsed === 'string') {
      return parsed
    }
    if (isJsonRecord(parsed) && typeof parsed.input === 'string') {
      return parsed.input
    }
    return argsJson
  } catch {
    return argsJson
  }
}

/** Collects names of Codex `type: 'custom'` tools declared on an IR request. */
export function collectCustomToolNames(tools: readonly ModelFabricIrTool[]): ReadonlySet<string> {
  const names = new Set<string>()
  for (const tool of tools) {
    if (tool.kind === 'custom') {
      names.add(tool.name)
    }
  }
  return names
}

/** Formats canonical `image` data/url into a `data:` URI or external URL string. */
export function imagePartToUri(mediaType: string, data?: string, url?: string): string | null {
  if (data !== undefined) {
    return `data:${mediaType};base64,${data}`
  }
  return url && url.length > 0 ? url : null
}

const DATA_URI_RE = /^data:([^;,]+);base64,([A-Za-z0-9+/=\s]+)$/i

export function parseBase64DataUri(uri: string): { mediaType: string; data: string } | null {
  const match = DATA_URI_RE.exec(uri)
  if (!match) {
    return null
  }
  return { mediaType: match[1]!, data: match[2]!.replace(/\s+/g, '') }
}
