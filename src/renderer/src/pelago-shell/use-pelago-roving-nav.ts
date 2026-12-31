// Vertical toolbar roving focus (ArrowUp/ArrowDown/Home/End) and unmount focus handoff for Company Mode sidebars.
import { useLayoutEffect, useRef, useState } from 'react'
import { getTitlebarSidebarToggle } from '@/app-shell/chrome/titlebar-sidebar-toggle-ref'
import { nextAppRailFocusIndex } from '@/components/app-rail/app-rail-roving-focus'

export function usePelagoRovingNav(
  items: readonly { id: string; active: boolean }[]
): {
  toolbarRef: React.RefObject<HTMLDivElement | null>
  tabStopId: string | null
  onKeyDownCapture: (event: React.KeyboardEvent<HTMLDivElement>) => void
  onFocus: (event: React.FocusEvent<HTMLDivElement>) => void
} {
  const toolbarRef = useRef<HTMLDivElement | null>(null)
  const [lastFocusedId, setLastFocusedId] = useState<string | null>(null)
  const activeId = items.find((item) => item.active)?.id ?? items[0]?.id ?? null
  const tabStopId =
    lastFocusedId && items.some((item) => item.id === lastFocusedId) ? lastFocusedId : activeId

  const onKeyDownCapture = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    const buttons = Array.from(
      toolbarRef.current?.querySelectorAll<HTMLElement>('[data-pelago-nav]') ?? []
    )
    const target = event.target
    const index = target instanceof HTMLElement ? buttons.indexOf(target) : -1
    if (index === -1) {
      return
    }
    const next = nextAppRailFocusIndex(event.key, index, buttons.length)
    if (next === null) {
      return
    }
    event.preventDefault()
    buttons[next]?.focus()
  }

  const onFocus = (event: React.FocusEvent<HTMLDivElement>): void => {
    const navId =
      event.target instanceof HTMLElement ? event.target.getAttribute('data-pelago-nav') : null
    if (navId) {
      setLastFocusedId(navId)
    }
  }

  return { toolbarRef, tabStopId, onKeyDownCapture, onFocus }
}

function containerOwnsActiveFocus(container: HTMLElement): boolean {
  let current: Element | null = document.activeElement
  for (let hop = 0; current && hop < 4; hop++) {
    if (container.contains(current)) {
      return true
    }
    const menu = current.closest('[role="menu"]')
    const triggerId = menu?.getAttribute('aria-labelledby')
    current = triggerId ? document.getElementById(triggerId) : null
  }
  return false
}

/** Hands focus to the titlebar sidebar toggle (or blurs) when a desktop sidebar unmounts while owning focus. */
export function usePelagoSidebarUnmountFocusHandoff(
  containerRef: React.RefObject<HTMLElement | null>,
  enabled = true
): void {
  useLayoutEffect(() => {
    if (!enabled) {
      return undefined
    }
    const owned = containerRef.current
    return () => {
      if (!owned || !containerOwnsActiveFocus(owned)) {
        return
      }
      const fallback = getTitlebarSidebarToggle()
      if (fallback) {
        fallback.focus({ preventScroll: true })
      } else {
        const active = document.activeElement
        if (active instanceof HTMLElement) {
          active.blur()
        }
      }
    }
  }, [containerRef, enabled])
}
