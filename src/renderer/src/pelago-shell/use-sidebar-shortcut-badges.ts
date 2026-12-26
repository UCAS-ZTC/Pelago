// Hold Ctrl/Cmd (>350ms) to reveal 1-9 sidebar shortcut badges & jump immediately on Ctrl/Cmd+1..9.
import { useEffect, useMemo, useRef, useState } from 'react'

export const SIDEBAR_SHORTCUT_HOLD_DELAY_MS = 350

export type SidebarShortcutTarget = {
  id: string
  onActivate: () => void
}

function isMacOs(): boolean {
  if (typeof navigator === 'undefined') {
    return false
  }
  return /mac/i.test(navigator.platform || navigator.userAgent)
}

function isShortcutSuppressedTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false
  }
  return Boolean(
    target.closest(
      'input, textarea, select, [contenteditable="true"], [contenteditable=""], [role="dialog"], [aria-modal="true"], .xterm'
    )
  )
}

export function useSidebarShortcutBadges(
  targets: readonly SidebarShortcutTarget[],
  options: { enabled?: boolean; holdDelayMs?: number } = {}
): {
  showBadges: boolean
  badgeIndexById: ReadonlyMap<string, number>
} {
  const { enabled = true, holdDelayMs = SIDEBAR_SHORTCUT_HOLD_DELAY_MS } = options
  const [showBadges, setShowBadges] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const targetsRef = useRef(targets)
  targetsRef.current = targets

  useEffect(() => {
    if (!enabled) {
      setShowBadges(false)
      return
    }
    const mac = isMacOs()
    const clearHold = () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current)
        timerRef.current = null
      }
    }
    const hideAll = () => {
      clearHold()
      setShowBadges(false)
    }

    const onKeyDown = (event: KeyboardEvent): void => {
      const modKey = mac ? 'Meta' : 'Control'
      const modHeld = mac ? event.metaKey : event.ctrlKey
      const otherMod = mac ? event.ctrlKey : event.metaKey

      // Pure modifier press starts the 350ms hold timer to reveal 1-9 badges.
      if (event.key === modKey && !event.shiftKey && !event.altKey && !otherMod) {
        if (!event.repeat && timerRef.current === null && !isShortcutSuppressedTarget(event.target)) {
          timerRef.current = setTimeout(() => {
            timerRef.current = null
            setShowBadges(true)
          }, holdDelayMs)
        }
        return
      }

      // Ctrl/Cmd + 1..9 jumps immediately to the indexed top sidebar item.
      if (
        modHeld &&
        !event.shiftKey &&
        !event.altKey &&
        !otherMod &&
        /^[1-9]$/.test(event.key) &&
        !isShortcutSuppressedTarget(event.target)
      ) {
        const index = Number(event.key) - 1
        const item = targetsRef.current[index]
        if (item) {
          event.preventDefault()
          hideAll()
          item.onActivate()
        }
        return
      }

      // Any other key chord cancels pending badge reveal so Ctrl+C / Ctrl+S never flashes numbers.
      clearHold()
      if (!modHeld) {
        setShowBadges(false)
      }
    }

    const onKeyUp = (event: KeyboardEvent): void => {
      const modKey = mac ? 'Meta' : 'Control'
      if (event.key === modKey || !(mac ? event.metaKey : event.ctrlKey)) {
        hideAll()
      }
    }

    const onVisibilityChange = (): void => {
      if (document.hidden) {
        hideAll()
      }
    }

    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', hideAll)
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      hideAll()
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', hideAll)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [enabled, holdDelayMs])

  const badgeIndexById = useMemo(() => {
    const map = new Map<string, number>()
    if (!showBadges) {
      return map
    }
    for (let i = 0; i < Math.min(9, targets.length); i += 1) {
      map.set(targets[i]!.id, i + 1)
    }
    return map
  }, [showBadges, targets])

  return { showBadges, badgeIndexById }
}
