// @vitest-environment happy-dom
// Verifies RightSidebar measures its enclosing workspace row rather than shrink-locking to 220px inside [data-pelago-right-sidebar-slot].
import { act, cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'

vi.mock('./right-sidebar-panel-content', () => ({
  RightSidebarPanelContent: () => <div data-testid="mock-right-sidebar-panel" />
}))
vi.mock('../bots/use-bot-panel-memory', () => ({
  useBotPanelMemory: () => {}
}))
vi.mock('./activity-bar/lazy-activity-bar-position-menu', () => ({
  ActivityBarPositionMenuHost: () => null
}))
const MockTabIcon = (): React.JSX.Element => <span />

vi.mock('./activity-bar/use-right-sidebar-activity-items', () => ({
  useRightSidebarActivityItems: () => ({
    visibleItems: [{ id: 'explorer', title: 'Files', label: 'Files', icon: MockTabIcon }],
    activeFolderWorkspaceKey: null,
    pluginSystemEnabled: false,
    pluginFetchStatus: 'idle',
    installedPluginTabKeys: new Set<string>(),
    isBotPage: false
  })
}))

import RightSidebar from './RightSidebar'

const initialStoreState = useAppStore.getState()

function mockRectWidth(el: HTMLElement, getWidth: () => number): void {
  Object.defineProperty(el, 'getBoundingClientRect', {
    configurable: true,
    value: () => {
      const width = getWidth()
      return {
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: width,
        bottom: 800,
        width,
        height: 800,
        toJSON: () => ({})
      }
    }
  })
}

describe('[BS-P0-01] RightSidebar ancestor width measurement', () => {
  const observed = new Map<Element, ResizeObserverCallback>()
  const originalResizeObserver = globalThis.ResizeObserver

  beforeEach(() => {
    observed.clear()
    globalThis.ResizeObserver = class MockResizeObserver {
      private readonly cb: ResizeObserverCallback
      constructor(cb: ResizeObserverCallback) {
        this.cb = cb
      }
      observe(target: Element): void {
        observed.set(target, this.cb)
      }
      unobserve(target: Element): void {
        observed.delete(target)
      }
      disconnect(): void {
        for (const [el, cb] of observed.entries()) {
          if (cb === this.cb) {
            observed.delete(el)
          }
        }
      }
    } as unknown as typeof ResizeObserver
    useAppStore.setState(
      {
        ...initialStoreState,
        rightSidebarOpen: true,
        rightSidebarWidth: 360,
        activityBarPosition: 'top'
      },
      true
    )
  })

  afterEach(() => {
    cleanup()
    globalThis.ResizeObserver = originalResizeObserver
    useAppStore.setState(initialStoreState, true)
  })

  it('does not shrink-lock to 220px when mounted inside a shrink-0 [data-pelago-right-sidebar-slot]', async () => {
    let rowWidth = 1200
    const row = document.createElement('div')
    const slot = document.createElement('div')
    slot.setAttribute('data-pelago-right-sidebar-slot', '')
    row.appendChild(slot)
    document.body.appendChild(row)

    mockRectWidth(row, () => rowWidth)
    // A shrink-0 slot has width equal to RightSidebar's own rendered width (360px).
    mockRectWidth(slot, () => 360)

    try {
      render(
        <TooltipProvider>
          <RightSidebar />
        </TooltipProvider>,
        { container: slot }
      )

      const sidebarRoot = slot.firstElementChild as HTMLElement
      await waitFor(() => {
        expect(sidebarRoot.style.width).toBe('360px')
      })
      expect(observed.has(row)).toBe(true)
      expect(observed.has(slot)).toBe(false)

      // Shrinking the enclosing row clamps RightSidebar cleanly without pinning it to 220px.
      act(() => {
        rowWidth = 620
        observed.get(row)?.([], {} as ResizeObserver)
      })
      await waitFor(() => {
        expect(sidebarRoot.style.width).toBe('300px')
      })
    } finally {
      row.remove()
    }
  })

  it('measures parentElement directly in Classic shell without a pelago slot wrapper', async () => {
    const classicRow = document.createElement('div')
    document.body.appendChild(classicRow)
    mockRectWidth(classicRow, () => 1000)

    try {
      render(
        <TooltipProvider>
          <RightSidebar />
        </TooltipProvider>,
        { container: classicRow }
      )

      const sidebarRoot = classicRow.firstElementChild as HTMLElement
      await waitFor(() => {
        expect(sidebarRoot.style.width).toBe('360px')
      })
      expect(observed.has(classicRow)).toBe(true)
    } finally {
      classicRow.remove()
    }
  })

  it('subtracts data-pelago-right-sidebar-reserve from hostRow width and reacts to attribute changes', async () => {
    useAppStore.setState({
      rightSidebarOpen: true,
      rightSidebarWidth: 420,
      activityBarPosition: 'side'
    })
    const row = document.createElement('div')
    const slot = document.createElement('div')
    slot.setAttribute('data-pelago-right-sidebar-slot', '')
    // 1200px row - 560px sibling reserve = 640px available -> max panel 640 - 320 - 40 = 280px (+ 40px bar = 320px).
    slot.setAttribute('data-pelago-right-sidebar-reserve', '560')
    row.appendChild(slot)
    document.body.appendChild(row)

    mockRectWidth(row, () => 1200)
    mockRectWidth(slot, () => 320)

    try {
      render(
        <TooltipProvider>
          <RightSidebar />
        </TooltipProvider>,
        { container: slot }
      )

      const sidebarRoot = slot.firstElementChild as HTMLElement
      await waitFor(() => {
        expect(sidebarRoot.style.width).toBe('320px')
      })

      // Lowering sibling reserve lets RightSidebar expand back to its requested 420px + 40px side bar.
      act(() => {
        slot.setAttribute('data-pelago-right-sidebar-reserve', '200')
      })
      await waitFor(() => {
        expect(sidebarRoot.style.width).toBe('460px')
      })

      // Increasing sibling reserve clamps panel cleanly down to minimum 220px + 40px side bar.
      act(() => {
        slot.setAttribute('data-pelago-right-sidebar-reserve', '700')
      })
      await waitFor(() => {
        expect(sidebarRoot.style.width).toBe('260px')
      })
    } finally {
      row.remove()
    }
  })
})
