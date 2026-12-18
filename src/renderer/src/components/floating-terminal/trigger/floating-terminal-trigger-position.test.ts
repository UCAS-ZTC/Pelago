// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { keepFloatingTerminalTriggerClear } from './floating-terminal-trigger-position'

const originalInnerWidth = window.innerWidth
const originalInnerHeight = window.innerHeight

function setViewport(width: number, height: number): void {
  Object.defineProperty(window, 'innerWidth', { value: width, configurable: true })
  Object.defineProperty(window, 'innerHeight', { value: height, configurable: true })
}

afterEach(() => {
  setViewport(originalInnerWidth, originalInnerHeight)
})

describe('keepFloatingTerminalTriggerClear (H-04)', () => {
  it('steps left of a full-height right drawer when no vertical clearance exists', () => {
    setViewport(1200, 700)
    const rightDrawer = { left: 900, top: 44, right: 1200, bottom: 700, paneBottom: 700 }
    const result = keepFloatingTerminalTriggerClear({ left: 1140, top: 592 }, [rightDrawer])
    expect(result.left + 36).toBeLessThanOrEqual(rightDrawer.left)
    expect(result.top).toBe(592)
  })

  it('clears both a full-height right drawer and an adjacent bottom chat composer', () => {
    setViewport(1200, 700)
    const rightDrawer = { left: 900, top: 44, right: 1200, bottom: 700, paneBottom: 700 }
    const bottomComposer = { left: 260, top: 580, right: 900, bottom: 700, paneBottom: 700 }
    const result = keepFloatingTerminalTriggerClear({ left: 1140, top: 592 }, [
      rightDrawer,
      bottomComposer
    ])
    expect(result.left + 36).toBeLessThanOrEqual(rightDrawer.left)
    expect(result.top + 36).toBeLessThanOrEqual(bottomComposer.top)
  })
})
