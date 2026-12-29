// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { useEffect, useRef } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { PelagoIdeAgentPanel } from '@/pelago-shell/PelagoIdeAgentPanel'
import {
  getPelagoIdeActiveThread,
  resetPelagoIdeAgentSessionRegistryForTest,
  setPelagoIdeAgentSession,
  syncPelagoIdeOwnedSessionsFromSnapshot
} from '@/pelago-shell/pelago-ide-agent-session-registry'
import { projectLocalStructuredSessionTabs } from '@/runtime/local-structured-session-tabs-sync/snapshot-projection'
import { buildMirroredAgentTabs } from '@/runtime/web-session-tabs-sync/tab-projection/terminal-surfaces'
import { useAppStore } from '@/store/index'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import MonacoEditor from '../monaco/MonacoEditor'
import { InlineRewriteHost } from './InlineRewriteHost'

const mocks = vi.hoisted(() => ({
  callRuntimeRpc: vi.fn().mockResolvedValue({ ok: true, cancelled: true }),
  subscribeRuntimeRpc: vi.fn(),
  latestMountedHarness: null as ReturnType<typeof createModelUndoMonacoHarness> | null,
  mountedEditors: [] as ReturnType<typeof createModelUndoMonacoHarness>[],
  providers: [
    {
      id: 'deepseek',
      label: 'DeepSeek',
      presetId: 'deepseek',
      protocol: 'openai-chat',
      baseUrl: 'https://api.deepseek.com/v1',
      authHeaderMode: 'bearer',
      enabled: true,
      keys: [{ keyId: 'k1', label: 'Key 1', maskedTail: '...1234', enabled: true, order: 0, addedAt: 1 }],
      models: [{ id: 'deepseek-chat', displayName: 'DeepSeek Chat', enabled: true }],
      failover: { cooldownMs: 60_000, maxAttempts: 3 },
      createdAt: 1,
      updatedAt: 1
    }
  ]
}))

vi.mock('@/lib/editor/monaco/monaco-setup', async () => ({
  monaco: await import('monaco-editor/esm/vs/editor/editor.api.js')
}))

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: mocks.callRuntimeRpc
}))

vi.mock('@/runtime/rpc/subscriptions/runtime-rpc-subscribe', () => ({
  subscribeRuntimeRpc: mocks.subscribeRuntimeRpc
}))

vi.mock('@/components/bots/use-model-fabric-providers', () => ({
  useModelFabricProviders: () => ({
    providers: mocks.providers,
    routeGroups: [],
    loading: false,
    unsupported: false,
    reload: vi.fn()
  })
}))

vi.mock('../contextual-copy/useContextualCopySetup', () => ({
  useContextualCopySetup: () => ({ setupCopy: vi.fn(), toastNode: null })
}))

vi.mock('../blame/use-monaco-git-blame', () => ({
  useMonacoGitBlame: () => {}
}))

vi.mock('@/components/native-chat/NativeChatView', () => ({
  default: (props: { sessionId: string; tabId: string }) => (
    <div
      data-testid="mock-native-chat-view"
      data-session-id={props.sessionId}
      data-tab-id={props.tabId}
    />
  )
}))

vi.mock('@/components/native-chat/composer/editor/native-chat-composer-editor-owner', () => ({
  NativeChatComposerEditorOwner: ({ children }: { children: React.ReactNode }) => <>{children}</>
}))

vi.mock('@/components/native-chat/host-access/native-chat-host-outage-owner', () => ({
  NativeChatHostOutageOwner: ({ children }: { children: React.ReactNode }) => <>{children}</>
}))

vi.mock('@/components/native-chat/pane/ownership/native-chat-pane-lifetime', () => ({
  NativeChatPaneLifetime: ({ children }: { children: React.ReactNode }) => <>{children}</>
}))

vi.mock('@/components/native-chat/pane/ownership/native-chat-view-memory', () => ({
  NativeChatViewTabContext: ({ children }: { children: React.ReactNode }) => <>{children}</>
}))

vi.mock('@/components/ui/activity-portal-container', () => ({
  ActivityPortalContainer: ({ children }: { children: React.ReactNode }) => <>{children}</>
}))

vi.mock('@monaco-editor/react', async () => {
  const monacoApi = await import('monaco-editor/esm/vs/editor/editor.api.js')
  function MockMonacoReactEditor(props: {
    defaultValue?: string
    onMount?: (editor: unknown, monaco: unknown) => void
    beforeMount?: (monaco: unknown) => void
  }) {
    const propsRef = useRef(props)
    propsRef.current = props
    useEffect(() => {
      const p = propsRef.current
      p.beforeMount?.(monacoApi)
      const harness = createModelUndoMonacoHarness((p.defaultValue ?? '').split('\n'))
      mocks.latestMountedHarness = harness
      mocks.mountedEditors.push(harness)
      p.onMount?.(harness, monacoApi)
    }, [])
    return <div data-testid="mock-monaco-react-editor" />
  }
  return { default: MockMonacoReactEditor }
})

type FakeEdit = {
  range: { startLineNumber: number; startColumn: number; endLineNumber: number; endColumn: number }
  text: string
}

function createModelUndoMonacoHarness(initialLines: string[]) {
  let lines = [...initialLines]
  const undoStack: string[][] = []
  let currentGroup: string[] | null = null
  const contentListeners = new Set<(e: { changes: { range: { startLineNumber: number; endLineNumber: number }; text: string }[] }) => void>()
  const modelListeners = new Set<() => void>()
  const disposeListeners = new Set<() => void>()
  let modelUri = 'file:///repo/challenger.ts'
  const actions: { id: string; label: string; keybindings?: number[]; precondition?: string; run: () => void }[] = []
  const widgets = new Map<string, { getId: () => string; getDomNode: () => HTMLElement; getPosition: () => { position?: { lineNumber: number; column: number } } | null }>()
  const zones = new Map<string, { afterLineNumber: number; heightInLines: number; domNode: HTMLElement }>()
  let zoneSeq = 0
  let latestDecorations: { range: { startLineNumber: number; endLineNumber: number }; options: unknown }[] = []
  let selection = { startLineNumber: 1, startColumn: 1, endLineNumber: lines.length, endColumn: (lines.at(-1)?.length ?? 0) + 1, isEmpty: () => false }
  let position = { lineNumber: 1, column: 1 }
  const containerNode = document.createElement('div')
  document.body.append(containerNode)

  const getOffset = (lineNumber: number, column: number): number => {
    let offset = 0
    for (let i = 0; i < lineNumber - 1; i += 1) {
      offset += (lines[i]?.length ?? 0) + 1
    }
    return offset + Math.max(0, column - 1)
  }

  const fakeModel = {
    uri: { toString: () => modelUri },
    getEOL: () => '\n',
    getLineCount: () => lines.length,
    getLineMaxColumn: (lineNumber: number) => (lines[lineNumber - 1]?.length ?? 0) + 1,
    getValue: () => lines.join('\n'),
    getValueInRange: (r: { startLineNumber: number; startColumn: number; endLineNumber: number; endColumn: number }) => {
      const full = lines.join('\n')
      return full.slice(getOffset(r.startLineNumber, r.startColumn), getOffset(r.endLineNumber, r.endColumn))
    },
    pushStackElement: () => {
      if (currentGroup !== null) {
        undoStack.push(currentGroup)
        currentGroup = null
      }
    },
    pushEditOperations: (_sel: unknown, edits: FakeEdit[]) => {
      if (currentGroup === null) {
        currentGroup = [...lines]
      }
      const changes: { range: { startLineNumber: number; endLineNumber: number }; text: string }[] = []
      for (const edit of edits) {
        const full = lines.join('\n')
        const startOff = getOffset(edit.range.startLineNumber, edit.range.startColumn)
        const endOff = getOffset(edit.range.endLineNumber, edit.range.endColumn)
        const next = full.slice(0, startOff) + edit.text + full.slice(endOff)
        lines = next.split('\n')
        changes.push({ range: { startLineNumber: edit.range.startLineNumber, endLineNumber: edit.range.endLineNumber }, text: edit.text })
      }
      for (const listener of contentListeners) {
        listener({ changes })
      }
      return null
    },
    undo: () => {
      if (currentGroup !== null) {
        undoStack.push(currentGroup)
        currentGroup = null
      }
      const prev = undoStack.pop()
      if (prev) {
        lines = [...prev]
      }
    },
    getValueLength: () => lines.join('\n').length,
    getOptions: () => ({ tabSize: 2, insertSpaces: true }),
    setValue: (v: string) => { lines = v.split('\n') },
    onDidChangeOptions: () => ({ dispose: () => {} }),
    isDisposed: () => false,
    getLanguageId: () => 'typescript',
    getModeId: () => 'typescript'
  }

  const fakeEditor = {
    getModel: () => fakeModel,
    getValue: () => fakeModel.getValue(),
    getSelection: () => selection,
    getSelections: () => [selection],
    setSelection: (next: typeof selection) => { selection = next },
    getPosition: () => position,
    setPosition: (next: typeof position) => { position = next },
    revealLineInCenter: vi.fn(),
    focus: vi.fn(),
    hasTextFocus: () => false,
    getContainerDomNode: () => containerNode,
    getOption: () => 20,
    getLayoutInfo: () => ({ contentLeft: 40, height: 400 }),
    getContentHeight: () => lines.length * 20,
    getScrollTop: () => 0,
    getScrollLeft: () => 0,
    getScrolledVisiblePosition: () => ({ left: 0, top: 0, height: 20 }),
    updateOptions: vi.fn(),
    saveViewState: () => null,
    restoreViewState: vi.fn(),
    addCommand: vi.fn(),
    pushUndoStop: () => fakeModel.pushStackElement(),
    undo: () => fakeModel.undo(),
    trigger: (_src: string, handlerId: string) => {
      if (handlerId === 'undo') { fakeModel.undo() }
    },
    addAction: (spec: (typeof actions)[number]) => {
      actions.push(spec)
      return {
        dispose: () => {
          const idx = actions.indexOf(spec)
          if (idx !== -1) { actions.splice(idx, 1) }
        }
      }
    },
    addContentWidget: (widget: { getId: () => string; getDomNode: () => HTMLElement; getPosition: () => { position?: { lineNumber: number; column: number } } | null }) => {
      widgets.set(widget.getId(), widget)
      containerNode.append(widget.getDomNode())
    },
    layoutContentWidget: vi.fn(),
    removeContentWidget: (widget: { getId: () => string; getDomNode: () => HTMLElement }) => {
      widgets.delete(widget.getId())
      widget.getDomNode().remove()
    },
    changeViewZones: (cb: (accessor: { addZone: (z: { afterLineNumber: number; heightInLines: number; domNode: HTMLElement }) => string; removeZone: (id: string) => void }) => void) => {
      cb({
        addZone: (z) => {
          const id = `zone-${++zoneSeq}`
          zones.set(id, z)
          containerNode.append(z.domNode)
          return id
        },
        removeZone: (id) => {
          const z = zones.get(id)
          z?.domNode.remove()
          zones.delete(id)
        }
      })
    },
    createDecorationsCollection: (initial: { range: { startLineNumber: number; endLineNumber: number }; options: unknown }[]) => {
      latestDecorations = initial
      return { clear: () => { latestDecorations = [] } }
    },
    onDidChangeModelContent: (fn: (e: { changes: { range: { startLineNumber: number; endLineNumber: number }; text: string }[] }) => void) => {
      contentListeners.add(fn)
      return { dispose: () => contentListeners.delete(fn) }
    },
    onDidChangeModel: (fn: () => void) => {
      modelListeners.add(fn)
      return { dispose: () => modelListeners.delete(fn) }
    },
    onDidDispose: (fn: () => void) => {
      disposeListeners.add(fn)
      return { dispose: () => disposeListeners.delete(fn) }
    },
    onDidChangeCursorPosition: () => ({ dispose: () => {} }),
    onDidScrollChange: () => ({ dispose: () => {} }),
    onDidBlurEditorWidget: () => ({ dispose: () => {} }),
    onDidFocusEditorWidget: () => ({ dispose: () => {} }),
    onMouseDown: () => ({ dispose: () => {} }),
    onDidContentSizeChange: () => ({ dispose: () => {} }),
    emitExternalEdit: (range: { startLineNumber: number; startColumn: number; endLineNumber: number; endColumn: number }, text: string) => {
      fakeModel.pushEditOperations([], [{ range, text }])
    },
    getLines: () => [...lines],
    getActions: () => actions,
    getWidgets: () => widgets,
    getZones: () => zones,
    getDecorations: () => latestDecorations
  }

  return fakeEditor
}

const initialStoreState = useAppStore.getState()

describe('R4-1C Inline Rewrite Challenger (Multi-Hunk, Undo, Conflict, Guards)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.latestMountedHarness = null
    mocks.mountedEditors.length = 0
    useAppStore.setState(initialStoreState, true)
    useAppStore.setState({
      settings: {
        ...useAppStore.getState().settings,
        pelagoDefaultModelFabric: { providerId: 'deepseek', modelId: 'deepseek-chat' }
      } as never
    })
  })

  afterEach(() => {
    cleanup()
    document.body.replaceChildren()
    resetPelagoIdeAgentSessionRegistryForTest()
    useAppStore.setState(initialStoreState, true)
  })

  it('1. Multi-hunk offset: rejecting hunk 1 shifts hunk 2 line numbers/widgets accurately and rejecting hunk 2 mutates ONLY hunk 2', async () => {
    let streamHandlers: { onEvent: (e: unknown) => void } | null = null
    mocks.subscribeRuntimeRpc.mockImplementation(async (_t, _m, _p, handlers) => {
      streamHandlers = handlers
      return { unsubscribe: vi.fn() }
    })

    const originalLines = ['header', 'oldA1', 'oldA2', 'mid1', 'mid2', 'oldB1', 'oldB2', 'footer']
    const editor = createModelUndoMonacoHarness(originalLines)
    render(<InlineRewriteHost editor={editor as never} filePath="/repo/a.ts" language="typescript" enabled />)

    const action = editor.getActions().find((a) => a.id === 'pelago.inlineRewrite')!
    act(() => { action.run() })
    const textarea = await screen.findByLabelText('AI inline rewrite instruction')
    fireEvent.change(textarea, { target: { value: 'Rewrite A and B' } })
    fireEvent.keyDown(textarea, { key: 'Enter', shiftKey: false })
    await waitFor(() => expect(streamHandlers).not.toBeNull())

    // Hunk 0 replaces oldA1..oldA2 (2 lines) with 4 lines (+2 net shift)
    // Hunk 1 replaces oldB1..oldB2 (2 lines) with 1 line (-1 net shift)
    act(() => {
      streamHandlers!.onEvent({
        type: 'done',
        text: ['header', 'newA1', 'newA2', 'newA3', 'newA4', 'mid1', 'mid2', 'newB1', 'footer'].join('\n')
      })
    })

    await waitFor(() => expect(screen.getByText('1 / 2')).toBeTruthy())
    // Before rejecting hunk 0, hunk 1 widget is anchored at line 8 ('newB1').
    expect(editor.getWidgets().get('pelago.inlineRewrite.hunk.hunk-1')?.getPosition()?.position?.lineNumber).toBe(8)
    expect(editor.getDecorations().map((d) => [d.range.startLineNumber, d.range.endLineNumber])).toEqual([
      [2, 5],
      [8, 8]
    ])

    // Reject hunk 0 -> removes 2 net lines -> hunk 1 shifts from line 8 to line 6.
    const rejectBtn0 = editor.getWidgets().get('pelago.inlineRewrite.hunk.hunk-0')?.getDomNode().querySelector('button[data-inline-rewrite-action="reject"]') as HTMLButtonElement
    act(() => { rejectBtn0.click() })

    expect(editor.getLines()).toEqual(['header', 'oldA1', 'oldA2', 'mid1', 'mid2', 'newB1', 'footer'])
    expect(editor.getWidgets().get('pelago.inlineRewrite.hunk.hunk-1')?.getPosition()?.position?.lineNumber).toBe(6)
    expect(editor.getDecorations().map((d) => [d.range.startLineNumber, d.range.endLineNumber])).toEqual([[6, 6]])
    expect([...editor.getZones().values()].map((z) => z.afterLineNumber)).toEqual([5])

    // Reject hunk 1 -> mutates ONLY hunk 1 (line 6 -> oldB1, oldB2), restoring full original text.
    const rejectBtn1 = editor.getWidgets().get('pelago.inlineRewrite.hunk.hunk-1')?.getDomNode().querySelector('button[data-inline-rewrite-action="reject"]') as HTMLButtonElement
    act(() => { rejectBtn1.click() })

    expect(editor.getLines()).toEqual(originalLines)
    expect(editor.getZones().size).toBe(0)
    expect(editor.getDecorations()).toHaveLength(0)
  })

  it('2. Multi-hunk pure addition + pure deletion: rejecting pure-addition hunk 1 shifts pure-deletion hunk 2 accurately', async () => {
    let streamHandlers: { onEvent: (e: unknown) => void } | null = null
    mocks.subscribeRuntimeRpc.mockImplementation(async (_t, _m, _p, handlers) => {
      streamHandlers = handlers
      return { unsubscribe: vi.fn() }
    })

    const editor = createModelUndoMonacoHarness(['keep1', 'keep2', 'del1', 'del2', 'keep3'])
    render(<InlineRewriteHost editor={editor as never} filePath="/repo/b.ts" language="typescript" enabled />)
    act(() => { editor.getActions().find((a) => a.id === 'pelago.inlineRewrite')!.run() })
    const textarea = await screen.findByLabelText('AI inline rewrite instruction')
    fireEvent.change(textarea, { target: { value: 'add top, delete bottom' } })
    fireEvent.keyDown(textarea, { key: 'Enter', shiftKey: false })
    await waitFor(() => expect(streamHandlers).not.toBeNull())

    act(() => {
      streamHandlers!.onEvent({
        type: 'done',
        text: ['keep1', 'added1', 'added2', 'keep2', 'keep3'].join('\n')
      })
    })
    await waitFor(() => expect(screen.getByText('1 / 2')).toBeTruthy())

    // Hunk 0: pure addition at lines 2..3; Hunk 1: pure deletion after line 4.
    expect([...editor.getZones().values()].map((z) => z.afterLineNumber)).toEqual([4])
    expect(editor.getWidgets().get('pelago.inlineRewrite.hunk.hunk-1')?.getPosition()?.position?.lineNumber).toBe(5)

    // Reject Hunk 0 -> removes added1..added2 -> Hunk 1 shifts from afterLineNumber 4 -> 2, anchor 5 -> 3.
    const reject0 = editor.getWidgets().get('pelago.inlineRewrite.hunk.hunk-0')?.getDomNode().querySelector('button[data-inline-rewrite-action="reject"]') as HTMLButtonElement
    act(() => { reject0.click() })
    expect(editor.getLines()).toEqual(['keep1', 'keep2', 'keep3'])
    expect([...editor.getZones().values()].map((z) => z.afterLineNumber)).toEqual([2])
    expect(editor.getWidgets().get('pelago.inlineRewrite.hunk.hunk-1')?.getPosition()?.position?.lineNumber).toBe(3)

    // Accept Hunk 1 -> keeps deletion and clears overlays without touching keep1/keep2/keep3.
    const accept1 = editor.getWidgets().get('pelago.inlineRewrite.hunk.hunk-1')?.getDomNode().querySelector('button[data-inline-rewrite-action="accept"]') as HTMLButtonElement
    act(() => { accept1.click() })
    expect(editor.getLines()).toEqual(['keep1', 'keep2', 'keep3'])
    expect(editor.getZones().size).toBe(0)
  })

  it('3. Accept All after multi-chunk streaming commits one undo group so model.undo() restores full original text cleanly', async () => {
    let streamHandlers: { onEvent: (e: unknown) => void } | null = null
    mocks.subscribeRuntimeRpc.mockImplementation(async (_t, _m, _p, handlers) => {
      streamHandlers = handlers
      return { unsubscribe: vi.fn() }
    })

    const originalLines = ['const a = 1', 'const b = 2', 'const c = 3']
    const editor = createModelUndoMonacoHarness(originalLines)
    render(<InlineRewriteHost editor={editor as never} filePath="/repo/c.ts" language="typescript" enabled />)

    act(() => { editor.getActions().find((a) => a.id === 'pelago.inlineRewrite')!.run() })
    const textarea = await screen.findByLabelText('AI inline rewrite instruction')
    fireEvent.change(textarea, { target: { value: 'Bump all values' } })
    fireEvent.keyDown(textarea, { key: 'Enter', shiftKey: false })
    await waitFor(() => expect(streamHandlers).not.toBeNull())

    act(() => {
      streamHandlers!.onEvent({ type: 'delta', event: 'pelago.ide.inlineRewriteDelta', delta: 'const a = 10\n', text: 'const a = 10\n' })
    })
    act(() => {
      streamHandlers!.onEvent({ type: 'delta', event: 'pelago.ide.inlineRewriteDelta', delta: 'const b = 20\n', text: 'const a = 10\nconst b = 20\n' })
    })
    act(() => {
      streamHandlers!.onEvent({ type: 'done', text: 'const a = 10\nconst b = 20\nconst c = 30' })
    })

    await waitFor(() => expect(screen.getByRole('button', { name: 'Accept All' })).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Accept All' }))

    expect(editor.getLines()).toEqual(['const a = 10', 'const b = 20', 'const c = 30'])
    expect(editor.getZones().size).toBe(0)
    expect(editor.getDecorations()).toHaveLength(0)

    // Single native model.undo() restores the full pre-rewrite text!
    editor.getModel()!.undo()
    expect(editor.getLines()).toEqual(originalLines)
  })

  it('4. Conflicting user edit inside active range during streaming cancels stream, cleans overlay, and preserves user edit (before & after delta), while above-range edits shift cleanly', async () => {
    let streamHandlers: { onEvent: (e: unknown) => void } | null = null
    const unsubscribe = vi.fn()
    mocks.subscribeRuntimeRpc.mockImplementation(async (_t, _m, _p, handlers) => {
      streamHandlers = handlers
      return { unsubscribe }
    })

    // Case A: Conflict AFTER delta 1 is applied.
    const editor = createModelUndoMonacoHarness(['line1', 'line2', 'line3'])
    render(<InlineRewriteHost editor={editor as never} filePath="/repo/conflict.ts" language="typescript" enabled />)
    const action = editor.getActions().find((a) => a.id === 'pelago.inlineRewrite')!

    act(() => { action.run() })
    const ta1 = await screen.findByLabelText('AI inline rewrite instruction')
    fireEvent.change(ta1, { target: { value: 'rewrite 1' } })
    fireEvent.keyDown(ta1, { key: 'Enter', shiftKey: false })
    await waitFor(() => expect(streamHandlers).not.toBeNull())

    act(() => {
      streamHandlers!.onEvent({ type: 'delta', text: 'ai1\nai2\nai3' })
    })
    expect(editor.getZones().size).toBe(1)

    act(() => {
      editor.emitExternalEdit({ startLineNumber: 2, startColumn: 1, endLineNumber: 2, endColumn: 4 }, 'user-wins-after-delta')
    })
    await waitFor(() =>
      expect(mocks.callRuntimeRpc).toHaveBeenCalledWith(
        { kind: 'local' },
        'pelago.ide.inlineRewriteCancel',
        expect.objectContaining({ requestId: expect.any(String) })
      )
    )
    expect(editor.getZones().size).toBe(0)
    expect(editor.getDecorations()).toHaveLength(0)
    expect(screen.queryByLabelText('AI inline rewrite instruction')).toBeNull()

    // Late stream events after abort must NOT touch user's edit.
    act(() => {
      streamHandlers!.onEvent({ type: 'done', text: 'corrupt1\ncorrupt2\ncorrupt3' })
    })
    expect(editor.getLines()[1]).toBe('user-wins-after-delta')

    // Case B: Conflict BEFORE first delta arrives.
    mocks.callRuntimeRpc.mockClear()
    streamHandlers = null
    editor.setSelection({ startLineNumber: 1, startColumn: 1, endLineNumber: 3, endColumn: 10, isEmpty: () => false })
    act(() => { action.run() })
    const ta2 = await screen.findByLabelText('AI inline rewrite instruction')
    fireEvent.change(ta2, { target: { value: 'rewrite 2' } })
    fireEvent.keyDown(ta2, { key: 'Enter', shiftKey: false })
    await waitFor(() => expect(streamHandlers).not.toBeNull())

    act(() => {
      editor.emitExternalEdit({ startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 4 }, 'user-before-delta')
    })
    await waitFor(() => expect(mocks.callRuntimeRpc).toHaveBeenCalledTimes(1))
    act(() => {
      streamHandlers!.onEvent({ type: 'done', text: 'late-overwrite' })
    })
    expect(editor.getLines()[0]).toBe('user-before-delta')

    // Case C: Non-conflicting edit ABOVE active range during streaming shifts target range cleanly without aborting.
    mocks.callRuntimeRpc.mockClear()
    streamHandlers = null
    const editorC = createModelUndoMonacoHarness(['top', 'ctx', 'targetA', 'targetB'])
    render(<InlineRewriteHost editor={editorC as never} filePath="/repo/shift.ts" language="typescript" enabled />)
    const actionC = editorC.getActions().find((a) => a.id === 'pelago.inlineRewrite')!
    editorC.setSelection({ startLineNumber: 3, startColumn: 1, endLineNumber: 4, endColumn: 8, isEmpty: () => false })

    act(() => { actionC.run() })
    const ta3 = await screen.findByLabelText('AI inline rewrite instruction')
    fireEvent.change(ta3, { target: { value: 'rewrite bottom' } })
    fireEvent.keyDown(ta3, { key: 'Enter', shiftKey: false })
    await waitFor(() => expect(streamHandlers).not.toBeNull())

    act(() => {
      streamHandlers!.onEvent({ type: 'delta', text: 'newA\ntargetB' })
    })
    act(() => {
      editorC.emitExternalEdit({ startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 4 }, 'top\ninsertedAbove')
    })
    expect(mocks.callRuntimeRpc).not.toHaveBeenCalled()

    act(() => {
      streamHandlers!.onEvent({ type: 'done', text: 'newA\nnewB' })
    })
    expect(editorC.getLines()).toEqual(['top', 'insertedAbove', 'ctx', 'newA', 'newB'])
  })

  it('5. Guards readOnly, passiveMirror, autoHeight MonacoEditor instances (and DiffViewer) from registering Mod+I / Alt+K', async () => {
    const monacoApi = await import('monaco-editor/esm/vs/editor/editor.api.js')
    const modI = monacoApi.KeyMod.CtrlCmd | monacoApi.KeyCode.KeyI
    const altK = monacoApi.KeyMod.Alt | monacoApi.KeyCode.KeyK

    const baseProps = {
      fileId: 'f-guard',
      filePath: '/repo/guard.ts',
      viewStateKey: 'vs-guard',
      relativePath: 'guard.ts',
      content: 'const x = 1',
      language: 'typescript',
      onContentChange: vi.fn(),
      onSave: vi.fn()
    }

    const { rerender, unmount } = render(<MonacoEditor {...baseProps} readOnly />)
    await waitFor(() => expect(mocks.latestMountedHarness).not.toBeNull())
    expect(mocks.latestMountedHarness!.getActions().some((a) => a.id === 'pelago.inlineRewrite')).toBe(false)

    rerender(<MonacoEditor {...baseProps} passiveMirror />)
    expect(mocks.latestMountedHarness!.getActions().some((a) => a.id === 'pelago.inlineRewrite')).toBe(false)

    rerender(<MonacoEditor {...baseProps} autoHeight />)
    expect(mocks.latestMountedHarness!.getActions().some((a) => a.id === 'pelago.inlineRewrite')).toBe(false)

    rerender(<MonacoEditor {...baseProps} readOnly={false} passiveMirror={false} autoHeight={false} />)
    await waitFor(() => {
      const action = mocks.latestMountedHarness!.getActions().find((a) => a.id === 'pelago.inlineRewrite')
      expect(action).toBeDefined()
      expect(action?.keybindings).toEqual([modI, altK])
      expect(action?.precondition).toBe('!editorReadonly')
    })
    unmount()

    const diffViewerSrc = readFileSync(
      resolve(process.cwd(), 'src/renderer/src/components/editor/diff/monaco-view/DiffViewer.tsx'),
      'utf8'
    )
    expect(diffViewerSrc).not.toContain('InlineRewriteHost')
    expect(diffViewerSrc).not.toContain('pelago.inlineRewrite')
  })
})

describe('R4-1C Multi-Thread & Transaction Review Bar Scoping Challenger', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetPelagoIdeAgentSessionRegistryForTest()
    useAppStore.setState(initialStoreState, true)
  })

  afterEach(() => {
    cleanup()
    resetPelagoIdeAgentSessionRegistryForTest()
    useAppStore.setState(initialStoreState, true)
  })

  it('scopes PelagoIdeTransactionReviewBar to active thread targetWorktreeId on switch and isolates background session updates', async () => {
    const openAllDiffs = vi.fn()
    useAppStore.setState({
      openAllDiffs,
      repos: [
        { id: 'repo-1', path: '/repo', displayName: 'repo', badgeColor: '#000', addedAt: 0, executionHostId: LOCAL_EXECUTION_HOST_ID }
      ],
      worktreesByRepo: {
        'repo-1': [
          {
            id: 'wt-1', repoId: 'repo-1', path: '/repo', head: 'abc', branch: 'refs/heads/main',
            isBare: false, isMainWorktree: true, displayName: 'main', comment: '',
            linkedIssue: null, linkedPR: null, linkedLinearIssue: null,
            isArchived: false, isUnread: false, isPinned: false, sortOrder: 0, lastActivityAt: 0,
            hostId: LOCAL_EXECUTION_HOST_ID
          },
          {
            id: 'wt-iso', repoId: 'repo-1', path: '/repo-iso', head: 'def', branch: 'refs/heads/ai/fix-b',
            isBare: false, isMainWorktree: false, displayName: 'ai/fix-b', comment: '',
            linkedIssue: null, linkedPR: null, linkedLinearIssue: null,
            isArchived: false, isUnread: false, isPinned: false, sortOrder: 1, lastActivityAt: 0,
            hostId: LOCAL_EXECUTION_HOST_ID
          }
        ]
      },
      gitStatusByWorktree: {
        'wt-1': [{ path: 'src/local.ts', status: 'modified', area: 'unstaged' }],
        'wt-iso': [
          { path: 'src/iso1.ts', status: 'modified', area: 'unstaged' },
          { path: 'src/iso2.ts', status: 'added', area: 'unstaged' }
        ]
      }
    })

    // Seed Thread A ('local') first, then Thread B ('worktree' targeting wt-iso).
    setPelagoIdeAgentSession({
      threadId: 'thread-a',
      sessionId: 'sess-local-a',
      tabId: 'tab-local-a',
      agent: 'pelago-direct',
      executionTarget: 'local',
      title: 'Thread A Local',
      hostId: LOCAL_EXECUTION_HOST_ID,
      worktreeId: 'wt-1'
    })
    setPelagoIdeAgentSession({
      threadId: 'thread-b',
      sessionId: 'sess-wt-b',
      tabId: 'tab-wt-b',
      agent: 'pelago-direct',
      executionTarget: 'worktree',
      targetWorktreeId: 'wt-iso',
      targetBranch: 'ai/fix-b',
      title: 'Thread B Worktree',
      hostId: LOCAL_EXECUTION_HOST_ID,
      worktreeId: 'wt-1'
    })

    render(
      <TooltipProvider>
        <PelagoIdeAgentPanel worktreeId="wt-1" width={360} />
      </TooltipProvider>
    )

    // Thread B is active -> review bar scopes to 'wt-iso' (2 files + worktree controls).
    const chatViewB = await screen.findByTestId('mock-native-chat-view')
    expect(chatViewB.getAttribute('data-session-id')).toBe('sess-wt-b')
    const barB = document.querySelector('[data-pelago-ide-transaction-review-bar]')
    expect(barB?.getAttribute('data-pelago-ide-review-worktree')).toBe('wt-iso')
    expect(barB?.textContent).toContain('2 files changed')
    expect(document.querySelector('[data-pelago-ide-worktree-apply]')).not.toBeNull()
    fireEvent.click(document.querySelector('[data-pelago-ide-review-all-diff]') as Element)
    expect(openAllDiffs).toHaveBeenLastCalledWith('wt-iso', '/repo-iso', undefined, undefined, undefined, {
      placementWorkspaceId: 'wt-1'
    })

    // Switch to Thread A ('local') -> review bar re-scopes to 'wt-1' (1 file, no worktree apply/discard).
    fireEvent.click(document.querySelector('[data-pelago-ide-thread-switcher]') as Element)
    const threadABtn = Array.from(document.querySelectorAll('[data-pelago-ide-thread-list] button')).find((b) =>
      b.textContent?.includes('Thread A Local')
    )
    expect(threadABtn).toBeTruthy()
    fireEvent.click(threadABtn as Element)

    await waitFor(() => {
      expect(screen.getByTestId('mock-native-chat-view').getAttribute('data-session-id')).toBe('sess-local-a')
    })
    const barA = document.querySelector('[data-pelago-ide-transaction-review-bar]')
    expect(barA?.getAttribute('data-pelago-ide-review-worktree')).toBe('wt-1')
    expect(barA?.textContent).toContain('1 files changed')
    expect(document.querySelector('[data-pelago-ide-worktree-apply]')).toBeNull()
    fireEvent.click(document.querySelector('[data-pelago-ide-review-all-diff]') as Element)
    expect(openAllDiffs).toHaveBeenLastCalledWith('wt-1', '/repo')

    // Background snapshot update for Thread B on wt-iso while Thread A is active must NOT hijack active Thread A or leak to bottom terminal.
    act(() => {
      syncPelagoIdeOwnedSessionsFromSnapshot(LOCAL_EXECUTION_HOST_ID, 'wt-iso', [
        { type: 'agent-session', sessionId: 'sess-wt-b', agent: 'pelago-direct', title: 'Thread B Background Updated' }
      ])
    })
    await Promise.resolve()

    expect(getPelagoIdeActiveThread(LOCAL_EXECUTION_HOST_ID, 'wt-1')?.threadId).toBe('thread-a')
    expect(screen.getByTestId('mock-native-chat-view').getAttribute('data-session-id')).toBe('sess-local-a')
    expect(document.querySelector('[data-pelago-ide-transaction-review-bar]')?.getAttribute('data-pelago-ide-review-worktree')).toBe('wt-1')

    // Open thread switcher to confirm Thread B's background title update succeeded independently.
    fireEvent.click(document.querySelector('[data-pelago-ide-thread-switcher]') as Element)
    expect(document.querySelector('[data-pelago-ide-thread-list]')?.textContent).toContain('Thread B Background Updated')

    // Neither Thread A nor Thread B leaks into bottom terminal tabs on wt-1 or wt-iso.
    const wtIsoSnapshot = {
      worktree: 'wt-iso',
      publicationEpoch: 'e1',
      snapshotVersion: 1,
      activeGroupId: 'g1',
      activeTabId: 'h-b',
      activeTabType: 'agent-session' as const,
      tabGroups: [{ id: 'g1', tabOrder: ['h-b'], activeTabId: 'h-b', recentTabIds: ['h-b'] }],
      tabs: [{ id: 'h-b', type: 'agent-session' as const, sessionId: 'sess-wt-b', agent: 'pelago-direct', title: 'Thread B', isActive: true }]
    }
    expect(projectLocalStructuredSessionTabs(wtIsoSnapshot).tabs).toEqual([])
    expect(buildMirroredAgentTabs(wtIsoSnapshot, LOCAL_EXECUTION_HOST_ID, new Map(), 'g1', 0, [], 1).length).toBe(0)
  })
})
