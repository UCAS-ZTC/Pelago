import { useCallback, useEffect, useRef } from 'react'
import {
  DEFAULT_SUBMENU_GRACE_MS,
  DEFAULT_SUBMENU_TRIANGLE_PAD_Y,
  DEFAULT_SUBMENU_TRIANGLE_SLOP_X,
  SubmenuSafeTriangleTracker,
  type Point2D,
  type Rect2D
} from './submenu-safe-triangle'

export type UseSubmenuSafeTriangleArgs = {
  /** Key of the currently open submenu, or null when closed. */
  activeKey: string | null
  /** Resolves the bounding rectangle of the open submenu panel (or null if unmounted). */
  getSubmenuRect: () => Rect2D | null
  /** Called once the pointer leaves the safe triangle and the grace window expires. */
  onClose: () => void
  graceMs?: number
  padY?: number
  slopX?: number
}

export type SubmenuSafeTriangleController = {
  /** Call on pointer/mouse move over the active submenu's trigger row to anchor the triangle apex. */
  noteTriggerPointer: (key: string, event: { clientX: number; clientY: number }) => void
  /** Call on pointer/mouse move inside the parent menu to keep the latest pointer coordinate fresh. */
  trackPointer: (event: { clientX: number; clientY: number }) => void
  /** Call when hovering a sibling item or leaving the trigger; holds open along diagonal travel. */
  requestClose: (point?: Point2D) => void
  /** Call when entering the submenu panel or re-entering the trigger to cancel any pending close. */
  cancelClose: () => void
  /** Immediately drops timers and triangle state. */
  reset: () => void
}

/**
 * Reusable React hook providing geometric safe-triangle pointer grace for nested submenus and
 * hover popovers so diagonal pointer travel across sibling items does not collapse the submenu.
 */
export function useSubmenuSafeTriangle({
  activeKey,
  getSubmenuRect,
  onClose,
  graceMs = DEFAULT_SUBMENU_GRACE_MS,
  padY = DEFAULT_SUBMENU_TRIANGLE_PAD_Y,
  slopX = DEFAULT_SUBMENU_TRIANGLE_SLOP_X
}: UseSubmenuSafeTriangleArgs): SubmenuSafeTriangleController {
  const trackerRef = useRef<SubmenuSafeTriangleTracker | null>(null)
  const lastPointerRef = useRef<Point2D | null>(null)
  const timerRef = useRef<number | undefined>(undefined)
  const onCloseRef = useRef(onClose)
  const getRectRef = useRef(getSubmenuRect)

  useEffect(() => {
    onCloseRef.current = onClose
    getRectRef.current = getSubmenuRect
  }, [getSubmenuRect, onClose])

  const getTracker = useCallback((): SubmenuSafeTriangleTracker => {
    if (!trackerRef.current) {
      trackerRef.current = new SubmenuSafeTriangleTracker({ graceMs, padY, slopX })
    }
    return trackerRef.current
  }, [graceMs, padY, slopX])

  const cancelClose = useCallback((): void => {
    if (timerRef.current !== undefined) {
      window.clearTimeout(timerRef.current)
      timerRef.current = undefined
    }
  }, [])

  const reset = useCallback((): void => {
    cancelClose()
    trackerRef.current?.reset()
    lastPointerRef.current = null
  }, [cancelClose])

  useEffect(() => {
    if (activeKey === null) {
      reset()
    }
  }, [activeKey, reset])

  useEffect(() => cancelClose, [cancelClose])

  const noteTriggerPointer = useCallback(
    (key: string, event: { clientX: number; clientY: number }): void => {
      cancelClose()
      const point = { x: event.clientX, y: event.clientY }
      lastPointerRef.current = point
      getTracker().noteTrigger(key, point)
    },
    [cancelClose, getTracker]
  )

  const trackPointer = useCallback((event: { clientX: number; clientY: number }): void => {
    lastPointerRef.current = { x: event.clientX, y: event.clientY }
  }, [])

  const scheduleCheck = useCallback((): void => {
    const armTimer = (): void => {
      cancelClose()
      timerRef.current = window.setTimeout(() => {
        timerRef.current = undefined
        const pointer = lastPointerRef.current
        const rect = getRectRef.current()
        if (getTracker().shouldHold(pointer, rect)) {
          armTimer()
          return
        }
        onCloseRef.current()
      }, graceMs)
    }
    armTimer()
  }, [cancelClose, getTracker, graceMs])

  const requestClose = useCallback(
    (point?: Point2D): void => {
      const targetPoint = point ?? lastPointerRef.current
      if (point) {
        lastPointerRef.current = point
      }
      const rect = getRectRef.current()
      if (getTracker().shouldHold(targetPoint, rect)) {
        if (timerRef.current === undefined) {
          scheduleCheck()
        }
        return
      }
      cancelClose()
      onCloseRef.current()
    },
    [cancelClose, getTracker, scheduleCheck]
  )

  return {
    noteTriggerPointer,
    trackPointer,
    requestClose,
    cancelClose,
    reset
  }
}
