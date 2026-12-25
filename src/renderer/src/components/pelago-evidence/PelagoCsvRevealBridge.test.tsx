// @vitest-environment happy-dom
// R1-45 regression tests: narrowed [data-testid="csv-scroll"] MutationObserver + rAF coalescing in PelagoCsvRevealBridge.
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { PelagoCsvRevealBridge } from './PelagoCsvRevealBridge'

describe('R1-45 PelagoCsvRevealBridge narrowed MutationObserver & rAF coalescing', () => {
  let queuedRafs: Map<number, FrameRequestCallback>
  let nextRafId: number
  let cancelRafSpy: Mock<(id: number) => void>
  let observedTargets: Node[]
  let disconnectSpy: Mock<() => void>
  let moCallbacks: MutationCallback[]

  beforeEach(() => {
    queuedRafs = new Map()
    nextRafId = 1
    observedTargets = []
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
      observe(target: Node): void {
        observedTargets.push(target)
      }
      disconnect(): void {
        disconnectSpy()
      }
      takeRecords(): MutationRecord[] {
        return []
      }
    }
    vi.stubGlobal('MutationObserver', FakeMutationObserver)
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('observes [data-testid="csv-scroll"] directly and coalesces 50 burst mutations into 1 rAF layout read', () => {
    const clientHeightReads = vi.fn(() => 280)
    const { container, unmount } = render(
      <PelagoCsvRevealBridge
        filePath="/tmp/sales.csv"
        reveal={{
          filePath: '/tmp/sales.csv',
          line: 42,
          column: 1,
          matchLength: 4,
          rowNumber: 42,
          matchedText: '99.5'
        }}
      >
        <div data-testid="csv-scroll" />
      </PelagoCsvRevealBridge>
    )

    const scrollEl = container.querySelector<HTMLElement>('[data-testid="csv-scroll"]')!
    expect(observedTargets[0]).toBe(scrollEl)
    Object.defineProperty(scrollEl, 'clientHeight', {
      configurable: true,
      get: clientHeightReads
    })

    // Fire 50 rapid virtualized row mutations before rAF ticks.
    const moCb = moCallbacks[0]!
    act(() => {
      for (let i = 0; i < 50; i += 1) {
        const placeholder = document.createElement('div')
        placeholder.setAttribute('role', 'row')
        placeholder.setAttribute('aria-rowindex', String(i + 1))
        scrollEl.appendChild(placeholder)
        moCb([], {} as MutationObserver)
      }
    })
    expect(clientHeightReads).toHaveBeenCalledTimes(0)
    expect(queuedRafs.size).toBe(1)

    // Add the target row (aria-rowindex=42) and flush the single rAF.
    const targetRow = scrollEl.querySelector<HTMLElement>('[role="row"][aria-rowindex="42"]')!
    const cell = document.createElement('div')
    cell.setAttribute('data-csv-column', '1')
    cell.textContent = '99.5'
    targetRow.appendChild(cell)

    act(() => {
      const pending = [...queuedRafs.entries()]
      queuedRafs.clear()
      for (const [, cb] of pending) {
        cb(16)
      }
    })

    expect(clientHeightReads).toHaveBeenCalledTimes(1)
    expect(targetRow.getAttribute('data-pelago-csv-reveal')).toBe('row')
    expect(cell.getAttribute('data-pelago-csv-reveal')).toBe('cell')
    expect(disconnectSpy).toHaveBeenCalledTimes(1)

    unmount()
  })

  it('cancels pending rAF and disconnects observer when unmounted mid-frame', () => {
    const { unmount } = render(
      <PelagoCsvRevealBridge
        filePath="/tmp/pending.csv"
        reveal={{
          filePath: '/tmp/pending.csv',
          line: 100,
          column: 1,
          matchLength: 3,
          rowNumber: 100
        }}
      >
        <div data-testid="csv-scroll" />
      </PelagoCsvRevealBridge>
    )

    act(() => {
      moCallbacks[0]?.([], {} as MutationObserver)
    })
    expect(queuedRafs.size).toBe(1)

    unmount()
    expect(cancelRafSpy).toHaveBeenCalledTimes(1)
    expect(disconnectSpy).toHaveBeenCalled()
    expect(queuedRafs.size).toBe(0)
  })
})
