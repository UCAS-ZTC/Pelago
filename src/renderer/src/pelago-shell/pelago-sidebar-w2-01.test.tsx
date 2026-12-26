// @vitest-environment happy-dom
// Tests for W2-01 Sidebar anti-jitter (2s Working debounce + active pin), Ctrl/Cmd hold 1-9 badges, and 5s Undo delete.
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const toastCalls: {
  message: unknown
  opts: { duration?: number; action?: { label: string; onClick: () => void } }
}[] = []
const toastDismiss = vi.fn()

vi.mock('sonner', () => ({
  toast: Object.assign(
    (message: unknown, opts: { duration?: number; action?: { label: string; onClick: () => void } } = {}) => {
      toastCalls.push({ message, opts })
      return `toast-${toastCalls.length}`
    },
    { dismiss: (...args: unknown[]) => toastDismiss(...args) }
  )
}))

import {
  DELAYED_UNDO_DELETE_MS,
  isChatPendingDeletion,
  resetDelayedUndoDeletesForTests,
  scheduleDelayedUndoDelete
} from '@/lib/agent-session/chat-deletion/use-delayed-undo-chat-delete'
import {
  usePelagoWorkingSidebarStability,
  WORKING_SIDEBAR_DEBOUNCE_MS
} from './use-pelago-working-sidebar-stability'
import {
  SIDEBAR_SHORTCUT_HOLD_DELAY_MS,
  useSidebarShortcutBadges
} from './use-sidebar-shortcut-badges'

beforeEach(() => {
  vi.useFakeTimers()
  toastCalls.length = 0
  toastDismiss.mockClear()
  resetDelayedUndoDeletesForTests()
})

afterEach(() => {
  resetDelayedUndoDeletesForTests()
  vi.useRealTimers()
})

describe('W2-01 Working sidebar 2s debounce & active-row pin', () => {
  const items = [{ id: 'bot-a' }, { id: 'bot-b' }, { id: 'bot-c' }]

  it('holds departing non-active rows for 2000ms before collapsing and resets timer on re-entry', () => {
    const { result, rerender } = renderHook(
      ({ live, active }: { live: string[]; active: string | null }) =>
        usePelagoWorkingSidebarStability({
          items,
          liveWorkingIds: live,
          activeItemId: active
        }),
      { initialProps: { live: ['bot-a', 'bot-b'], active: null as string | null } }
    )

    expect(result.current.stableWorkingItems.map((x) => x.id)).toEqual(['bot-a', 'bot-b'])

    // bot-a finishes working; must stay stable for 2000ms so clicks never suffer layout jump.
    rerender({ live: ['bot-b'], active: null })
    act(() => {
      vi.advanceTimersByTime(WORKING_SIDEBAR_DEBOUNCE_MS - 100)
    })
    expect(result.current.stableWorkingItems.map((x) => x.id)).toEqual(['bot-a', 'bot-b'])

    // If bot-a resumes working before 2000ms elapses, timer cancels and order stays intact.
    rerender({ live: ['bot-a', 'bot-b'], active: null })
    act(() => {
      vi.advanceTimersByTime(500)
    })
    expect(result.current.stableWorkingItems.map((x) => x.id)).toEqual(['bot-a', 'bot-b'])

    // Now bot-a finishes and stays idle past 2000ms -> collapses cleanly.
    rerender({ live: ['bot-b'], active: null })
    act(() => {
      vi.advanceTimersByTime(WORKING_SIDEBAR_DEBOUNCE_MS)
    })
    expect(result.current.stableWorkingItems.map((x) => x.id)).toEqual(['bot-b'])
  })

  it('pins the currently active row indefinitely until focus moves away', () => {
    const { result, rerender } = renderHook(
      ({ live, active }: { live: string[]; active: string | null }) =>
        usePelagoWorkingSidebarStability({
          items,
          liveWorkingIds: live,
          activeItemId: active
        }),
      { initialProps: { live: ['bot-a'], active: 'bot-a' as string | null } }
    )

    // bot-a stops working while still selected -> stays pinned even after 10 seconds!
    rerender({ live: [], active: 'bot-a' })
    act(() => {
      vi.advanceTimersByTime(10_000)
    })
    expect(result.current.stableWorkingItems.map((x) => x.id)).toEqual(['bot-a'])
    expect(result.current.activePinnedId).toBe('bot-a')

    // User switches away -> collapses cleanly after 2000ms debounce.
    rerender({ live: [], active: 'bot-c' })
    act(() => {
      vi.advanceTimersByTime(WORKING_SIDEBAR_DEBOUNCE_MS)
    })
    expect(result.current.stableWorkingItems).toEqual([])
  })
})

describe('W2-01 Ctrl/Cmd hold (>350ms) 1-9 shortcut badges & immediate jump', () => {
  it('shows 1-9 badges after holding Ctrl >350ms, hides on keyup, and jumps immediately on Ctrl+2', () => {
    const a1 = vi.fn()
    const a2 = vi.fn()
    const targets = [
      { id: 'nav:briefing', onActivate: a1 },
      { id: 'nav:org', onActivate: a2 }
    ]
    const { result } = renderHook(() => useSidebarShortcutBadges(targets))

    expect(result.current.showBadges).toBe(false)

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Control', ctrlKey: true }))
      vi.advanceTimersByTime(SIDEBAR_SHORTCUT_HOLD_DELAY_MS - 50)
    })
    expect(result.current.showBadges).toBe(false)

    act(() => {
      vi.advanceTimersByTime(60)
    })
    expect(result.current.showBadges).toBe(true)
    expect(result.current.badgeIndexById.get('nav:briefing')).toBe(1)
    expect(result.current.badgeIndexById.get('nav:org')).toBe(2)

    // Ctrl+2 activates target #2 immediately and hides badges.
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '2', ctrlKey: true }))
    })
    expect(a2).toHaveBeenCalledTimes(1)
    expect(result.current.showBadges).toBe(false)
  })
})

describe('W2-01 5s delayed-Undo lightweight conversation delete', () => {
  it('cancels permanent deletion when Undo is clicked within 5s', () => {
    const onCommitDelete = vi.fn()
    scheduleDelayedUndoDelete({
      key: 'thread:t-1',
      label: 'Design review',
      onCommitDelete
    })

    expect(isChatPendingDeletion('thread:t-1')).toBe(true)
    expect(onCommitDelete).not.toHaveBeenCalled()
    expect(toastCalls).toHaveLength(1)
    expect(toastCalls[0]!.opts.duration).toBe(DELAYED_UNDO_DELETE_MS)

    // Click Undo at 3s -> restores item and never commits permanent delete.
    act(() => {
      vi.advanceTimersByTime(3_000)
      toastCalls[0]!.opts.action?.onClick()
      vi.advanceTimersByTime(10_000)
    })

    expect(isChatPendingDeletion('thread:t-1')).toBe(false)
    expect(onCommitDelete).not.toHaveBeenCalled()
  })

  it('commits permanent deletion after 5s when not undone', () => {
    const onCommitDelete = vi.fn()
    scheduleDelayedUndoDelete({
      key: 'thread:t-2',
      label: 'Scratch chat',
      onCommitDelete
    })

    act(() => {
      vi.advanceTimersByTime(DELAYED_UNDO_DELETE_MS - 100)
    })
    expect(onCommitDelete).not.toHaveBeenCalled()

    act(() => {
      vi.advanceTimersByTime(150)
    })
    expect(onCommitDelete).toHaveBeenCalledTimes(1)
    expect(isChatPendingDeletion('thread:t-2')).toBe(false)
  })
})
