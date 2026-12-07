// Quiet sidebar-footer Quotas pill reusing the real 12-provider UsageRosterPanel when the bottom status bar is hidden.
import { Gauge } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS } from '@/components/status-bar/composition/status-bar-context-menu-policy'
import { useStatusBarController } from '@/components/status-bar/composition/use-status-bar-controller'
import { isOwnerNotSetUpPlaceholder } from '@/components/status-bar/usage/owner-usage-rate-limits'
import { isUsageUrgent } from '@/components/status-bar/usage/StatusBarProviderSegment'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { setPelagoStatusBarMode } from './pelago-shell-preferences'
import { PelagoUsageRosterPanelContent } from './PelagoUsageRosterPanelContent'

export function PelagoSidebarQuotasPill({
  compact = false
}: {
  compact?: boolean
} = {}): React.JSX.Element {
  const t = useTranslate()
  const controller = useStatusBarController(false)

  if (!controller) {
    const label = t('pelago.quotas.pillLabel', 'Model Quotas')
    if (compact) {
      return (
        <button
          type="button"
          data-pelago-sidebar-quotas=""
          aria-label={label}
          title={label}
          onClick={() => {
            useAppStore.getState().setStatusBarVisible(true)
            setPelagoStatusBarMode('always')
          }}
          className="flex size-8 items-center justify-center rounded-lg text-sidebar-foreground/75 transition-colors hover:bg-sidebar-accent/65 hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
        >
          <Gauge className="size-3.5" aria-hidden />
        </button>
      )
    }
    return (
      <button
        type="button"
        data-pelago-sidebar-quotas=""
        onClick={() => {
          useAppStore.getState().setStatusBarVisible(true)
          setPelagoStatusBarMode('always')
        }}
        className="flex w-full items-center justify-between gap-2 rounded-lg border border-sidebar-border bg-card/60 px-2.5 py-1.5 text-2xs text-sidebar-foreground/80 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
      >
        <span className="inline-flex items-center gap-1.5 font-medium">
          <Gauge className="size-3.5 shrink-0" aria-hidden />
          <span>{label}</span>
        </span>
        <span className="text-3xs">{t('pelago.quotas.showBar', 'Show bar')}</span>
      </button>
    )
  }

  const urgentCount = controller.rosterProviders.filter(isUsageUrgent).length
  const connectedCount = controller.rosterProviders.filter(
    (p) => !isOwnerNotSetUpPlaceholder(p)
  ).length

  return (
    <DropdownMenu
      open={controller.usageMenuOpen}
      onOpenChange={controller.handleUsageMenuOpenChange}
      modal={false}
    >
      <DropdownMenuTrigger asChild>
        {compact ? (
          <button
            type="button"
            data-pelago-sidebar-quotas=""
            aria-label={t('pelago.quotas.pillLabel', 'Model Quotas')}
            title={t('pelago.quotas.pillLabel', 'Model Quotas')}
            className="relative flex size-8 items-center justify-center rounded-lg text-sidebar-foreground/75 transition-colors hover:bg-sidebar-accent/65 hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
          >
            <Gauge className="size-3.5" aria-hidden />
            {urgentCount > 0 ? (
              <span
                aria-hidden
                className="absolute top-1 right-1 size-1.5 rounded-full bg-destructive"
              />
            ) : null}
          </button>
        ) : (
          <button
            type="button"
            data-pelago-sidebar-quotas=""
            className="flex w-full items-center justify-between gap-2 rounded-lg border border-sidebar-border bg-card/70 px-2.5 py-1.5 text-2xs text-sidebar-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
          >
            <span className="inline-flex items-center gap-1.5 font-medium">
              <Gauge
                className={
                  urgentCount > 0
                    ? 'size-3.5 shrink-0 text-primary'
                    : 'size-3.5 shrink-0 text-sidebar-foreground/75'
                }
                aria-hidden
              />
              <span>{t('pelago.quotas.pillLabel', 'Model Quotas')}</span>
            </span>
            <span className="text-3xs text-sidebar-foreground/75 tabular-nums">
              {urgentCount > 0
                ? t('pelago.quotas.lowCount', '{{count}} low', { count: urgentCount })
                : connectedCount > 0
                  ? t('pelago.quotas.activeCount', '{{count}} active', { count: connectedCount })
                  : t('pelago.quotas.check', 'Inspect')}
            </span>
          </button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        {...STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS}
        side="top"
        align="start"
        sideOffset={8}
        collisionPadding={{ top: 8, bottom: 32, left: 8, right: 8 }}
        variant="picker"
        className="w-[440px] max-w-[calc(100vw-1rem)]"
        onPointerDownOutside={controller.usageMenuFocusHandoff.onPointerDownOutside}
        onCloseAutoFocus={controller.usageMenuFocusHandoff.onCloseAutoFocus}
      >
        <PelagoUsageRosterPanelContent controller={controller} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
