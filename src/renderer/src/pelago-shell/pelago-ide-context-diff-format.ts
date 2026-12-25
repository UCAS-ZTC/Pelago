// Unified diff formatting, truncation, and secret-pattern scrubbing helpers for IDE @-mention context blocks.
import { createTwoFilesPatch } from 'diff'

const CONTEXT_SECRET_PATTERNS: readonly RegExp[] = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
  /\b(sk-[A-Za-z0-9_-]{16,})\b/g,
  /\b(gh[pousr]_[A-Za-z0-9]{20,})\b/g,
  /\b(AKIA[0-9A-Z]{16})\b/g,
  /(Bearer\s+)[A-Za-z0-9._-]{20,}/gi
]

export function scrubContextSnippet(text: string): string {
  let scrubbed = text
  for (const pattern of CONTEXT_SECRET_PATTERNS) {
    scrubbed = scrubbed.replace(pattern, (_match, prefix) =>
      typeof prefix === 'string' && /^Bearer\s+/i.test(prefix)
        ? `${prefix}[REDACTED]`
        : '[REDACTED]'
    )
  }
  return scrubbed
}

export function truncateAtLineBoundary(text: string, maxChars: number): string {
  if (text.length <= maxChars) {
    return text
  }
  const sliced = text.slice(0, Math.max(0, maxChars))
  const lastNewline = sliced.lastIndexOf('\n')
  const head = lastNewline > Math.floor(maxChars * 0.5) ? sliced.slice(0, lastNewline) : sliced
  return `${head}\n... [truncated, ${text.length} chars total]`
}

export function buildUnifiedDiffBlock(
  oldPath: string,
  newPath: string,
  originalContent: string,
  modifiedContent: string,
  maxChars: number
): string {
  const rawPatch = createTwoFilesPatch(
    `a/${oldPath}`,
    `b/${newPath}`,
    originalContent,
    modifiedContent,
    '',
    '',
    { context: 3 }
  )
  const cleaned = rawPatch.replace(/^=+\r?\n/, '').trimEnd()
  const hasHunk = /\n@@\s+-\d+/.test(cleaned)
  if (!hasHunk) {
    return originalContent !== modifiedContent
      ? `--- a/${oldPath}\n+++ b/${newPath}\n[whitespace or line-ending only change]`
      : ''
  }
  return truncateAtLineBoundary(scrubContextSnippet(cleaned), maxChars)
}
