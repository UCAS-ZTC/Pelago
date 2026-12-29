// @vitest-environment happy-dom
// Frontend regression test for R1-47: MonacoInlineRewriteWidget preserves global default model while providers are still loading.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { MonacoInlineDiffReviewOverlay } from './MonacoInlineDiffReviewOverlay'
import { MonacoInlineRewriteWidget } from './MonacoInlineRewriteWidget'

vi.mock('@/lib/editor/monaco/monaco-setup', async () => ({
  monaco: await import('monaco-editor/esm/vs/editor/editor.api.js')
}))

vi.mock('@/components/bots/use-model-fabric-providers', () => ({
  useModelFabricProviders: () => ({
    providers: [],
    routeGroups: [],
    loading: true,
    unsupported: false,
    reload: vi.fn()
  })
}))

function createMinimalEditor(initialLayout?: { width: number; contentLeft: number; contentWidth: number }) {
  const container = document.createElement('div')
  document.body.append(container)
  let layout = initialLayout ?? { width: 800, contentLeft: 60, contentWidth: 740 }
  const layoutListeners = new Set<(info: typeof layout) => void>()
  return {
    getContainerDomNode: () => container,
    getLayoutInfo: () => layout,
    onDidLayoutChange: (cb: (info: typeof layout) => void) => {
      layoutListeners.add(cb)
      return { dispose: () => layoutListeners.delete(cb) }
    },
    emitLayoutChange: (next: typeof layout) => {
      layout = next
      for (const listener of layoutListeners) {
        listener(next)
      }
    },
    addContentWidget: (widget: { getDomNode: () => HTMLElement }) => {
      container.append(widget.getDomNode())
    },
    layoutContentWidget: vi.fn(),
    removeContentWidget: (widget: { getDomNode: () => HTMLElement }) => {
      widget.getDomNode().remove()
    }
  }
}

describe('R1-47 MonacoInlineRewriteWidget loading-period defaultModelFabric fallback', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useAppStore.setState({
      settings: {
        ...useAppStore.getState().settings,
        pelagoDefaultModelFabric: { providerId: 'prov-gm', modelId: 'gm-default' }
      } as never
    })
  })

  afterEach(() => {
    cleanup()
    document.body.replaceChildren()
  })

  it('passes pelagoDefaultModelFabric to onSubmit when the user submits immediately while providers are still loading', () => {
    const onSubmit = vi.fn()
    const fakeEditor = createMinimalEditor()

    render(
      <MonacoInlineRewriteWidget
        editor={fakeEditor as never}
        visible
        anchorLine={1}
        streaming={false}
        errorMessage={null}
        onSubmit={onSubmit}
        onStop={vi.fn()}
        onCancel={vi.fn()}
      />
    )

    const textarea = screen.getByLabelText('AI inline rewrite instruction')
    fireEvent.change(textarea, { target: { value: 'Add JSDoc' } })
    fireEvent.keyDown(textarea, { key: 'Enter', shiftKey: false })

    expect(onSubmit).toHaveBeenCalledTimes(1)
    expect(onSubmit).toHaveBeenCalledWith('Add JSDoc', {
      providerId: 'prov-gm',
      modelId: 'gm-default'
    })
  })

  it('[R3-10] clamps widget width to editor contentWidth - 24 at 1100x760 and updates cleanly on editor resize', () => {
    const fakeEditor = createMinimalEditor({ width: 472, contentLeft: 67, contentWidth: 405 })
    render(
      <MonacoInlineRewriteWidget
        editor={fakeEditor as never}
        visible
        anchorLine={1}
        streaming={false}
        errorMessage={null}
        onSubmit={vi.fn()}
        onStop={vi.fn()}
        onCancel={vi.fn()}
      />
    )

    const widget = document.querySelector('[data-slot="pelago-inline-rewrite-widget"]') as HTMLElement
    expect(widget).toBeTruthy()
    // At 1100x760 with Explorer + AI sidebar open (contentWidth = 405), width must clamp to 381px (67 + 381 = 448 <= 472).
    expect(widget.style.width).toBe('381px')
    expect(Number.parseInt(widget.style.width, 10)).toBeLessThanOrEqual(405 - 24)

    // Narrowing further keeps the widget strictly inside the editor pane.
    act(() => {
      fakeEditor.emitLayoutChange({ width: 400, contentLeft: 60, contentWidth: 340 })
    })
    expect(widget.style.width).toBe('316px')
    expect(fakeEditor.layoutContentWidget).toHaveBeenCalled()

    // Expanding editor pane restores preferred 430px cap.
    act(() => {
      fakeEditor.emitLayoutChange({ width: 900, contentLeft: 60, contentWidth: 840 })
    })
    expect(widget.style.width).toBe('430px')
  })

  it('[R3-10] keeps diff review bar hunk counter single-line (whitespace-nowrap shrink-0) on narrow viewports', () => {
    render(
      <MonacoInlineDiffReviewOverlay
        editor={null}
        hunks={[
          {
            id: 'h0',
            index: 0,
            originalLines: ['a'],
            newLines: ['b'],
            afterLineNumber: 0,
            newStartLine: 1,
            newEndLine: 1,
            status: 'pending'
          }
        ]}
        activeHunkIndex={0}
        streaming={false}
        onAcceptHunk={vi.fn()}
        onRejectHunk={vi.fn()}
        onAcceptAll={vi.fn()}
        onRejectAll={vi.fn()}
        onNavigateHunk={vi.fn()}
      />
    )
    const counter = screen.getByText('1 / 1')
    expect(counter.className).toContain('whitespace-nowrap')
    expect(counter.className).toContain('shrink-0')
  })
})
