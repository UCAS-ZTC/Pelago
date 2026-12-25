// Handles Escape on Pelago dashboard sub-sections without fighting dialogs, popovers, inputs, or MCP sub-pages.
import { useEffect, useRef } from 'react'
import { usePelagoUnsavedConfirm } from '@/components/settings/bots/ztc-shared/use-pelago-unsaved-confirm'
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
  const confirmDiscard = usePelagoUnsavedConfirm()
  const confirmingRef = useRef(false)

  useEffect(() => {
    if (!enabled) {
      return undefined
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== 'Escape' ||
        event.defaultPrevented ||
        suppressed ||
        confirmingRef.current ||
        hasVisibleOverlay()
      ) {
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
      const dirtyEditors = Array.from(
        document.querySelectorAll('[data-pelago-unsaved-dirty="true"]')
      ).filter((el) => el.isConnected && el.getClientRects().length > 0)
      if (dirtyEditors.length === 0) {
        onEscape()
        return
      }
      confirmingRef.current = true
      void confirmDiscard()
        .then((confirmed) => {
          if (confirmed) {
            // Editors that survive navigation must all honor an explicit discard.
            for (const editor of dirtyEditors) {
              if (editor.isConnected) {
                editor.dispatchEvent(new Event('pelago-discard-confirmed'))
              }
            }
            onEscape()
          }
        })
        .finally(() => {
          confirmingRef.current = false
        })
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [confirmDiscard, enabled, onEscape, suppressed])
}
