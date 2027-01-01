// Classifies whether an ACP `kind: 'edit'` tool call writes a whole file or applies a partial edit,
// and whether it empties an existing file.
import type { ToolCallUpdate } from '../generated/acp-protocol.generated'

type Fields = Record<string, unknown>

const keyOf = (name: string): string => name.toLowerCase().replace(/[^a-z]/g, '')
const PARTIAL_EDIT_KEYS = new Set([
  'oldtext',
  'oldstring',
  'targetcontent',
  'target',
  'replacementchunks',
  'edits',
  'patch',
  'diff',
  'startline',
  'endline',
  'hashlineedits'
])
const WHOLE_CONTENT_KEYS = new Set(['content', 'codecontent', 'filecontent', 'text', 'newtext'])
const WHOLE_WRITE_TOOL_RE = /^(?:write_to_file|write_file|create_file|save_file|overwrite_file)$/i
const PARTIAL_EDIT_TOOL_RE = /(?:^|_)(?:edit|replace|patch|multi_replace)(?:$|_)/i

export function classifyAcpEditWriteFlags(
  facts: Pick<ToolCallUpdate, 'name' | 'content'>,
  inputs: readonly Fields[]
): { emptiesFile: boolean; wholeFile: boolean } {
  const diffEmpties = (facts.content ?? []).some(
    (entry) =>
      entry.type === 'diff' &&
      entry.newText.trim().length === 0 &&
      (entry.oldText == null || entry.oldText.trim().length > 0)
  )
  let hasPartialKey = false
  let hasWholeKey = false
  let inputEmpties = false
  for (const inp of inputs) {
    const entries = Object.entries(inp)
    const inpPartial = entries.some(([k]) => PARTIAL_EDIT_KEYS.has(keyOf(k)))
    if (inpPartial) {
      hasPartialKey = true
      continue
    }
    for (const [k, v] of entries) {
      if (!WHOLE_CONTENT_KEYS.has(keyOf(k))) {
        continue
      }
      hasWholeKey = true
      if (typeof v === 'string' && v.trim().length === 0) {
        inputEmpties = true
      }
    }
  }
  const toolName = (facts.name ?? '').trim()
  const isWholeTool = WHOLE_WRITE_TOOL_RE.test(toolName)
  const isPartialTool = !isWholeTool && PARTIAL_EDIT_TOOL_RE.test(toolName)
  const diffCreatesWhole = (facts.content ?? []).some(
    (entry) => entry.type === 'diff' && entry.oldText == null && entry.newText.length > 0
  )
  const wholeFile =
    !hasPartialKey && !isPartialTool && (hasWholeKey || isWholeTool || diffCreatesWhole)
  return { emptiesFile: diffEmpties || inputEmpties, wholeFile }
}
