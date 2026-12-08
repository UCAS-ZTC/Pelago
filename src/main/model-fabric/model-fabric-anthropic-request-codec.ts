// Anthropic Messages request & content-block <-> canonical IR codec.
import {
  isJsonRecord,
  isNonNegativeInt,
  normalizeIrTurnPairs,
  parseToolArgsObject,
  type ModelFabricIrImagePart,
  type ModelFabricIrMessage,
  type ModelFabricIrPart,
  type ModelFabricIrRequest,
  type ModelFabricIrTool,
  type ModelFabricIrToolChoice
} from './model-fabric-ir-types'

const MIN_ANTHROPIC_THINKING_BUDGET = 1024

function parseAnthropicImage(source: unknown): ModelFabricIrImagePart | null {
  if (!isJsonRecord(source)) {
    return null
  }
  if (source.type === 'base64' && typeof source.data === 'string') {
    return {
      kind: 'image',
      mediaType: typeof source.media_type === 'string' ? source.media_type : 'image/png',
      data: source.data
    }
  }
  if (source.type === 'url' && typeof source.url === 'string') {
    return {
      kind: 'image',
      mediaType: typeof source.media_type === 'string' ? source.media_type : 'image/*',
      url: source.url
    }
  }
  return null
}

function parseAnthropicToolResultContent(content: unknown): {
  text: string
  images: ModelFabricIrImagePart[]
} {
  if (typeof content === 'string') {
    return { text: content, images: [] }
  }
  if (!Array.isArray(content)) {
    return { text: content == null ? '' : JSON.stringify(content), images: [] }
  }
  const texts: string[] = []
  const images: ModelFabricIrImagePart[] = []
  for (const item of content) {
    if (!isJsonRecord(item)) {
      continue
    }
    if (item.type === 'text' && typeof item.text === 'string') {
      texts.push(item.text)
    } else if (item.type === 'image') {
      const img = parseAnthropicImage(item.source)
      if (img) {
        images.push(img)
      }
    }
  }
  return { text: texts.join('\n'), images }
}

export function parseAnthropicContentBlocks(content: unknown): ModelFabricIrPart[] {
  if (typeof content === 'string') {
    return content ? [{ kind: 'text', text: content }] : []
  }
  if (!Array.isArray(content)) {
    return []
  }
  const parts: ModelFabricIrPart[] = []
  for (const block of content) {
    if (!isJsonRecord(block) || typeof block.type !== 'string') {
      continue
    }
    if (block.type === 'text' && typeof block.text === 'string') {
      parts.push({ kind: 'text', text: block.text })
    } else if (block.type === 'image') {
      const img = parseAnthropicImage(block.source)
      if (img) {
        parts.push(img)
      }
    } else if (block.type === 'thinking') {
      const sig =
        typeof block.signature === 'string' && block.signature.length > 0
          ? block.signature
          : undefined
      parts.push({
        kind: 'thinking',
        text: typeof block.thinking === 'string' ? block.thinking : '',
        ...(sig !== undefined ? { signature: sig, signedBy: 'anthropic' as const } : {})
      })
    } else if (block.type === 'redacted_thinking') {
      parts.push({ kind: 'thinking', text: '', sealed: { ...block }, sealedBy: 'anthropic' })
    } else if (block.type === 'tool_use' && typeof block.name === 'string') {
      parts.push({
        kind: 'tool_call',
        id: typeof block.id === 'string' && block.id ? block.id : `toolu_${parts.length}`,
        name: block.name,
        argsJson: JSON.stringify(isJsonRecord(block.input) ? block.input : {})
      })
    } else if (block.type === 'tool_result' && typeof block.tool_use_id === 'string') {
      const parsed = parseAnthropicToolResultContent(block.content)
      parts.push({
        kind: 'tool_result',
        callId: block.tool_use_id,
        text: parsed.text,
        isError: block.is_error === true,
        ...(parsed.images.length > 0 ? { images: parsed.images } : {})
      })
    }
  }
  return parts
}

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
      tools.push({
        name: tool.name,
        ...(typeof tool.description === 'string' ? { description: tool.description } : {}),
        inputSchema: isJsonRecord(tool.input_schema)
          ? tool.input_schema
          : { type: 'object', properties: {} }
      })
    }
  }
  const thinkingCfg = isJsonRecord(body.thinking) ? body.thinking : null
  const thinkingBudgetTokens =
    thinkingCfg?.type === 'enabled' && isNonNegativeInt(thinkingCfg.budget_tokens)
      ? Math.round(thinkingCfg.budget_tokens)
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
    ...(thinkingBudgetTokens !== undefined ? { thinkingBudgetTokens } : {})
  }
}

export function encodePartToAnthropicBlock(
  part: ModelFabricIrPart
): Record<string, unknown> | null {
  switch (part.kind) {
    case 'text':
      return part.text.length > 0 ? { type: 'text', text: part.text } : null
    case 'image':
      return part.data !== undefined
        ? { type: 'image', source: { type: 'base64', media_type: part.mediaType, data: part.data } }
        : part.url !== undefined
          ? { type: 'image', source: { type: 'url', url: part.url } }
          : null
    case 'thinking':
      if (part.sealed && part.sealedBy === 'anthropic') {
        return { ...part.sealed }
      }
      // Require non-empty signature to satisfy Anthropic strict validation; always serialize both keys.
      return part.signedBy === 'anthropic' && part.signature && part.signature.length > 0
        ? { type: 'thinking', thinking: part.text ?? '', signature: part.signature }
        : null
    case 'tool_call':
      return {
        type: 'tool_use',
        id: part.id,
        name: part.name,
        input: parseToolArgsObject(part.argsJson)
      }
    case 'tool_result': {
      const blocks: Record<string, unknown>[] = part.text ? [{ type: 'text', text: part.text }] : []
      for (const img of part.images ?? []) {
        const encoded = encodePartToAnthropicBlock(img)
        if (encoded) {
          blocks.push(encoded)
        }
      }
      return {
        type: 'tool_result',
        tool_use_id: part.callId,
        content: blocks.length === 0 ? '' : blocks.length === 1 && part.text ? part.text : blocks,
        ...(part.isError ? { is_error: true } : {})
      }
    }
  }
}

export function encodeIrToAnthropicRequest(
  ir: ModelFabricIrRequest,
  targetModel: string
): Record<string, unknown> {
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

  let maxTokens = ir.maxTokens && ir.maxTokens > 0 ? ir.maxTokens : 8192
  let thinkingBudget: number | undefined
  if (ir.thinkingBudgetTokens !== undefined) {
    const desired = Math.max(MIN_ANTHROPIC_THINKING_BUDGET, ir.thinkingBudgetTokens)
    if (ir.maxTokens === undefined || ir.maxTokens <= 0) {
      maxTokens = Math.max(8192, desired + 4096)
      thinkingBudget = desired
    } else if (maxTokens > MIN_ANTHROPIC_THINKING_BUDGET) {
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
  if (ir.tools.length > 0) {
    out.tools = ir.tools.map((tool) => ({
      name: tool.name,
      ...(tool.description ? { description: tool.description } : {}),
      input_schema: tool.inputSchema
    }))
  }
  if (ir.toolChoice) {
    out.tool_choice =
      ir.toolChoice.kind === 'tool'
        ? { type: 'tool', name: ir.toolChoice.name }
        : { type: ir.toolChoice.kind }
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
  return out
}
