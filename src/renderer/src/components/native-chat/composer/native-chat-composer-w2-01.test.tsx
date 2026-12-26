// @vitest-environment happy-dom
// Tests for W2-01 Composer Loop Closure: Prompt Stash, Type-to-Focus, Attachment Undo, OS Drag-Out, Actionable Context Gauge.
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { handleOsFileDragStart } from '@/lib/files/drag-out-os-file'
import {
  computeCompactionThresholdPercent,
  contextUsageRingReadout
} from '../../../../../shared/native-chat/native-chat-context-usage-summary'
import {
  canUndoComposerAttachmentRemoval,
  markComposerTextEdited,
  popRemovedComposerAttachment,
  recordRemovedComposerAttachment,
  resetComposerAttachmentUndoStacksForTests
} from '../attachments/chips/native-chat-attachment-undo-stack'
import {
  resetPromptStashForTests,
  useNativeChatPromptStash
} from '../drafts/use-native-chat-prompt-stash'
import { NativeChatContextUsageRing } from '../usage/NativeChatContextUsageRing'
import { useNativeChatTypeToFocus } from './focus/use-native-chat-type-to-focus'
import type { NativeChatComposerInput } from './editor/native-chat-composer-input'

beforeEach(() => {
  resetPromptStashForTests()
  resetComposerAttachmentUndoStacksForTests()
})

afterEach(() => {
  cleanup()
  resetPromptStashForTests()
  resetComposerAttachmentUndoStacksForTests()
})

describe('W2-01 Prompt Stash (Ctrl/Cmd+S)', () => {
  it('stashes draft text, restores it reversibly, and swaps cleanly when a new draft exists', () => {
    const { result } = renderHook(() => useNativeChatPromptStash('scope-1'))
    expect(result.current.stashedText).toBeNull()

    let first!: ReturnType<typeof result.current.toggleStash>
    act(() => {
      first = result.current.toggleStash('Draft A: investigate memory leak')
    })
    expect(first.changed).toBe(true)
    expect(first.nextDraft).toBe('')
    expect(result.current.stashedText).toBe('Draft A: investigate memory leak')

    // Swap Draft B with stashed Draft A without losing either.
    let swapped!: ReturnType<typeof result.current.toggleStash>
    act(() => {
      swapped = result.current.toggleStash('Draft B: quick question')
    })
    expect(swapped.nextDraft).toBe('Draft A: investigate memory leak')
    expect(result.current.stashedText).toBe('Draft B: quick question')

    // Restore back into empty draft clears the stash.
    let restored!: ReturnType<typeof result.current.restoreStash>
    act(() => {
      restored = result.current.restoreStash('')
    })
    expect(restored.nextDraft).toBe('Draft B: quick question')
    expect(result.current.stashedText).toBeNull()
  })
})

describe('W2-01 Type-to-Focus', () => {
  it('focuses composer and captures printable characters when no input or modal has focus', () => {
    const rootDiv = document.createElement('div')
    document.body.appendChild(rootDiv)
    const focus = vi.fn()
    const insertText = vi.fn()
    const setDraft = vi.fn()
    const setCaret = vi.fn()
    const textareaRef = {
      current: {
        value: '',
        disabled: false,
        focus,
        insertText
      } as unknown as NativeChatComposerInput
    }
    const rootRef = { current: rootDiv }

    renderHook(() =>
      useNativeChatTypeToFocus({
        enabled: true,
        rootRef,
        textareaRef,
        draft: '',
        setDraft,
        setCaret
      })
    )

    fireEvent.keyDown(window, { key: 'h' })
    expect(focus).toHaveBeenCalledTimes(1)
    expect(insertText).toHaveBeenCalledWith('h')

    // Blocked when typing inside an input element.
    const input = document.createElement('input')
    document.body.appendChild(input)
    input.focus()
    fireEvent.keyDown(input, { key: 'x' })
    expect(focus).toHaveBeenCalledTimes(1)

    // Blocked when a modal dialog is open.
    input.blur()
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    document.body.appendChild(dialog)
    fireEvent.keyDown(window, { key: 'y' })
    expect(focus).toHaveBeenCalledTimes(1)

    rootDiv.remove()
    input.remove()
    dialog.remove()
  })
})

describe('W2-01 Attachment Ctrl/Cmd+Z Undo stack', () => {
  it('restores removed attachments in LIFO order and yields to text undo after typing', () => {
    recordRemovedComposerAttachment('scope-a', {
      id: 'img-1',
      path: '/tmp/one.png',
      index: 0,
      hadInlineReference: true
    })
    recordRemovedComposerAttachment('scope-a', {
      id: 'img-2',
      path: '/tmp/two.png',
      index: 1,
      hadInlineReference: false
    })

    expect(canUndoComposerAttachmentRemoval('scope-a')).toBe(true)
    expect(popRemovedComposerAttachment('scope-a')?.id).toBe('img-2')
    expect(canUndoComposerAttachmentRemoval('scope-a')).toBe(true)

    // Once user types normal text, attachment undo disarms so native text Ctrl+Z wins.
    markComposerTextEdited('scope-a')
    expect(canUndoComposerAttachmentRemoval('scope-a')).toBe(false)
  })
})

describe('W2-01 OS File Drag-Out', () => {
  it('invokes Electron startDragFile IPC when available and falls back to dataTransfer on web', () => {
    const startDragFile = vi.fn()
    const prevApi = (window as unknown as { api?: unknown }).api
    ;(window as unknown as { api: unknown }).api = { app: { startDragFile } }
    const preventDefault = vi.fn()
    const setData = vi.fn()

    const nativeUsed = handleOsFileDragStart(
      { preventDefault, dataTransfer: { setData } as unknown as DataTransfer },
      'C:\\reports\\summary.pdf'
    )
    expect(nativeUsed).toBe(true)
    expect(preventDefault).toHaveBeenCalledTimes(1)
    expect(startDragFile).toHaveBeenCalledWith('C:\\reports\\summary.pdf')

    // Web fallback when startDragFile is absent.
    ;(window as unknown as { api: unknown }).api = { app: {} }
    const fallbackUsed = handleOsFileDragStart(
      { preventDefault, dataTransfer: { setData } as unknown as DataTransfer },
      '/tmp/report.md'
    )
    expect(fallbackUsed).toBe(false)
    expect(setData).toHaveBeenCalledWith('text/plain', '/tmp/report.md')
    ;(window as unknown as { api?: unknown }).api = prevApi
  })
})

describe('W2-01 Actionable NativeChatContextUsageRing', () => {
  it('computes W1-01 calibrated compaction thresholds and triggers one-click Compact now', () => {
    expect(computeCompactionThresholdPercent(128_000)).toBe(75)
    expect(computeCompactionThresholdPercent(200_000)).toBe(77)
    expect(computeCompactionThresholdPercent(8_192)).toBe(63)
    expect(computeCompactionThresholdPercent(null)).toBe(80)

    const usage = {
      usedTokens: 160_000,
      windowTokens: 200_000,
      percentage: 80,
      estimated: true,
      rows: []
    }
    const readout = contextUsageRingReadout(usage)
    expect(readout.compactionThresholdPercent).toBe(77)
    expect(readout.aboveCompactionThreshold).toBe(true)

    const onCompactNow = vi.fn()
    const { container } = render(
      <NativeChatContextUsageRing usage={usage} onCompactNow={onCompactNow} />
    )

    const trigger = container.querySelector('[data-native-chat-context-usage="80"]') as HTMLElement
    expect(trigger.getAttribute('data-native-chat-context-threshold')).toBe('77')
    expect(container.querySelector('[data-native-chat-context-threshold-tick="77"]')).toBeTruthy()

    // Open popover and verify threshold marker + one-click Compact now button.
    fireEvent.click(trigger)
    expect(
      document.querySelector('[data-native-chat-context-threshold-marker="77"]')
    ).toBeTruthy()
    const compactBtn = screen.getByRole('button', { name: /Compact now/i })
    fireEvent.click(compactBtn)
    expect(onCompactNow).toHaveBeenCalledTimes(1)
  })
})
