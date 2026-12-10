// Reusable top-bar sub-navigation tab strip rendered either inline inside PelagoTopBar or stacked below it on narrow widths.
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
  if (tabs.length === 0) {
    return null
  }
  const isInline = variant === 'inline'
  return (
    <nav
      data-pelago-nodrag=""
      data-pelago-topbar-sub={isInline ? undefined : ''}
      aria-label={ariaLabel}
      className={cn(
        'scrollbar-none flex items-center overflow-x-auto text-sidebar-foreground',
        isInline
          ? 'ml-1 min-w-0 gap-0.5 rounded-lg border border-sidebar-border/80 bg-sidebar-foreground/5 p-0.5'
          : cn(
              'gap-1 border-b border-sidebar-border bg-sidebar px-3 py-1.5',
              !isEngineeringMode && 'sm:border-b-0'
            )
      )}
    >
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          aria-current={tab.active ? 'page' : undefined}
          onClick={tab.onClick}
          className={cn(
            'rounded-md text-2xs font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring',
            isInline ? 'px-2 py-0.5' : 'px-2.5 py-1',
            tab.active
              ? 'bg-sidebar-accent text-sidebar-accent-foreground shadow-2xs'
              : 'text-sidebar-foreground/70 hover:text-sidebar-foreground'
          )}
        >
          {tab.label}
        </button>
      ))}
    </nav>
  )
}
