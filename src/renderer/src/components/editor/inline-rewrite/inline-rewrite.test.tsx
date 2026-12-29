// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cancelInlineRewrite, startInlineRewriteStream } from '@/runtime/editor/inline-rewrite-client'
import { useAppStore } from '@/store/index'
import {
  computeInlineRewriteHunks,
  normalizeRewrittenCode,
  resolveHunkRejectEdit,
  shiftHunksAfterReject,
  shiftHunksForExternalChanges
} from './inline-rewrite-diff'
import { InlineRewriteHost } from './InlineRewriteHost'
import { MonacoInlineDiffReviewOverlay } from './MonacoInlineDiffReviewOverlay'
import { setupContextualCopy } from '../contextual-copy/setup-contextual-copy'

const rpcMocks = vi.hoisted(() => ({
  callRuntimeRpc: vi.fn().mockResolvedValue({ ok: true }),
  subscribeRuntimeRpc: vi.fn(),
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
  callRuntimeRpc: rpcMocks.callRuntimeRpc
}))

vi.mock('@/runtime/rpc/subscriptions/runtime-rpc-subscribe', () => ({
  subscribeRuntimeRpc: rpcMocks.subscribeRuntimeRpc
}))

vi.mock('@/components/bots/use-model-fabric-providers', () => ({
  useModelFabricProviders: () => ({
    providers: rpcMocks.providers,
    routeGroups: [],
    loading: false,
    unsupported: false,
    reload: vi.fn()
  })
}))

type FakeEdit = {
  range: { startLineNumber: number; startColumn: number; endLineNumber: number; endColumn: number }
  text: string
}

function createFakeMonacoHarness(initialLines: string[]) {
  let lines = [...initialLines]
  const undoStack: string[][] = []
  let currentGroup: string[] | null = null
  const contentListeners = new Set<(e: { changes: { range: { startLineNumber: number; endLineNumber: number }; text: string }[] }) => void>()
  const modelListeners = new Set<() => void>()
  let modelUri = 'file:///repo/demo.ts'
  const actions: { id: string; label: string; keybindings?: number[]; precondition?: string; run: () => void }[] = []
  const widgets = new Map<string, { getId: () => string; getDomNode: () => HTMLElement; getPosition: () => unknown }>()
  const zones = new Map<string, { afterLineNumber: number; heightInLines: number; domNode: HTMLElement }>()
  let zoneSeq = 0
  let latestDecorations: unknown[] = []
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
    }
  }

  const fakeEditor = {
    getModel: () => fakeModel,
    getSelection: () => selection,
    setSelection: (next: typeof selection) => { selection = next },
    getPosition: () => position,
    setPosition: (next: typeof position) => { position = next },
    revealLineInCenter: vi.fn(),
    focus: vi.fn(),
    getContainerDomNode: () => containerNode,
    getOption: () => 20,
    getLayoutInfo: () => ({ contentLeft: 40, contentWidth: 700, height: 400 }),
    executeEdits: (_source: string, edits: FakeEdit[]) => {
      fakeModel.pushEditOperations([], edits)
      return true
    },
    trigger: (_source: string, handlerId: string, _payload?: unknown) => {
      if (handlerId === 'undo') {
        fakeEditor.undo()
      }
    },
    pushUndoStop: () => {
      if (currentGroup !== null) {
        undoStack.push(currentGroup)
        currentGroup = null
      }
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
    addAction: (spec: (typeof actions)[number]) => {
      actions.push(spec)
      return {
        dispose: () => {
          const idx = actions.indexOf(spec)
          if (idx !== -1) {
            actions.splice(idx, 1)
          }
        }
      }
    },
    addContentWidget: (widget: { getId: () => string; getDomNode: () => HTMLElement; getPosition: () => unknown }) => {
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
    createDecorationsCollection: (initial: unknown[]) => {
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
    emitExternalEdit: (lineNumber: number, text: string) => {
      fakeModel.pushEditOperations([], [{ range: { startLineNumber: lineNumber, startColumn: 1, endLineNumber: lineNumber, endColumn: fakeModel.getLineMaxColumn(lineNumber) }, text }])
    },
    switchModelUri: (nextUri: string) => {
      modelUri = nextUri
      for (const fn of modelListeners) {
        fn()
      }
    },
    getLines: () => [...lines],
    getActions: () => actions,
    getWidgets: () => widgets,
    getZones: () => zones,
    getDecorations: () => latestDecorations
  }

  return fakeEditor
}

describe('Monaco Inline AI Rewrite', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useAppStore.setState({ settings: { ...useAppStore.getState().settings, pelagoDefaultModelFabric: { providerId: 'deepseek', modelId: 'deepseek-chat' } } as never })
  })

  afterEach(() => {
    cleanup()
    document.body.replaceChildren()
  })

  it('computes hunks, adjusts offsets on per-hunk reject, and detects range conflicts', () => {
    expect(normalizeRewrittenCode('```ts\nconst a = 2\n```', 'typescript', 'const a = 1')).toBe('const a = 2')
    expect(normalizeRewrittenCode('```md\n# Title\n```', 'markdown', '# Old')).toBe('```md\n# Title\n```')

    const orig = ['line1', 'oldA', 'keep', 'oldB']
    const next = ['line1', 'newA1', 'newA2', 'keep', 'newB']
    const hunks = computeInlineRewriteHunks(orig, next, 10)
    expect(hunks).toHaveLength(2)
    expect(hunks[0]).toMatchObject({ newStartLine: 11, newEndLine: 12, afterLineNumber: 10, originalLines: ['oldA'], newLines: ['newA1', 'newA2'] })
    expect(hunks[1]).toMatchObject({ newStartLine: 14, newEndLine: 14, afterLineNumber: 13, originalLines: ['oldB'], newLines: ['newB'] })

    const reject0 = resolveHunkRejectEdit({
      hunk: hunks[0]!,
      eol: '\n',
      lineCount: 20,
      getLineMaxColumn: () => 6
    })
    expect(reject0.deltaLines).toBe(-1)
    const shifted = shiftHunksAfterReject(hunks, hunks[0]!.id, reject0.deltaLines)
    expect(shifted[0]!.status).toBe('rejected')
    expect(shifted[1]!.newStartLine).toBe(13)

    expect(
      shiftHunksForExternalChanges({
        hunks,
        activeStartLine: 10,
        activeEndLine: 14,
        changes: [{ range: { startLineNumber: 11, endLineNumber: 11 }, text: 'x' }]
      })
    ).toEqual({ kind: 'conflict' })

    const shiftedAbove = shiftHunksForExternalChanges({
      hunks,
      activeStartLine: 10,
      activeEndLine: 14,
      changes: [{ range: { startLineNumber: 2, endLineNumber: 2 }, text: 'a\nb' }]
    })
    expect(shiftedAbove.kind).toBe('ok')
    if (shiftedAbove.kind === 'ok') {
      expect(shiftedAbove.rangeShift).toBe(1)
      expect(shiftedAbove.hunks[0]!.newStartLine).toBe(12)
    }
  })

  it('guards readOnly/disabled editors, streams red/green hunks, supports per-chunk accept/reject & undo, and aborts on conflict', async () => {
    const disabledEditor = createFakeMonacoHarness(['const x = 1'])
    render(<InlineRewriteHost editor={disabledEditor as never} filePath="/repo/demo.ts" language="typescript" enabled={false} />)
    expect(disabledEditor.getActions()).toHaveLength(0)

    let directHandlers: { onEvent: (e: unknown) => void; onError: (e: unknown) => void; onClose: () => void } | null = null
    let capturedRequestId = ''
    rpcMocks.subscribeRuntimeRpc.mockImplementation(async (_target, method, params, handlers) => {
      if (method === 'pelago.ide.inlineRewrite') {
        directHandlers = handlers
        capturedRequestId = (params as { requestId: string }).requestId
      }
      return { unsubscribe: vi.fn() }
    })

    const editor = createFakeMonacoHarness(['const a = 1', 'const keep = true', 'const b = 2'])
    render(<InlineRewriteHost editor={editor as never} filePath="/repo/demo.ts" language="typescript" enabled />)

    const action = editor.getActions().find((a) => a.id === 'pelago.inlineRewrite')
    expect(action).toBeDefined()
    expect(action?.precondition).toBe('!editorReadonly')

    act(() => {
      action!.run()
    })

    const textarea = await screen.findByLabelText('AI inline rewrite instruction')
    fireEvent.change(textarea, { target: { value: 'Update a and b' } })
    fireEvent.keyDown(textarea, { key: 'Enter', shiftKey: false })

    await waitFor(() => expect(directHandlers).not.toBeNull())

    act(() => {
      directHandlers!.onEvent({
        type: 'delta',
        event: 'pelago.ide.inlineRewriteDelta',
        requestId: capturedRequestId,
        delta: 'const a = 10\nconst aExtra = 11\n',
        text: 'const a = 10\nconst aExtra = 11\n',
        modelId: 'deepseek-chat',
        providerId: 'deepseek'
      })
    })
    expect(editor.getLines()[0]).toBe('const a = 10')

    act(() => {
      directHandlers!.onEvent({
        type: 'done',
        requestId: capturedRequestId,
        text: 'const a = 10\nconst aExtra = 11\nconst keep = true\nconst b = 20',
        modelId: 'deepseek-chat',
        providerId: 'deepseek'
      })
    })

    await waitFor(() => expect(screen.getByText('1 / 2')).toBeTruthy())
    expect(editor.getZones().size).toBe(2)
    expect(editor.getDecorations()).toHaveLength(2)

    // Navigate to hunk 2.
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.getByText('2 / 2')).toBeTruthy()
    expect(editor.revealLineInCenter).toHaveBeenCalledWith(4)

    // Reject only hunk 2 ("const b = 20" -> back to "const b = 2"), leaving hunk 1 intact.
    const rejectButtons = Array.from(editor.getContainerDomNode().querySelectorAll('button[data-inline-rewrite-action="reject"]'))
    expect(rejectButtons).toHaveLength(2)
    act(() => {
      ;(rejectButtons[1] as HTMLButtonElement).click()
    })
    expect(editor.getLines()).toEqual(['const a = 10', 'const aExtra = 11', 'const keep = true', 'const b = 2'])
    expect(screen.getByText('1 / 1')).toBeTruthy()

    // Accept hunk 1 -> commits cleanly and clears overlays.
    const acceptButtons = Array.from(editor.getContainerDomNode().querySelectorAll('button[data-inline-rewrite-action="accept"]'))
    expect(acceptButtons).toHaveLength(1)
    act(() => {
      ;(acceptButtons[0] as HTMLButtonElement).click()
    })
    expect(editor.getZones().size).toBe(0)
    expect(editor.getDecorations()).toHaveLength(0)

    // Native editor undo (both model.undo() and keyboard trigger('keyboard', 'undo', null)) restores cleanly.
    editor.trigger('keyboard', 'undo', null)
    expect(editor.getLines()).toEqual(['const a = 10', 'const aExtra = 11', 'const keep = true', 'const b = 20'])
    editor.undo()
    expect(editor.getLines()).toEqual(['const a = 1', 'const keep = true', 'const b = 2'])

    // Trigger again and test conflicting manual edit during streaming -> cancels backend request & disposes.
    directHandlers = null
    editor.setSelection({ startLineNumber: 1, startColumn: 1, endLineNumber: 3, endColumn: 12, isEmpty: () => false })
    act(() => {
      action!.run()
    })
    const textarea2 = await screen.findByLabelText('AI inline rewrite instruction')
    fireEvent.change(textarea2, { target: { value: 'Second rewrite' } })
    fireEvent.keyDown(textarea2, { key: 'Enter', shiftKey: false })
    await waitFor(() => expect(directHandlers).not.toBeNull())

    act(() => {
      editor.emitExternalEdit(2, 'manual edit')
    })
    await waitFor(() => expect(rpcMocks.callRuntimeRpc).toHaveBeenCalledWith({ kind: 'local' }, 'pelago.ide.inlineRewriteCancel', expect.objectContaining({ requestId: expect.any(String) })))
    expect(screen.queryByLabelText('AI inline rewrite instruction')).toBeNull()
  })

  it('supports Reject All, Accept All, Esc cancel, and direct stream client protocol', async () => {
    let streamHandlers: { onEvent: (e: unknown) => void; onError: (e: unknown) => void; onClose: () => void } | null = null
    const unsubscribe = vi.fn()
    rpcMocks.subscribeRuntimeRpc.mockImplementation(async (_target, _method, _params, handlers) => {
      streamHandlers = handlers
      return { unsubscribe }
    })

    const onDelta = vi.fn()
    const onDone = vi.fn()
    const onError = vi.fn()
    const handle = startInlineRewriteStream(
      {
        requestId: 'req-1',
        filePath: '/repo/demo.ts',
        language: 'typescript',
        prefix: '',
        selectedText: 'const x = 1',
        suffix: '',
        instruction: 'rename',
        providerId: 'deepseek',
        modelId: 'deepseek-chat'
      },
      { onDelta, onDone, onError }
    )
    await waitFor(() => expect(streamHandlers).not.toBeNull())
    streamHandlers!.onEvent({
      type: 'delta',
      event: 'pelago.ide.inlineRewriteDelta',
      requestId: 'req-1',
      delta: 'const y = 1',
      text: 'const y = 1',
      modelId: 'deepseek-chat',
      providerId: 'deepseek'
    })
    streamHandlers!.onEvent({ type: 'done', requestId: 'req-1', text: 'const y = 1' })
    expect(onDelta).toHaveBeenCalledWith('const y = 1', 'const y = 1')
    expect(onDone).toHaveBeenCalledWith('const y = 1')
    expect(onError).not.toHaveBeenCalled()
    expect(unsubscribe).toHaveBeenCalled()

    handle.cancel()
    await cancelInlineRewrite('req-2')
    expect(rpcMocks.callRuntimeRpc).toHaveBeenCalledWith(
      { kind: 'local' },
      'pelago.ide.inlineRewriteCancel',
      { requestId: 'req-2' }
    )

    // Test Reject All restoring exact original selection.
    const editor = createFakeMonacoHarness(['const x = 1', 'const y = 2'])
    render(<InlineRewriteHost editor={editor as never} filePath="/repo/demo.ts" language="typescript" enabled />)
    const action = editor.getActions().find((a) => a.id === 'pelago.inlineRewrite')!
    act(() => { action.run() })
    const textarea = await screen.findByLabelText('AI inline rewrite instruction')
    fireEvent.change(textarea, { target: { value: 'rewrite' } })
    fireEvent.keyDown(textarea, { key: 'Enter', shiftKey: false })
    await waitFor(() => expect(streamHandlers).not.toBeNull())
    act(() => {
      streamHandlers!.onEvent({ type: 'done', text: 'const x = 99\nconst y = 100' })
    })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Reject All' })).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Reject All' }))
    expect(editor.getLines()).toEqual(['const x = 1', 'const y = 2'])
    expect(editor.getZones().size).toBe(0)
    expect(editor.getDecorations()).toHaveLength(0)

    // Test Esc closes prompt widget cleanly.
    act(() => { action.run() })
    const textareaEsc = await screen.findByLabelText('AI inline rewrite instruction')
    fireEvent.keyDown(textareaEsc, { key: 'Escape' })
    expect(screen.queryByLabelText('AI inline rewrite instruction')).toBeNull()
  })

  it('deletes pure-deleted lines cleanly without blank lines, preserves accepted hunks on rejectAll, and anchors hunk pills away from col 1', async () => {
    let streamHandlers: { onEvent: (e: unknown) => void; onError: (e: unknown) => void; onClose: () => void } | null = null
    rpcMocks.subscribeRuntimeRpc.mockImplementation(async (_target, method, _params, handlers) => {
      if (method === 'pelago.ide.inlineRewrite') {
        streamHandlers = handlers
      }
      return { unsubscribe: vi.fn() }
    })

    // 1) Pure-line deletion (finalText === '') leaves zero blank line, and rejectHunk restores cleanly without extra blank line.
    const delEditor = createFakeMonacoHarness(['line1', 'del1', 'del2', 'line4'])
    delEditor.setSelection({ startLineNumber: 2, startColumn: 1, endLineNumber: 3, endColumn: 5, isEmpty: () => false })
    const { unmount } = render(<InlineRewriteHost editor={delEditor as never} filePath="/repo/del.ts" language="typescript" enabled />)
    const delAction = delEditor.getActions().find((a) => a.id === 'pelago.inlineRewrite')!
    act(() => { delAction.run() })
    const taDel = await screen.findByLabelText('AI inline rewrite instruction')
    fireEvent.change(taDel, { target: { value: 'delete lines' } })
    fireEvent.keyDown(taDel, { key: 'Enter', shiftKey: false })
    await waitFor(() => expect(streamHandlers).not.toBeNull())
    act(() => { streamHandlers!.onEvent({ type: 'done', text: '' }) })
    await waitFor(() => expect(delEditor.getLines()).toEqual(['line1', 'line4']))
    const rejectDelBtn = delEditor.getContainerDomNode().querySelector('button[data-inline-rewrite-action="reject"]') as HTMLButtonElement
    act(() => { rejectDelBtn.click() })
    expect(delEditor.getLines()).toEqual(['line1', 'del1', 'del2', 'line4'])
    unmount()

    // 2) Accept hunk 0 then Reject All -> preserves hunk 0 and reverts only hunk 1, plus ctrl+Z via trigger('keyboard', 'undo', null) works.
    streamHandlers = null
    const mixedEditor = createFakeMonacoHarness(['old1', 'keep', 'old2'])
    render(<InlineRewriteHost editor={mixedEditor as never} filePath="/repo/mix.ts" language="typescript" enabled />)
    const mixAction = mixedEditor.getActions().find((a) => a.id === 'pelago.inlineRewrite')!
    act(() => { mixAction.run() })
    const taMix = await screen.findByLabelText('AI inline rewrite instruction')
    fireEvent.change(taMix, { target: { value: 'update both' } })
    fireEvent.keyDown(taMix, { key: 'Enter', shiftKey: false })
    await waitFor(() => expect(streamHandlers).not.toBeNull())
    act(() => { streamHandlers!.onEvent({ type: 'done', text: 'new1\nkeep\nnew2' }) })
    await waitFor(() => expect(screen.getByText('1 / 2')).toBeTruthy())

    // Hunk action widget anchors at end of line (column > 1), not column 1.
    const widget0Pos = mixedEditor.getWidgets().get('pelago.inlineRewrite.hunk.hunk-0')?.getPosition() as { position: { column: number } }
    expect(widget0Pos.position.column).toBeGreaterThan(1)

    const accept0 = mixedEditor.getWidgets().get('pelago.inlineRewrite.hunk.hunk-0')?.getDomNode().querySelector('button[data-inline-rewrite-action="accept"]') as HTMLButtonElement
    act(() => { accept0.click() })
    fireEvent.click(screen.getByRole('button', { name: 'Reject All' }))
    expect(mixedEditor.getLines()).toEqual(['new1', 'keep', 'old2'])
    expect(mixedEditor.focus).toHaveBeenCalled()

    // Keyboard undo reverts hunk 1 revert back, then AI rewrite back to original.
    mixedEditor.trigger('keyboard', 'undo', null)
    expect(mixedEditor.getLines()).toEqual(['new1', 'keep', 'new2'])
    mixedEditor.trigger('keyboard', 'undo', null)
    expect(mixedEditor.getLines()).toEqual(['old1', 'keep', 'old2'])
  })

  it('uses non-overlapping ABOVE preference (never EXACT) for multi-line short-first-line hunks and notifies onActiveChange during rewrite (R1-49)', async () => {
    let streamHandlers: { onEvent: (e: unknown) => void; onError: (e: unknown) => void; onClose: () => void } | null = null
    rpcMocks.subscribeRuntimeRpc.mockImplementation(async (_target, method, _params, handlers) => {
      if (method === 'pelago.ide.inlineRewrite') {
        streamHandlers = handlers
      }
      return { unsubscribe: vi.fn() }
    })

    const onActiveChange = vi.fn()
    const docEditor = createFakeMonacoHarness(['export function add(a: number, b: number) {', '  return a + b', '}'])
    docEditor.setSelection({ startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 44, isEmpty: () => false })
    render(
      <InlineRewriteHost
        editor={docEditor as never}
        filePath="/repo/math.ts"
        language="typescript"
        enabled
        onActiveChange={onActiveChange}
      />
    )
    expect(onActiveChange).toHaveBeenLastCalledWith(false)

    const action = docEditor.getActions().find((a) => a.id === 'pelago.inlineRewrite')!
    act(() => { action.run() })
    expect(onActiveChange).toHaveBeenLastCalledWith(true)

    const textarea = await screen.findByLabelText('AI inline rewrite instruction')
    fireEvent.change(textarea, { target: { value: 'Add JSDoc' } })
    fireEvent.keyDown(textarea, { key: 'Enter', shiftKey: false })
    await waitFor(() => expect(streamHandlers).not.toBeNull())

    act(() => {
      streamHandlers!.onEvent({
        type: 'done',
        text: '/**\n * Adds two numbers.\n */\nexport function add(a: number, b: number) {'
      })
    })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Accept All' })).toBeTruthy())
    expect(onActiveChange).toHaveBeenLastCalledWith(true)

    const widget = docEditor.getWidgets().get('pelago.inlineRewrite.hunk.hunk-0')!
    const pos = widget.getPosition() as { position: { lineNumber: number; column: number }; preference: number[] }
    // Must prefer ABOVE (1), never EXACT (0) which overflows onto the next line of code.
    expect(pos.preference[0]).toBe(1)
    expect(pos.preference).not.toContain(0)
    // Pure insertion at line 1 adds 1-line top spacer ViewZone so ABOVE widget has headroom.
    expect(docEditor.getZones().size).toBe(1)
    // Bar height capped <= lineHeight - 2 (18px for default 20px line height).
    expect(Number.parseInt(widget.getDomNode().style.height, 10)).toBeLessThanOrEqual(18)

    fireEvent.click(screen.getByRole('button', { name: 'Accept All' }))
    await waitFor(() => expect(onActiveChange).toHaveBeenLastCalledWith(false))
  })

  it('hides contextual-copy popup with display:none !important and active-state suppression during inline rewrite (R2-28)', async () => {
    // 1) CSS !important rule overrides inline style="display: block" on contextual-copy hint node.
    const hostRoot = document.createElement('div')
    hostRoot.setAttribute('data-monaco-editor-root', '')
    hostRoot.setAttribute('data-inline-rewrite-active', 'true')
    const styleEl = document.createElement('style')
    styleEl.textContent =
      '[data-inline-rewrite-active="true"] [widgetid^="orca.copy-context-hint."] { display: none !important; }'
    const hintNode = document.createElement('div')
    hintNode.setAttribute('widgetid', 'orca.copy-context-hint.app.ts')
    hintNode.setAttribute('style', 'display: block')
    hostRoot.append(styleEl, hintNode)
    document.body.append(hostRoot)
    expect(getComputedStyle(hintNode).display).toBe('none')

    // 2) setupContextualCopy suppresses copyHintNode inline display when data-inline-rewrite-active flips to "true".
    const wrapper = document.createElement('div')
    wrapper.setAttribute('data-monaco-editor-root', '')
    const editorDom = document.createElement('div')
    wrapper.append(editorDom)
    document.body.append(wrapper)

    const selectionListeners = new Set<(e: { source: string }) => void>()
    let copyWidget: { getDomNode: () => HTMLElement; getPosition: () => unknown } | null = null
    const selection = {
      startLineNumber: 1,
      startColumn: 1,
      endLineNumber: 2,
      endColumn: 10,
      isEmpty: () => false,
      getStartPosition: () => ({ lineNumber: 1, column: 1 }),
      getEndPosition: () => ({ lineNumber: 2, column: 10 })
    }
    const fakeCopyEditor = {
      getContainerDomNode: () => editorDom,
      getModel: () => ({
        isDisposed: () => false,
        getLineCount: () => 2,
        getLineMaxColumn: () => 20,
        getValueInRange: () => 'const x = 1',
        getValueLengthInRange: () => 11,
        getEOL: () => '\n'
      }),
      getSelection: () => selection,
      getSelections: () => [selection],
      getScrolledVisiblePosition: () => ({ top: 40, left: 10, height: 20 }),
      getLayoutInfo: () => ({ height: 400 }),
      hasTextFocus: () => true,
      addContentWidget: (w: { getDomNode: () => HTMLElement; getPosition: () => unknown }) => {
        copyWidget = w
        editorDom.append(w.getDomNode())
      },
      layoutContentWidget: vi.fn(),
      removeContentWidget: vi.fn(),
      onDidChangeCursorSelection: (cb: (e: { source: string }) => void) => {
        selectionListeners.add(cb)
        return { dispose: () => selectionListeners.delete(cb) }
      },
      onDidScrollChange: () => ({ dispose: () => undefined }),
      onDidFocusEditorText: () => ({ dispose: () => undefined }),
      onDidBlurEditorText: () => ({ dispose: () => undefined }),
      onDidLayoutChange: () => ({ dispose: () => undefined }),
      onDidChangeModel: () => ({ dispose: () => undefined }),
      onDidChangeModelContent: () => ({ dispose: () => undefined }),
      onDidChangeConfiguration: () => ({ dispose: () => undefined }),
      onDidContentSizeChange: () => ({ dispose: () => undefined }),
      onDidChangeHiddenAreas: () => ({ dispose: () => undefined }),
      onDidChangeModelDecorations: () => ({ dispose: () => undefined }),
      onDidChangeViewZones: () => ({ dispose: () => undefined }),
      onDidDispose: () => ({ dispose: () => undefined })
    }

    setupContextualCopy({
      editorInstance: fakeCopyEditor as never,
      filePath: '/repo/app.ts',
      setCopyToast: vi.fn(),
      propsRef: { current: { relativePath: 'app.ts', language: 'typescript' } },
      copyToastTimeoutRef: { current: null }
    })

    // Before inline rewrite: hint is visible.
    for (const listener of selectionListeners) {
      listener({ source: 'mouse' })
    }
    expect(copyWidget!.getDomNode().style.display).toBe('block')

    // Activate inline rewrite -> MutationObserver immediately hides hint and clears position.
    wrapper.setAttribute('data-inline-rewrite-active', 'true')
    await waitFor(() => expect(copyWidget!.getDomNode().style.display).toBe('none'))
    expect(copyWidget!.getPosition()).toBeNull()

    // Even if selection fires again while active, hint stays hidden!
    for (const listener of selectionListeners) {
      listener({ source: 'mouse' })
    }
    expect(copyWidget!.getDomNode().style.display).toBe('none')
  })

  it('guards MonacoInlineDiffReviewOverlay against 0-line, disposed, and shrunk models without throwing Illegal value for lineNumber (R2-29)', () => {
    const strictShrunkModel = {
      isDisposed: () => false,
      getLineCount: () => 2,
      getLineMaxColumn: (ln: number) => {
        if (ln < 1 || ln > 2) {
          throw new Error('Illegal value for lineNumber')
        }
        return 8
      }
    }
    const zeroLineModel = {
      isDisposed: () => false,
      getLineCount: () => 0,
      getLineMaxColumn: () => {
        throw new Error('Illegal value for lineNumber')
      }
    }
    const disposedModel = {
      isDisposed: () => true,
      getLineCount: () => 10,
      getLineMaxColumn: () => {
        throw new Error('Model is disposed')
      }
    }

    let currentModel: unknown = zeroLineModel
    const addedWidgets: { getPosition: () => unknown }[] = []
    const mockEditor = {
      getModel: () => currentModel,
      createDecorationsCollection: vi.fn(() => ({ clear: vi.fn() })),
      getOption: () => 20,
      getLayoutInfo: () => ({ contentLeft: 40, contentWidth: 600, height: 300 }),
      changeViewZones: (cb: (acc: { addZone: () => string; removeZone: () => void }) => void) =>
        cb({ addZone: () => 'z1', removeZone: vi.fn() }),
      addContentWidget: (w: { getPosition: () => unknown }) => {
        addedWidgets.push(w)
      },
      removeContentWidget: vi.fn()
    }

    const outOfBoundsHunks = [
      {
        id: 'hunk-oob',
        index: 0,
        originalLines: ['old line'],
        newLines: ['new line 1', 'new line 2'],
        afterLineNumber: 50,
        newStartLine: 51,
        newEndLine: 55,
        status: 'pending' as const
      }
    ]

    // 0-line model -> short-circuits safely, 0 throws.
    const { rerender, unmount } = render(
      <MonacoInlineDiffReviewOverlay
        editor={mockEditor as never}
        hunks={outOfBoundsHunks}
        activeHunkIndex={0}
        streaming={false}
        onAcceptHunk={vi.fn()}
        onRejectHunk={vi.fn()}
        onAcceptAll={vi.fn()}
        onRejectAll={vi.fn()}
        onNavigateHunk={vi.fn()}
      />
    )
    expect(mockEditor.createDecorationsCollection).not.toHaveBeenCalled()

    // Disposed model -> short-circuits safely, 0 throws.
    currentModel = disposedModel
    rerender(
      <MonacoInlineDiffReviewOverlay
        editor={mockEditor as never}
        hunks={outOfBoundsHunks}
        activeHunkIndex={0}
        streaming={false}
        onAcceptHunk={vi.fn()}
        onRejectHunk={vi.fn()}
        onAcceptAll={vi.fn()}
        onRejectAll={vi.fn()}
        onNavigateHunk={vi.fn()}
      />
    )
    expect(mockEditor.createDecorationsCollection).not.toHaveBeenCalled()

    // Shrunk 2-line model with hunks pointing to lines 51..55 -> clamps cleanly to [1, 2], 0 throws.
    currentModel = strictShrunkModel
    rerender(
      <MonacoInlineDiffReviewOverlay
        editor={mockEditor as never}
        hunks={[...outOfBoundsHunks]}
        activeHunkIndex={0}
        streaming={false}
        onAcceptHunk={vi.fn()}
        onRejectHunk={vi.fn()}
        onAcceptAll={vi.fn()}
        onRejectAll={vi.fn()}
        onNavigateHunk={vi.fn()}
      />
    )
    expect(mockEditor.createDecorationsCollection).toHaveBeenCalledTimes(1)
    expect(addedWidgets).toHaveLength(1)
    expect(addedWidgets[0]!.getPosition()).toMatchObject({
      position: { lineNumber: 2 }
    })

    // Model shrinks to 0 lines before cleanup -> live widget getPosition returns null instead of throwing.
    currentModel = zeroLineModel
    expect(addedWidgets[0]!.getPosition()).toBeNull()
    expect(() => unmount()).not.toThrow()
  })
})
