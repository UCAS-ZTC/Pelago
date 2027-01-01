import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type RefObject
} from 'react'
import {
  DEFAULT_FLOATING_POSITION,
  type FloatingPosition
} from './floating-position-store'
import {
  FLOATING_BOTTOM_INSET_PX,
  FLOATING_EDGE_INSET_PX,
  clampFloatingOffset,
  floatingCanMoveY,
  floatingHintPlacement,
  floatingMeasuredLayout,
  floatingReanchor,
  floatingShownPosition,
  type FloatingLayout,
  type FloatingVerticalAnchor
} from './floating-placement'
import {
  floatingBottomClearance,
  floatingBottomPx,
  floatingKeyMove,
  measureFloatingSizes,
  sameFloatingSizes
} from './floating-drag-geometry'
import { startFloatingPointerDrag, type ActiveFloatingDrag } from './floating-pointer-drag'

const SNAP_ANIMATION_MS = 180

export type FloatingDragOptions = {
  bounds: HTMLElement | null
  paletteRef: RefObject<HTMLElement | null>
  position: FloatingPosition
  minTop: number
  bottomInset?: number
  edgeInset?: number
  defaultBottomInset?: number
  defaultPosition?: FloatingPosition
  verticalAnchor?: FloatingVerticalAnchor
  dragThresholdPx?: number
  focusGripOnDragStart?: boolean
  acquireDragPassthrough?: () => () => void
  onPositionChange: (position: FloatingPosition) => void
  onClickWithoutDrag?: (event: PointerEvent) => void
  onDragEnd?: (moved: boolean) => void
  hintHeight?: number
}

export type FloatingDragResult = {
  left: number | null
  top: number
  bottom: number | null
  canMove: boolean
  dragging: boolean
  snapping: boolean
  shownPosition: FloatingPosition
  hintPlacement: CSSProperties
  gripProps: Pick<
    React.HTMLAttributes<HTMLElement>,
    'onPointerDown' | 'onDoubleClick' | 'onKeyDown'
  >
}

/** Placement and drag for a floating surface inside a bounds element, on both axes. */
export function useFloatingDrag({
  bounds,
  paletteRef,
  position,
  minTop,
  edgeInset = FLOATING_EDGE_INSET_PX,
  defaultBottomInset = FLOATING_BOTTOM_INSET_PX,
  bottomInset = defaultBottomInset,
  defaultPosition = DEFAULT_FLOATING_POSITION,
  verticalAnchor = 'top',
  dragThresholdPx = 0,
  focusGripOnDragStart = true,
  acquireDragPassthrough,
  onPositionChange,
  onClickWithoutDrag,
  onDragEnd,
  hintHeight
}: FloatingDragOptions): FloatingDragResult {
  const { x, y } = position
  const topMin = Math.max(edgeInset, minTop)
  const bottomClearance = floatingBottomClearance(bottomInset, defaultBottomInset)
  const [layout, setLayout] = useState<FloatingLayout | null>(null)
  const [dragging, setDragging] = useState(false)
  const [snapping, setSnapping] = useState(false)
  const snapTimerRef = useRef<number | undefined>(undefined)
  // A drag in progress reads the latest limits, so moving over a find bar or bottom bubble still clears it.
  const topMinRef = useRef(topMin)
  const bottomClearanceRef = useRef(bottomClearance)
  const dragRef = useRef<ActiveFloatingDrag | null>(null)

  useLayoutEffect(() => {
    topMinRef.current = topMin
    bottomClearanceRef.current = bottomClearance
    const drag = dragRef.current
    const palette = paletteRef.current
    if (drag && palette) {
      const clampedTop = clampFloatingOffset(
        drag.rawTop,
        drag.sizes.boundsHeight - bottomClearance,
        drag.sizes.paletteHeight,
        topMin,
        edgeInset
      )
      if (verticalAnchor === 'bottom') {
        const nextBottom = `${floatingBottomPx({ boundsHeight: drag.sizes.boundsHeight, paletteHeight: drag.sizes.paletteHeight, top: clampedTop }, defaultBottomInset, edgeInset)}px`
        if (palette.style.bottom !== nextBottom) {
          palette.style.bottom = nextBottom
        }
      } else {
        const nextTop = `${clampedTop}px`
        if (palette.style.top !== nextTop) {
          palette.style.top = nextTop
        }
      }
      return
    }
    setLayout((prev) =>
      prev
        ? floatingMeasuredLayout(
            prev,
            prev,
            { x: prev.x, y: prev.y },
            topMin,
            bottomClearance,
            edgeInset,
            verticalAnchor
          )
        : prev
    )
  }, [topMin, bottomClearance, paletteRef, edgeInset, defaultBottomInset, verticalAnchor])

  useLayoutEffect(() => {
    const palette = paletteRef.current
    if (!bounds || !palette) {
      return
    }
    const measure = (): void => {
      const rawSizes = measureFloatingSizes(bounds, palette, defaultBottomInset, edgeInset)
      if (rawSizes.boundsWidth === 0) {
        dragRef.current?.end(false)
        return
      }
      const drag = dragRef.current
      if (drag) {
        if (!sameFloatingSizes(rawSizes, drag.sizes)) {
          drag.end(false)
        } else {
          return
        }
      }
      setLayout((prev) =>
        floatingMeasuredLayout(
          prev,
          rawSizes,
          { x, y },
          topMinRef.current,
          bottomClearanceRef.current,
          edgeInset,
          verticalAnchor
        )
      )
    }
    measure()
    if (typeof ResizeObserver === 'undefined') {
      return
    }
    const observer = new ResizeObserver(measure)
    observer.observe(bounds)
    observer.observe(palette)
    return () => observer.disconnect()
  }, [bounds, paletteRef, x, y, defaultBottomInset, edgeInset, verticalAnchor])

  // Unmount mid-drag must still release listeners and passthrough cleanly.
  useEffect(() => {
    const drag = dragRef
    const timer = snapTimerRef
    return () => {
      drag.current?.end(false)
      window.clearTimeout(timer.current)
    }
  }, [])

  const canMoveX =
    layout !== null && layout.boundsWidth - layout.paletteWidth - edgeInset * 2 > 0
  const canMoveY =
    layout !== null &&
    floatingCanMoveY(
      layout.boundsHeight,
      layout.paletteHeight,
      layout.topMin,
      layout.bottomClearance ?? 0,
      edgeInset
    )
  const canMove = canMoveX || canMoveY
  const shownPosition = layout ? floatingShownPosition(layout, edgeInset) : position

  const commitPosition = (
    next: FloatingPosition,
    animate: boolean,
    reanchor: 'both' | 'x' | 'y' | 'none' = 'both'
  ): void => {
    if (animate) {
      setSnapping(true)
      window.clearTimeout(snapTimerRef.current)
      snapTimerRef.current = window.setTimeout(() => setSnapping(false), SNAP_ANIMATION_MS)
    }
    const clamped = { x: Math.min(1, Math.max(0, next.x)), y: Math.min(1, Math.max(0, next.y)) }
    if (clamped.x === x && clamped.y === y && layout && reanchor !== 'none') {
      const axis = reanchor === 'both' ? undefined : reanchor
      setLayout(floatingReanchor(layout, clamped, topMinRef.current, axis, edgeInset))
    }
    onPositionChange(clamped)
  }

  return {
    left: layout?.left ?? null,
    top: layout?.top ?? topMin,
    bottom: layout ? floatingBottomPx(layout, defaultBottomInset, edgeInset) : null,
    canMove,
    dragging,
    snapping,
    shownPosition,
    hintPlacement: layout ? floatingHintPlacement(layout, hintHeight, edgeInset) : {},
    gripProps: {
      onPointerDown: (event) => {
        const palette = paletteRef.current
        if (event.button !== 0 || !palette || dragRef.current) {
          return
        }
        if (!layout || !bounds || !canMove) {
          if (dragThresholdPx > 0 && onClickWithoutDrag) {
            event.preventDefault()
            onClickWithoutDrag(event.nativeEvent)
          }
          return
        }
        startFloatingPointerDrag({
          event,
          layout,
          bounds,
          palette,
          position,
          topMinRef,
          bottomClearanceRef,
          dragRef,
          setDragging,
          setLayout,
          commitPosition,
          edgeInset,
          defaultBottomInset,
          verticalAnchor,
          dragThresholdPx,
          focusGripOnDragStart,
          acquireDragPassthrough,
          onClickWithoutDrag,
          onDragEnd
        })
      },
      onDoubleClick: () => commitPosition(defaultPosition, true),
      onKeyDown: (event) => {
        if (dragRef.current) {
          return
        }
        const move = floatingKeyMove(
          event.key,
          event.shiftKey,
          shownPosition,
          position,
          canMoveX,
          canMoveY
        )
        if (move === null) {
          return
        }
        event.preventDefault()
        if (move.moves) {
          commitPosition(move.next, false, move.axis)
        }
      }
    }
  }
}
