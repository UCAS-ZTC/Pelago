import type { Dispatch, RefObject, SetStateAction } from 'react'
import { addAppKeyListener, removeAppKeyListener } from '@/lib/keyboard/app-keyboard-router'
import type { FloatingPosition } from './floating-position-store'
import {
  FLOATING_BOTTOM_INSET_PX,
  FLOATING_EDGE_INSET_PX,
  clampFloatingOffset,
  floatingMeasuredLayout,
  type FloatingLayout,
  type FloatingVerticalAnchor
} from './floating-placement'
import {
  floatingBottomPx,
  floatingDragRest,
  measureFloatingSizes,
  sameFloatingSizes,
  type FloatingSizes
} from './floating-drag-geometry'

export type ActiveFloatingDrag = {
  end: (commit: boolean) => void
  sizes: FloatingSizes
  rawTop: number
}

function applySurfaceOffsets(
  palette: HTMLElement,
  left: number,
  top: number,
  verticalAnchor: FloatingVerticalAnchor,
  boundsHeight: number,
  paletteHeight: number,
  defaultBottomInset: number,
  edgeInset: number
): void {
  const nextLeft = `${left}px`
  if (palette.style.left !== nextLeft) {
    palette.style.left = nextLeft
  }
  if (verticalAnchor === 'bottom') {
    const nextBottom = `${floatingBottomPx({ boundsHeight, paletteHeight, top }, defaultBottomInset, edgeInset)}px`
    if (palette.style.bottom !== nextBottom) {
      palette.style.bottom = nextBottom
    }
    return
  }
  const nextTop = `${top}px`
  if (palette.style.top !== nextTop) {
    palette.style.top = nextTop
  }
}

export function startFloatingPointerDrag({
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
  edgeInset = FLOATING_EDGE_INSET_PX,
  defaultBottomInset = FLOATING_BOTTOM_INSET_PX,
  verticalAnchor = 'top',
  dragThresholdPx = 0,
  focusGripOnDragStart = true,
  acquireDragPassthrough,
  onClickWithoutDrag,
  onDragEnd
}: {
  event: React.PointerEvent<HTMLElement>
  layout: FloatingLayout
  bounds: HTMLElement
  palette: HTMLElement
  position: FloatingPosition
  topMinRef: RefObject<number>
  bottomClearanceRef: RefObject<number>
  dragRef: RefObject<ActiveFloatingDrag | null>
  setDragging: Dispatch<SetStateAction<boolean>>
  setLayout: Dispatch<SetStateAction<FloatingLayout | null>>
  commitPosition: (
    next: FloatingPosition,
    animate: boolean,
    reanchor?: 'both' | 'x' | 'y' | 'none'
  ) => void
  edgeInset?: number
  defaultBottomInset?: number
  verticalAnchor?: FloatingVerticalAnchor
  dragThresholdPx?: number
  focusGripOnDragStart?: boolean
  acquireDragPassthrough?: () => () => void
  onClickWithoutDrag?: (event: PointerEvent) => void
  onDragEnd?: (moved: boolean) => void
}): void {
  event.preventDefault()
  const grip = event.currentTarget
  const pointerId = event.pointerId
  const dragSizes = measureFloatingSizes(bounds, palette, defaultBottomInset, edgeInset)
  const { boundsWidth, boundsHeight: rawBoundsHeight, paletteWidth, paletteHeight } = dragSizes
  const startX = event.clientX
  const startY = event.clientY
  const startLeft = layout.left
  const startTop = layout.top
  const dragStart = { ...layout, saved: position }
  let endX = startX
  let endY = startY
  let activated = false
  let releasePassthrough: (() => void) | null = null

  const activateDrag = (): void => {
    if (activated) {
      return
    }
    activated = true
    if (focusGripOnDragStart) {
      // Focus the grip so Esc reaches the drag (and not a focused page, which would exit the mode).
      // focusVisible:false: a mouse drag shouldn't leave a keyboard focus ring on the grip.
      grip.focus({ preventScroll: true, focusVisible: false })
    }
    grip.setPointerCapture?.(pointerId)
    releasePassthrough = acquireDragPassthrough?.() ?? null
    setDragging(true)
    addAppKeyListener('keydown', onKeyDown, { first: true })
  }

  const updatePreview = (): void => {
    const rawTop = startTop + endY - startY
    if (dragRef.current) {
      dragRef.current.rawTop = rawTop
    }
    const previewLeft = clampFloatingOffset(
      startLeft + endX - startX,
      boundsWidth,
      paletteWidth,
      edgeInset,
      edgeInset
    )
    const previewTop = clampFloatingOffset(
      rawTop,
      rawBoundsHeight - bottomClearanceRef.current,
      paletteHeight,
      topMinRef.current,
      edgeInset
    )
    // Why straight to the style: one state write per drag, not one render per pointer move.
    applySurfaceOffsets(
      palette,
      previewLeft,
      previewTop,
      verticalAnchor,
      rawBoundsHeight,
      paletteHeight,
      defaultBottomInset,
      edgeInset
    )
  }

  const onMove = (moveEvent: PointerEvent): void => {
    if (moveEvent.pointerId !== pointerId) {
      return
    }
    if (moveEvent.buttons === 0) {
      endDrag(activated, null)
      return
    }
    endX = moveEvent.clientX
    endY = moveEvent.clientY
    if (!activated) {
      if (Math.hypot(endX - startX, endY - startY) < dragThresholdPx) {
        return
      }
      activateDrag()
    }
    updatePreview()
  }

  const onUp = (upEvent: PointerEvent): void => {
    if (upEvent.pointerId !== pointerId) {
      return
    }
    endX = upEvent.clientX
    endY = upEvent.clientY
    if (!activated && dragThresholdPx > 0 && Math.hypot(endX - startX, endY - startY) >= dragThresholdPx) {
      activateDrag()
    }
    endDrag(activated, upEvent)
  }

  const onCancel = (): void => endDrag(false, null)

  const onKeyDown = (keyEvent: KeyboardEvent): void => {
    if (keyEvent.key !== 'Escape') {
      return
    }
    keyEvent.preventDefault()
    keyEvent.stopImmediatePropagation()
    endDrag(false, null)
  }

  const listenerTarget: EventTarget = dragThresholdPx > 0 ? window : grip
  const toggleListeners = (attach: boolean): void => {
    if (attach) {
      listenerTarget.addEventListener('pointermove', onMove as EventListener)
      listenerTarget.addEventListener('pointerup', onUp as EventListener)
      listenerTarget.addEventListener('pointercancel', onCancel as EventListener)
      grip.addEventListener('lostpointercapture', onCancel)
      window.addEventListener('blur', onCancel)
      return
    }
    listenerTarget.removeEventListener('pointermove', onMove as EventListener)
    listenerTarget.removeEventListener('pointerup', onUp as EventListener)
    listenerTarget.removeEventListener('pointercancel', onCancel as EventListener)
    grip.removeEventListener('lostpointercapture', onCancel)
    window.removeEventListener('blur', onCancel)
    removeAppKeyListener('keydown', onKeyDown)
  }

  const endDrag = (commit: boolean, upEvent: PointerEvent | null): void => {
    const wasActivated = activated
    toggleListeners(false)
    releasePassthrough?.()
    releasePassthrough = null
    dragRef.current = null
    if (!wasActivated) {
      onDragEnd?.(false)
      if (upEvent) {
        onClickWithoutDrag?.(upEvent)
      }
      return
    }
    const sizesNow = measureFloatingSizes(bounds, palette, defaultBottomInset, edgeInset)
    const resized = !sameFloatingSizes(sizesNow, dragSizes)
    const restTopMin = topMinRef.current
    const restClearance = bottomClearanceRef.current
    const released =
      commit && !resized
        ? {
            left: endX === startX ? null : startLeft + endX - startX,
            top: endY === startY ? null : startTop + endY - startY
          }
        : null
    const rest = floatingDragRest(dragStart, released, restTopMin, restClearance, edgeInset)
    const appliedSizes = resized && sizesNow.boundsWidth !== 0 ? sizesNow : dragSizes
    setLayout((prev) => {
      if (!prev) {
        return prev
      }
      const restLayout = {
        ...prev,
        left: rest.left,
        top: rest.top,
        topMin: restTopMin,
        bottomClearance: restClearance
      }
      return resized && sizesNow.boundsWidth !== 0
        ? floatingMeasuredLayout(
            restLayout,
            sizesNow,
            dragStart.saved,
            restTopMin,
            restClearance,
            edgeInset,
            verticalAnchor
          )
        : restLayout
    })
    applySurfaceOffsets(
      palette,
      rest.left,
      rest.top,
      verticalAnchor,
      appliedSizes.boundsHeight,
      appliedSizes.paletteHeight,
      defaultBottomInset,
      edgeInset
    )
    setDragging(false)
    onDragEnd?.(true)
    if (rest.save) {
      commitPosition(rest.save, rest.snapped, 'none')
    }
  }

  toggleListeners(true)
  dragRef.current = { end: (commit) => endDrag(commit, null), sizes: dragSizes, rawTop: startTop }
  if (dragThresholdPx <= 0) {
    activateDrag()
  }
}
