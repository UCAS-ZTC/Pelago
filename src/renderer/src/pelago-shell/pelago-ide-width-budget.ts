// Pure responsive width budget calculation for Engineering IDE's 3-column layout (Left Explorer, Center Stage, Right AI Agent).
import type { PelagoIdeLayoutState } from './pelago-ide-layout-store'

export const IDE_MIN_CENTER_WIDTH = 420
export const IDE_MIN_LEFT_WIDTH = 188
export const IDE_MAX_LEFT_WIDTH = 420
export const IDE_MIN_RIGHT_WIDTH = 280
export const IDE_MAX_RIGHT_WIDTH = 560
export const IDE_COMPACT_VIEWPORT_MAX_WIDTH = 1040
const COMPACT_SINGLE_LEFT_CAP = 260
const COMPACT_SINGLE_RIGHT_CAP = 340

export type PelagoIdeWidthBudget = {
  leftWidth: number
  rightWidth: number
  maxLeftWidth: number
  maxRightWidth: number
  isCompactViewport: boolean
}

export function computePelagoIdeWidthBudget(
  ideLayout: Pick<PelagoIdeLayoutState, 'leftOpen' | 'leftWidth' | 'rightAgentOpen' | 'rightAgentWidth'>,
  viewportWidth: number
): PelagoIdeWidthBudget {
  const isCompactViewport = viewportWidth <= IDE_COMPACT_VIEWPORT_MAX_WIDTH
  const available = Math.max(0, viewportWidth - IDE_MIN_CENTER_WIDTH)
  const leftOpen = ideLayout.leftOpen
  const rightOpen = ideLayout.rightAgentOpen

  let leftWidth = ideLayout.leftWidth
  let rightWidth = ideLayout.rightAgentWidth

  if (leftOpen && rightOpen && leftWidth + rightWidth > available) {
    const excess = leftWidth + rightWidth - available
    const rightSlack = Math.max(0, rightWidth - IDE_MIN_RIGHT_WIDTH)
    const takeRight = Math.min(rightSlack, Math.ceil(excess * 0.65))
    rightWidth -= takeRight
    const leftSlack = Math.max(0, leftWidth - IDE_MIN_LEFT_WIDTH)
    const takeLeft = Math.min(leftSlack, excess - takeRight)
    leftWidth -= takeLeft
    if (leftWidth + rightWidth > available) {
      const ratio = available / Math.max(1, leftWidth + rightWidth)
      leftWidth = Math.max(160, Math.floor(leftWidth * ratio))
      rightWidth = Math.max(240, Math.floor(rightWidth * ratio))
    }
  } else if (leftOpen && !rightOpen) {
    const singleCap = isCompactViewport ? COMPACT_SINGLE_LEFT_CAP : IDE_MAX_LEFT_WIDTH
    leftWidth = Math.min(leftWidth, singleCap, Math.max(IDE_MIN_LEFT_WIDTH, available))
  } else if (rightOpen && !leftOpen) {
    const singleCap = isCompactViewport ? COMPACT_SINGLE_RIGHT_CAP : IDE_MAX_RIGHT_WIDTH
    rightWidth = Math.min(rightWidth, singleCap, Math.max(IDE_MIN_RIGHT_WIDTH, available))
  }

  const maxLeftWidth = Math.min(
    IDE_MAX_LEFT_WIDTH,
    Math.max(IDE_MIN_LEFT_WIDTH, available - (rightOpen ? rightWidth : 0))
  )
  const maxRightWidth = Math.min(
    IDE_MAX_RIGHT_WIDTH,
    Math.max(IDE_MIN_RIGHT_WIDTH, available - (leftOpen ? leftWidth : 0))
  )

  return { leftWidth, rightWidth, maxLeftWidth, maxRightWidth, isCompactViewport }
}
