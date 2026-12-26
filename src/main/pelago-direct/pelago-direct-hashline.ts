// Pure-Node zero-dependency Hashline (`LINE#HASH| content`) anchored edit engine (W1-05).
import {
  computeHashlineHash,
  DEFAULT_HASHLINE_REANCHOR_RADIUS,
  formatHashlineLine,
  formatHashlineMismatchMessage,
  formatHashlineTag,
  formatHashlineText,
  HashlineMismatchError,
  MAX_HASHLINE_REANCHOR_RADIUS,
  parseHashlineAnchor,
  type HashlineAnchor,
  type HashlineApplyFailure,
  type HashlineApplyResult,
  type HashlineApplySuccess,
  type HashlineEditInput,
  type HashlineEditOpKind,
  type HashlineMismatch,
  type HashlineReanchorNote
} from './pelago-direct-hashline-format'

export {
  computeHashlineHash,
  DEFAULT_HASHLINE_REANCHOR_RADIUS,
  formatHashlineLine,
  formatHashlineMismatchMessage,
  formatHashlineTag,
  formatHashlineText,
  HashlineMismatchError,
  MAX_HASHLINE_REANCHOR_RADIUS,
  parseHashlineAnchor,
  type HashlineAnchor,
  type HashlineApplyFailure,
  type HashlineApplyResult,
  type HashlineApplySuccess,
  type HashlineEditInput,
  type HashlineEditOpKind,
  type HashlineMismatch,
  type HashlineReanchorNote
}

type ResolvedAnchor =
  | { ok: true; line: number; hash: string; reanchored?: HashlineReanchorNote }
  | { ok: false; mismatch: HashlineMismatch }

type PreparedEdit = {
  idx: number
  op: HashlineEditOpKind
  startLine: number
  endLine: number
  newLines: string[]
}

function resolveAnchorWithNearbyReanchor(
  anchor: HashlineAnchor,
  fileLines: readonly string[],
  radius: number
): ResolvedAnchor {
  const requested = `${anchor.line}#${anchor.hash}`
  const total = fileLines.length
  if (anchor.line >= 1 && anchor.line <= total) {
    const exactHash = computeHashlineHash(fileLines[anchor.line - 1]!)
    if (exactHash === anchor.hash) {
      return { ok: true, line: anchor.line, hash: exactHash }
    }
  }
  if (radius > 0 && total > 0) {
    const lo = Math.max(1, anchor.line - radius)
    const hi = Math.min(total, anchor.line + radius)
    const candidates: number[] = []
    for (let cand = lo; cand <= hi; cand += 1) {
      if (cand !== anchor.line && computeHashlineHash(fileLines[cand - 1]!) === anchor.hash) {
        candidates.push(cand)
      }
    }
    if (candidates.length === 1) {
      const matchedLine = candidates[0]!
      if (fileLines[matchedLine - 1]!.trim().length > 0) {
        return {
          ok: true,
          line: matchedLine,
          hash: anchor.hash,
          reanchored: { from: requested, to: `${matchedLine}#${anchor.hash}` }
        }
      }
    }
    if (candidates.length > 1) {
      return {
        ok: false,
        mismatch: {
          requested,
          line: anchor.line,
          expectedHash: anchor.hash,
          actualHash:
            anchor.line >= 1 && anchor.line <= total
              ? computeHashlineHash(fileLines[anchor.line - 1]!)
              : null,
          reason: 'ambiguous',
          candidateLines: candidates
        }
      }
    }
  }
  if (anchor.line < 1 || anchor.line > total) {
    return {
      ok: false,
      mismatch: { requested, line: anchor.line, expectedHash: anchor.hash, actualHash: null, reason: 'out_of_range' }
    }
  }
  return {
    ok: false,
    mismatch: {
      requested,
      line: anchor.line,
      expectedHash: anchor.hash,
      actualHash: computeHashlineHash(fileLines[anchor.line - 1]!),
      reason: 'stale'
    }
  }
}

function extractEditLines(edit: HashlineEditInput): string[] {
  if (Array.isArray(edit.lines)) {
    return edit.lines.map((l) => String(l).replace(/\r$/, ''))
  }
  if (typeof edit.content === 'string') {
    return edit.content.split(/\r?\n/)
  }
  throw new Error(`Hashline "${edit.op}" edit requires "content" (string) or "lines" (string[]).`)
}

function normalizeRawEditEntry(raw: unknown, index: number): HashlineEditInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`hashline_edits[${index}] must be an object.`)
  }
  const rec = raw as Record<string, unknown>
  const rawOp = typeof rec.op === 'string' ? rec.op.trim().toLowerCase() : ''
  const op: HashlineEditOpKind | null =
    rawOp === 'replace' || rawOp === 'insert_after' || rawOp === 'delete' ? rawOp : null
  if (!op) {
    throw new Error(`hashline_edits[${index}].op must be "replace", "insert_after", or "delete".`)
  }
  const anchorRaw =
    typeof rec.anchor === 'string'
      ? rec.anchor
      : typeof rec.ref === 'string'
        ? rec.ref
        : typeof rec.pos === 'string'
          ? rec.pos
          : ''
  if (!anchorRaw.trim()) {
    throw new Error(`hashline_edits[${index}] requires a non-empty "anchor" (e.g. "42#a7").`)
  }
  const endRaw =
    typeof rec.end_anchor === 'string'
      ? rec.end_anchor
      : typeof rec.end_ref === 'string'
        ? rec.end_ref
        : typeof rec.end === 'string'
          ? rec.end
          : undefined
  const content = typeof rec.content === 'string' ? rec.content : undefined
  const lines = Array.isArray(rec.lines) ? rec.lines.map((v) => String(v)) : undefined
  return {
    op,
    anchor: anchorRaw,
    ...(endRaw?.trim() ? { end_anchor: endRaw } : {}),
    ...(content !== undefined ? { content } : {}),
    ...(lines !== undefined ? { lines } : {})
  }
}

/** Applies anchored hashline edits atomically with stale-hash checks and bounded nearby re-anchoring. */
export function applyHashlineEdits(
  text: string,
  rawEdits: readonly unknown[],
  options: { displayPath?: string; reanchorRadius?: number } = {}
): HashlineApplyResult {
  if (!Array.isArray(rawEdits) || rawEdits.length === 0) {
    return { ok: false, errorText: 'hashline_edits must be a non-empty array of edit operations.', mismatches: [] }
  }
  const rawRadius = options.reanchorRadius ?? DEFAULT_HASHLINE_REANCHOR_RADIUS
  const radius = Math.max(0, Math.min(MAX_HASHLINE_REANCHOR_RADIUS, Math.floor(rawRadius)))
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const fileLines = text.length === 0 ? [] : text.split(/\r?\n/)
  const mismatches: HashlineMismatch[] = []
  const reanchored: HashlineReanchorNote[] = []
  const prepared: PreparedEdit[] = []

  try {
    for (let i = 0; i < rawEdits.length; i += 1) {
      const edit = normalizeRawEditEntry(rawEdits[i], i)
      const startRes = resolveAnchorWithNearbyReanchor(parseHashlineAnchor(edit.anchor), fileLines, radius)
      if (!startRes.ok) {
        mismatches.push(startRes.mismatch)
        continue
      }
      if (startRes.reanchored) {
        reanchored.push(startRes.reanchored)
      }
      let endLine = startRes.line
      if (edit.end_anchor) {
        if (edit.op === 'insert_after') {
          return { ok: false, errorText: `hashline_edits[${i}]: "insert_after" does not support "end_anchor".`, mismatches: [] }
        }
        const endRes = resolveAnchorWithNearbyReanchor(parseHashlineAnchor(edit.end_anchor), fileLines, radius)
        if (!endRes.ok) {
          mismatches.push(endRes.mismatch)
          continue
        }
        if (endRes.reanchored) {
          reanchored.push(endRes.reanchored)
        }
        if (startRes.line > endRes.line) {
          return {
            ok: false,
            errorText: `hashline_edits[${i}]: start line ${startRes.line} must be <= end line ${endRes.line}.`,
            mismatches: []
          }
        }
        endLine = endRes.line
      }
      const newLines = edit.op === 'delete' ? [] : extractEditLines(edit)
      prepared.push({ idx: i, op: edit.op, startLine: startRes.line, endLine, newLines })
    }
  } catch (err) {
    return { ok: false, errorText: err instanceof Error ? err.message : String(err), mismatches: [] }
  }

  if (mismatches.length > 0) {
    return { ok: false, errorText: formatHashlineMismatchMessage(mismatches, fileLines, options.displayPath), mismatches }
  }

  const mutating = prepared
    .filter((e) => e.op !== 'insert_after')
    .toSorted((a, b) => a.startLine - b.startLine || a.endLine - b.endLine)
  for (let i = 1; i < mutating.length; i += 1) {
    const prev = mutating[i - 1]!
    const cur = mutating[i]!
    if (cur.startLine <= prev.endLine) {
      return {
        ok: false,
        errorText: `Overlapping hashline edit ranges at lines ${prev.startLine}-${prev.endLine} and ${cur.startLine}-${cur.endLine}.`,
        mismatches: []
      }
    }
  }

  const ordered = prepared.toSorted((a, b) => {
    const aLine = a.op === 'insert_after' ? a.startLine : a.endLine
    const bLine = b.op === 'insert_after' ? b.startLine : b.endLine
    if (bLine !== aLine) {
      return bLine - aLine
    }
    return (a.op === 'insert_after' ? 0 : 1) - (b.op === 'insert_after' ? 0 : 1) || a.idx - b.idx
  })

  const outLines = [...fileLines]
  let firstChangedLine: number | undefined
  const track = (line: number): void => {
    firstChangedLine = firstChangedLine === undefined ? line : Math.min(firstChangedLine, line)
  }
  for (const edit of ordered) {
    if (edit.op === 'insert_after') {
      outLines.splice(edit.startLine, 0, ...edit.newLines)
      track(edit.startLine + 1)
    } else if (edit.op === 'delete') {
      outLines.splice(edit.startLine - 1, edit.endLine - edit.startLine + 1)
      track(edit.startLine)
    } else {
      outLines.splice(edit.startLine - 1, edit.endLine - edit.startLine + 1, ...edit.newLines)
      track(edit.startLine)
    }
  }
  return {
    ok: true,
    content: outLines.join(eol),
    appliedCount: ordered.length,
    ...(firstChangedLine !== undefined ? { firstChangedLine } : {}),
    reanchored
  }
}
