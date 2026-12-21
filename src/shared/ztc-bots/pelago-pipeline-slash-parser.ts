// Canonical linear-time, prototype-safe `/pipeline` slash command parser shared by IM Bridge, Pelago Direct & Desktop Composer.
import { sliceAtCodeUnitLimit } from '../text/surrogate-safe-text-slice'

export const MAX_PIPELINE_SLASH_RAW_LEN = 16_384
export const MAX_PIPELINE_SLASH_ID_LEN = 128
export const MAX_PIPELINE_SLASH_ARGS = 20
export const MAX_PIPELINE_SLASH_ARG_VALUE_LEN = 2_000
export const MAX_PIPELINE_SLASH_NOTE_LEN = 2_000

const PIPELINE_ARG_KEY_RE = /^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/
const FORBIDDEN_ARG_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
// Reject all C0/C1 Unicode control characters except `\t` and `\n`.
const UNSAFE_ARG_CTRL_RE = /(?!\n|\t)\p{Cc}/u
const CONTROL_CHARS_GLOBAL_RE = /\p{Cc}+/gu
const INVISIBLE_BIDI_RE = /[\u200b-\u200f\u2028\u2029\u202a-\u202e\u2060-\u206f\ufeff]/gu

export const PIPELINE_SLASH_USAGE_TEXT =
  'Usage: `/pipeline list | run <pipeline-id-or-name> [key=value ...] | status [run-id] | pause <run-id> | resume <run-id> [note] | approve <run-id> [note] | reject <run-id> [note] | cancel <run-id>`'

export type ParsedPipelineRunArgs =
  | { ok: true; pipelineId: string; input: Record<string, string> }
  | { ok: false; error: string }

export type ParsedPipelineSlashCommand =
  | { action: 'list' }
  | { action: 'run'; rawArgs: string; parsed: ParsedPipelineRunArgs }
  | { action: 'status'; runId?: string }
  | { action: 'pause'; runId: string }
  | { action: 'resume'; runId: string; note?: string }
  | { action: 'approve'; runId: string; note?: string }
  | { action: 'reject'; runId: string; note?: string }
  | { action: 'cancel'; runId: string }
  | { action: 'usage' }

/** Collapses control/bidi characters and neutralizes inline Markdown delimiters. */
export function sanitizePipelineInlineText(raw: string, maxChars = 160): string {
  const collapsed = raw
    .replace(INVISIBLE_BIDI_RE, '')
    .replace(CONTROL_CHARS_GLOBAL_RE, ' ')
    .replace(/\s+/g, ' ')
    .replaceAll('`', "'")
    .replaceAll('*', '')
    .trim()
  return sliceAtCodeUnitLimit(collapsed, maxChars)
}

function sanitizePipelineNote(raw: string): string | undefined {
  const cleaned = raw
    .replace(INVISIBLE_BIDI_RE, '')
    .replace(CONTROL_CHARS_GLOBAL_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return cleaned ? sliceAtCodeUnitLimit(cleaned, MAX_PIPELINE_SLASH_NOTE_LEN) : undefined
}

function scanQuotedValue(
  raw: string,
  start: number,
  quote: '"' | "'"
): { value: string; next: number } | null {
  let out = ''
  let i = start + 1
  while (i < raw.length) {
    const ch = raw[i]!
    // Expand `\"`, `\\`, and (outside Windows drive paths like `"C:\Users\alice\notes\test.pdf"`) `\n`/`\t`; preserve all other `\x` verbatim.
    if (quote === '"' && ch === '\\' && i + 1 < raw.length) {
      const esc = raw[i + 1]!
      const looksLikeWinPath = /^[A-Za-z]:\\/.test(out) || out.startsWith('\\\\')
      if (esc === '"' || esc === '\\') {
        out += esc
        i += 2
        continue
      }
      if (!looksLikeWinPath && (esc === 'n' || esc === 't')) {
        out += esc === 'n' ? '\n' : '\t'
        i += 2
        continue
      }
    }
    if (ch === quote) {
      return { value: out, next: i + 1 }
    }
    out += ch
    i += 1
  }
  return null
}

/** Parses `run <pipeline-id-or-quoted-name> [key=value ...]` without regex backtracking. */
export function parsePipelineRunArgs(rawArgs: string): ParsedPipelineRunArgs {
  if (rawArgs.length > MAX_PIPELINE_SLASH_RAW_LEN) {
    return { ok: false, error: `Pipeline command exceeds ${MAX_PIPELINE_SLASH_RAW_LEN} characters.` }
  }
  const trimmed = rawArgs.trim()
  const afterRun = trimmed.replace(/^run\b/i, '').trim()
  if (!afterRun) {
    return { ok: false, error: 'Missing pipeline ID.' }
  }
  let idx = 0
  let pipelineId = ''
  if (afterRun[0] === '"' || afterRun[0] === "'") {
    const scannedId = scanQuotedValue(afterRun, 0, afterRun[0])
    if (!scannedId) {
      return { ok: false, error: 'Unterminated quote in pipeline identifier.' }
    }
    pipelineId = scannedId.value.trim()
    idx = scannedId.next
    if (idx < afterRun.length && !/\s/.test(afterRun[idx]!)) {
      return { ok: false, error: 'Unexpected characters after closing quote for pipeline ID.' }
    }
  } else {
    while (idx < afterRun.length && !/\s/.test(afterRun[idx]!)) {
      idx += 1
    }
    pipelineId = afterRun.slice(0, idx).trim()
  }
  if (!pipelineId) {
    return { ok: false, error: 'Missing pipeline ID.' }
  }
  if (pipelineId.length > MAX_PIPELINE_SLASH_ID_LEN) {
    return { ok: false, error: `Pipeline ID exceeds ${MAX_PIPELINE_SLASH_ID_LEN} characters.` }
  }
  if (UNSAFE_ARG_CTRL_RE.test(pipelineId) || INVISIBLE_BIDI_RE.test(pipelineId)) {
    return { ok: false, error: 'Pipeline ID contains unsupported control characters.' }
  }
  const input: Record<string, string> = {}
  let pairCount = 0
  while (idx < afterRun.length) {
    while (idx < afterRun.length && /\s/.test(afterRun[idx]!)) {
      idx += 1
    }
    if (idx >= afterRun.length) {
      break
    }
    const eqIdx = afterRun.indexOf('=', idx)
    if (eqIdx <= idx) {
      return {
        ok: false,
        error: 'Invalid argument syntax. Use `key=value` or `key="quoted value"`.'
      }
    }
    const key = afterRun.slice(idx, eqIdx)
    if (!PIPELINE_ARG_KEY_RE.test(key) || FORBIDDEN_ARG_KEYS.has(key)) {
      return {
        ok: false,
        error: `Invalid input key "${sanitizePipelineInlineText(key, 32)}".`
      }
    }
    pairCount += 1
    if (pairCount > MAX_PIPELINE_SLASH_ARGS) {
      return { ok: false, error: `Too many input arguments (max ${MAX_PIPELINE_SLASH_ARGS}).` }
    }
    idx = eqIdx + 1
    let value = ''
    if (idx < afterRun.length && (afterRun[idx] === '"' || afterRun[idx] === "'")) {
      const scanned = scanQuotedValue(afterRun, idx, afterRun[idx] as '"' | "'")
      if (!scanned) {
        return { ok: false, error: `Unterminated quote in value for "${key}".` }
      }
      value = scanned.value
      idx = scanned.next
      if (idx < afterRun.length && !/\s/.test(afterRun[idx]!)) {
        return { ok: false, error: `Unexpected characters after closing quote for "${key}".` }
      }
    } else {
      const valStart = idx
      while (idx < afterRun.length && !/\s/.test(afterRun[idx]!)) {
        idx += 1
      }
      value = afterRun.slice(valStart, idx)
    }
    if (value.length > MAX_PIPELINE_SLASH_ARG_VALUE_LEN) {
      return {
        ok: false,
        error: `Value for "${key}" exceeds ${MAX_PIPELINE_SLASH_ARG_VALUE_LEN} characters.`
      }
    }
    if (UNSAFE_ARG_CTRL_RE.test(value)) {
      return { ok: false, error: `Value for "${key}" contains unsupported control characters.` }
    }
    Object.defineProperty(input, key, {
      value,
      enumerable: true,
      writable: true,
      configurable: true
    })
  }
  return { ok: true, pipelineId, input }
}

/** Parses a desktop/chat `/pipeline ...` draft; returns `null` when the text is not a `/pipeline` command. */
export function parsePipelineSlashCommand(rawText: string): ParsedPipelineSlashCommand | null {
  if (rawText.length > MAX_PIPELINE_SLASH_RAW_LEN) {
    return /^\/pipeline(?:\s|$)/i.test(rawText.slice(0, 32).trimStart())
      ? {
          action: 'run',
          rawArgs: '',
          parsed: {
            ok: false,
            error: `Pipeline command exceeds ${MAX_PIPELINE_SLASH_RAW_LEN} characters.`
          }
        }
      : null
  }
  const trimmed = rawText.trim()
  if (!/^\/pipeline(?:\s|$)/i.test(trimmed)) {
    return null
  }
  const rest = trimmed.slice('/pipeline'.length).trim()
  if (!rest) {
    return { action: 'list' }
  }
  const firstSpace = rest.search(/\s/)
  const sub = (firstSpace === -1 ? rest : rest.slice(0, firstSpace)).toLowerCase()
  const afterSub = firstSpace === -1 ? '' : rest.slice(firstSpace).trim()

  if (sub === 'list' || sub === 'ls') {
    return { action: 'list' }
  }
  if (sub === 'run') {
    return { action: 'run', rawArgs: rest, parsed: parsePipelineRunArgs(rest) }
  }
  if (sub === 'status') {
    const rawId = afterSub.split(/\s+/, 1)[0]?.trim() || ''
    const runId = rawId
      ? sanitizePipelineInlineText(rawId, MAX_PIPELINE_SLASH_ID_LEN) || undefined
      : undefined
    return { action: 'status', ...(runId ? { runId } : {}) }
  }
  if (sub === 'pause' || sub === 'cancel') {
    const rawId = afterSub.split(/\s+/, 1)[0]?.trim() ?? ''
    const runId = sanitizePipelineInlineText(rawId, MAX_PIPELINE_SLASH_ID_LEN)
    return runId ? { action: sub, runId } : { action: 'usage' }
  }
  if (sub === 'resume' || sub === 'approve' || sub === 'reject') {
    const splitAt = afterSub.search(/\s/)
    const rawId = (splitAt === -1 ? afterSub : afterSub.slice(0, splitAt)).trim()
    const runId = sanitizePipelineInlineText(rawId, MAX_PIPELINE_SLASH_ID_LEN)
    if (!runId) {
      return { action: 'usage' }
    }
    const rawNote = splitAt === -1 ? '' : afterSub.slice(splitAt).trim()
    const note = sanitizePipelineNote(rawNote)
    return { action: sub, runId, ...(note ? { note } : {}) }
  }
  return { action: 'usage' }
}
