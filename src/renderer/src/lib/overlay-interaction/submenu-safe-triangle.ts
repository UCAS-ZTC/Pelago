// Zero-dependency safe-triangle pointer geometry for nested submenus and hover popovers.

export type Point2D = {
  x: number
  y: number
}

export type Rect2D = {
  left: number
  top: number
  right: number
  bottom: number
}

/** Default grace period (ms) holding a submenu open while the pointer crosses sibling items. */
export const DEFAULT_SUBMENU_GRACE_MS = 160

/** Default vertical padding (px) added to top and bottom corners of the target submenu edge. */
export const DEFAULT_SUBMENU_TRIANGLE_PAD_Y = 14

/** Default horizontal/bounding slop (px) to avoid pixel-edge flicker on trigger exit. */
export const DEFAULT_SUBMENU_TRIANGLE_SLOP_X = 4

function crossSign(p1: Point2D, p2: Point2D, p3: Point2D): number {
  return (p1.x - p3.x) * (p2.y - p3.y) - (p2.x - p3.x) * (p1.y - p3.y)
}

/** Pure point-in-triangle test (inclusive of edges and vertices). */
export function isPointInTriangle(point: Point2D, a: Point2D, b: Point2D, c: Point2D): boolean {
  const d1 = crossSign(point, a, b)
  const d2 = crossSign(point, b, c)
  const d3 = crossSign(point, c, a)
  const hasNeg = d1 < 0 || d2 < 0 || d3 < 0
  const hasPos = d1 > 0 || d2 > 0 || d3 > 0
  return !(hasNeg && hasPos)
}

/**
 * Reports whether `pointer` lies inside the safe-triangle corridor stretching from `exitPoint`
 * (where the pointer left the submenu trigger) to the near vertical edge of `submenuRect`.
 * Works symmetrically whether the submenu opens to the right or collision-flips to the left.
 */
export function isPointInSubmenuSafeTriangle(
  exitPoint: Point2D,
  pointer: Point2D,
  submenuRect: Rect2D,
  options?: { padY?: number; slopX?: number }
): boolean {
  const width = submenuRect.right - submenuRect.left
  const height = submenuRect.bottom - submenuRect.top
  if (width <= 0 || height <= 0) {
    return false
  }
  const padY = options?.padY ?? DEFAULT_SUBMENU_TRIANGLE_PAD_Y
  const slopX = options?.slopX ?? DEFAULT_SUBMENU_TRIANGLE_SLOP_X

  // Already inside (or brushing) the submenu panel itself.
  if (
    pointer.x >= submenuRect.left - slopX &&
    pointer.x <= submenuRect.right + slopX &&
    pointer.y >= submenuRect.top - slopX &&
    pointer.y <= submenuRect.bottom + slopX
  ) {
    return true
  }

  let edgeX: number
  if (submenuRect.left >= exitPoint.x) {
    // Submenu sits to the right of the exit point.
    edgeX = submenuRect.left
    if (pointer.x < exitPoint.x - slopX || pointer.x > edgeX + slopX) {
      return false
    }
  } else if (submenuRect.right <= exitPoint.x) {
    // Submenu collision-flipped to the left of the exit point.
    edgeX = submenuRect.right
    if (pointer.x > exitPoint.x + slopX || pointer.x < edgeX - slopX) {
      return false
    }
  } else {
    // Vertically overlapping submenu (e.g. opened directly below/above trigger).
    return false
  }

  const topCorner: Point2D = { x: edgeX, y: submenuRect.top - padY }
  const bottomCorner: Point2D = { x: edgeX, y: submenuRect.bottom + padY }
  return isPointInTriangle(pointer, exitPoint, topCorner, bottomCorner)
}

export type SubmenuSafeTriangleTrackerOptions = {
  graceMs?: number
  padY?: number
  slopX?: number
}

/** Stateful safe-triangle corridor + grace window tracker with injectable timestamps for testing. */
export class SubmenuSafeTriangleTracker {
  private activeKey: string | null = null
  private exitPoint: Point2D | null = null
  private graceUntil = 0
  private pendingDrop = false
  private readonly graceMs: number
  private readonly padY: number
  private readonly slopX: number

  constructor(options?: SubmenuSafeTriangleTrackerOptions) {
    this.graceMs = options?.graceMs ?? DEFAULT_SUBMENU_GRACE_MS
    this.padY = options?.padY ?? DEFAULT_SUBMENU_TRIANGLE_PAD_Y
    this.slopX = options?.slopX ?? DEFAULT_SUBMENU_TRIANGLE_SLOP_X
  }

  noteTrigger(key: string, point?: Point2D | null): void {
    if (this.activeKey !== key) {
      this.activeKey = key
      this.exitPoint = null
      this.pendingDrop = false
    }
    if (point) {
      this.exitPoint = { x: point.x, y: point.y }
    }
    this.pendingDrop = false
  }

  /**
   * Returns true while the open submenu should stay alive (either inside the diagonal safe
   * triangle corridor toward `submenuRect`, or within the brief post-exit grace window).
   */
  shouldHold(
    pointer: Point2D | null,
    submenuRect: Rect2D | null,
    now: number = Date.now()
  ): boolean {
    if (this.activeKey === null) {
      return false
    }
    if (
      pointer &&
      this.exitPoint &&
      submenuRect &&
      isPointInSubmenuSafeTriangle(this.exitPoint, pointer, submenuRect, {
        padY: this.padY,
        slopX: this.slopX
      })
    ) {
      this.graceUntil = now + this.graceMs
      this.pendingDrop = true
      return true
    }
    if (!this.pendingDrop) {
      this.graceUntil = now + this.graceMs
      this.pendingDrop = true
      return true
    }
    return now < this.graceUntil
  }

  reset(): void {
    this.activeKey = null
    this.exitPoint = null
    this.graceUntil = 0
    this.pendingDrop = false
  }
}
