import React from 'react'
import { cn } from '@/lib/class-names'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

export const APP_RAIL_ITEM_ATTRIBUTE = 'data-app-rail-item'

export const APP_RAIL_ICON_SIZE = 16
export const APP_RAIL_ICON_STROKE_WIDTH = 1.75

const APP_RAIL_ITEM_IDS = [
  'pelago-home',
  'pelago-team',
  'workspaces',
  'pelago-hub',
  'pelago-devices',
  'activity',
  'ztc-dashboard',
  'tasks',
  'automations',
  'artifacts',
  'skills',
  'plugins',
  'mobile',
  'customize',
  'more',
  'account'
] as const
export type AppRailItemId = (typeof APP_RAIL_ITEM_IDS)[number]

export function isAppRailItemId(value: unknown): value is AppRailItemId {
  return APP_RAIL_ITEM_IDS.some((id) => id === value)
}

type AppRailButtonProps = Omit<React.ComponentProps<'button'>, 'id'> & {
  itemId: AppRailItemId
  icon: React.ReactNode
  label: string
  /** Optional compact 2-char / short label rendered directly beneath the icon on Pelago's 56px rail. */
  shortLabel?: string
  /** Optional unread/attention badge count rendered at the top-right corner of the icon. */
  badgeCount?: number
  active?: boolean
  /** True for dropdown triggers so aria-current="page" is omitted while visual active styling stays intact. */
  isMenuTrigger?: boolean
  /** False drops the tile's fill so the icon carries its own hover/active feedback (the account avatar). */
  tile?: boolean
  tabStop: boolean
}

export function AppRailButton({
  itemId,
  icon,
  label,
  shortLabel,
  badgeCount,
  active = false,
  isMenuTrigger = false,
  tile = true,
  tabStop,
  className,
  ...props
}: AppRailButtonProps): React.JSX.Element {
  const showBadge = typeof badgeCount === 'number' && badgeCount > 0
  return (
    <button
      type="button"
      {...props}
      {...{ [APP_RAIL_ITEM_ATTRIBUTE]: itemId }}
      tabIndex={tabStop ? 0 : -1}
      aria-label={label}
      aria-current={active && !isMenuTrigger ? 'page' : undefined}
      data-active={active ? 'true' : undefined}
      className={cn(
        'relative flex shrink-0 flex-col items-center justify-center rounded-md outline-none transition-colors focus-visible:ring-2 focus-visible:ring-muted-foreground focus-visible:ring-offset-1 focus-visible:ring-offset-worktree-sidebar [&_svg]:transition-opacity',
        shortLabel ? 'w-12 gap-1 py-1.5' : 'size-7',
        // Why svg opacity, not an alpha color: per-stroke alpha brightens where strokes overlap.
        active
          ? 'text-foreground'
          : 'text-muted-foreground data-[state=open]:text-foreground [&_svg]:opacity-75 hover:[&_svg]:opacity-100 data-[state=open]:[&_svg]:opacity-100 forced-colors:[&_svg]:opacity-100',
        tile &&
          (active
            ? 'bg-worktree-sidebar-foreground/10'
            : 'hover:bg-worktree-sidebar-foreground/6 data-[state=open]:bg-worktree-sidebar-foreground/10'),
        className
      )}
    >
      <span className="relative inline-flex shrink-0 items-center justify-center">
        {icon}
        {showBadge ? (
          <span
            aria-hidden
            className="absolute -top-1.5 -right-2.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-primary px-1 text-[9px] leading-none font-semibold text-primary-foreground"
          >
            {badgeCount > 99 ? '99+' : badgeCount}
          </span>
        ) : null}
      </span>
      {shortLabel ? (
        <span className="max-w-full truncate px-0.5 text-3xs leading-none font-medium tracking-tight">
          {shortLabel}
        </span>
      ) : null}
    </button>
  )
}

/** Tooltip to the right of a rail button; it also shows on keyboard focus. */
export function RailItem({
  tooltip,
  children
}: {
  tooltip: React.ReactNode
  children: React.ReactElement
}): React.JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="right" sideOffset={6}>
        <span className="flex items-center gap-1.5">{tooltip}</span>
      </TooltipContent>
    </Tooltip>
  )
}
