import { useCallback, useEffect, useRef, useState } from 'react'
import type { editor } from 'monaco-editor'
import { startInlineRewriteStream, type InlineRewriteStreamHandle } from '@/runtime/editor/inline-rewrite-client'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import type { ModelFabricSelection } from '../../../../../shared/model-fabric/model-fabric-schemas'
import {
  clampMonacoLineNumber,
  getLiveMonacoModelLineCount,
  safeMonacoLineMaxColumn
} from '../monaco/monaco-view-state-persistence'
import {
  INITIAL_INLINE_REWRITE_STATE,
  applyMonacoUndoableEdits,
  captureMonacoSelectionSnapshot,
  computeInlineRewriteHunks,
  normalizeRewrittenCode,
  resolveHunkRejectEdit,
  resolveWholeSelectionReplaceEdit,
  shiftHunksAfterReject,
  shiftHunksForExternalChanges,
  splitCodeLines,
  type InlineRewritePhase,
  type InlineRewriteRange,
  type InlineRewriteState
} from './inline-rewrite-diff'

export type { InlineRewritePhase, InlineRewriteState }

function runGuardedModelEdit(flagRef: { current: boolean }, fn: () => void): void {
  flagRef.current = true
  try {
    fn()
  } finally {
    flagRef.current = false
  }
}

function focusMonacoEditor(targetEditor: editor.IStandaloneCodeEditor | null): void {
  if (!targetEditor) { return }
  targetEditor.focus()
  if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
    window.requestAnimationFrame(() => { targetEditor.focus() })
  }
}

export function useMonacoInlineRewrite(params: {
  editor: editor.IStandaloneCodeEditor | null
  filePath: string
  language: string
  enabled: boolean
}) {
  const { editor: mountedEditor, filePath, language, enabled } = params
  const [state, setState] = useState<InlineRewriteState>(INITIAL_INLINE_REWRITE_STATE)
  const stateRef = useRef<InlineRewriteState>(INITIAL_INLINE_REWRITE_STATE)
  const streamRef = useRef<InlineRewriteStreamHandle | null>(null)
  const isApplyingEditRef = useRef(false)
  const lastNormalizedRef = useRef<string | null>(null)

  const commitState = useCallback((next: InlineRewriteState) => {
    stateRef.current = next
    setState(next)
  }, [])

  const applyEdit = useCallback((
    targetEditor: editor.IStandaloneCodeEditor,
    range: InlineRewriteRange,
    text: string,
    undoBoundary: 'start' | 'middle' | 'end' | 'both'
  ) => {
    runGuardedModelEdit(isApplyingEditRef, () => {
      if (undoBoundary === 'start' || undoBoundary === 'both') { targetEditor.pushUndoStop() }
      applyMonacoUndoableEdits(targetEditor, [{ range, text }])
      if (undoBoundary === 'end' || undoBoundary === 'both') { targetEditor.pushUndoStop() }
    })
  }, [])

  const replaceSelectionRange = useCallback((
    targetEditor: editor.IStandaloneCodeEditor,
    cur: Pick<InlineRewriteState, 'startLine' | 'currentEndLine' | 'isEmptyLineInsertion'>,
    text: string,
    undoBoundary: 'start' | 'middle' | 'end' | 'both'
  ): number => {
    const model = targetEditor.getModel()
    const lineCount = getLiveMonacoModelLineCount(model)
    if (!model || lineCount < 1) { return cur.currentEndLine }
    const startLine = clampMonacoLineNumber(model, cur.startLine) ?? 1
    const endLine = Math.max(startLine, clampMonacoLineNumber(model, cur.currentEndLine) ?? startLine)
    const spec = resolveWholeSelectionReplaceEdit({
      startLine, endLine, text, eol: model.getEOL(),
      lineCount, getLineMaxColumn: (ln) => safeMonacoLineMaxColumn(model, ln), isEmptyLineInsertion: cur.isEmptyLineInsertion
    })
    if (spec.noOp) {
      if (undoBoundary === 'end' || undoBoundary === 'both') { targetEditor.pushUndoStop() }
      return spec.nextEndLine
    }
    applyEdit(targetEditor, spec.range, spec.text, undoBoundary)
    return spec.nextEndLine
  }, [applyEdit])

  const abortAndReset = useCallback(() => {
    streamRef.current?.cancel()
    streamRef.current = null
    lastNormalizedRef.current = null
    commitState(INITIAL_INLINE_REWRITE_STATE)
  }, [commitState])

  const openPrompt = useCallback(() => {
    if (!enabled || !mountedEditor) { return }
    if (getLiveMonacoModelLineCount(mountedEditor.getModel()) < 1) { return }
    const cur = stateRef.current
    if (cur.phase === 'streaming' || cur.phase === 'reviewing') { return }
    const snap = captureMonacoSelectionSnapshot(mountedEditor)
    if (!snap) { return }
    lastNormalizedRef.current = null
    commitState({
      ...INITIAL_INLINE_REWRITE_STATE, phase: 'prompt', anchorLine: snap.startLine, startLine: snap.startLine, currentEndLine: snap.endLine,
      originalText: snap.originalText, originalLines: snap.originalLines, isEmptyLineInsertion: snap.isEmptyLineInsertion,
      prefix: snap.prefix, suffix: snap.suffix, modelUri: snap.modelUri
    })
  }, [commitState, enabled, mountedEditor])

  const rejectAll = useCallback(() => {
    streamRef.current?.cancel()
    streamRef.current = null
    lastNormalizedRef.current = null
    const cur = stateRef.current
    const model = mountedEditor?.getModel()
    const lineCount = getLiveMonacoModelLineCount(model)
    if (mountedEditor && model && lineCount >= 1 && cur.hasAppliedEdit && model.uri.toString() === cur.modelUri) {
      const pending = cur.hunks.filter((h) => h.status === 'pending')
      const hasAccepted = cur.hunks.some((h) => h.status === 'accepted')
      if (cur.phase === 'reviewing' && pending.length > 0 && hasAccepted) {
        const singleEmpty = cur.isEmptyLineInsertion && cur.hunks.length === 1
        runGuardedModelEdit(isApplyingEditRef, () => {
          mountedEditor.pushUndoStop()
          for (const hunk of pending.toReversed()) {
            const liveLineCount = getLiveMonacoModelLineCount(model)
            if (liveLineCount < 1) { break }
            const spec = resolveHunkRejectEdit({
              hunk, eol: model.getEOL(), lineCount: liveLineCount,
              getLineMaxColumn: (ln) => safeMonacoLineMaxColumn(model, ln), preserveSingleEmptyLine: singleEmpty
            })
            applyMonacoUndoableEdits(mountedEditor, [{ range: spec.range, text: spec.text }])
          }
          mountedEditor.pushUndoStop()
        })
      } else {
        replaceSelectionRange(mountedEditor, cur, cur.originalText, 'both')
      }
    }
    commitState(INITIAL_INLINE_REWRITE_STATE)
    focusMonacoEditor(mountedEditor)
  }, [commitState, mountedEditor, replaceSelectionRange])

  const acceptAll = useCallback(() => {
    streamRef.current?.cancel()
    streamRef.current = null
    lastNormalizedRef.current = null
    mountedEditor?.pushUndoStop()
    commitState(INITIAL_INLINE_REWRITE_STATE)
    focusMonacoEditor(mountedEditor)
  }, [commitState, mountedEditor])

  const submitInstruction = useCallback((instruction: string, modelSelection: ModelFabricSelection | null) => {
    const trimmed = instruction.trim()
    if (!enabled || !mountedEditor || !trimmed || !modelSelection) { return }
    const cur = stateRef.current
    if (mountedEditor.getModel()?.uri.toString() !== cur.modelUri) { abortAndReset(); return }
    streamRef.current?.cancel()
    lastNormalizedRef.current = null
    const requestId = createNonSecureContextUuid()
    commitState({ ...cur, phase: 'streaming', errorMessage: null })

    const applyIncoming = (rawText: string, isFinal: boolean): void => {
      const live = stateRef.current
      const liveModel = mountedEditor.getModel()
      if (!liveModel || liveModel.uri.toString() !== live.modelUri) { abortAndReset(); return }
      const normalized = normalizeRewrittenCode(rawText, language, live.originalText)
      if ((!isFinal && normalized === '') || (!isFinal && normalized === lastNormalizedRef.current)) { return }
      lastNormalizedRef.current = normalized
      const boundary = !live.hasAppliedEdit ? (isFinal ? 'both' : 'start') : isFinal ? 'end' : 'middle'
      const nextEndLine = replaceSelectionRange(mountedEditor, live, normalized.replaceAll('\n', liveModel.getEOL()), boundary)
      const hunks = computeInlineRewriteHunks(live.originalLines, splitCodeLines(normalized), live.startLine)
      if (isFinal && hunks.length === 0) {
        lastNormalizedRef.current = null
        commitState(INITIAL_INLINE_REWRITE_STATE)
        focusMonacoEditor(mountedEditor)
        return
      }
      commitState({ ...live, phase: isFinal ? 'reviewing' : 'streaming', currentEndLine: nextEndLine, hasAppliedEdit: true, hunks, activeHunkIndex: 0 })
    }

    streamRef.current = startInlineRewriteStream(
      { requestId, filePath, language, prefix: cur.prefix, selectedText: cur.originalText, suffix: cur.suffix, instruction: trimmed, providerId: modelSelection.providerId, modelId: modelSelection.modelId },
      {
        onDelta: (acc) => applyIncoming(acc, false),
        onDone: (finalText) => { streamRef.current = null; applyIncoming(finalText, true) },
        onError: (message) => {
          streamRef.current = null
          const live = stateRef.current
          if (mountedEditor && live.hasAppliedEdit && mountedEditor.getModel()?.uri.toString() === live.modelUri) {
            replaceSelectionRange(mountedEditor, live, live.originalText, 'both')
          }
          lastNormalizedRef.current = null
          commitState({ ...live, phase: 'prompt', hasAppliedEdit: false, hunks: [], currentEndLine: live.startLine + Math.max(1, live.originalLines.length) - 1, errorMessage: message })
        }
      }
    )
  }, [abortAndReset, commitState, enabled, filePath, language, mountedEditor, replaceSelectionRange])

  const stopStreaming = useCallback(() => {
    streamRef.current?.cancel()
    streamRef.current = null
    const cur = stateRef.current
    if (cur.phase !== 'streaming') { return }
    if (mountedEditor && cur.hasAppliedEdit) { mountedEditor.pushUndoStop() }
    const pending = cur.hunks.filter((h) => h.status === 'pending')
    commitState(pending.length > 0 ? { ...cur, phase: 'reviewing', activeHunkIndex: 0 } : { ...cur, phase: 'prompt' })
  }, [commitState, mountedEditor])

  const acceptHunk = useCallback((hunkId: string) => {
    const cur = stateRef.current
    const nextHunks = cur.hunks.map((h) => (h.id === hunkId ? { ...h, status: 'accepted' as const } : h))
    const pending = nextHunks.filter((h) => h.status === 'pending')
    if (pending.length === 0) {
      lastNormalizedRef.current = null
      mountedEditor?.pushUndoStop()
      commitState(INITIAL_INLINE_REWRITE_STATE)
      focusMonacoEditor(mountedEditor)
      return
    }
    commitState({ ...cur, hunks: nextHunks, activeHunkIndex: Math.min(cur.activeHunkIndex, pending.length - 1) })
  }, [commitState, mountedEditor])

  const rejectHunk = useCallback((hunkId: string) => {
    if (!mountedEditor) { return }
    const model = mountedEditor.getModel()
    const lineCount = getLiveMonacoModelLineCount(model)
    const cur = stateRef.current
    if (!model || lineCount < 1 || model.uri.toString() !== cur.modelUri) { abortAndReset(); return }
    const target = cur.hunks.find((h) => h.id === hunkId && h.status === 'pending')
    if (!target) { return }
    const editSpec = resolveHunkRejectEdit({
      hunk: target, eol: model.getEOL(), lineCount,
      getLineMaxColumn: (ln) => safeMonacoLineMaxColumn(model, ln), preserveSingleEmptyLine: cur.isEmptyLineInsertion && cur.hunks.length === 1
    })
    applyEdit(mountedEditor, editSpec.range, editSpec.text, 'both')
    const nextHunks = shiftHunksAfterReject(cur.hunks, hunkId, editSpec.deltaLines)
    const pending = nextHunks.filter((h) => h.status === 'pending')
    if (pending.length === 0) {
      lastNormalizedRef.current = null
      commitState(INITIAL_INLINE_REWRITE_STATE)
      focusMonacoEditor(mountedEditor)
      return
    }
    commitState({ ...cur, currentEndLine: cur.currentEndLine + editSpec.deltaLines, hunks: nextHunks, activeHunkIndex: Math.min(cur.activeHunkIndex, pending.length - 1) })
  }, [abortAndReset, applyEdit, commitState, mountedEditor])

  const navigateHunk = useCallback((direction: 'prev' | 'next') => {
    const cur = stateRef.current
    const pending = cur.hunks.filter((h) => h.status === 'pending')
    if (pending.length === 0 || !mountedEditor) { return }
    const model = mountedEditor.getModel()
    const nextIndex = (cur.activeHunkIndex + (direction === 'next' ? 1 : -1) + pending.length) % pending.length
    const hunk = pending[nextIndex]
    if (!hunk) { return }
    const rawLine = hunk.newLines.length > 0 ? hunk.newStartLine : hunk.afterLineNumber + 1
    const targetLine = clampMonacoLineNumber(model, rawLine)
    if (targetLine === null) { return }
    mountedEditor.setPosition({ lineNumber: targetLine, column: 1 })
    mountedEditor.revealLineInCenter(targetLine)
    commitState({ ...cur, activeHunkIndex: nextIndex })
  }, [commitState, mountedEditor])

  useEffect(() => {
    if (!enabled) {
      if (stateRef.current.phase !== 'idle' || streamRef.current) { abortAndReset() }
      return
    }
    if (!mountedEditor) { return }
    const contentSub = mountedEditor.onDidChangeModelContent((event) => {
      if (isApplyingEditRef.current) { return }
      const cur = stateRef.current
      if (cur.phase !== 'streaming' && cur.phase !== 'reviewing') { return }
      const shifted = shiftHunksForExternalChanges({ hunks: cur.hunks, activeStartLine: cur.startLine, activeEndLine: cur.currentEndLine, changes: event.changes })
      if (shifted.kind === 'conflict') { abortAndReset(); return }
      if (shifted.rangeShift !== 0) {
        commitState({ ...cur, anchorLine: cur.anchorLine + shifted.rangeShift, startLine: cur.startLine + shifted.rangeShift, currentEndLine: cur.currentEndLine + shifted.rangeShift, hunks: shifted.hunks })
      }
    })
    const modelSub = mountedEditor.onDidChangeModel(() => {
      if (stateRef.current.phase !== 'idle' || streamRef.current) { abortAndReset() }
    })
    return () => { contentSub.dispose(); modelSub.dispose() }
  }, [abortAndReset, commitState, enabled, mountedEditor])

  useEffect(() => () => { streamRef.current?.cancel(); streamRef.current = null }, [])

  return { state, openPrompt, submitInstruction, stopStreaming, acceptHunk, rejectHunk, acceptAll, rejectAll, navigateHunk }
}
