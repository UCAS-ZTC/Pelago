// Bounded line formatting helper for Pelago Direct `read_file` output with Document Maps.
import { clampUtf8TextPrefix } from '../../shared/text/utf8-byte-limits'
import { formatDirectReadLine } from './pelago-direct-file-io'
import { DIRECT_LLM_RESULT_BYTES } from './pelago-direct-output-sanitizer'

export const SAFE_READ_OUTPUT_BUDGET_BYTES = DIRECT_LLM_RESULT_BYTES - 1_024

export function formatBoundedLinesWithMap(args: {
  displayPath: string
  lines: readonly string[]
  start: number
  end: number
  hashline: boolean
  documentMap?: string
  ocrNotice?: string
}): string {
  const { displayPath, lines, start, end, hashline, documentMap, ocrNotice } = args
  const total = lines.length
  const prefixParts = [documentMap, ocrNotice].filter((p): p is string => Boolean(p))
  const header = `File: ${displayPath} (lines ${start}-${end} of ${total})`
  const prefix = prefixParts.length > 0 ? `${prefixParts.join('\n')}\n\n${header}\n` : `${header}\n`
  const bodyBudget = Math.max(1_024, SAFE_READ_OUTPUT_BUDGET_BYTES - Buffer.byteLength(prefix, 'utf8') - 280)
  const numbered: string[] = []
  let usedBytes = 0
  let lastIncluded = start - 1
  let clipped = false

  for (let i = start; i <= end; i += 1) {
    const entry = formatDirectReadLine(i, lines[i - 1] ?? '', hashline)
    const cost = Buffer.byteLength(entry, 'utf8') + 1
    if (usedBytes + cost > bodyBudget) {
      if (numbered.length === 0) {
        numbered.push(clampUtf8TextPrefix(entry, bodyBudget))
        lastIncluded = i
      }
      clipped = true
      break
    }
    numbered.push(entry)
    usedBytes += cost
    lastIncluded = i
  }

  if (!clipped) {
    return `${prefix}${numbered.join('\n')}`
  }
  const omittedLines = Math.max(0, end - lastIncluded)
  const nextStart = Math.min(total, lastIncluded + 1)
  return `${prefix}${numbered.join('\n')}\n\n[Showing lines ${start}-${lastIncluded} of ${total} (${omittedLines} more line(s) omitted to stay within display budget; use read_file with start_line: ${nextStart} or start_page/end_page/sheet_name to inspect remaining sections cleanly)]`
}
