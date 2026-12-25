// Compact bounded line-level diff for comparing disk text vs local unsaved draft in PelagoDraftStatusBanner.

export type DraftDiffLine = {
  kind: 'context' | 'removed' | 'added'
  text: string
  diskLine: number | null
  draftLine: number | null
}

export type DraftLineDiffResult = {
  lines: DraftDiffLine[]
  truncated: boolean
  removedCount: number
  addedCount: number
}

const MAX_LCS_LINES = 200
const MAX_RENDER_LINES = 160

function splitLines(text: string): string[] {
  if (text.length === 0) {
    return []
  }
  return text.replace(/\r\n/g, '\n').split('\n')
}

export function computeDraftLineDiff(diskText: string, draftText: string): DraftLineDiffResult {
  const a = splitLines(diskText)
  const b = splitLines(draftText)
  const lines: DraftDiffLine[] = []
  let removedCount = 0
  let addedCount = 0

  if (a.length > MAX_LCS_LINES || b.length > MAX_LCS_LINES) {
    // Bounded linear fallback for very large files to keep UI instant.
    const maxLen = Math.max(a.length, b.length)
    for (let i = 0; i < maxLen; i += 1) {
      const left = a[i]
      const right = b[i]
      if (left === right && left !== undefined) {
        lines.push({ kind: 'context', text: left, diskLine: i + 1, draftLine: i + 1 })
      } else {
        if (left !== undefined) {
          removedCount += 1
          lines.push({ kind: 'removed', text: left, diskLine: i + 1, draftLine: null })
        }
        if (right !== undefined) {
          addedCount += 1
          lines.push({ kind: 'added', text: right, diskLine: null, draftLine: i + 1 })
        }
      }
    }
  } else {
    const m = a.length
    const n = b.length
    const dp: number[][] = Array.from({ length: m + 1 }, () =>
      Array.from<number>({ length: n + 1 }).fill(0)
    )
    for (let i = m - 1; i >= 0; i -= 1) {
      for (let j = n - 1; j >= 0; j -= 1) {
        dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
      }
    }
    let i = 0
    let j = 0
    while (i < m && j < n) {
      if (a[i] === b[j]) {
        lines.push({ kind: 'context', text: a[i], diskLine: i + 1, draftLine: j + 1 })
        i += 1
        j += 1
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        removedCount += 1
        lines.push({ kind: 'removed', text: a[i], diskLine: i + 1, draftLine: null })
        i += 1
      } else {
        addedCount += 1
        lines.push({ kind: 'added', text: b[j], diskLine: null, draftLine: j + 1 })
        j += 1
      }
    }
    while (i < m) {
      removedCount += 1
      lines.push({ kind: 'removed', text: a[i], diskLine: i + 1, draftLine: null })
      i += 1
    }
    while (j < n) {
      addedCount += 1
      lines.push({ kind: 'added', text: b[j], diskLine: null, draftLine: j + 1 })
      j += 1
    }
  }

  const truncated = lines.length > MAX_RENDER_LINES
  return {
    lines: truncated ? lines.slice(0, MAX_RENDER_LINES) : lines,
    truncated,
    removedCount,
    addedCount
  }
}
