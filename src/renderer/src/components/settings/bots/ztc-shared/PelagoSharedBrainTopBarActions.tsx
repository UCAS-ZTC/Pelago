// Portaled PelagoTopBar action buttons (+ Add memory, Refresh) for frameless Shared Brain view.
import { createPortal } from 'react-dom'
import { Plus, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useElementInnerWidth } from '@/pelago-shell/pelago-stage-geometry'
import { usePelagoTopBarSlots } from '@/pelago-shell/pelago-topbar-context'

export function PelagoSharedBrainTopBarActions({
  enabled,
  showAddMemory,
  loading,
  offline = false,
  onAddMemory,
  onRefresh
}: {
  enabled: boolean
  showAddMemory: boolean
  loading: boolean
  offline?: boolean
  onAddMemory: () => void
  onRefresh: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const { endEl } = usePelagoTopBarSlots()
  const headerEl = endEl?.closest<HTMLElement>('[data-pelago-topbar]') ?? null
  const topBarInnerWidth = useElementInnerWidth(headerEl)

  if (!enabled || !endEl) {
    return null
  }

  const refreshLabel = t('ztc.shared.refreshAria', 'Refresh shared bot config')
  const writeMemoryLabel = t('pelago.shared.writeMemoryBtn', 'Add memory')
  const canShowWrite = showAddMemory && topBarInnerWidth !== null && topBarInnerWidth >= 560
  const canShowWriteText = topBarInnerWidth !== null && topBarInnerWidth >= 1060

  return createPortal(
    <div className="flex shrink-0 items-center gap-1">
      {canShowWrite ? (
        <Button
          type="button"
          size={canShowWriteText ? 'xs' : 'icon-xs'}
          disabled={offline}
          title={writeMemoryLabel}
          aria-label={writeMemoryLabel}
          onClick={onAddMemory}
        >
          <Plus className="size-3" aria-hidden />
          {canShowWriteText ? <span>{writeMemoryLabel}</span> : null}
        </Button>
      ) : null}
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        title={refreshLabel}
        aria-label={refreshLabel}
        disabled={loading || offline}
        onClick={onRefresh}
      >
        <RefreshCw
          className={cn('size-3.5', loading && 'animate-spin motion-reduce:animate-none')}
          aria-hidden
        />
      </Button>
    </div>,
    endEl
  )
}
