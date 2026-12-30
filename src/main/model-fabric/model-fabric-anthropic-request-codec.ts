// Anthropic Messages request <-> canonical IR codec.
import {
  encodePartToAnthropicBlock,
  parseAnthropicContentBlocks
} from './model-fabric-anthropic-blocks'
import {
  isJsonRecord,
  isNonNegativeInt,
  type ModelFabricIrMessage,
  type ModelFabricIrRequest,
  type ModelFabricIrResponseFormat,
  type ModelFabricIrTool,
  type ModelFabricIrToolChoice
} from './model-fabric-ir-types'
import {
  assertStatelessCrossProtocol,
  effortToThinkingBudget,
  filterToolChoiceForNames,
  formatCustomToolDescription,
  normalizeIrTurnPairs,
  parseReasoningEffort,
  wrapCustomToolSchema
} from './model-fabric-ir-normalization'

export {
  encodePartToAnthropicBlock,
  parseAnthropicContentBlocks
} from './model-fabric-anthropic-blocks'

const MIN_ANTHROPIC_THINKING_BUDGET = 1024

function parseAnthropicToolChoice(raw: unknown): ModelFabricIrToolChoice | undefined {
  if (!isJsonRecord(raw) || typeof raw.type !== 'string') {
    return undefined
  }
  if (raw.type === 'auto' || raw.type === 'any' || raw.type === 'none') {
    return { kind: raw.type }
  }
  if (raw.type === 'tool' && typeof raw.name === 'string' && raw.name) {
    return { kind: 'tool', name: raw.name }
  }
  return undefined
}

export function parseAnthropicRequestToIr(body: Record<string, unknown>): ModelFabricIrRequest {
  const system: string[] = []
  if (typeof body.system === 'string' && body.system) {
    system.push(body.system)
  } else if (Array.isArray(body.system)) {
    for (const block of body.system) {
      if (isJsonRecord(block) && block.type === 'text' && typeof block.text === 'string') {
        system.push(block.text)
      }
    }
  }
  const messages: ModelFabricIrMessage[] = []
  if (Array.isArray(body.messages)) {
    for (const item of body.messages) {
      if (isJsonRecord(item) && (item.role === 'user' || item.role === 'assistant')) {
        messages.push({ role: item.role, parts: parseAnthropicContentBlocks(item.content) })
      }
    }
  }
  const tools: ModelFabricIrTool[] = []
  if (Array.isArray(body.tools)) {
    for (const tool of body.tools) {
      if (!isJsonRecord(tool) || typeof tool.name !== 'string' || !tool.name) {
        continue
      }
      const toolType = typeof tool.type === 'string' ? tool.type : ''
      if (toolType.startsWith('web_search')) {
        tools.push({
          name: 'web_search',
          kind: 'builtin',
          builtinKind: 'web_search',
          inputSchema: {}
        })
        continue
      }
      if (toolType && toolType !== 'custom') {
        tools.push({ name: tool.name, kind: 'builtin', builtinKind: 'other', inputSchema: {} })
        continue
      }
      tools.push({
        name: tool.name,
        kind: 'function',
        ...(typeof tool.description === 'string' ? { description: tool.description } : {}),
        inputSchema: isJsonRecord(tool.input_schema)
          ? tool.input_schema
          : { type: 'object', properties: {} }
      })
    }
  }
  const thinkingCfg = isJsonRecord(body.thinking) ? body.thinking : null
  const outCfg = isJsonRecord(body.output_config) ? body.output_config : null
  const reasoningEffort = parseReasoningEffort(outCfg?.effort)
  const rawFmt = isJsonRecord(outCfg?.format)
    ? outCfg.format
    : isJsonRecord(body.output_format)
      ? body.output_format
      : null
  const responseFormat: ModelFabricIrResponseFormat | undefined =
    rawFmt?.type === 'json_schema' && isJsonRecord(rawFmt.schema)
      ? { kind: 'json_schema', schema: rawFmt.schema }
      : undefined
  const thinkingBudgetTokens =
    thinkingCfg?.type === 'enabled' &&
    isNonNegativeInt(thinkingCfg.budget_tokens) &&
    thinkingCfg.budget_tokens > 0
      ? Math.round(thinkingCfg.budget_tokens)
      : thinkingCfg?.type === 'adaptive'
        ? effortToThinkingBudget(reasoningEffort ?? 'medium')
        : undefined
  return {
    model: typeof body.model === 'string' ? body.model : '',
    system,
    messages,
    tools,
    toolChoice: parseAnthropicToolChoice(body.tool_choice),
    ...(isNonNegativeInt(body.max_tokens) ? { maxTokens: Math.round(body.max_tokens) } : {}),
    ...(typeof body.temperature === 'number' && Number.isFinite(body.temperature)
      ? { temperature: body.temperature }
      : {}),
    ...(typeof body.top_p === 'number' && Number.isFinite(body.top_p) ? { topP: body.top_p } : {}),
    ...(Array.isArray(body.stop_sequences)
      ? { stopSequences: body.stop_sequences.filter((s): s is string => typeof s === 'string') }
      : {}),
    stream: body.stream === true,
    ...(thinkingBudgetTokens !== undefined ? { thinkingBudgetTokens } : {}),
    ...(reasoningEffort ? { reasoningEffort } : {}),
    ...(responseFormat ? { responseFormat } : {})
  }
}

export function encodeIrToAnthropicRequest(
  ir: ModelFabricIrRequest,
  targetModel: string
): Record<string, unknown> {
  assertStatelessCrossProtocol(ir)
  const messages: Record<string, unknown>[] = []
  for (const msg of normalizeIrTurnPairs(ir.messages)) {
    const blocks = msg.parts
      .map(encodePartToAnthropicBlock)
      .filter((b): b is Record<string, unknown> => b !== null)
    if (blocks.length === 0 || (messages.length === 0 && msg.role === 'assistant')) {
      continue
    }
    const prev = messages.at(-1)
    if (prev && prev.role === msg.role && Array.isArray(prev.content)) {
      prev.content.push(...blocks)
    } else {
      messages.push({ role: msg.role, content: blocks })
    }
  }

  const ctxWindow =
    ir.targetContextWindowTokens !== undefined &&
    Number.isFinite(ir.targetContextWindowTokens) &&
    ir.targetContextWindowTokens > 0
      ? Math.floor(ir.targetContextWindowTokens)
      : undefined
  const hardOutputCap =
    ctxWindow !== undefined
      ? Math.max(256, Math.min(64_000, Math.floor(ctxWindow * 0.4)))
      : undefined
  const defaultAnthropicMaxTokens =
    ctxWindow !== undefined && ctxWindow <= 32_768
      ? Math.min(4_096, Math.max(256, Math.floor(ctxWindow * 0.2)))
      : 8192
  const thinkingMaxCap =
    ctxWindow !== undefined && ctxWindow < 65_536
      ? Math.max(256, Math.floor(ctxWindow * 0.25))
      : undefined
  let maxTokens = ir.maxTokens && ir.maxTokens > 0 ? Math.floor(ir.maxTokens) : defaultAnthropicMaxTokens
  if (hardOutputCap !== undefined) {
    maxTokens = Math.min(maxTokens, hardOutputCap)
  }
  const requestedBudget = ir.thinkingBudgetTokens ?? effortToThinkingBudget(ir.reasoningEffort)
  let thinkingBudget: number | undefined
  if (requestedBudget !== undefined) {
    const desired = Math.max(MIN_ANTHROPIC_THINKING_BUDGET, requestedBudget)
    if (ir.maxTokens === undefined || ir.maxTokens <= 0) {
      const uncapped = Math.max(8192, desired + 4096)
      maxTokens = thinkingMaxCap !== undefined ? Math.min(uncapped, thinkingMaxCap) : uncapped
    }
    if (hardOutputCap !== undefined) {
      maxTokens = Math.min(maxTokens, hardOutputCap)
    }
    if (maxTokens > MIN_ANTHROPIC_THINKING_BUDGET) {
      thinkingBudget = Math.min(desired, maxTokens - 1)
    }
  }

  const out: Record<string, unknown> = {
    model: targetModel || ir.model,
    max_tokens: maxTokens,
    messages,
    stream: ir.stream
  }
  if (ir.system.length > 0) {
    out.system = ir.system.join('\n\n')
  }
  const fnTools = ir.tools
    .filter((tool) => tool.kind !== 'builtin')
    .map((tool) => {
      const description = formatCustomToolDescription(tool)
      return {
        name: tool.name,
        ...(description ? { description } : {}),
        input_schema: wrapCustomToolSchema(tool)
      }
    })
  if (fnTools.length > 0) {
    out.tools = fnTools
  }
  const choice = filterToolChoiceForNames(ir.toolChoice, new Set(fnTools.map((tool) => tool.name)))
  if (choice) {
    out.tool_choice =
      choice.kind === 'tool'
        ? { type: 'tool', name: choice.name }
        : choice.kind === 'allowed_tools'
          ? { type: choice.mode }
          : { type: choice.kind }
  }
  if (ir.temperature !== undefined && (thinkingBudget === undefined || ir.temperature === 1)) {
    out.temperature = ir.temperature
  }
  if (ir.topP !== undefined && thinkingBudget === undefined) {
    out.top_p = ir.topP
  }
  if (ir.stopSequences && ir.stopSequences.length > 0) {
    out.stop_sequences = ir.stopSequences
  }
  if (thinkingBudget !== undefined) {
    out.thinking = { type: 'enabled', budget_tokens: thinkingBudget }
  }
  if (ir.responseFormat?.kind === 'json_schema') {
    out.output_config = { format: { type: 'json_schema', schema: ir.responseFormat.schema } }
  }
  return out
}
