import type { MutableRefObject } from 'react'
import type { editor, ISelection } from 'monaco-editor'
import { useAppStore } from '@/store/index'
import {
  editorSelectionCache,
  editorViewStateCache,
  scrollTopCache,
  setWithLRU
} from '@/components/editor/model-lifetime/retention/editor-view-state-cache'

type MonacoModelLineLike = Pick<editor.ITextModel, 'getLineCount'> & {
  isDisposed?: () => boolean
}

type MonacoModelBoundsLike = MonacoModelLineLike & Pick<editor.ITextModel, 'getLineMaxColumn'>

/** Live line count for a Monaco model, or 0 if missing/disposed/empty. */
export function getLiveMonacoModelLineCount(model: MonacoModelLineLike | null | undefined): number {
  if (!model || (typeof model.isDisposed === 'function' && model.isDisposed())) {
    return 0
  }
  const count = model.getLineCount()
  return Number.isFinite(count) && count >= 1 ? Math.trunc(count) : 0
}

/** Clamps `line` to `[1, model.getLineCount()]`, returning `null` when the model is disposed or has 0 lines. */
export function clampMonacoLineNumber(
  model: MonacoModelLineLike | null | undefined,
  line: number
): number | null {
  const maxLine = getLiveMonacoModelLineCount(model)
  if (maxLine < 1) {
    return null
  }
  const normalized = Number.isFinite(line) ? Math.trunc(line) : 1
  return Math.max(1, Math.min(normalized, maxLine))
}

/** Clamped max column for `line` on a live Monaco model, defaulting safely to 1 if disposed/empty. */
export function safeMonacoLineMaxColumn(
  model: MonacoModelBoundsLike | null | undefined,
  line: number
): number {
  const clamped = clampMonacoLineNumber(model, line)
  if (clamped === null || !model) {
    return 1
  }
  const col = model.getLineMaxColumn(clamped)
  return Number.isFinite(col) && col >= 1 ? Math.trunc(col) : 1
}

function clampPositionToModel(
  model: MonacoModelBoundsLike,
  pos: { lineNumber: number; column: number }
): { lineNumber: number; column: number } {
  const lineNumber = clampMonacoLineNumber(model, pos.lineNumber) ?? 1
  const maxCol = safeMonacoLineMaxColumn(model, lineNumber)
  const rawCol = Number.isFinite(pos.column) ? Math.trunc(pos.column) : 1
  return { lineNumber, column: Math.max(1, Math.min(rawCol, maxCol)) }
}

/** Clamps cached selections against the live model so shrunk/replaced models never throw `Illegal value for lineNumber`. */
export function sanitizeMonacoSelections(
  selections: readonly ISelection[],
  model: MonacoModelBoundsLike
): ISelection[] | null {
  if (getLiveMonacoModelLineCount(model) < 1 || selections.length === 0) {
    return null
  }
  return selections.map((sel) => {
    const start = clampPositionToModel(model, {
      lineNumber: sel.selectionStartLineNumber,
      column: sel.selectionStartColumn
    })
    const pos = clampPositionToModel(model, {
      lineNumber: sel.positionLineNumber,
      column: sel.positionColumn
    })
    return {
      selectionStartLineNumber: start.lineNumber,
      selectionStartColumn: start.column,
      positionLineNumber: pos.lineNumber,
      positionColumn: pos.column
    }
  })
}

/** Clamps cursor & viewport anchor positions in a cached Monaco view state against the live model's line bounds. */
export function sanitizeMonacoViewState(
  viewState: editor.ICodeEditorViewState,
  model: MonacoModelBoundsLike
): editor.ICodeEditorViewState | null {
  if (getLiveMonacoModelLineCount(model) < 1) {
    return null
  }
  const nextCursorState = Array.isArray(viewState.cursorState)
    ? viewState.cursorState.map((cursor) => ({
        ...cursor,
        selectionStart: clampPositionToModel(model, cursor.selectionStart),
        position: clampPositionToModel(model, cursor.position)
      }))
    : viewState.cursorState
  const nextViewState = viewState.viewState
    ? {
        ...viewState.viewState,
        ...(viewState.viewState.firstPosition
          ? { firstPosition: clampPositionToModel(model, viewState.viewState.firstPosition) }
          : {})
      }
    : viewState.viewState
  return {
    ...viewState,
    cursorState: nextCursorState,
    viewState: nextViewState
  }
}

type MonacoViewStateTrackingParams = {
  editorInstance: editor.IStandaloneCodeEditor
  fileIdRef: MutableRefObject<string>
  viewStateKey: string
  scrollThrottleTimerRef: MutableRefObject<ReturnType<typeof setTimeout> | null>
  setEditorCursorLine: (fileId: string, line: number) => void
  trackCursorColumnAndIndent?: boolean
}

function editorViewStateKey(
  editorInstance: editor.IStandaloneCodeEditor,
  viewStateKey: string
): string | null {
  const model = editorInstance.getModel()
  if (!model || (typeof model.isDisposed === 'function' && model.isDisposed())) {
    return null
  }
  return JSON.stringify([viewStateKey, model.uri.toString()])
}

export function installMonacoViewStateTracking(params: MonacoViewStateTrackingParams): {
  cursorPositionSub: { dispose: () => void }
  scrollStateSub: { dispose: () => void }
} {
  const {
    editorInstance,
    fileIdRef,
    viewStateKey,
    scrollThrottleTimerRef,
    setEditorCursorLine,
    trackCursorColumnAndIndent
  } = params

  const pos = editorInstance.getPosition()
  if (pos) {
    setEditorCursorLine(fileIdRef.current, pos.lineNumber)
    if (trackCursorColumnAndIndent) {
      useAppStore.getState().setEditorCursorColumn(fileIdRef.current, pos.column)
    }
  }
  const model = editorInstance.getModel()
  if (model && trackCursorColumnAndIndent) {
    const opts = model.getOptions()
    useAppStore.getState().setEditorIndentation(fileIdRef.current, {
      insertSpaces: opts.insertSpaces,
      tabSize: opts.tabSize
    })
  }
  const modelOptionsSub =
    model && trackCursorColumnAndIndent
      ? model.onDidChangeOptions(() => {
          const opts = model.getOptions()
          useAppStore.getState().setEditorIndentation(fileIdRef.current, {
            insertSpaces: opts.insertSpaces,
            tabSize: opts.tabSize
          })
        })
      : null
  const cursorSub = editorInstance.onDidChangeCursorPosition((e) => {
    setEditorCursorLine(fileIdRef.current, e.position.lineNumber)
    if (trackCursorColumnAndIndent) {
      useAppStore.getState().setEditorCursorColumn(fileIdRef.current, e.position.column)
    }
  })
  const cursorPositionSub = {
    dispose: () => {
      cursorSub.dispose()
      modelOptionsSub?.dispose()
    }
  }

  // Why: only the resting scroll position matters, so trailing-throttle writes (~150ms) instead of writing every 60fps frame.
  const scrollStateSub = editorInstance.onDidScrollChange((e) => {
    if (scrollThrottleTimerRef.current !== null) {
      clearTimeout(scrollThrottleTimerRef.current)
    }
    scrollThrottleTimerRef.current = setTimeout(() => {
      setWithLRU(scrollTopCache, viewStateKey, e.scrollTop)
      scrollThrottleTimerRef.current = null
    }, 150)
  })

  return { cursorPositionSub, scrollStateSub }
}

export function restoreMonacoViewState(
  editorInstance: editor.IStandaloneCodeEditor,
  viewStateKey: string,
  canFocus?: () => boolean
): void {
  const cacheKey = editorViewStateKey(editorInstance, viewStateKey)
  const savedViewState = cacheKey === null ? undefined : editorViewStateCache.get(cacheKey)
  const savedSelections = editorSelectionCache.get(viewStateKey)
  const savedScrollTop = scrollTopCache.get(viewStateKey)
  if (savedViewState || savedScrollTop !== undefined || savedSelections) {
    // Why: Monaco renders synchronously so one RAF suffices; focus inside it to avoid a scroll-0 flash before restore.
    requestAnimationFrame(() => {
      const liveModel = editorInstance.getModel()
      if (!liveModel || getLiveMonacoModelLineCount(liveModel) < 1) {
        return
      }
      if (cacheKey !== null && editorViewStateKey(editorInstance, viewStateKey) !== cacheKey) {
        return
      }
      try {
        if (savedViewState) {
          const clampedState = sanitizeMonacoViewState(savedViewState, liveModel)
          if (clampedState) {
            editorInstance.restoreViewState(clampedState)
          }
        } else {
          if (savedSelections) {
            const clampedSelections = sanitizeMonacoSelections(savedSelections, liveModel)
            if (clampedSelections) {
              editorInstance.setSelections(clampedSelections)
            }
          }
          if (savedScrollTop !== undefined) {
            editorInstance.setScrollTop(savedScrollTop)
          }
        }
        if (canFocus?.() !== false) {
          editorInstance.focus()
        }
      } catch {
        // Editor or model may dispose concurrently during rapid tab/diff transitions.
      }
    })
  } else if (canFocus?.() !== false) {
    editorInstance.focus()
  }
}

// Accept the ref so effect cleanup can read the current instance without violating ref-in-cleanup lint.
export function snapshotMonacoViewState(
  editorRef: MutableRefObject<editor.IStandaloneCodeEditor | null>,
  viewStateKey: string
): void {
  const ed = editorRef.current
  if (ed) {
    const model = ed.getModel()
    if (!model || getLiveMonacoModelLineCount(model) < 1) {
      return
    }
    const cacheKey = editorViewStateKey(ed, viewStateKey)
    const viewState = ed.saveViewState()
    if (cacheKey !== null && viewState) {
      setWithLRU(editorViewStateCache, cacheKey, viewState)
    }
    setWithLRU(scrollTopCache, viewStateKey, ed.getScrollTop())
    const selections = ed.getSelections()
    if (selections) {
      setWithLRU(editorSelectionCache, viewStateKey, selections)
    }
  }
}
