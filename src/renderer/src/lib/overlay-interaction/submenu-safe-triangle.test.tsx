// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_SUBMENU_GRACE_MS,
  isPointInSubmenuSafeTriangle,
  isPointInTriangle,
  SubmenuSafeTriangleTracker,
  type Rect2D
} from './submenu-safe-triangle'
import {
  useSubmenuSafeTriangle,
  type SubmenuSafeTriangleController
} from './use-submenu-safe-triangle'

let container: HTMLDivElement
let root: ReturnType<typeof createRoot>

beforeEach(() => {
  vi.useFakeTimers()
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.useRealTimers()
})

describe('Submenu safe-triangle pointer grace', () => {
  const rightSubmenu: Rect2D = { left: 220, top: 80, right: 420, bottom: 260 }
  const leftSubmenu: Rect2D = { left: 10, top: 80, right: 180, bottom: 260 }

  it('checks point-in-triangle geometry accurately', () => {
    const a = { x: 0, y: 0 }
    const b = { x: 100, y: 0 }
    const c = { x: 0, y: 100 }
    expect(isPointInTriangle({ x: 25, y: 25 }, a, b, c)).toBe(true)
    expect(isPointInTriangle({ x: 0, y: 50 }, a, b, c)).toBe(true)
    expect(isPointInTriangle({ x: 80, y: 80 }, a, b, c)).toBe(false)
  })

  it('supports diagonal travel toward both right-opening and left-flipped submenus', () => {
    const exitRight = { x: 150, y: 100 }
    // Diagonal travel down-right across sibling menu rows toward the bottom of rightSubmenu.
    expect(isPointInSubmenuSafeTriangle(exitRight, { x: 185, y: 165 }, rightSubmenu)).toBe(true)
    // Inside the submenu panel itself.
    expect(isPointInSubmenuSafeTriangle(exitRight, { x: 260, y: 150 }, rightSubmenu)).toBe(true)
    // Moving straight down on the left side, outside the diagonal corridor.
    expect(isPointInSubmenuSafeTriangle(exitRight, { x: 120, y: 220 }, rightSubmenu)).toBe(false)

    // Left-flipped submenu (collision-flipped when near right screen edge).
    const exitLeft = { x: 240, y: 100 }
    expect(isPointInSubmenuSafeTriangle(exitLeft, { x: 205, y: 170 }, leftSubmenu)).toBe(true)
    expect(isPointInSubmenuSafeTriangle(exitLeft, { x: 260, y: 220 }, leftSubmenu)).toBe(false)
  })

  it('holds submenu open during diagonal movement and closes once pointer leaves corridor and grace expires', () => {
    const tracker = new SubmenuSafeTriangleTracker({ graceMs: 160 })
    tracker.noteTrigger('wsl', { x: 150, y: 100 })

    // Crossing sibling row diagonally inside corridor at t=1000.
    expect(tracker.shouldHold({ x: 185, y: 155 }, rightSubmenu, 1000)).toBe(true)
    // Continuing diagonally at t=1120 refreshes grace window.
    expect(tracker.shouldHold({ x: 205, y: 180 }, rightSubmenu, 1120)).toBe(true)
    // Pointer moves away from corridor at t=1150 -> still within grace until 1120 + 160 = 1280.
    expect(tracker.shouldHold({ x: 90, y: 240 }, rightSubmenu, 1150)).toBe(true)
    // Past grace at t=1285 -> allows close.
    expect(tracker.shouldHold({ x: 90, y: 240 }, rightSubmenu, 1285)).toBe(false)
  })

  it('wires safely through useSubmenuSafeTriangle React hook', () => {
    const onClose = vi.fn()
    let ctrl!: SubmenuSafeTriangleController

    function Harness({ activeKey }: { activeKey: string | null }) {
      ctrl = useSubmenuSafeTriangle({
        activeKey,
        getSubmenuRect: () => rightSubmenu,
        onClose
      })
      return null
    }

    act(() => root.render(<Harness activeKey="add-host" />))
    act(() => ctrl.noteTriggerPointer('add-host', { clientX: 150, clientY: 100 }))

    // Diagonal move onto sibling item does NOT immediately close.
    act(() => ctrl.requestClose({ x: 190, y: 160 }))
    expect(onClose).not.toHaveBeenCalled()

    // Entering submenu panel cancels close completely.
    act(() => ctrl.cancelClose())
    act(() => vi.advanceTimersByTime(DEFAULT_SUBMENU_GRACE_MS * 3))
    expect(onClose).not.toHaveBeenCalled()

    // Moving far away from corridor closes cleanly after grace period.
    act(() => ctrl.noteTriggerPointer('add-host', { clientX: 150, clientY: 100 }))
    act(() => ctrl.requestClose({ x: 80, y: 280 }))
    expect(onClose).not.toHaveBeenCalled()
    act(() => vi.advanceTimersByTime(DEFAULT_SUBMENU_GRACE_MS + 10))
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
