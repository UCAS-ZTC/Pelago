// Bounded `CallToolResult` text formatter with block-count & char-budget early stop for Pelago Direct MCP.
export const PELAGO_DIRECT_MAX_MCP_OUTPUT_CHARS = 32_768
const MAX_CONTENT_BLOCKS = 64

function formatSingleContentBlock(block: unknown, remaining: number): string {
  if (!block || typeof block !== 'object') {
    return String(block ?? '').slice(0, remaining)
  }
  const rec = block as Record<string, unknown>
  if (rec.type === 'text' && typeof rec.text === 'string') {
    return rec.text.slice(0, remaining)
  }
  if (rec.type === 'resource' && rec.resource && typeof rec.resource === 'object') {
    const res = rec.resource as Record<string, unknown>
    const uri = typeof res.uri === 'string' ? res.uri.slice(0, 256) : ''
    if (typeof res.text === 'string') {
      const body = res.text.slice(0, remaining)
      return uri ? `[Resource ${uri}]\n${body}` : body
    }
    return uri ? `[Binary resource: ${uri}]` : '[Binary resource]'
  }
  if (rec.type === 'resource_link' && typeof rec.uri === 'string') {
    const name = typeof rec.name === 'string' ? rec.name.slice(0, 128) : rec.uri.slice(0, 128)
    return `[Resource link: ${name} (${rec.uri.slice(0, 256)})]`
  }
  if (rec.type === 'image' || rec.type === 'audio') {
    const mime = typeof rec.mimeType === 'string' ? rec.mimeType.slice(0, 64) : `${rec.type}/*`
    return `[${rec.type === 'image' ? 'Image' : 'Audio'} content (${mime}) omitted]`
  }
  try {
    return JSON.stringify(rec).slice(0, remaining)
  } catch {
    return '[Unserializable MCP content block]'
  }
}

/** Converts an MCP `CallToolResult` into bounded plain text with early-stop memory protection. */
export function formatMcpCallToolResult(result: unknown): { text: string; isError: boolean } {
  if (!result || typeof result !== 'object') {
    return {
      text: String(result ?? '(empty MCP response)').slice(0, PELAGO_DIRECT_MAX_MCP_OUTPUT_CHARS),
      isError: false
    }
  }
  const rec = result as Record<string, unknown>
  const isError = rec.isError === true
  const parts: string[] = []
  let usedChars = 0
  let truncated = false
  if (Array.isArray(rec.content)) {
    const limit = Math.min(rec.content.length, MAX_CONTENT_BLOCKS)
    if (rec.content.length > MAX_CONTENT_BLOCKS) {
      truncated = true
    }
    for (let i = 0; i < limit; i += 1) {
      const remaining = PELAGO_DIRECT_MAX_MCP_OUTPUT_CHARS - usedChars + 1
      if (remaining <= 0) {
        truncated = true
        break
      }
      const text = formatSingleContentBlock(rec.content[i], remaining)
      if (text.trim()) {
        parts.push(text)
        usedChars += text.length + 1
      }
      if (usedChars > PELAGO_DIRECT_MAX_MCP_OUTPUT_CHARS) {
        truncated = true
        break
      }
    }
  }
  if (parts.length === 0 && rec.structuredContent !== undefined) {
    try {
      const serialized = JSON.stringify(rec.structuredContent, null, 2)
      if (serialized.length > PELAGO_DIRECT_MAX_MCP_OUTPUT_CHARS) {
        parts.push(serialized.slice(0, PELAGO_DIRECT_MAX_MCP_OUTPUT_CHARS))
        truncated = true
      } else {
        parts.push(serialized)
      }
    } catch {
      parts.push('[Unserializable structuredContent]')
    }
  }
  let joined =
    parts.join('\n').trim() || (isError ? 'MCP tool returned an error.' : '(empty result)')
  if (joined.length > PELAGO_DIRECT_MAX_MCP_OUTPUT_CHARS) {
    joined = joined.slice(0, PELAGO_DIRECT_MAX_MCP_OUTPUT_CHARS)
    truncated = true
  }
  if (truncated) {
    joined = `${joined}\n[truncated MCP output]`
  }
  return { text: joined, isError }
}
