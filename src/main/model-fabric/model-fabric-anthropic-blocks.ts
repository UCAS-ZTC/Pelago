// Anthropic Messages content-block parsing and encoding helpers for canonical IR.
import {
  isJsonRecord,
  type ModelFabricIrDocumentPart,
  type ModelFabricIrImagePart,
  type ModelFabricIrPart
} from './model-fabric-ir-types'
import { parseToolArgsObject } from './model-fabric-ir-normalization'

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

function parseAnthropicDocument(source: unknown): ModelFabricIrDocumentPart | null {
  if (!isJsonRecord(source)) {
    return null
  }
  if (source.type === 'base64' && typeof source.data === 'string') {
    return {
      kind: 'document',
      mediaType: typeof source.media_type === 'string' ? source.media_type : 'application/pdf',
      data: source.data
    }
  }
  if (source.type === 'url' && typeof source.url === 'string') {
    return {
      kind: 'document',
      mediaType: typeof source.media_type === 'string' ? source.media_type : 'application/pdf',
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
    } else if (block.type === 'document') {
      const doc = parseAnthropicDocument(block.source)
      if (doc) {
        parts.push(doc)
      }
    } else if (block.type === 'thinking') {
      const sig =
        typeof block.signature === 'string' && block.signature.length > 0
          ? block.signature
          : undefined
      parts.push({
        kind: 'thinking',
        text: typeof block.thinking === 'string' ? block.thinking : '',
        ...(sig !== undefined ? { signature: sig, signedBy: 'anthropic' } : {})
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
    case 'document':
      return part.data !== undefined
        ? {
            type: 'document',
            source: { type: 'base64', media_type: part.mediaType, data: part.data }
          }
        : part.url !== undefined
          ? { type: 'document', source: { type: 'url', url: part.url } }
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
      if (part.callKind === 'server') {
        return null
      }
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
