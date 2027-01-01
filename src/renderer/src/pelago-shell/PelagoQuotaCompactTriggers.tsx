// Compact triggers (collapsed rail button, topbar button), shared wrapper, and hide/settings menu for Pelago's model quota card.
import React from 'react'
import { AlertTriangle, EyeOff, Gauge, Settings } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import type { PelagoQuotaRowModel } from './pelago-quota-card-model'

export function buildQuotaAlertLabel(alertRow: PelagoQuotaRowModel | null, t: Translate): string {
  if (!alertRow) {
    return t('pelago.quotaCard.viewQuota', 'View model quota')
  }
  if (alertRow.kind === 'exhausted') {
    return t('pelago.quotaCard.alertExhausted', 'View model quota, {{name}} limit reached', {
      name: alertRow.name
    })
  }
  return t('pelago.quotaCard.alertLow', 'View model quota, {{name}} running low', {
    name: alertRow.name
  })
}

export function QuotaActionsMenuContent({
  onHide,
  onOpenSettings
}: {
  onHide: () => void
  onOpenSettings: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <DropdownMenuContent
      side="top"
      align="end"
      sideOffset={6}
      collisionPadding={{ top: 10, bottom: 10, left: 10, right: 10 }}
    >
      <DropdownMenuItem data-pelago-quota-hide="" onSelect={onHide}>
        <EyeOff className="size-3.5" aria-hidden />
        <span>{t('pelago.quotaCard.hideAction', 'Hide model quota')}</span>
      </DropdownMenuItem>
      <DropdownMenuItem data-pelago-quota-settings="" onSelect={onOpenSettings}>
        <Settings className="size-3.5" aria-hidden />
        <span>{t('pelago.quotaCard.openSettings', 'Settings')}</span>
      </DropdownMenuItem>
    </DropdownMenuContent>
  )
}

export function PelagoQuotaRailButton({
  alertRow,
  onContextMenu,
  onKeyDown,
  renderTrigger
}: {
  alertRow: PelagoQuotaRowModel | null
  onContextMenu: React.MouseEventHandler<HTMLButtonElement>
  onKeyDown: React.KeyboardEventHandler<HTMLButtonElement>
  renderTrigger: (button: React.ReactElement) => React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const label = buildQuotaAlertLabel(alertRow, t)
  const button = (
    <button
      type="button"
      data-pelago-rail-quota=""
      aria-label={label}
      onContextMenu={onContextMenu}
      onKeyDown={onKeyDown}
      className="relative inline-flex h-8 w-[34px] shrink-0 cursor-pointer items-center justify-center rounded-[9px] border border-border bg-card text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary motion-reduce:transition-none"
    >
      <Gauge className="size-[18px]" aria-hidden />
      {alertRow ? (
        <AlertTriangle
          data-pelago-quota-alert=""
          className="pelago-quota-warn-text pointer-events-none absolute -top-[5px] -right-[5px] size-3.5 rounded-[4px] bg-card"
          aria-hidden
        />
      ) : null}
    </button>
  )

  return (
    <Tooltip>
      <TooltipTrigger asChild>{renderTrigger(button)}</TooltipTrigger>
      <TooltipContent side="right" sideOffset={8}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}

export function PelagoQuotaTopBarButton({
  alertRow,
  onContextMenu,
  onKeyDown,
  renderTrigger
}: {
  alertRow: PelagoQuotaRowModel | null
  onContextMenu: React.MouseEventHandler<HTMLButtonElement>
  onKeyDown: React.KeyboardEventHandler<HTMLButtonElement>
  renderTrigger: (button: React.ReactElement) => React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const label = buildQuotaAlertLabel(alertRow, t)
  const button = (
    <button
      type="button"
      data-pelago-topbar-quota=""
      data-pelago-nodrag=""
      aria-label={label}
      title={label}
      onContextMenu={onContextMenu}
      onKeyDown={onKeyDown}
      className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2 text-xs font-medium text-sidebar-foreground/85 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring motion-reduce:transition-none"
    >
      <Gauge className="size-3.5 shrink-0" aria-hidden />
      <span>{t('pelago.quotaCard.topbarEntry', 'Quota')}</span>
      {alertRow ? (
        <AlertTriangle
          data-pelago-quota-alert=""
          className="pelago-quota-warn-text size-3.5 shrink-0"
          aria-hidden
        />
      ) : null}
    </button>
  )
  return <>{renderTrigger(button)}</>
}

export function PelagoQuotaCompactEntry({
  variant,
  alertRow,
  detailsOpen,
  onDetailsOpenChange,
  actionsMenuOpen,
  onActionsMenuOpenChange,
  onHide,
  onOpenSettings,
  popoverContent
}: {
  variant: 'rail' | 'topbar'
  alertRow: PelagoQuotaRowModel | null
  detailsOpen: boolean
  onDetailsOpenChange: (open: boolean) => void
  actionsMenuOpen: boolean
  onActionsMenuOpenChange: (open: boolean) => void
  onHide: () => void
  onOpenSettings: () => void
  popoverContent: React.ReactNode
}): React.JSX.Element {
  const handleContextMenu: React.MouseEventHandler<HTMLButtonElement> = (event) => {
    event.preventDefault()
    onDetailsOpenChange(false)
    onActionsMenuOpenChange(true)
  }
  const handleKeyDown: React.KeyboardEventHandler<HTMLButtonElement> = (event) => {
    if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
      event.preventDefault()
      onDetailsOpenChange(false)
      onActionsMenuOpenChange(true)
    }
  }
  return (
    <div className="relative inline-flex">
      <DropdownMenu open={detailsOpen} onOpenChange={onDetailsOpenChange} modal={false}>
        {variant === 'rail' ? (
          <PelagoQuotaRailButton
            alertRow={alertRow}
            onContextMenu={handleContextMenu}
            onKeyDown={handleKeyDown}
            renderTrigger={(button) => <DropdownMenuTrigger asChild>{button}</DropdownMenuTrigger>}
          />
        ) : (
          <PelagoQuotaTopBarButton
            alertRow={alertRow}
            onContextMenu={handleContextMenu}
            onKeyDown={handleKeyDown}
            renderTrigger={(button) => <DropdownMenuTrigger asChild>{button}</DropdownMenuTrigger>}
          />
        )}
        {popoverContent}
      </DropdownMenu>
      <DropdownMenu open={actionsMenuOpen} onOpenChange={onActionsMenuOpenChange} modal={false}>
        <DropdownMenuTrigger asChild>
          <span aria-hidden className="pointer-events-none absolute inset-0 size-px opacity-0" />
        </DropdownMenuTrigger>
        <QuotaActionsMenuContent onHide={onHide} onOpenSettings={onOpenSettings} />
      </DropdownMenu>
    </div>
  )
}
