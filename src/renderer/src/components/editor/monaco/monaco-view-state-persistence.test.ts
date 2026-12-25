// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clampMonacoLineNumber,
  restoreMonacoViewState,
  safeMonacoLineMaxColumn,
  sanitizeMonacoSelections,
  sanitizeMonacoViewState
} from './monaco-view-state-persistence'
import {
  editorSelectionCache,
  editorViewStateCache,
  scrollTopCache
} from '@/components/editor/model-lifetime/retention/editor-view-state-cache'

describe('Monaco view-state persistence & lineNumber clamping (R2-29)', () => {
  beforeEach(() => {
    editorViewStateCache.clear()
    editorSelectionCache.clear()
    scrollTopCache.clear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('clamps line numbers against live model bounds and short-circuits on 0-line or disposed models', () => {
    const emptyModel = { getLineCount: () => 0, getLineMaxColumn: () => 1 }
    const disposedModel = {
      isDisposed: () => true,
      getLineCount: () => 50,
      getLineMaxColumn: () => 10
    }
    const shortModel = {
      isDisposed: () => false,
      getLineCount: () => 3,
      getLineMaxColumn: (ln: number) => {
        if (ln < 1 || ln > 3) {
          throw new Error('Illegal value for lineNumber')
        }
        return ln * 4
      }
    }

    expect(clampMonacoLineNumber(null, 5)).toBeNull()
    expect(clampMonacoLineNumber(emptyModel, 1)).toBeNull()
    expect(clampMonacoLineNumber(disposedModel, 10)).toBeNull()
    expect(clampMonacoLineNumber(shortModel, 0)).toBe(1)
    expect(clampMonacoLineNumber(shortModel, -7)).toBe(1)
    expect(clampMonacoLineNumber(shortModel, 99)).toBe(3)
    expect(clampMonacoLineNumber(shortModel, Number.NaN)).toBe(1)

    expect(safeMonacoLineMaxColumn(emptyModel, 10)).toBe(1)
    expect(safeMonacoLineMaxColumn(disposedModel, 10)).toBe(1)
    expect(safeMonacoLineMaxColumn(shortModel, 99)).toBe(12)
  })

  it('clamps out-of-range cached viewState and selections when restored onto a shrunk or 0-line model', () => {
    const rafCallbacks: FrameRequestCallback[] = []
    vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((cb) => {
      rafCallbacks.push(cb)
      return rafCallbacks.length
    })

    const shrunkModel = {
      uri: { toString: () => 'file:///repo/shrunk.ts' },
      isDisposed: () => false,
      getLineCount: () => 4,
      getLineMaxColumn: (ln: number) => {
        if (ln < 1 || ln > 4) {
          throw new Error('Illegal value for lineNumber')
        }
        return 10
      }
    }
    const restoredViewStates: unknown[] = []
    const editorInstance = {
      getModel: () => shrunkModel,
      restoreViewState: (vs: unknown) => restoredViewStates.push(vs),
      setSelections: vi.fn(),
      setScrollTop: vi.fn(),
      focus: vi.fn()
    }

    const cacheKey = JSON.stringify(['view-1', 'file:///repo/shrunk.ts'])
    editorViewStateCache.set(cacheKey, {
      cursorState: [
        {
          inSelectionMode: false,
          selectionStart: { lineNumber: 80, column: 25 },
          position: { lineNumber: 80, column: 25 }
        }
      ],
      viewState: {
        scrollLeft: 0,
        firstPosition: { lineNumber: 75, column: 1 },
        firstPositionDeltaTop: 0
      },
      contributionsState: {}
    } as never)

    restoreMonacoViewState(editorInstance as never, 'view-1')
    expect(rafCallbacks).toHaveLength(1)
    expect(() => rafCallbacks[0]!(0)).not.toThrow()
    expect(restoredViewStates).toHaveLength(1)
    expect(restoredViewStates[0]).toMatchObject({
      cursorState: [
        {
          selectionStart: { lineNumber: 4, column: 10 },
          position: { lineNumber: 4, column: 10 }
        }
      ],
      viewState: {
        firstPosition: { lineNumber: 4, column: 1 }
      }
    })

    // Sanitize helpers return null for empty models without throwing.
    const emptyModel = { getLineCount: () => 0, getLineMaxColumn: () => 1 }
    expect(
      sanitizeMonacoViewState(restoredViewStates[0] as never, emptyModel)
    ).toBeNull()
    expect(
      sanitizeMonacoSelections(
        [
          {
            selectionStartLineNumber: 10,
            selectionStartColumn: 1,
            positionLineNumber: 12,
            positionColumn: 1
          }
        ],
        emptyModel
      )
    ).toBeNull()
  })
})
