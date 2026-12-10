// Shared drag-resize + keyboard separator hook for Engineering IDE panes with unmount/blur cleanup, rAF throttling, and overlay shielding.
import { useCallback, useEffect, useRef } from 'react'
import { SYNC_FIT_PANES_EVENT } from '@/constants/terminal'

type ResizeOrientation = 'horizontal' | 'vertical'

type UsePelagoIdePaneResizeOptions = {
  orientation: ResizeOrientation
  /** +1 when dragging right/down increases size, -1 when dragging left/up increases size. */
  direction: 1 | -1
  value: number
  min: number
  max: number
  onPreview: (next: number) => void
  onCommit: (next: number) => void
}

export function usePelagoIdePaneResize({
  orientation,
  direction,
  value,
  min,
  max,
  onPreview,
  onCommit
}: UsePelagoIdePaneResizeOptions): {
  onMouseDown: (event: React.MouseEvent<HTMLDivElement>) => void
  onKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => void
} {
  const teardownRef = useRef<(() => void) | null>(null)
  const latestRef = useRef({ value, min, max, onPreview, onCommit })
  latestRef.current = { value, min, max, onPreview, onCommit }

  useEffect(() => {
    return () => {
      teardownRef.current?.()
      teardownRef.current = null
    }
  }, [])

  const onMouseDown = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (event.button !== 0) {
        return
      }
      event.preventDefault()
      teardownRef.current?.()

      const startCoord = orientation === 'horizontal' ? event.clientX : event.clientY
      const startSize = latestRef.current.value
      let latestSize = startSize
      let rafId = 0

      const cursor = orientation === 'horizontal' ? 'col-resize' : 'row-resize'
      const prevUserSelect = document.body.style.userSelect
      const prevCursor = document.body.style.cursor
      document.body.style.userSelect = 'none'
      document.body.style.cursor = cursor

      // Shield <webview>, Monaco, and xterm surfaces from swallowing pointer events mid-drag.
      const overlay = document.createElement('div')
      overlay.style.cssText = `position:fixed;inset:0;z-index:9999;cursor:${cursor};`
      document.body.appendChild(overlay)

      const flushPreview = () => {
        rafId = 0
        latestRef.current.onPreview(latestSize)
      }

      const onMove = (moveEvent: MouseEvent) => {
        const coord = orientation === 'horizontal' ? moveEvent.clientX : moveEvent.clientY
        const delta = (coord - startCoord) * direction
        const { min: curMin, max: curMax } = latestRef.current
        latestSize = Math.max(curMin, Math.min(curMax, Math.round(startSize + delta)))
        if (!rafId) {
          rafId = window.requestAnimationFrame(flushPreview)
        }
      }

      const cleanup = (commit: boolean) => {
        if (rafId) {
          window.cancelAnimationFrame(rafId)
          rafId = 0
        }
        window.removeEventListener('mousemove', onMove)
        window.removeEventListener('mouseup', onUp)
        window.removeEventListener('blur', onBlur)
        overlay.remove()
        document.body.style.userSelect = prevUserSelect
        document.body.style.cursor = prevCursor
        teardownRef.current = null
        if (commit) {
          latestRef.current.onCommit(latestSize)
          window.dispatchEvent(new CustomEvent(SYNC_FIT_PANES_EVENT))
        }
      }

      const onUp = () => cleanup(true)
      const onBlur = () => cleanup(true)

      teardownRef.current = () => cleanup(false)
      window.addEventListener('mousemove', onMove)
      window.addEventListener('mouseup', onUp)
      window.addEventListener('blur', onBlur)
    },
    [direction, orientation]
  )

  const onKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      const { value: cur, min: curMin, max: curMax, onCommit: commit } = latestRef.current
      const step = event.shiftKey ? 32 : 16
      let next: number | null = null
      if (orientation === 'horizontal') {
        if (event.key === 'ArrowRight') {
          next = cur + step * direction
        } else if (event.key === 'ArrowLeft') {
          next = cur - step * direction
        }
      } else {
        if (event.key === 'ArrowDown') {
          next = cur + step * direction
        } else if (event.key === 'ArrowUp') {
          next = cur - step * direction
        }
      }
      if (event.key === 'Home') {
        next = curMin
      } else if (event.key === 'End') {
        next = curMax
      }
      if (next !== null) {
        event.preventDefault()
        commit(Math.max(curMin, Math.min(curMax, Math.round(next))))
        window.dispatchEvent(new CustomEvent(SYNC_FIT_PANES_EVENT))
      }
    },
    [direction, orientation]
  )

  return { onMouseDown, onKeyDown }
}
