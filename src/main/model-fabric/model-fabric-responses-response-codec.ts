// OpenAI Responses API (`/v1/responses`) response <-> canonical IR codec.
import {
  isJsonRecord,
  type ModelFabricIrPart,
  type ModelFabricIrResponse,
  type ModelFabricIrStopReason,
  type ModelFabricIrUsage,
  type ModelFabricToolGroup
} from './model-fabric-ir-types'
import { unwrapCustomToolInput } from './model-fabric-ir-normalization'
import { extractOpenAiUsage } from './model-fabric-openai-response-codec'
import { responsesToolCallName } from './model-fabric-responses-tools'

export function extractResponsesTextContent(content: unknown): string {
  if (typeof content === 'string') {
    return content
  }
  if (!Array.isArray(content)) {
    return ''
  }
  const chunks: string[] = []
  for (const item of content) {
    if (!isJsonRecord(item)) {
      continue
    }
    if (typeof item.text === 'string' && item.text) {
      chunks.push(item.text)
    } else if (item.type === 'refusal' && typeof item.refusal === 'string' && item.refusal) {
      chunks.push(item.refusal)
    }
  }
  return chunks.join('\n')
}

export function extractResponsesReasoningParts(item: Record<string, unknown>): ModelFabricIrPart[] {
  const summaries: string[] = []
  if (Array.isArray(item.summary)) {
    for (const entry of item.summary) {
      if (isJsonRecord(entry) && typeof entry.text === 'string' && entry.text) {
        summaries.push(entry.text)
      }
    }
  }
  const rawContents: string[] = []
  if (Array.isArray(item.content)) {
    for (const entry of item.content) {
      if (isJsonRecord(entry) && typeof entry.text === 'string' && entry.text) {
        rawContents.push(entry.text)
      }
    }
  }
  const summaryText = summaries.join('\n')
  const text = rawContents.join('\n') || summaryText
  const hasEncrypted =
    typeof item.encrypted_content === 'string' && item.encrypted_content.length > 0
  if (!text && !hasEncrypted) {
    return []
  }
  return [
    {
      kind: 'thinking',
      text,
      ...(summaryText ? { summaryText } : {}),
      ...(typeof item.id === 'string' ? { itemId: item.id } : {}),
      ...(hasEncrypted ? { sealed: { ...item }, sealedBy: 'openai-responses' } : {})
    }
  ]
}

export function mapResponsesStatusToStopReason(
  status: unknown,
  incompleteDetails: unknown,
  hasToolCalls: boolean
): ModelFabricIrStopReason {
  if (status === 'incomplete') {
    const reason = isJsonRecord(incompleteDetails) ? incompleteDetails.reason : undefined
    if (reason === 'max_output_tokens') {
      return 'max_tokens'
    }
    if (reason === 'content_filter') {
      return 'content_filter'
    }
    return 'incomplete'
  }
  if (status === 'failed' || status === 'cancelled') {
    return 'incomplete'
  }
  return hasToolCalls ? 'tool_use' : 'end_turn'
}

export function encodeResponsesUsageObject(usage: ModelFabricIrUsage): Record<string, unknown> {
  const inputTotal = usage.inputTokens + usage.cacheReadTokens + usage.cacheCreationTokens
  return {
    input_tokens: inputTotal,
    input_tokens_details: { cached_tokens: usage.cacheReadTokens },
    output_tokens: usage.outputTokens,
    output_tokens_details: { reasoning_tokens: 0 },
    total_tokens: inputTotal + usage.outputTokens
  }
}

export function parseOpenAiResponsesResponseToIr(
  body: Record<string, unknown>
): ModelFabricIrResponse {
  const parts: ModelFabricIrPart[] = []
  if (Array.isArray(body.output)) {
    for (const item of body.output) {
      if (!isJsonRecord(item) || typeof item.type !== 'string') {
        continue
      }
      if (item.type === 'reasoning') {
        parts.push(...extractResponsesReasoningParts(item))
      } else if (item.type === 'message' && Array.isArray(item.content)) {
        const phase =
          item.phase === 'commentary' || item.phase === 'final_answer' ? item.phase : undefined
        for (const block of item.content) {
          if (!isJsonRecord(block)) {
            continue
          }
          if (block.type === 'output_text' && typeof block.text === 'string' && block.text) {
            parts.push({ kind: 'text', text: block.text, ...(phase ? { phase } : {}) })
          } else if (
            block.type === 'refusal' &&
            typeof block.refusal === 'string' &&
            block.refusal
          ) {
            parts.push({ kind: 'text', text: block.refusal })
          }
        }
      } else if (item.type === 'function_call' && typeof item.name === 'string') {
        parts.push({
          kind: 'tool_call',
          id:
            typeof item.call_id === 'string' && item.call_id
              ? item.call_id
              : `call_${parts.length}`,
          ...(typeof item.id === 'string' ? { itemId: item.id } : {}),
          name: item.name,
          argsJson: typeof item.arguments === 'string' ? item.arguments : '{}',
          callKind: 'function'
        })
      } else if (item.type === 'custom_tool_call' && typeof item.name === 'string') {
        const rawInput = typeof item.input === 'string' ? item.input : ''
        parts.push({
          kind: 'tool_call',
          id:
            typeof item.call_id === 'string' && item.call_id
              ? item.call_id
              : `call_${parts.length}`,
          ...(typeof item.id === 'string' ? { itemId: item.id } : {}),
          name: item.name,
          argsJson: JSON.stringify({ input: rawInput }),
          rawInput,
          callKind: 'custom'
        })
      }
    }
  }
  const hasToolCalls = parts.some((p) => p.kind === 'tool_call')
  return {
    id: typeof body.id === 'string' && body.id ? body.id : `resp_${Date.now()}`,
    model: typeof body.model === 'string' ? body.model : '',
    parts,
    stopReason: mapResponsesStatusToStopReason(body.status, body.incomplete_details, hasToolCalls),
    usage: extractOpenAiUsage(body.usage)
  }
}

export function encodeIrToOpenAiResponsesResponse(
  ir: ModelFabricIrResponse,
  customToolNames?: ReadonlySet<string>,
  toolGroups?: ReadonlyMap<string, ModelFabricToolGroup>
): Record<string, unknown> {
  const output: Record<string, unknown>[] = []
  const textBlocks: Record<string, unknown>[] = []
  const outputTextChunks: string[] = []
  let seq = 0

  const flushText = () => {
    if (textBlocks.length > 0) {
      output.push({
        id: `msg_${ir.id}_${seq++}`,
        type: 'message',
        role: 'assistant',
        status: 'completed',
        content: [...textBlocks]
      })
      textBlocks.length = 0
    }
  }

  for (const part of ir.parts) {
    if (part.kind === 'thinking') {
      if (part.sealed && part.sealedBy === 'openai-responses') {
        flushText()
        output.push({ ...part.sealed })
      } else if (part.text) {
        flushText()
        output.push({
          id: part.itemId ?? `rs_${ir.id}_${seq++}`,
          type: 'reasoning',
          summary: [{ type: 'summary_text', text: part.summaryText ?? part.text }]
        })
      }
    } else if (part.kind === 'text' && part.text) {
      outputTextChunks.push(part.text)
      textBlocks.push({ type: 'output_text', text: part.text, annotations: [] })
    } else if (part.kind === 'tool_call') {
      flushText()
      const isCustom = part.callKind === 'custom' || customToolNames?.has(part.name) === true
      if (isCustom) {
        output.push({
          id: part.itemId ?? `ctc_${ir.id}_${seq++}`,
          type: 'custom_tool_call',
          status: 'completed',
          call_id: part.id,
          ...responsesToolCallName(part.name, toolGroups),
          input: unwrapCustomToolInput(part.rawInput ?? part.argsJson, part.name)
        })
      } else {
        output.push({
          id: part.itemId ?? `fc_${ir.id}_${seq++}`,
          type: 'function_call',
          status: 'completed',
          call_id: part.id,
          ...responsesToolCallName(part.name, toolGroups),
          arguments: part.argsJson || '{}'
        })
      }
    }
  }
  flushText()

  const isIncomplete =
    ir.stopReason === 'max_tokens' ||
    ir.stopReason === 'content_filter' ||
    ir.stopReason === 'incomplete'
  const incompleteDetails =
    ir.stopReason === 'max_tokens'
      ? { reason: 'max_output_tokens' }
      : ir.stopReason === 'content_filter'
        ? { reason: 'content_filter' }
        : ir.stopReason === 'incomplete'
          ? { reason: 'incomplete' }
          : null

  return {
    id: ir.id,
    object: 'response',
    created_at: Math.floor(Date.now() / 1000),
    status: isIncomplete ? 'incomplete' : 'completed',
    incomplete_details: incompleteDetails,
    model: ir.model,
    output,
    output_text: outputTextChunks.join(''),
    usage: encodeResponsesUsageObject(ir.usage)
  }
}
