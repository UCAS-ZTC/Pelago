// Pure unified-diff hunk formatting & delivery summary helpers for non-Git folder snapshots.
import type {
  PelagoCodeDeliveryFileStat,
  PelagoCodeDeliverySummary
} from '../../../shared/ztc-bots/pelago-code-delivery-contract'

export const MAX_DIFF_PREVIEW_CHARS = 6_000
const MAX_DIFF_LINES_PER_FILE = 80

function splitLines(text: string): string[] {
  if (!text) {
    return []
  }
  const normalized = text.replace(/\r\n/g, '\n')
  const lines = normalized.split('\n')
  if (lines.length > 0 && lines.at(-1) === '') {
    lines.pop()
  }
  return lines
}

/** Computes a bounded unified-diff hunk & line counts for two UTF-8 text buffers. */
export function buildUnifiedTextHunk(
  relPath: string,
  beforeText: string | null,
  afterText: string | null
): { addedLines: number; removedLines: number; hunk: string } {
  const oldLines = beforeText !== null ? splitLines(beforeText) : []
  const newLines = afterText !== null ? splitLines(afterText) : []
  const headerOld = beforeText === null ? '--- /dev/null' : `--- a/${relPath}`
  const headerNew = afterText === null ? '+++ /dev/null' : `+++ b/${relPath}`

  if (beforeText === null) {
    const body = newLines.slice(0, MAX_DIFF_LINES_PER_FILE).map((l) => `+${l}`)
    if (newLines.length > MAX_DIFF_LINES_PER_FILE) {
      body.push(`+...(${newLines.length - MAX_DIFF_LINES_PER_FILE} more lines)`)
    }
    return {
      addedLines: newLines.length,
      removedLines: 0,
      hunk: `${headerOld}\n${headerNew}\n@@ -0,0 +1,${newLines.length} @@\n${body.join('\n')}`
    }
  }
  if (afterText === null) {
    const body = oldLines.slice(0, MAX_DIFF_LINES_PER_FILE).map((l) => `-${l}`)
    if (oldLines.length > MAX_DIFF_LINES_PER_FILE) {
      body.push(`-...(${oldLines.length - MAX_DIFF_LINES_PER_FILE} more lines)`)
    }
    return {
      addedLines: 0,
      removedLines: oldLines.length,
      hunk: `${headerOld}\n${headerNew}\n@@ -1,${oldLines.length} +0,0 @@\n${body.join('\n')}`
    }
  }

  let prefix = 0
  while (prefix < oldLines.length && prefix < newLines.length && oldLines[prefix] === newLines[prefix]) {
    prefix += 1
  }
  let suffix = 0
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) {
    suffix += 1
  }
  const removedSlice = oldLines.slice(prefix, oldLines.length - suffix)
  const addedSlice = newLines.slice(prefix, newLines.length - suffix)
  const ctxStart = Math.max(0, prefix - 3)
  const ctxEndOld = Math.min(oldLines.length, oldLines.length - suffix + 3)
  const beforeCtx = oldLines.slice(ctxStart, prefix).map((l) => ` ${l}`)
  const afterCtx = oldLines.slice(oldLines.length - suffix, ctxEndOld).map((l) => ` ${l}`)
  const diffLines = [
    ...beforeCtx,
    ...removedSlice.map((l) => `-${l}`),
    ...addedSlice.map((l) => `+${l}`),
    ...afterCtx
  ]
  const trimmedBody =
    diffLines.length > MAX_DIFF_LINES_PER_FILE
      ? [...diffLines.slice(0, MAX_DIFF_LINES_PER_FILE), ' ...(hunk truncated)']
      : diffLines
  const oldStart = ctxStart + 1
  const oldCount = beforeCtx.length + removedSlice.length + afterCtx.length
  const newCount = beforeCtx.length + addedSlice.length + afterCtx.length
  return {
    addedLines: addedSlice.length,
    removedLines: removedSlice.length,
    hunk: `${headerOld}\n${headerNew}\n@@ -${oldStart},${oldCount} +${oldStart},${newCount} @@\n${trimmedBody.join('\n')}`
  }
}

export function buildFolderSnapshotDeliverySummary(args: {
  worktreeId: string
  sandboxDir: string
  folderName: string
  diff: {
    changedFileCount: number
    addedLines: number
    removedLines: number
    files: PelagoCodeDeliveryFileStat[]
    changedFilesSummary: string
    diffPreview: string
  }
}): PelagoCodeDeliverySummary & { changedFilesSummary: string; diffPreview: string } {
  return {
    worktreeId: args.worktreeId,
    repoName: args.folderName,
    worktreePath: args.sandboxDir,
    branch: 'folder-snapshot',
    baseRef: 'baseline-snapshot',
    changedFileCount: args.diff.changedFileCount,
    addedLines: args.diff.addedLines,
    removedLines: args.diff.removedLines,
    files: args.diff.files,
    checks: [],
    collectedAt: new Date().toISOString(),
    changedFilesSummary: args.diff.changedFilesSummary,
    diffPreview: args.diff.diffPreview
  }
}
