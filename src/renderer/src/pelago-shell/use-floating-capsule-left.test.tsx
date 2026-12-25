// @vitest-environment happy-dom
// R1-45 regression tests: rAF-coalesced MutationObserver measurements & cleanup in useFloatingCapsuleLeftPx.
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { useFloatingCapsuleLeftPx } from './use-floating-capsule-left'

function CapsuleProbe({
  showDesktopSidebar = true,
  showSettingsOffset = true
}: {
  showDesktopSidebar?: boolean
  showSettingsOffset?: boolean
}): React.JSX.Element {
  const leftPx = useFloatingCapsuleLeftPx({
    showDesktopSidebar,
    sidebarMode: 'expanded',
    showInlineProjectsTree: false,
    storeSidebarWidth: 260,
    showSettingsOffset,
    zenHidesChrome: false
  })
  return <div data-testid="capsule-left">{leftPx}</div>
}

describe('R1-45 useFloatingCapsuleLeftPx rAF reflow coalescing', () => {
  let shellEl: HTMLDivElement
  let sidebarEl: HTMLDivElement
  let rectSpy: Mock<() => DOMRect>
  let queuedRafs: Map<number, FrameRequestCallback>
  let nextRafId: number
  let cancelRafSpy: Mock<(id: number) => void>
  let disconnectSpy: Mock<() => void>
  let moCallbacks: MutationCallback[]

  beforeEach(() => {
    queuedRafs = new Map()
    nextRafId = 1
    moCallbacks = []
    disconnectSpy = vi.fn()
    cancelRafSpy = vi.fn((id: number) => {
      queuedRafs.delete(id)
    })

    vi.stubGlobal(
      'requestAnimationFrame',
      vi.fn((cb: FrameRequestCallback) => {
        const id = nextRafId++
        queuedRafs.set(id, cb)
        return id
      })
    )
    vi.stubGlobal('cancelAnimationFrame', cancelRafSpy)

    class FakeMutationObserver {
      constructor(callback: MutationCallback) {
        moCallbacks.push(callback)
      }
      observe(): void {}
      disconnect(): void {
        disconnectSpy()
      }
      takeRecords(): MutationRecord[] {
        return []
      }
    }
    vi.stubGlobal('MutationObserver', FakeMutationObserver)

    shellEl = document.createElement('div')
    shellEl.setAttribute('data-pelago-shell', 'company-desk')
    sidebarEl = document.createElement('div')
    sidebarEl.setAttribute('data-pelago-company-sidebar', '')
    rectSpy = vi.fn(() => ({ width: 256 }) as DOMRect)
    sidebarEl.getBoundingClientRect = rectSpy as never
    shellEl.appendChild(sidebarEl)
    document.body.appendChild(shellEl)
  })

  afterEach(() => {
    cleanup()
    shellEl.remove()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('coalesces 50 streaming DOM mutations into at most 1 getBoundingClientRect call per animation frame', () => {
    // Settings aside is intentionally missing -> MutationObserver attaches to company-desk.
    render(<CapsuleProbe showDesktopSidebar showSettingsOffset />)
    expect(rectSpy).toHaveBeenCalledTimes(1) // initial sync on mount
    expect(moCallbacks.length).toBe(1)

    rectSpy.mockClear()

    // Insert 50 streaming child nodes and fire 50 MutationObserver notifications in the same frame.
    const moCb = moCallbacks[0]!
    act(() => {
      for (let i = 0; i < 50; i += 1) {
        const chunk = document.createElement('span')
        chunk.textContent = `token-${i}`
        shellEl.appendChild(chunk)
        moCb([], {} as MutationObserver)
      }
    })

    // Zero synchronous reflows before the animation frame fires!
    expect(rectSpy).toHaveBeenCalledTimes(0)
    expect(queuedRafs.size).toBe(1)

    // Flushing the single rAF invokes getBoundingClientRect at most once.
    act(() => {
      const pending = [...queuedRafs.entries()]
      queuedRafs.clear()
      for (const [, cb] of pending) {
        cb(16)
      }
    })
    expect(rectSpy).toHaveBeenCalledTimes(1)
  })

  it('cancels pending rAF and disconnects MutationObserver cleanly on unmount', () => {
    const { unmount } = render(<CapsuleProbe showDesktopSidebar showSettingsOffset />)
    expect(moCallbacks.length).toBe(1)

    act(() => {
      moCallbacks[0]?.([], {} as MutationObserver)
    })
    expect(queuedRafs.size).toBe(1)

    unmount()
    expect(cancelRafSpy).toHaveBeenCalledTimes(1)
    expect(disconnectSpy).toHaveBeenCalledTimes(1)
    expect(queuedRafs.size).toBe(0)
  })
})
