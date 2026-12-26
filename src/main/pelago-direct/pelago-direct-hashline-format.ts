// Hashline (`LINE#HASH| content`) types, content hashing, anchor parsing & mismatch formatting (W1-05).
import { createHash } from 'node:crypto'

export const DEFAULT_HASHLINE_REANCHOR_RADIUS = 5
export const MAX_HASHLINE_REANCHOR_RADIUS = 8
const MISMATCH_CONTEXT_LINES = 2
const HASHLINE_REF_RE = /^\s*(?:>{1,3}|[+-])?\s*(\d+)\s*#\s*([0-9a-fA-F]{2})(?:\s*\|.*)?$/

export type HashlineAnchor = { line: number; hash: string }
export type HashlineEditOpKind = 'replace' | 'insert_after' | 'delete'

export type HashlineEditInput = {
  op: HashlineEditOpKind
  anchor: string
  end_anchor?: string
  content?: string
  lines?: readonly string[]
}

export type HashlineMismatch = {
  requested: string
  line: number
  expectedHash: string
  actualHash: string | null
  reason: 'stale' | 'ambiguous' | 'out_of_range'
  candidateLines?: number[]
}

export type HashlineReanchorNote = { from: string; to: string }

export type HashlineApplySuccess = {
  ok: true
  content: string
  appliedCount: number
  firstChangedLine?: number
  reanchored: HashlineReanchorNote[]
}

export type HashlineApplyFailure = {
  ok: false
  errorText: string
  mismatches: HashlineMismatch[]
}

export type HashlineApplyResult = HashlineApplySuccess | HashlineApplyFailure

/** Computes a compact 2-char lowercase hex fingerprint for a line's normalized content. */
export function computeHashlineHash(line: string): string {
  const normalized = line.replace(/\r$/, '').replace(/\s+/g, '')
  const digest = createHash('sha256').update(normalized, 'utf8').digest()
  return digest[0]!.toString(16).padStart(2, '0')
}

/** Formats a 1-based line tag as `LINE#HASH` (e.g. `42#a7`). */
export function formatHashlineTag(lineNumber: number, lineText: string): string {
  return `${lineNumber}#${computeHashlineHash(lineText)}`
}

/** Formats a single line with its hashline prefix: `LINE#HASH| content`. */
export function formatHashlineLine(lineNumber: number, lineText: string): string {
  return `${formatHashlineTag(lineNumber, lineText)}| ${lineText}`
}

/** Formats multi-line text with `LINE#HASH| content` prefixes starting at `startLine` (1-based). */
export function formatHashlineText(text: string, startLine = 1): string {
  return text
    .split(/\r?\n/)
    .map((line, idx) => formatHashlineLine(startLine + idx, line))
    .join('\n')
}

/** Parses a `LINE#HASH` (or `LINE#HASH| ...`) anchor reference. */
export function parseHashlineAnchor(raw: string): HashlineAnchor {
  const match = HASHLINE_REF_RE.exec(raw)
  if (!match) {
    throw new Error(`Invalid hashline anchor "${raw}". Expected "LINE#HASH" (e.g. "42#a7").`)
  }
  const line = Number.parseInt(match[1]!, 10)
  if (!Number.isInteger(line) || line < 1) {
    throw new Error(`Hashline line number must be >= 1, got "${raw}".`)
  }
  return { line, hash: match[2]!.toLowerCase() }
}

/** Formats a fresh `LINE#HASH| content` snippet around mismatched lines so the caller can retry cleanly. */
export function formatHashlineMismatchMessage(
  mismatches: readonly HashlineMismatch[],
  fileLines: readonly string[],
  displayPath?: string
): string {
  const byLine = new Map<number, HashlineMismatch>()
  const shown = new Set<number>()
  for (const m of mismatches) {
    const clamped = Math.max(1, Math.min(fileLines.length || 1, m.line))
    byLine.set(clamped, m)
    const lo = Math.max(1, clamped - MISMATCH_CONTEXT_LINES)
    const hi = Math.min(fileLines.length, clamped + MISMATCH_CONTEXT_LINES)
    for (let i = lo; i <= hi; i += 1) {
      shown.add(i)
    }
    for (const cand of m.candidateLines ?? []) {
      if (cand >= 1 && cand <= fileLines.length) {
        shown.add(cand)
      }
    }
  }
  const details = mismatches.map((m) => {
    if (m.reason === 'ambiguous') {
      const cands = (m.candidateLines ?? []).map((c) => `${c}#${m.expectedHash}`).join(', ')
      return `${m.requested} is ambiguous across nearby lines (${cands})`
    }
    if (m.reason === 'out_of_range') {
      return `${m.requested} is out of range (file has ${fileLines.length} line(s))`
    }
    return `${m.requested} is stale (current hash at line ${m.line} is ${m.actualHash ?? 'EOF'})`
  })
  const header =
    `Hashline edit rejected${displayPath ? ` for ${displayPath}` : ''}: ${details.join('; ')}. ` +
    'Re-read or use the updated LINE#HASH anchors below (>>> marks mismatched lines):'
  const out: string[] = [header, '']
  const sorted = [...shown].toSorted((a, b) => a - b)
  let prev = -1
  for (const lineNum of sorted) {
    if (prev !== -1 && lineNum > prev + 1) {
      out.push('    ...')
    }
    prev = lineNum
    const text = fileLines[lineNum - 1] ?? ''
    const marker = byLine.has(lineNum) ? '>>> ' : '    '
    out.push(`${marker}${formatHashlineLine(lineNum, text)}`)
  }
  return out.join('\n')
}

export class HashlineMismatchError extends Error {
  constructor(
    readonly mismatches: readonly HashlineMismatch[],
    readonly fileLines: readonly string[],
    displayPath?: string
  ) {
    super(formatHashlineMismatchMessage(mismatches, fileLines, displayPath))
    this.name = 'HashlineMismatchError'
  }
}
