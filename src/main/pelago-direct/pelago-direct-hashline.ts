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
  normalizeRawHashlineEditEntry,
  parseHashlineAnchor,
  splitHashlineLinesWithEol,
  type HashlineAnchor,
  type HashlineApplyFailure,
  type HashlineApplyResult,
  type HashlineApplySuccess,
  type HashlineEditInput,
  type HashlineEditOpKind,
  type HashlineLineEntry,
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
  const hasBom = text.startsWith('\uFEFF')
  const body = hasBom ? text.slice(1) : text
  const { entries: origEntries, dominantEol } = splitHashlineLinesWithEol(body)
  const fileLines = origEntries.map((entry) => entry.text)
  const mismatches: HashlineMismatch[] = []
  const reanchored: HashlineReanchorNote[] = []
  const prepared: PreparedEdit[] = []

  try {
    for (let i = 0; i < rawEdits.length; i += 1) {
      const edit = normalizeRawHashlineEditEntry(rawEdits[i], i)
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
  for (const ins of prepared) {
    if (ins.op !== 'insert_after') {
      continue
    }
    const overlap = mutating.find((m) => m.startLine <= ins.startLine && ins.startLine <= m.endLine)
    if (overlap) {
      return {
        ok: false,
        errorText: `Overlapping hashline edit ranges: insert_after line ${ins.startLine} overlaps ${overlap.op} lines ${overlap.startLine}-${overlap.endLine}.`,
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
    const opOrder = (a.op === 'insert_after' ? 0 : 1) - (b.op === 'insert_after' ? 0 : 1)
    if (opOrder !== 0) {
      return opOrder
    }
    // Same-anchor insert_after splices at the same index: apply descending idx to preserve input order.
    return b.idx - a.idx
  })

  const outEntries: HashlineLineEntry[] = origEntries.map((entry) => ({ ...entry }))
  let firstChangedLine: number | undefined
  const track = (line: number): void => {
    firstChangedLine = firstChangedLine === undefined ? line : Math.min(firstChangedLine, line)
  }
  for (const edit of ordered) {
    if (edit.op === 'insert_after') {
      const anchorEntry = outEntries[edit.startLine - 1]!
      const insertEol: '\r\n' | '\n' = anchorEntry.eol || dominantEol
      if (anchorEntry.eol === '') {
        anchorEntry.eol = insertEol
        const inserted: HashlineLineEntry[] = edit.newLines.map((line, i) => ({
          text: line,
          eol: i < edit.newLines.length - 1 ? insertEol : ''
        }))
        outEntries.splice(edit.startLine, 0, ...inserted)
      } else {
        const inserted: HashlineLineEntry[] = edit.newLines.map((line) => ({ text: line, eol: insertEol }))
        outEntries.splice(edit.startLine, 0, ...inserted)
      }
      track(edit.startLine + 1)
    } else if (edit.op === 'delete') {
      const count = edit.endLine - edit.startLine + 1
      const deletedTailEol = outEntries[edit.endLine - 1]?.eol ?? ''
      outEntries.splice(edit.startLine - 1, count)
      if (deletedTailEol === '' && edit.startLine > 1 && edit.startLine - 1 === outEntries.length) {
        outEntries[edit.startLine - 2]!.eol = ''
      }
      track(edit.startLine)
    } else {
      const count = edit.endLine - edit.startLine + 1
      const firstOrigEol = outEntries[edit.startLine - 1]?.eol || dominantEol
      const lastOrigEol = outEntries[edit.endLine - 1]?.eol ?? ''
      const replacement: HashlineLineEntry[] = edit.newLines.map((line, i) => ({
        text: line,
        eol: i < edit.newLines.length - 1 ? firstOrigEol : lastOrigEol
      }))
      outEntries.splice(edit.startLine - 1, count, ...replacement)
      track(edit.startLine)
    }
  }
  const rebuilt = outEntries.map((entry) => `${entry.text}${entry.eol}`).join('')
  return {
    ok: true,
    content: hasBom ? `\uFEFF${rebuilt}` : rebuilt,
    appliedCount: ordered.length,
    ...(firstChangedLine !== undefined ? { firstChangedLine } : {}),
    reanchored
  }
}
