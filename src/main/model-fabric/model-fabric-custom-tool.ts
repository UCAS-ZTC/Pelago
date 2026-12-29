// Custom freeform tool (`type: "custom"`, e.g. Codex `apply_patch`) wrapping & shell-stripping helpers.
import { isJsonRecord, type ModelFabricIrTool } from './model-fabric-ir-types'

const FREEFORM_NO_JSON_HINT_RE = /\s*This is a FREEFORM tool,\s*so do not wrap the patch in JSON\.?/i
const OUTER_CODE_FENCE_RE = /^[ \t]*(`{3,}|~{3,})[^\r\n]*\r?\n([\s\S]*?)\r?\n[ \t]*\1[ \t]*$/
const PATCH_BEGIN_MARKER = '*** Begin Patch'
const PATCH_WRAPPER_KEYS = ['input', 'patch', 'diff', 'content', 'text'] as const
const MAX_UNWRAP_ROUNDS = 4

function formatCustomToolGrammarSection(format: Record<string, unknown>): string | null {
  const definition = typeof format.definition === 'string' ? format.definition.trim() : ''
  if (definition) {
    const syntax = typeof format.syntax === 'string' && format.syntax.trim() ? format.syntax.trim() : ''
    const kind = typeof format.type === 'string' && format.type.trim() ? format.type.trim() : 'format'
    const header = syntax ? `Input format (${syntax} ${kind}):` : `Input format (${kind}):`
    return `${header}\n${definition}`
  }
  const regex = typeof format.regex === 'string' ? format.regex.trim() : ''
  if (regex) {
    return `Input format (regex):\n${regex}`
  }
  return null
}

/**
 * Formats a tool's description for JSON-function protocols (`openai-chat`, `anthropic-messages`, `gemini`).
 * For Codex `type: "custom"` tools, removes the contradictory "do not wrap in JSON" notice and
 * appends the grammar/format definition so non-Responses models receive the full `apply_patch` spec.
 */
export function formatCustomToolDescription(tool: ModelFabricIrTool): string | undefined {
  if (tool.kind !== 'custom') {
    return tool.description
  }
  const cleanedBase = (tool.description ?? '').replace(FREEFORM_NO_JSON_HINT_RE, '').trim()
  const parts: string[] = []
  if (cleanedBase) {
    parts.push(cleanedBase)
  }
  parts.push(
    'Pass the raw plain-text payload as the `input` string argument (do not wrap the text inside Markdown code fences or nested JSON).'
  )
  if (tool.customFormat) {
    const grammar = formatCustomToolGrammarSection(tool.customFormat)
    if (grammar) {
      parts.push(grammar)
    }
  }
  return parts.join('\n\n')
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
        description:
          tool.name === 'apply_patch'
            ? 'Raw apply_patch text starting with "*** Begin Patch" and ending with "*** End Patch" (no Markdown code fences or nested JSON).'
            : 'Raw freeform tool input payload.'
      }
    },
    required: ['input'],
    additionalProperties: false
  }
}

function peelJsonStringWrapper(
  value: string,
  allowAlternateKeys: boolean
): { unwrapped: string; peeled: boolean } {
  const trimmed = value.trim()
  if (!trimmed || (trimmed[0] !== '{' && trimmed[0] !== '"')) {
    return { unwrapped: value, peeled: false }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return { unwrapped: value, peeled: false }
  }
  if (typeof parsed === 'string') {
    return { unwrapped: parsed, peeled: true }
  }
  if (!isJsonRecord(parsed)) {
    return { unwrapped: value, peeled: false }
  }
  if (typeof parsed.input === 'string') {
    return { unwrapped: parsed.input, peeled: true }
  }
  if (allowAlternateKeys) {
    for (const key of PATCH_WRAPPER_KEYS) {
      if (typeof parsed[key] === 'string') {
        return { unwrapped: parsed[key] as string, peeled: true }
      }
    }
  }
  const entries = Object.entries(parsed)
  if (entries.length === 1 && typeof entries[0]?.[1] === 'string') {
    return { unwrapped: entries[0][1], peeled: true }
  }
  return { unwrapped: value, peeled: false }
}

function peelOuterCodeFence(value: string): { unwrapped: string; peeled: boolean } {
  const trimmed = value.trim()
  const match = OUTER_CODE_FENCE_RE.exec(trimmed)
  if (!match) {
    return { unwrapped: value, peeled: false }
  }
  return { unwrapped: match[2]!, peeled: true }
}

/**
 * Extracts the raw string payload for a Codex `custom_tool_call`, peeling outer JSON wrappers
 * (from cross-protocol `{ input }` schemas or double-encoded model outputs) and outer Markdown
 * code fences while preserving multiline content, Unicode, CRLF line endings, backslashes, spaces,
 * and any code fences or JSON appearing inside actual patch lines.
 */
export function unwrapCustomToolInput(argsJson: string, toolName?: string): string {
  if (!argsJson.trim()) {
    return ''
  }
  const isPatchTool = toolName === 'apply_patch'
  let current = argsJson
  let peeledJsonOnce = false

  for (let round = 0; round < MAX_UNWRAP_ROUNDS; round += 1) {
    const allowJsonPeel = !peeledJsonOnce || isPatchTool || current.includes(PATCH_BEGIN_MARKER)
    if (allowJsonPeel) {
      const jsonStep = peelJsonStringWrapper(current, isPatchTool || current.includes(PATCH_BEGIN_MARKER))
      if (jsonStep.peeled) {
        current = jsonStep.unwrapped
        peeledJsonOnce = true
        continue
      }
    }
    const fenceStep = peelOuterCodeFence(current)
    if (fenceStep.peeled) {
      current = fenceStep.unwrapped
      continue
    }
    break
  }
  return current
}
