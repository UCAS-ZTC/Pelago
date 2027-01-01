import {
  startFloatingPointerDrag,
  type ActiveFloatingDrag
} from '@/lib/overlay-interaction/floating-drag/floating-pointer-drag'
import { acquireWebviewsDragPassthrough } from '../../host-guest/drag/webview-drag-passthrough'

export type ActivePaletteDrag = ActiveFloatingDrag

export function startPalettePointerDrag(
  options: Omit<Parameters<typeof startFloatingPointerDrag>[0], 'acquireDragPassthrough'>
): void {
  startFloatingPointerDrag({
    ...options,
    acquireDragPassthrough: acquireWebviewsDragPassthrough
  })
}
