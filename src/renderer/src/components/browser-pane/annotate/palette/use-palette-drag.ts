import type { CSSProperties, RefObject } from 'react'
import { useFloatingDrag } from '@/lib/overlay-interaction/floating-drag/use-floating-drag'
import { acquireWebviewsDragPassthrough } from '../../host-guest/drag/webview-drag-passthrough'
import {
  DEFAULT_ANNOTATE_PALETTE_POSITION,
  type AnnotatePalettePosition
} from './annotate-palette-position-store'
import { PALETTE_BOTTOM_INSET_PX } from './palette-placement'

type PaletteDragOptions = {
  bounds: HTMLElement | null
  paletteRef: RefObject<HTMLElement | null>
  position: AnnotatePalettePosition
  minTop: number
  bottomInset?: number
  onPositionChange: (position: AnnotatePalettePosition) => void
  hintHeight?: number
}

type PaletteDragResult = {
  left: number | null
  top: number
  canMove: boolean
  dragging: boolean
  snapping: boolean
  shownPosition: AnnotatePalettePosition
  hintPlacement: CSSProperties
  gripProps: Pick<
    React.HTMLAttributes<HTMLElement>,
    'onPointerDown' | 'onDoubleClick' | 'onKeyDown'
  >
}

/** Placement and drag for a palette inside a bounds element, on both axes. */
export function usePaletteDrag({
  bounds,
  paletteRef,
  position,
  minTop,
  bottomInset = PALETTE_BOTTOM_INSET_PX,
  onPositionChange,
  hintHeight
}: PaletteDragOptions): PaletteDragResult {
  const { left, top, canMove, dragging, snapping, shownPosition, hintPlacement, gripProps } =
    useFloatingDrag({
      bounds,
      paletteRef,
      position,
      minTop,
      bottomInset,
      defaultPosition: DEFAULT_ANNOTATE_PALETTE_POSITION,
      acquireDragPassthrough: acquireWebviewsDragPassthrough,
      onPositionChange,
      hintHeight
    })
  return { left, top, canMove, dragging, snapping, shownPosition, hintPlacement, gripProps }
}
