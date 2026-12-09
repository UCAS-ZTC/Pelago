// OpenAI Responses message content & tool-output item parsers for canonical IR.
import {
  isJsonRecord,
  type ModelFabricIrImagePart,
  type ModelFabricIrPart
} from './model-fabric-ir-types'
import { parseBase64DataUri } from './model-fabric-ir-normalization'

export function parseResponsesImage(item: Record<string, unknown>): ModelFabricIrImagePart | null {
  const rawUrl = typeof item.image_url === 'string' ? item.image_url : ''
  if (!rawUrl) {
    return null
  }
  const detail = typeof item.detail === 'string' ? item.detail : undefined
  const parsed = parseBase64DataUri(rawUrl)
  return parsed
    ? { kind: 'image', ...parsed, ...(detail ? { detail } : {}) }
    : { kind: 'image', mediaType: 'image/*', url: rawUrl, ...(detail ? { detail } : {}) }
}

export function parseResponsesMessageParts(
  content: unknown,
  phase?: 'commentary' | 'final_answer'
): ModelFabricIrPart[] {
  if (typeof content === 'string') {
    return content ? [{ kind: 'text', text: content, ...(phase ? { phase } : {}) }] : []
  }
  if (!Array.isArray(content)) {
    return []
  }
  const out: ModelFabricIrPart[] = []
  for (const item of content) {
    if (!isJsonRecord(item)) {
      continue
    }
    if (
      (item.type === 'input_text' || item.type === 'output_text' || item.type === 'text') &&
      typeof item.text === 'string'
    ) {
      out.push({ kind: 'text', text: item.text, ...(phase ? { phase } : {}) })
    } else if (item.type === 'refusal' && typeof item.refusal === 'string') {
      out.push({ kind: 'text', text: item.refusal })
    } else if (item.type === 'input_image') {
      const img = parseResponsesImage(item)
      if (img) {
        out.push(img)
      }
    } else if (item.type === 'input_file') {
      const fileData = typeof item.file_data === 'string' ? item.file_data : ''
      const parsed = fileData ? parseBase64DataUri(fileData) : null
      if (parsed) {
        out.push({
          kind: 'document',
          ...parsed,
          ...(typeof item.filename === 'string' ? { filename: item.filename } : {})
        })
      } else if (typeof item.file_url === 'string' && item.file_url) {
        out.push({
          kind: 'document',
          mediaType: 'application/octet-stream',
          url: item.file_url,
          ...(typeof item.filename === 'string' ? { filename: item.filename } : {})
        })
      }
    }
  }
  return out
}

export function parseResponsesToolOutput(output: unknown): {
  text: string
  images: ModelFabricIrImagePart[]
} {
  if (typeof output === 'string') {
    return { text: output, images: [] }
  }
  if (!Array.isArray(output)) {
    return { text: output == null ? '' : JSON.stringify(output), images: [] }
  }
  const texts: string[] = []
  const images: ModelFabricIrImagePart[] = []
  for (const item of output) {
    if (!isJsonRecord(item)) {
      continue
    }
    if (
      (item.type === 'input_text' || item.type === 'output_text' || item.type === 'text') &&
      typeof item.text === 'string'
    ) {
      texts.push(item.text)
    } else if (item.type === 'input_image') {
      const img = parseResponsesImage(item)
      if (img) {
        images.push(img)
      }
    }
  }
  return { text: texts.join('\n'), images }
}
