// Handles Escape on Pelago dashboard sub-sections without fighting dialogs, popovers, inputs, or MCP sub-pages.
import { useEffect } from 'react'
import { hasVisibleOverlay } from '@/lib/overlay-interaction/visible-overlay'

export function usePelagoDashboardEscape({
  enabled,
  suppressed,
  onEscape
}: {
  enabled: boolean
  suppressed: boolean
  onEscape: () => void
}): void {
  useEffect(() => {
    if (!enabled) {
      return undefined
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || suppressed || hasVisibleOverlay()) {
        return
      }
      const targetEl = event.target
      if (
        targetEl instanceof HTMLElement &&
        targetEl.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]')
      ) {
        return
      }
      event.preventDefault()
      onEscape()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [enabled, onEscape, suppressed])
}
