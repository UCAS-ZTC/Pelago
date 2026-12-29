// Encodes canonical IR requests into OpenAI Responses API (`/v1/responses`) JSON payloads.
import type { ModelFabricIrRequest } from './model-fabric-ir-types'
import {
  assertStatelessCrossProtocol,
  filterToolChoiceForNames,
  imagePartToUri,
  normalizeIrTurnPairs,
  sendableToolArgs,
  thinkingBudgetToEffort,
  unwrapCustomToolInput
} from './model-fabric-ir-normalization'

function defaultDocumentFilename(mediaType: string): string {
  const sub = mediaType
    .split('/')[1]
    ?.replace(/[^a-z0-9]/gi, '')
    .toLowerCase()
  return sub && sub.length <= 8 ? `document.${sub}` : 'document.pdf'
}

function subtractDeveloperMessages(
  system: readonly string[],
  developerSystem: readonly string[]
): string[] {
  if (developerSystem.length === 0) {
    return [...system]
  }
  const counts = new Map<string, number>()
  for (const text of developerSystem) {
    counts.set(text, (counts.get(text) ?? 0) + 1)
  }
  const kept: string[] = []
  for (let i = system.length - 1; i >= 0; i -= 1) {
    const entry = system[i]!
    const left = counts.get(entry) ?? 0
    if (left > 0) {
      counts.set(entry, left - 1)
    } else {
      kept.push(entry)
    }
  }
  kept.reverse()
  return kept
}

function encodeResponsesTools(ir: ModelFabricIrRequest): Record<string, unknown>[] {
  const encoded: Record<string, unknown>[] = []
  for (const tool of ir.tools) {
    if (tool.kind === 'builtin') {
      if (tool.builtinKind === 'web_search') {
        encoded.push({ type: 'web_search' })
      } else if (tool.builtinKind === 'code_execution') {
        encoded.push({ type: 'code_interpreter' })
      } else if (tool.builtinKind === 'image_generation') {
        encoded.push({ type: 'image_generation' })
      }
    } else if (tool.kind === 'custom') {
      encoded.push({
        type: 'custom',
        name: tool.name,
        ...(tool.description ? { description: tool.description } : {}),
        ...(tool.customFormat ? { format: tool.customFormat } : {})
      })
    } else {
      encoded.push({
        type: 'function',
        name: tool.name,
        ...(tool.description ? { description: tool.description } : {}),
        parameters: tool.inputSchema,
        // OpenAI `/v1/responses` defaults FunctionTool.strict to true; set false unless explicit.
        strict: tool.strict ?? false
      })
    }
  }
  return encoded
}

export function encodeIrToOpenAiResponsesRequest(
  ir: ModelFabricIrRequest,
  targetModel: string
): Record<string, unknown> {
  assertStatelessCrossProtocol(ir)
  const input: Record<string, unknown>[] = []
  const instructions = subtractDeveloperMessages(ir.system, ir.developerSystem ?? []).join('\n\n')
  for (const devText of ir.developerSystem ?? []) {
    input.push({ role: 'developer', content: [{ type: 'input_text', text: devText }] })
  }

  for (const msg of normalizeIrTurnPairs(ir.messages)) {
    if (msg.role === 'user') {
      const content: Record<string, unknown>[] = []
      for (const part of msg.parts) {
        if (part.kind === 'tool_result') {
          const text = part.isError ? `[error] ${part.text}` : part.text
          if (part.callKind === 'custom') {
            input.push({ type: 'custom_tool_call_output', call_id: part.callId, output: text })
          } else if (part.images && part.images.length > 0) {
            const items: Record<string, unknown>[] = text ? [{ type: 'input_text', text }] : []
            for (const img of part.images) {
              const uri = imagePartToUri(img.mediaType, img.data, img.url)
              if (uri) {
                items.push({
                  type: 'input_image',
                  image_url: uri,
                  ...(img.detail ? { detail: img.detail } : {})
                })
              }
            }
            input.push({
              type: 'function_call_output',
              call_id: part.callId,
              output: items.length > 0 ? items : text
            })
          } else {
            input.push({ type: 'function_call_output', call_id: part.callId, output: text })
          }
        } else if (part.kind === 'text' && part.text) {
          content.push({ type: 'input_text', text: part.text })
        } else if (part.kind === 'image') {
          const uri = imagePartToUri(part.mediaType, part.data, part.url)
          if (uri) {
            content.push({
              type: 'input_image',
              image_url: uri,
              ...(part.detail ? { detail: part.detail } : {})
            })
          }
        } else if (part.kind === 'document') {
          const uri = imagePartToUri(part.mediaType, part.data, part.url)
          if (uri) {
            content.push({
              type: 'input_file',
              ...(part.data !== undefined
                ? {
                    file_data: uri,
                    filename: part.filename ?? defaultDocumentFilename(part.mediaType)
                  }
                : { file_url: uri, ...(part.filename ? { filename: part.filename } : {}) })
            })
          }
        }
      }
      if (content.length > 0) {
        input.push({ type: 'message', role: 'user', content })
      }
    } else {
      const textItems: Record<string, unknown>[] = []
      let msgPhase: 'commentary' | 'final_answer' | undefined
      const flushAssistantText = () => {
        if (textItems.length > 0) {
          input.push({
            type: 'message',
            role: 'assistant',
            status: 'completed',
            ...(msgPhase ? { phase: msgPhase } : {}),
            content: [...textItems]
          })
          textItems.length = 0
          msgPhase = undefined
        }
      }
      for (const part of msg.parts) {
        if (part.kind === 'thinking') {
          if (part.sealed && part.sealedBy === 'openai-responses') {
            flushAssistantText()
            input.push({ ...part.sealed })
          }
        } else if (part.kind === 'text' && part.text) {
          if (textItems.length > 0 && part.phase !== msgPhase) {
            flushAssistantText()
          }
          msgPhase ??= part.phase
          textItems.push({ type: 'output_text', text: part.text, annotations: [] })
        } else if (part.kind === 'tool_call' && part.callKind !== 'server') {
          flushAssistantText()
          if (part.callKind === 'custom') {
            input.push({
              type: 'custom_tool_call',
              call_id: part.id,
              name: part.name,
              input: part.rawInput ?? unwrapCustomToolInput(part.argsJson, part.name)
            })
          } else {
            input.push({
              type: 'function_call',
              call_id: part.id,
              name: part.name,
              arguments: sendableToolArgs(part.argsJson)
            })
          }
        }
      }
      flushAssistantText()
    }
  }

  const effort = ir.reasoningEffort ?? thinkingBudgetToEffort(ir.thinkingBudgetTokens)
  const hasReasoning = effort !== undefined && effort !== 'none'
  const out: Record<string, unknown> = {
    model: targetModel || ir.model,
    input,
    store: ir.store ?? false,
    stream: ir.stream
  }
  if (instructions) {
    out.instructions = instructions
  }
  if (ir.maxTokens !== undefined && ir.maxTokens > 0) {
    const ctxCap =
      ir.targetContextWindowTokens !== undefined && ir.targetContextWindowTokens > 0
        ? Math.max(256, Math.floor(ir.targetContextWindowTokens * 0.5))
        : undefined
    out.max_output_tokens =
      ctxCap !== undefined ? Math.min(Math.floor(ir.maxTokens), ctxCap) : Math.floor(ir.maxTokens)
  }
  if (ir.parallelToolCalls !== undefined) {
    out.parallel_tool_calls = ir.parallelToolCalls
  }
  // OpenAI Responses rejects temperature / top_p on reasoning requests.
  if (!hasReasoning) {
    if (ir.temperature !== undefined) {
      out.temperature = ir.temperature
    }
    if (ir.topP !== undefined) {
      out.top_p = ir.topP
    }
  } else {
    out.reasoning = {
      effort: effort === 'max' ? 'xhigh' : effort,
      summary: ir.reasoningSummary ?? 'auto'
    }
  }
  if (ir.include && ir.include.length > 0) {
    out.include = ir.include
  }
  const encodedTools = encodeResponsesTools(ir)
  if (encodedTools.length > 0) {
    out.tools = encodedTools
  }
  const declaredNames = new Set(
    encodedTools.map((t) => (typeof t.name === 'string' ? t.name : '')).filter(Boolean)
  )
  const isCustomName = (name: string) =>
    ir.tools.some((t) => t.name === name && t.kind === 'custom')
  const choice =
    encodedTools.length > 0
      ? ir.toolChoice?.kind === 'auto' ||
        ir.toolChoice?.kind === 'none' ||
        ir.toolChoice?.kind === 'any'
        ? ir.toolChoice
        : filterToolChoiceForNames(ir.toolChoice, declaredNames)
      : undefined
  if (choice) {
    if (choice.kind === 'any') {
      out.tool_choice = 'required'
    } else if (choice.kind === 'tool') {
      out.tool_choice = {
        type: isCustomName(choice.name) ? 'custom' : 'function',
        name: choice.name
      }
    } else if (choice.kind === 'allowed_tools') {
      out.tool_choice = {
        type: 'allowed_tools',
        mode: choice.mode === 'any' ? 'required' : 'auto',
        tools: choice.names.map((name) => ({
          type: isCustomName(name) ? 'custom' : 'function',
          name
        }))
      }
    } else {
      out.tool_choice = choice.kind
    }
  }
  if (ir.responseFormat) {
    out.text =
      ir.responseFormat.kind === 'json_schema'
        ? {
            format: {
              type: 'json_schema',
              name: ir.responseFormat.name ?? 'response_schema',
              schema: ir.responseFormat.schema,
              ...(ir.responseFormat.strict !== undefined
                ? { strict: ir.responseFormat.strict }
                : {}),
              ...(ir.responseFormat.description
                ? { description: ir.responseFormat.description }
                : {})
            }
          }
        : { format: { type: ir.responseFormat.kind } }
  }
  return out
}
