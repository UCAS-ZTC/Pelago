// Pure UTF-8 text validation and strict unified-diff reversal with forward round-trip verification.
import type { RecoveredPreFileState } from '../bots/pelago-org/pelago-exec-snapshot-blobs'

export type LiveFileSample =
  | { kind: 'missing' }
  | { kind: 'oversized'; byteLength: number }
  | { kind: 'non_regular' }
  | { kind: 'ok'; bytes: Buffer }

export type DecodedText = {
  text: string
  hasBom: boolean
  eol: 'lf' | 'crlf' | 'mixed'
}

export type TextStyle = { hasBom: boolean; normalizeCrlf: boolean }

type SplitLines = { lines: string[]; hasTrailingNewline: boolean }
type HunkOp = { kind: ' ' | '-' | '+'; text: string }
type UnifiedHunk = {
  oldStart: number
  oldCount: number
  newStart: number
  newCount: number
  ops: HunkOp[]
  oldNoNewline: boolean
  newNoNewline: boolean
}

const HUNK_HEADER_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/
const PATCH_HEADER_RE =
  /^(?:diff --git |index |--- |\+\+\+ |old mode |new mode |new file mode |deleted file mode |rename from |rename to |similarity index |copy from |copy to )/
const BINARY_MARKER_RE = /^(?:GIT binary patch|Binary files .+ differ)$/m
const UTF8_DECODER = new TextDecoder('utf-8', { fatal: true })

export const irreversibleBefore = (
  existed: boolean,
  byteLength: number,
  reason: string
): RecoveredPreFileState => ({ kind: 'irreversible', existed, byteLength, reason })

export function decodeStrictUtf8(bytes: Buffer): DecodedText | null {
  if (bytes.includes(0)) {
    return null
  }
  const hasBom = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
  let text: string
  try {
    text = UTF8_DECODER.decode(hasBom ? bytes.subarray(3) : bytes)
  } catch {
    return null
  }
  const hasCrlf = text.includes('\r\n')
  const stripped = hasCrlf ? text.replaceAll('\r\n', '') : text
  const eol: DecodedText['eol'] =
    hasCrlf && !stripped.includes('\n') && !stripped.includes('\r')
      ? 'crlf'
      : !hasCrlf && !stripped.includes('\r')
        ? 'lf'
        : 'mixed'
  return { text, hasBom, eol }
}

export function matchExpectedText(live: DecodedText, expected: string): TextStyle | null {
  const expectedBody = live.hasBom && expected.startsWith('\uFEFF') ? expected.slice(1) : expected
  if (expectedBody === live.text) {
    return { hasBom: live.hasBom, normalizeCrlf: false }
  }
  if (
    live.eol === 'crlf' &&
    !expectedBody.includes('\r') &&
    live.text.replaceAll('\r\n', '\n') === expectedBody
  ) {
    return { hasBom: live.hasBom, normalizeCrlf: true }
  }
  return null
}

export function encodeRecoveredText(text: string, style: TextStyle): Buffer {
  let body = style.hasBom && text.startsWith('\uFEFF') ? text.slice(1) : text
  if (style.normalizeCrlf) {
    body = body.replaceAll('\r\n', '\n').replaceAll('\n', '\r\n')
  }
  const payload = Buffer.from(body, 'utf8')
  return style.hasBom ? Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), payload]) : payload
}

function splitLines(text: string): SplitLines {
  if (text === '') {
    return { lines: [], hasTrailingNewline: false }
  }
  return text.endsWith('\n')
    ? { lines: text.slice(0, -1).split('\n'), hasTrailingNewline: true }
    : { lines: text.split('\n'), hasTrailingNewline: false }
}

const serializeLines = (parsed: SplitLines): string =>
  parsed.lines.length === 0
    ? ''
    : `${parsed.lines.join('\n')}${parsed.hasTrailingNewline ? '\n' : ''}`

function parseUnifiedPatch(
  patchText: string
): { kind: 'ok'; hunks: UnifiedHunk[] } | { kind: 'binary' } | { kind: 'invalid' } {
  if (patchText.includes('\0') || BINARY_MARKER_RE.test(patchText)) {
    return { kind: 'binary' }
  }
  const normalized =
    patchText.includes('\r\n') && !patchText.replaceAll('\r\n', '').includes('\n')
      ? patchText.replaceAll('\r\n', '\n')
      : patchText
  const rawLines = (normalized.endsWith('\n') ? normalized.slice(0, -1) : normalized).split('\n')
  const hunks: UnifiedHunk[] = []
  let i = 0
  while (i < rawLines.length) {
    const line = rawLines[i]!
    if (line === '' || (hunks.length === 0 && PATCH_HEADER_RE.test(line))) {
      i += 1
      continue
    }
    const match = HUNK_HEADER_RE.exec(line)
    if (!match) {
      return { kind: 'invalid' }
    }
    const [oldStart, oldCount, newStart, newCount] = [
      Number(match[1]),
      match[2] === undefined ? 1 : Number(match[2]),
      Number(match[3]),
      match[4] === undefined ? 1 : Number(match[4])
    ]
    i += 1
    const ops: HunkOp[] = []
    let [oldSeen, newSeen, oldNoNewline, newNoNewline] = [0, 0, false, false]
    let lastOp: HunkOp['kind'] | null = null
    while (i < rawLines.length) {
      const bodyLine = rawLines[i]!
      if (bodyLine.startsWith('\\')) {
        if (!lastOp) {
          return { kind: 'invalid' }
        }
        if (lastOp === '-' || lastOp === ' ') {
          oldNoNewline = true
        }
        if (lastOp === '+' || lastOp === ' ') {
          newNoNewline = true
        }
        i += 1
        continue
      }
      if (oldSeen === oldCount && newSeen === newCount) {
        break
      }
      const prefix = bodyLine[0]
      if (prefix !== ' ' && prefix !== '-' && prefix !== '+') {
        return { kind: 'invalid' }
      }
      ops.push({ kind: prefix, text: bodyLine.slice(1) })
      lastOp = prefix
      if (prefix !== '+') {
        oldSeen += 1
      }
      if (prefix !== '-') {
        newSeen += 1
      }
      i += 1
    }
    if (oldSeen !== oldCount || newSeen !== newCount) {
      return { kind: 'invalid' }
    }
    hunks.push({ oldStart, oldCount, newStart, newCount, ops, oldNoNewline, newNoNewline })
  }
  return hunks.length > 0 ? { kind: 'ok', hunks } : { kind: 'invalid' }
}

export function isAddOnlyUnifiedPatch(patchText: string): boolean {
  const parsed = parseUnifiedPatch(patchText)
  return parsed.kind === 'ok' && parsed.hunks.every((hunk) => hunk.oldCount === 0)
}

function applyUnifiedPatchForward(before: SplitLines, hunks: readonly UnifiedHunk[]): SplitLines | null {
  const newLines: string[] = []
  let oldCursor = 0
  for (const hunk of hunks) {
    const targetOldIdx = hunk.oldCount === 0 ? hunk.oldStart : hunk.oldStart - 1
    if (targetOldIdx < oldCursor || targetOldIdx > before.lines.length) {
      return null
    }
    newLines.push(...before.lines.slice(oldCursor, targetOldIdx))
    oldCursor = targetOldIdx
    if (newLines.length !== (hunk.newCount === 0 ? hunk.newStart : hunk.newStart - 1)) {
      return null
    }
    for (const op of hunk.ops) {
      if (op.kind === '+') {
        newLines.push(op.text)
        continue
      }
      if (oldCursor >= before.lines.length || before.lines[oldCursor] !== op.text) {
        return null
      }
      if (op.kind === ' ') {
        newLines.push(op.text)
      }
      oldCursor += 1
    }
    if (hunk.oldNoNewline && (oldCursor !== before.lines.length || before.hasTrailingNewline)) {
      return null
    }
  }
  const reachedEnd = oldCursor === before.lines.length
  newLines.push(...before.lines.slice(oldCursor))
  const last = hunks.at(-1)!
  const hasTrailingNewline =
    newLines.length === 0
      ? false
      : !reachedEnd
        ? before.hasTrailingNewline
        : last.newNoNewline
          ? false
          : last.oldNoNewline || before.lines.length === 0
            ? true
            : before.hasTrailingNewline
  return { lines: newLines, hasTrailingNewline }
}

/** Reconstructs pre-patch file bytes from the live file and unified diff, failing closed on any mismatch. */
export function reverseUnifiedPatch(
  liveBytes: Buffer,
  patchText: string,
  maxBytes: number
): RecoveredPreFileState {
  if (liveBytes.byteLength > maxBytes) {
    return irreversibleBefore(true, liveBytes.byteLength, 'exceeds_max_bytes')
  }
  const live = decodeStrictUtf8(liveBytes)
  if (!live) {
    return irreversibleBefore(true, liveBytes.byteLength, 'not_text')
  }
  const parsedPatch = parseUnifiedPatch(patchText)
  if (parsedPatch.kind !== 'ok') {
    return irreversibleBefore(
      true,
      liveBytes.byteLength,
      parsedPatch.kind === 'binary' ? 'not_text' : 'diff_mismatch'
    )
  }
  const normalizeCrlf = live.eol === 'crlf' && !patchText.includes('\r')
  const liveParsed = splitLines(normalizeCrlf ? live.text.replaceAll('\r\n', '\n') : live.text)
  const beforeLines: string[] = []
  let newCursor = 0
  for (const hunk of parsedPatch.hunks) {
    const targetNewIdx = hunk.newCount === 0 ? hunk.newStart : hunk.newStart - 1
    if (targetNewIdx < newCursor || targetNewIdx > liveParsed.lines.length) {
      return irreversibleBefore(true, liveBytes.byteLength, 'diff_mismatch')
    }
    beforeLines.push(...liveParsed.lines.slice(newCursor, targetNewIdx))
    newCursor = targetNewIdx
    if (beforeLines.length !== (hunk.oldCount === 0 ? hunk.oldStart : hunk.oldStart - 1)) {
      return irreversibleBefore(true, liveBytes.byteLength, 'diff_mismatch')
    }
    for (const op of hunk.ops) {
      if (op.kind === '-') {
        beforeLines.push(op.text)
        continue
      }
      if (newCursor >= liveParsed.lines.length || liveParsed.lines[newCursor] !== op.text) {
        return irreversibleBefore(true, liveBytes.byteLength, 'diff_mismatch')
      }
      if (op.kind === ' ') {
        beforeLines.push(op.text)
      }
      newCursor += 1
    }
    if (
      hunk.newNoNewline &&
      (newCursor !== liveParsed.lines.length || liveParsed.hasTrailingNewline)
    ) {
      return irreversibleBefore(true, liveBytes.byteLength, 'diff_mismatch')
    }
  }
  const reachedEnd = newCursor === liveParsed.lines.length
  beforeLines.push(...liveParsed.lines.slice(newCursor))
  const last = parsedPatch.hunks.at(-1)!
  const beforeHasTrailingNewline =
    beforeLines.length === 0
      ? false
      : !reachedEnd
        ? liveParsed.hasTrailingNewline
        : last.oldNoNewline
          ? false
          : last.newNoNewline || liveParsed.lines.length === 0
            ? true
            : liveParsed.hasTrailingNewline
  const beforeParsed: SplitLines = { lines: beforeLines, hasTrailingNewline: beforeHasTrailingNewline }
  const roundTrip = applyUnifiedPatchForward(beforeParsed, parsedPatch.hunks)
  if (!roundTrip || serializeLines(roundTrip) !== serializeLines(liveParsed)) {
    return irreversibleBefore(true, liveBytes.byteLength, 'diff_mismatch')
  }
  const beforeBytes = encodeRecoveredText(serializeLines(beforeParsed), {
    hasBom: live.hasBom,
    normalizeCrlf
  })
  return beforeBytes.byteLength > maxBytes
    ? irreversibleBefore(true, beforeBytes.byteLength, 'exceeds_max_bytes')
    : { kind: 'bytes', bytes: beforeBytes }
}
