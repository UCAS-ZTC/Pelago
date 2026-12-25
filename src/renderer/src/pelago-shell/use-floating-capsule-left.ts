import { useEffect, useState } from 'react'

export function useFloatingCapsuleLeftPx({
  showDesktopSidebar,
  sidebarMode,
  showInlineProjectsTree,
  storeSidebarWidth,
  showSettingsOffset,
  zenHidesChrome
}: {
  showDesktopSidebar: boolean
  sidebarMode: string
  showInlineProjectsTree: boolean
  storeSidebarWidth: number
  showSettingsOffset: boolean
  zenHidesChrome: boolean
}): number {
  const [isSm, setIsSm] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 640px)').matches
      : true
  )
  const [measured, setMeasured] = useState<{ sidebar?: number; tree?: number; settings?: number }>(
    {}
  )

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return undefined
    }
    const mq = window.matchMedia('(min-width: 640px)')
    setIsSm(mq.matches)
    const onChange = (e: MediaQueryListEvent) => setIsSm(e.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  useEffect(() => {
    if (typeof document === 'undefined') {
      return undefined
    }
    const targets: (readonly ['sidebar' | 'tree' | 'settings', string, boolean])[] = [
      ['sidebar', '[data-pelago-company-sidebar]:not([data-pelago-in-drawer])', showDesktopSidebar],
      ['tree', '[data-pelago-projects-tree-slot]', showInlineProjectsTree],
      ['settings', '.settings-view-shell > aside', showSettingsOffset]
    ]
    const active = targets.filter((entry) => entry[2])
    if (active.length === 0) {
      setMeasured({})
      return undefined
    }
    const observed = new Map<'sidebar' | 'tree' | 'settings', HTMLElement>()
    let rafId: number | null = null
    let fallbackTimerId: number | null = null
    let disposed = false
    let mo: MutationObserver | null = null

    function cancelScheduledSync(): void {
      if (rafId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId)
        rafId = null
      }
      if (fallbackTimerId !== null && typeof window !== 'undefined') {
        window.clearTimeout(fallbackTimerId)
        fallbackTimerId = null
      }
    }

    function sync(): boolean {
      if (disposed) {
        return true
      }
      const next: { sidebar?: number; tree?: number; settings?: number } = {}
      let missing = false
      for (const [key, selector] of active) {
        const el = document.querySelector<HTMLElement>(selector)
        const prevEl = observed.get(key)
        if (!el) {
          if (prevEl) {
            ro?.unobserve(prevEl)
            observed.delete(key)
          }
          missing = true
          continue
        }
        if (prevEl !== el) {
          if (prevEl) {
            ro?.unobserve(prevEl)
          }
          observed.set(key, el)
          ro?.observe(el)
        }
        const w = Math.round(el.getBoundingClientRect().width)
        if (w > 0) {
          next[key] = w
        }
      }
      setMeasured((prev) =>
        prev.sidebar === next.sidebar && prev.tree === next.tree && prev.settings === next.settings
          ? prev
          : next
      )
      if (!missing) {
        mo?.disconnect()
        mo = null
      }
      return !missing
    }

    function scheduleSync(): void {
      if (disposed || rafId !== null || fallbackTimerId !== null) {
        return
      }
      if (typeof requestAnimationFrame === 'function') {
        rafId = requestAnimationFrame(() => {
          rafId = null
          sync()
        })
      } else if (typeof window !== 'undefined') {
        fallbackTimerId = window.setTimeout(() => {
          fallbackTimerId = null
          sync()
        }, 16)
      } else {
        sync()
      }
    }

    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(scheduleSync)
    if (!sync() && typeof MutationObserver !== 'undefined') {
      mo = new MutationObserver(scheduleSync)
      mo.observe(document.querySelector('[data-pelago-shell="company-desk"]') ?? document.body, {
        childList: true,
        subtree: true
      })
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', scheduleSync)
    }
    return () => {
      disposed = true
      cancelScheduledSync()
      if (typeof window !== 'undefined') {
        window.removeEventListener('resize', scheduleSync)
      }
      ro?.disconnect()
      mo?.disconnect()
    }
  }, [showDesktopSidebar, sidebarMode, showInlineProjectsTree, showSettingsOffset])

  const sidebarPx = showDesktopSidebar
    ? (measured.sidebar ?? (sidebarMode === 'rail' ? 64 : 256))
    : 0
  const treePx = showInlineProjectsTree
    ? (measured.tree ?? storeSidebarWidth) + (showDesktopSidebar ? 8 : 16)
    : 0
  const stagePadPx = isSm && !zenHidesChrome && !showDesktopSidebar && !showInlineProjectsTree ? 8 : 0
  const settingsPx = showSettingsOffset ? (measured.settings ?? 252) + 1 : 0
  return sidebarPx + treePx + stagePadPx + settingsPx + 12
}
