// Title bar item for an app update: opens the update card, and lets the reader put one version to rest.
import { AlertCircle, Download, RefreshCw, X } from 'lucide-react'
import { UPDATE_ITEM_ATTRIBUTE } from '@/components/maintenance/update-card/update-item-focus'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { type Translate, useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store/index'
import type { UpdateStatus } from '../../../shared/updater/update-status-types'
import {
  type PelagoUpdateItemKind,
  type PelagoUpdateItemSize,
  usePelagoUpdateItemKind
} from './pelago-update-item-model'

function itemText(
  kind: PelagoUpdateItemKind,
  status: UpdateStatus,
  size: PelagoUpdateItemSize,
  t: Translate
): string {
  switch (kind) {
    case 'available':
      return size === 'full' && status.state === 'available'
        ? t('updates.titleBar.available', 'v{{version}} available', { version: status.version })
        : t('updates.titleBar.availableShort', 'Update')
    case 'downloading':
      return t('updates.titleBar.downloading', 'Downloading {{percent}}%', {
        percent: status.state === 'downloading' ? Math.round(status.percent) : 0
      })
    case 'ready':
      return t('updates.titleBar.ready', 'Restart to update')
    case 'waiting':
      return t('updates.titleBar.waiting', 'Update waiting')
    case 'failed':
      return t('updates.titleBar.failed', 'Update failed')
  }
}

export function PelagoTopBarUpdateItem({
  size
}: {
  size: PelagoUpdateItemSize
}): React.JSX.Element | null {
  const t = useTranslate()
  const kind = usePelagoUpdateItemKind()
  const status = useAppStore((s) => s.updateStatus)
  const detailsOpen = useAppStore((s) => s.updateDetailsOpen)
  const collapsed = useAppStore((s) => s.updateCardCollapsed)
  const dismissUpdate = useAppStore((s) => s.dismissUpdate)
  if (!kind) {
    return null
  }
  const available = kind === 'available'
  const cardOpen = available ? detailsOpen : !collapsed
  const toggleCard = (): void => {
    const state = useAppStore.getState()
    if (available) {
      state.setUpdateDetailsOpen(!cardOpen)
    } else {
      state.setUpdateCardCollapsed(cardOpen)
    }
  }
  const tip =
    status.state === 'available'
      ? t(
          'updates.titleBar.openAvailable',
          'v{{version}} is available. See what is new and update',
          {
            version: status.version
          }
        )
      : `${itemText(kind, status, size, t)} · ${t('updates.titleBar.open', 'Show update')}`
  const Icon = kind === 'failed' ? AlertCircle : kind === 'ready' ? RefreshCw : Download
  const canDismiss = available && size !== 'icon'
  const dismissLabel = t('updates.titleBar.dismiss', 'Do not show this version again')

  return (
    <div
      // Only the news that a version is out is spoken; a running percentage would never stop.
      aria-live={available ? 'polite' : 'off'}
      className="inline-flex shrink-0 items-center rounded-full border border-border bg-accent/70 text-accent-foreground"
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            {...{ [UPDATE_ITEM_ATTRIBUTE]: kind }}
            aria-expanded={cardOpen}
            aria-label={tip}
            onClick={toggleCard}
            className={cn(
              'inline-flex h-5.5 items-center gap-1 rounded-l-full text-3xs font-medium whitespace-nowrap transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              size === 'icon' ? 'px-1.5' : 'pr-1.5 pl-2.5',
              !canDismiss && 'rounded-r-full',
              !canDismiss && size !== 'icon' && 'pr-2.5'
            )}
          >
            <Icon className="size-3 shrink-0" aria-hidden />
            {size === 'icon' ? null : (
              <span className="max-w-28 truncate tabular-nums">
                {itemText(kind, status, size, t)}
              </span>
            )}
          </button>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={4}>
          {tip}
        </TooltipContent>
      </Tooltip>
      {canDismiss ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label={dismissLabel}
              onClick={() => dismissUpdate()}
              className="inline-flex h-5.5 items-center rounded-r-full pr-1.5 pl-0.5 text-accent-foreground/75 hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="size-3" aria-hidden />
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={4}>
            {dismissLabel}
          </TooltipContent>
        </Tooltip>
      ) : null}
    </div>
  )
}
