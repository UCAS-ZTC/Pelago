// Reusable top-bar sub-navigation tab strip rendered either inline inside PelagoTopBar or stacked below it on narrow widths.
import { useCallback, useEffect, useRef, useState } from 'react'
import { cn } from '@/lib/class-names'
import type { PelagoTopBarSubTab } from './use-pelago-topbar-tabs'

export function PelagoTopBarSubNav({
  ariaLabel,
  tabs,
  variant,
  isEngineeringMode = false
}: {
  ariaLabel: string
  tabs: readonly PelagoTopBarSubTab[]
  variant: 'inline' | 'stacked'
  isEngineeringMode?: boolean
}): React.JSX.Element | null {
  const navRef = useRef<HTMLElement | null>(null)
  const [fade, setFade] = useState<{ left: boolean; right: boolean }>({ left: false, right: false })

  const updateFade = useCallback(() => {
    const el = navRef.current
    if (!el) {
      return
    }
    const left = el.scrollLeft > 1
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1
    setFade((prev) => (prev.left === left && prev.right === right ? prev : { left, right }))
  }, [])

  useEffect(() => {
    updateFade()
    const el = navRef.current
    if (!el || typeof ResizeObserver === 'undefined') {
      return undefined
    }
    const observer = new ResizeObserver(updateFade)
    observer.observe(el)
    return () => observer.disconnect()
  }, [tabs, variant, updateFade])

  if (tabs.length === 0) {
    return null
  }
  const isInline = variant === 'inline'
  const maskClass =
    fade.left && fade.right
      ? '[mask-image:linear-gradient(to_right,transparent,black_1.25rem,black_calc(100%-1.25rem),transparent)]'
      : fade.left
        ? '[mask-image:linear-gradient(to_right,transparent,black_1.25rem)]'
        : fade.right
          ? '[mask-image:linear-gradient(to_right,black_calc(100%-1.25rem),transparent)]'
          : undefined

  const tabButtons = tabs.map((tab) => (
    <button
      key={tab.id}
      type="button"
      aria-current={tab.active ? 'page' : undefined}
      onClick={tab.onClick}
      className={cn(
        'inline-flex h-6 cursor-pointer items-center rounded-md px-2.5 text-2xs font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring',
        tab.active
          ? 'bg-card text-foreground shadow-2xs dark:bg-sidebar-accent dark:text-sidebar-accent-foreground'
          : 'text-sidebar-foreground/70 hover:text-sidebar-foreground'
      )}
    >
      {tab.label}
    </button>
  ))

  return (
    <nav
      ref={navRef}
      onScroll={updateFade}
      data-pelago-nodrag=""
      data-pelago-topbar-sub={isInline ? undefined : ''}
      aria-label={ariaLabel}
      className={cn(
        'scrollbar-none flex items-center overflow-x-auto text-sidebar-foreground',
        isInline
          ? 'ml-1 h-7 min-w-0 gap-0.5 rounded-lg bg-sidebar-foreground/[0.06] p-0.5'
          : cn(
              'border-b border-sidebar-border bg-sidebar px-3 py-1.5',
              !isEngineeringMode && 'sm:border-b-0'
            ),
        maskClass
      )}
    >
      {isInline ? (
        tabButtons
      ) : (
        <div className="inline-flex h-7 items-center gap-0.5 rounded-lg bg-sidebar-foreground/[0.06] p-0.5">
          {tabButtons}
        </div>
      )}
    </nav>
  )
}
