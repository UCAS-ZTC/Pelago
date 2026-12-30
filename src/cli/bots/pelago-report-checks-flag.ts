// Parses `--checks "a; b"` or `--checks-file <path>` for `pelago bot report`.
import { getOptionalStringFlag } from '../arguments/flags'
import { readUtf8FlagFileSync } from '../arguments/read-flag-file'
import { RuntimeClientError } from '../runtime/connection/types'

const MAX_CLI_CHECKS_ITEMS = 50
// Why String.raw: keeps CLI bundle ASCII-safe while supporting Chinese semicolon (\uff1b).
const CHECK_SPLIT_RE = new RegExp(String.raw`[;\uff1b\r\n]+`)
const LIST_PREFIX_RE = new RegExp(String.raw`^(?:[-*\u2022]|\d+[.)\u3001])\s*`)

function parseChecksText(raw: string): string[] {
  const trimmed = raw.replace(/^\uFEFF/, '').trim()
  if (!trimmed) {
    return []
  }
  if (trimmed.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(trimmed)
      if (Array.isArray(parsed) && parsed.every((item) => typeof item === 'string')) {
        return parsed
          .map((item) => item.trim())
          .filter(Boolean)
          .slice(0, MAX_CLI_CHECKS_ITEMS)
      }
    } catch {
      // Fall through to line/semicolon parsing when the text merely starts with `[`.
    }
  }
  return trimmed
    .split(CHECK_SPLIT_RE)
    .map((item) => item.trim().replace(LIST_PREFIX_RE, '').trim())
    .filter(Boolean)
    .slice(0, MAX_CLI_CHECKS_ITEMS)
}

/** Reads optional `--checks` or `--checks-file` into a string array (returns undefined when omitted). */
export function parseReportChecksFlags(
  flags: Map<string, string | boolean>
): string[] | undefined {
  const filePath = getOptionalStringFlag(flags, 'checks-file')
  const inlineRaw = getOptionalStringFlag(flags, 'checks')
  if (filePath !== undefined && (inlineRaw !== undefined || flags.has('checks'))) {
    throw new RuntimeClientError('invalid_argument', 'Pass either --checks or --checks-file, not both.')
  }
  if (filePath !== undefined) {
    const text = readUtf8FlagFileSync(filePath, '--checks-file')
    const items = parseChecksText(text)
    if (items.length === 0) {
      throw new RuntimeClientError('invalid_argument', 'The file given with --checks-file is empty.')
    }
    return items
  }
  if (inlineRaw !== undefined) {
    const items = parseChecksText(inlineRaw)
    if (items.length === 0) {
      throw new RuntimeClientError(
        'invalid_argument',
        '--checks must contain at least one check item.'
      )
    }
    return items
  }
  return undefined
}
