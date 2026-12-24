import { diffArrays } from 'diff'
import type { editor } from 'monaco-editor'

export type InlineRewriteHunkStatus = 'pending' | 'accepted' | 'rejected'

export type InlineRewriteHunk = {
  id: string
  index: number
  originalLines: string[]
  newLines: string[]
  newStartLine: number
  newEndLine: number
  afterLineNumber: number
  status: InlineRewriteHunkStatus
}

export type InlineRewriteRange = {
  startLineNumber: number
  startColumn: number
  endLineNumber: number
  endColumn: number
}

export type InlineRewriteEditSpec = {
  range: InlineRewriteRange
  text: string
  deltaLines: number
}

export type SelectionSnapshot = {
  startLine: number
  endLine: number
  originalText: string
  originalLines: string[]
  isEmptyLineInsertion: boolean
  prefix: string
  suffix: string
  modelUri: string
}

export type InlineRewritePhase = 'idle' | 'prompt' | 'streaming' | 'reviewing'

export type InlineRewriteState = {
  phase: InlineRewritePhase
  anchorLine: number
  startLine: number
  currentEndLine: number
  originalText: string
  originalLines: string[]
  isEmptyLineInsertion: boolean
  prefix: string
  suffix: string
  modelUri: string | null
  errorMessage: string | null
  hunks: InlineRewriteHunk[]
  activeHunkIndex: number
  hasAppliedEdit: boolean
}

export const INITIAL_INLINE_REWRITE_STATE: InlineRewriteState = {
  phase: 'idle', anchorLine: 1, startLine: 1, currentEndLine: 1, originalText: '', originalLines: [],
  isEmptyLineInsertion: false, prefix: '', suffix: '', modelUri: null, errorMessage: null, hunks: [], activeHunkIndex: 0, hasAppliedEdit: false
}

export function applyMonacoUndoableEdits(
  targetEditor: editor.IStandaloneCodeEditor,
  edits: readonly { range: InlineRewriteRange; text: string }[]
): void {
  const model = targetEditor.getModel()
  if (!model || edits.length === 0) { return }
  if (typeof targetEditor.executeEdits === 'function') {
    targetEditor.executeEdits('pelago-inline-rewrite', edits.map((e) => ({ range: e.range, text: e.text, forceMoveMarkers: true })))
    return
  }
  model.pushEditOperations([], edits.map((e) => ({ range: e.range, text: e.text })), () => null)
}

export function splitCodeLines(text: string): string[] {
  return text === '' ? [] : text.split(/\r?\n/)
}

export function normalizeRewrittenCode(raw: string, language: string, originalText: string): string {
  const normalized = raw.replaceAll('\r\n', '\n')
  if (language === 'markdown' || originalText.trimStart().startsWith('```')) { return normalized }
  const match = normalized.match(/^```[a-zA-Z0-9_.-]*\n([\s\S]*)$/)
  return match ? (match[1] ?? '').replace(/\n```[ \t]*$/, '') : normalized
}

export function captureMonacoSelectionSnapshot(
  mountedEditor: editor.IStandaloneCodeEditor
): SelectionSnapshot | null {
  const model = mountedEditor.getModel()
  if (!model) { return null }
  const selection = mountedEditor.getSelection()
  const position = mountedEditor.getPosition()
  let startLine = selection ? selection.startLineNumber : (position?.lineNumber ?? 1)
  let endLine = selection ? selection.endLineNumber : startLine
  if (selection && !selection.isEmpty() && selection.endColumn === 1 && endLine > startLine) {
    endLine -= 1
  }
  const lineCount = model.getLineCount()
  startLine = Math.max(1, Math.min(startLine, lineCount))
  endLine = Math.max(startLine, Math.min(endLine, lineCount))
  const originalText = model.getValueInRange({
    startLineNumber: startLine,
    startColumn: 1,
    endLineNumber: endLine,
    endColumn: model.getLineMaxColumn(endLine)
  })
  const isEmptyLineInsertion = (selection?.isEmpty() ?? true) && originalText === ''
  const originalLines = isEmptyLineInsertion ? [] : splitCodeLines(originalText)
  const prefix =
    startLine > 1
      ? model.getValueInRange({
          startLineNumber: Math.max(1, startLine - 80),
          startColumn: 1,
          endLineNumber: startLine - 1,
          endColumn: model.getLineMaxColumn(startLine - 1)
        })
      : ''
  const suffixEnd = Math.min(lineCount, endLine + 80)
  const suffix =
    endLine < lineCount
      ? model.getValueInRange({
          startLineNumber: endLine + 1,
          startColumn: 1,
          endLineNumber: suffixEnd,
          endColumn: model.getLineMaxColumn(suffixEnd)
        })
      : ''
  return { startLine, endLine, originalText, originalLines, isEmptyLineInsertion, prefix, suffix, modelUri: model.uri.toString() }
}

export function computeInlineRewriteHunks(
  originalLines: readonly string[],
  newLines: readonly string[],
  startLine: number
): InlineRewriteHunk[] {
  const parts = diffArrays([...originalLines], [...newLines])
  const hunks: InlineRewriteHunk[] = []
  let cursorLine = startLine
  let hunkSeq = 0

  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i]
    if (!part) { continue }
    if (!part.added && !part.removed) {
      cursorLine += part.value.length
      continue
    }
    if (part.removed) {
      const next = parts[i + 1]
      const addedLines = next?.added ? [...next.value] : []
      if (next?.added) { i += 1 }
      hunks.push({
        id: `hunk-${hunkSeq}`, index: hunkSeq, originalLines: [...part.value], newLines: addedLines,
        newStartLine: cursorLine, newEndLine: cursorLine + addedLines.length - 1, afterLineNumber: cursorLine - 1, status: 'pending'
      })
      hunkSeq += 1
      cursorLine += addedLines.length
      continue
    }
    if (part.added) {
      const addedLines = [...part.value]
      hunks.push({
        id: `hunk-${hunkSeq}`, index: hunkSeq, originalLines: [], newLines: addedLines,
        newStartLine: cursorLine, newEndLine: cursorLine + addedLines.length - 1, afterLineNumber: cursorLine - 1, status: 'pending'
      })
      hunkSeq += 1
      cursorLine += addedLines.length
    }
  }
  return hunks
}

export function resolveWholeSelectionReplaceEdit(params: {
  startLine: number
  endLine: number
  text: string
  eol: string
  lineCount: number
  getLineMaxColumn: (lineNumber: number) => number
  isEmptyLineInsertion: boolean
}): { range: InlineRewriteRange; text: string; nextEndLine: number; noOp?: true } {
  const { startLine, endLine, text, eol, lineCount, getLineMaxColumn, isEmptyLineInsertion } = params
  if (text === '' && !isEmptyLineInsertion) {
    if (endLine < startLine) {
      return { range: { startLineNumber: startLine, startColumn: 1, endLineNumber: startLine, endColumn: 1 }, text: '', nextEndLine: startLine - 1, noOp: true }
    }
    const clampedEnd = Math.max(startLine, Math.min(endLine, lineCount))
    if (startLine > 1) {
      const prev = startLine - 1
      return { range: { startLineNumber: prev, startColumn: getLineMaxColumn(prev), endLineNumber: clampedEnd, endColumn: getLineMaxColumn(clampedEnd) }, text: '', nextEndLine: startLine - 1 }
    }
    if (clampedEnd < lineCount) {
      return { range: { startLineNumber: 1, startColumn: 1, endLineNumber: clampedEnd + 1, endColumn: 1 }, text: '', nextEndLine: 0 }
    }
    return { range: { startLineNumber: 1, startColumn: 1, endLineNumber: clampedEnd, endColumn: getLineMaxColumn(clampedEnd) }, text: '', nextEndLine: 0 }
  }
  if (endLine < startLine) {
    const nextEndLine = startLine + Math.max(1, splitCodeLines(text).length) - 1
    if (startLine > 1) {
      const prev = Math.min(startLine - 1, lineCount)
      const col = getLineMaxColumn(prev)
      return { range: { startLineNumber: prev, startColumn: col, endLineNumber: prev, endColumn: col }, text: `${eol}${text}`, nextEndLine }
    }
    const isDocEmpty = lineCount === 1 && getLineMaxColumn(1) === 1
    return { range: { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 }, text: isDocEmpty ? text : `${text}${eol}`, nextEndLine }
  }
  const clampedEnd = Math.max(startLine, Math.min(endLine, lineCount))
  return {
    range: { startLineNumber: startLine, startColumn: 1, endLineNumber: clampedEnd, endColumn: getLineMaxColumn(clampedEnd) },
    text,
    nextEndLine: startLine + Math.max(1, text.split(/\r?\n/).length) - 1
  }
}

export function resolveHunkRejectEdit(params: {
  hunk: InlineRewriteHunk
  eol: string
  lineCount: number
  getLineMaxColumn: (lineNumber: number) => number
  preserveSingleEmptyLine?: boolean
}): InlineRewriteEditSpec {
  const { hunk, eol, lineCount, getLineMaxColumn, preserveSingleEmptyLine = false } = params
  const hasOrig = hunk.originalLines.length > 0
  const hasNew = hunk.newLines.length > 0

  if (!hasOrig && hasNew) {
    if (preserveSingleEmptyLine) {
      return { range: { startLineNumber: hunk.newStartLine, startColumn: 1, endLineNumber: hunk.newEndLine, endColumn: getLineMaxColumn(hunk.newEndLine) }, text: '', deltaLines: 1 - hunk.newLines.length }
    }
    if (hunk.newStartLine > 1) {
      const prev = hunk.newStartLine - 1
      return { range: { startLineNumber: prev, startColumn: getLineMaxColumn(prev), endLineNumber: hunk.newEndLine, endColumn: getLineMaxColumn(hunk.newEndLine) }, text: '', deltaLines: -hunk.newLines.length }
    }
    if (hunk.newEndLine < lineCount) {
      return { range: { startLineNumber: 1, startColumn: 1, endLineNumber: hunk.newEndLine + 1, endColumn: 1 }, text: '', deltaLines: -hunk.newLines.length }
    }
    return { range: { startLineNumber: 1, startColumn: 1, endLineNumber: hunk.newEndLine, endColumn: getLineMaxColumn(hunk.newEndLine) }, text: '', deltaLines: 1 - hunk.newLines.length }
  }

  if (hasOrig && !hasNew) {
    const joined = hunk.originalLines.join(eol)
    if (hunk.afterLineNumber >= 1) {
      const anchor = Math.min(hunk.afterLineNumber, lineCount)
      const col = getLineMaxColumn(anchor)
      return { range: { startLineNumber: anchor, startColumn: col, endLineNumber: anchor, endColumn: col }, text: `${eol}${joined}`, deltaLines: hunk.originalLines.length }
    }
    const isDocEmpty = lineCount === 1 && getLineMaxColumn(1) === 1
    return { range: { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 }, text: isDocEmpty ? joined : `${joined}${eol}`, deltaLines: hunk.originalLines.length }
  }

  if (hasOrig && hasNew) {
    return { range: { startLineNumber: hunk.newStartLine, startColumn: 1, endLineNumber: hunk.newEndLine, endColumn: getLineMaxColumn(hunk.newEndLine) }, text: hunk.originalLines.join(eol), deltaLines: hunk.originalLines.length - hunk.newLines.length }
  }

  return { range: { startLineNumber: hunk.newStartLine, startColumn: 1, endLineNumber: hunk.newStartLine, endColumn: 1 }, text: '', deltaLines: 0 }
}

export function shiftHunksAfterReject(hunks: readonly InlineRewriteHunk[], rejectedHunkId: string, deltaLines: number): InlineRewriteHunk[] {
  let passedRejected = false
  return hunks.map((hunk) => {
    if (hunk.id === rejectedHunkId) { passedRejected = true; return { ...hunk, status: 'rejected' } }
    if (!passedRejected || deltaLines === 0) { return hunk }
    return { ...hunk, newStartLine: hunk.newStartLine + deltaLines, newEndLine: hunk.newEndLine + deltaLines, afterLineNumber: hunk.afterLineNumber + deltaLines }
  })
}

export function shiftHunksForExternalChanges(params: {
  hunks: readonly InlineRewriteHunk[]
  activeStartLine: number
  activeEndLine: number
  changes: readonly { range: { startLineNumber: number; endLineNumber: number }; text: string }[]
}): { kind: 'conflict' } | { kind: 'ok'; hunks: InlineRewriteHunk[]; rangeShift: number } {
  let shift = 0
  const effectiveEnd = Math.max(params.activeStartLine, params.activeEndLine)
  for (const change of params.changes) {
    const cStart = change.range.startLineNumber
    const cEnd = change.range.endLineNumber
    if (cEnd >= params.activeStartLine && cStart <= effectiveEnd) { return { kind: 'conflict' } }
    if (cEnd < params.activeStartLine) {
      shift += change.text.split(/\r?\n/).length - 1 - (cEnd - cStart)
    }
  }
  if (shift === 0) { return { kind: 'ok', hunks: [...params.hunks], rangeShift: 0 } }
  return {
    kind: 'ok',
    rangeShift: shift,
    hunks: params.hunks.map((hunk) => ({
      ...hunk, newStartLine: hunk.newStartLine + shift, newEndLine: hunk.newEndLine + shift, afterLineNumber: hunk.afterLineNumber + shift
    }))
  }
}
