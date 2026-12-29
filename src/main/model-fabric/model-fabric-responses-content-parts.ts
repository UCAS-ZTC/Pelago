// OpenAI Responses message content & tool-output item parsers for canonical IR.
import {
  isJsonRecord,
  type ModelFabricIrImagePart,
  type ModelFabricIrPart
} from './model-fabric-ir-types'
import { parseBase64DataUri } from './model-fabric-ir-normalization'

/** A Fernet token. */
const SEALED_BY_OPENAI = /^gAAAA[\w-]+={0,2}$/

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

/** What one agent of Codex writes to another: the task for a sub-agent, its answer. Codex calls the text itself
 *  `encrypted_content`; it is, on OpenAI's own service only, and nobody else can read that. */
export function parseCodexAgentMessage(content: unknown): ModelFabricIrPart[] {
  const text = (Array.isArray(content) ? content : [])
    .map((item) => {
      if (!isJsonRecord(item)) {
        return ''
      }
      const sealed = item.type === 'encrypted_content' ? item.encrypted_content : undefined
      const written = typeof sealed === 'string' && !SEALED_BY_OPENAI.test(sealed) ? sealed : item.text
      return typeof written === 'string' ? written : ''
    })
    .join('')
  return text.trim() ? [{ kind: 'text', text }] : []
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
