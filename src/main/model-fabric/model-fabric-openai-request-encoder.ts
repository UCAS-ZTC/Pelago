// Encodes canonical IR requests into OpenAI Chat Completions JSON payloads.
import type { ModelFabricIrImagePart, ModelFabricIrRequest } from './model-fabric-ir-types'
import {
  assertStatelessCrossProtocol,
  filterToolChoiceForNames,
  formatCustomToolDescription,
  imagePartToUri,
  normalizeIrTurnPairs,
  sendableToolArgs,
  thinkingBudgetToEffort,
  wrapCustomToolSchema
} from './model-fabric-ir-normalization'

function encodeImagePart(img: ModelFabricIrImagePart): Record<string, unknown> | null {
  const url = imagePartToUri(img.mediaType, img.data, img.url)
  return url
    ? { type: 'image_url', image_url: { url, ...(img.detail ? { detail: img.detail } : {}) } }
    : null
}

export function encodeIrToOpenAiChatRequest(
  ir: ModelFabricIrRequest,
  targetModel: string
): Record<string, unknown> {
  assertStatelessCrossProtocol(ir)
  const messages: Record<string, unknown>[] = []
  if (ir.system.length > 0) {
    messages.push({ role: 'system', content: ir.system.join('\n\n') })
  }
  for (const msg of normalizeIrTurnPairs(ir.messages)) {
    if (msg.role === 'user') {
      const trailing: Record<string, unknown>[] = []
      for (const part of msg.parts) {
        if (part.kind === 'tool_result') {
          messages.push({
            role: 'tool',
            tool_call_id: part.callId,
            content: part.isError ? `[error] ${part.text}` : part.text
          })
          for (const img of part.images ?? []) {
            const encoded = encodeImagePart(img)
            if (encoded) {
              trailing.push(encoded)
            }
          }
        } else if (part.kind === 'text') {
          trailing.push({ type: 'text', text: part.text })
        } else if (part.kind === 'image') {
          const encoded = encodeImagePart(part)
          if (encoded) {
            trailing.push(encoded)
          }
        } else if (part.kind === 'document') {
          trailing.push({
            type: 'text',
            text: `[attached document omitted: ${part.filename ?? part.mediaType}]`
          })
        }
      }
      if (trailing.length > 0) {
        const allText = trailing.every((p) => p.type === 'text')
        const hasText = trailing.some((p) => p.type === 'text')
        const content = allText
          ? trailing.map((p) => String(p.text)).join('\n')
          : hasText
            ? trailing
            : [{ type: 'text', text: '[Tool screenshot attached]' }, ...trailing]
        messages.push({ role: 'user', content })
      }
    } else {
      const texts: string[] = []
      const thoughts: string[] = []
      const toolCalls: Record<string, unknown>[] = []
      for (const part of msg.parts) {
        if (part.kind === 'text' && part.text) {
          texts.push(part.text)
        } else if (part.kind === 'thinking' && part.text && !part.sealed && !part.signedBy) {
          thoughts.push(part.text)
        } else if (part.kind === 'tool_call' && part.callKind !== 'server') {
          toolCalls.push({
            id: part.id,
            type: 'function',
            function: { name: part.name, arguments: sendableToolArgs(part.argsJson) }
          })
        }
      }
      const entry: Record<string, unknown> = {
        role: 'assistant',
        content: texts.length > 0 ? texts.join('') : toolCalls.length > 0 ? null : ''
      }
      // DeepSeek R1 (`deepseek-reasoner`) requires `reasoning_content` on assistant tool-call turns.
      if (toolCalls.length > 0 && thoughts.length > 0) {
        entry.reasoning_content = thoughts.join('')
      }
      if (toolCalls.length > 0) {
        entry.tool_calls = toolCalls
      }
      messages.push(entry)
    }
  }
  const out: Record<string, unknown> = {
    model: targetModel || ir.model,
    messages,
    stream: ir.stream,
    ...(ir.stream ? { stream_options: { include_usage: true } } : {})
  }
  if (ir.maxTokens !== undefined && ir.maxTokens > 0) {
    const ctxCap =
      ir.targetContextWindowTokens !== undefined && ir.targetContextWindowTokens > 0
        ? Math.max(256, Math.floor(ir.targetContextWindowTokens * 0.5))
        : undefined
    out.max_tokens = ctxCap !== undefined ? Math.min(Math.floor(ir.maxTokens), ctxCap) : Math.floor(ir.maxTokens)
  }
  if (ir.ollamaNumCtx !== undefined && Number.isFinite(ir.ollamaNumCtx) && ir.ollamaNumCtx >= 512) {
    out.options = { num_ctx: Math.floor(ir.ollamaNumCtx) }
  }
  if (ir.temperature !== undefined) {
    out.temperature = ir.temperature
  }
  if (ir.topP !== undefined) {
    out.top_p = ir.topP
  }
  if (ir.stopSequences && ir.stopSequences.length > 0) {
    out.stop = ir.stopSequences
  }
  if (ir.parallelToolCalls !== undefined) {
    out.parallel_tool_calls = ir.parallelToolCalls
  }
  const effort = ir.reasoningEffort ?? thinkingBudgetToEffort(ir.thinkingBudgetTokens)
  if (effort && effort !== 'none') {
    out.reasoning_effort = effort === 'xhigh' || effort === 'max' ? 'high' : effort
  }
  if (ir.responseFormat) {
    out.response_format =
      ir.responseFormat.kind === 'json_schema'
        ? {
            type: 'json_schema',
            json_schema: {
              name: ir.responseFormat.name ?? 'response_schema',
              schema: ir.responseFormat.schema,
              ...(ir.responseFormat.strict !== undefined
                ? { strict: ir.responseFormat.strict }
                : {})
            }
          }
        : { type: ir.responseFormat.kind }
  }
  const fnTools = ir.tools
    .filter((tool) => tool.kind !== 'builtin')
    .map((tool) => {
      const description = formatCustomToolDescription(tool)
      return {
        type: 'function',
        function: {
          name: tool.name,
          ...(description ? { description } : {}),
          parameters: wrapCustomToolSchema(tool)
        }
      }
    })
  if (fnTools.length > 0) {
    out.tools = fnTools
  }
  const choice = filterToolChoiceForNames(
    ir.toolChoice,
    new Set(fnTools.map((tool) => tool.function.name))
  )
  if (choice) {
    out.tool_choice =
      choice.kind === 'any'
        ? 'required'
        : choice.kind === 'tool'
          ? { type: 'function', function: { name: choice.name } }
          : choice.kind === 'allowed_tools'
            ? choice.mode === 'any'
              ? 'required'
              : 'auto'
            : choice.kind
  }
  return out
}
