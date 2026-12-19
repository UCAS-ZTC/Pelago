// Compact bottom-center floating zoom & auto-fit capsule rendered over the dot-grid Org Chart viewport.
import { Maximize2, Minus, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'

export function PelagoOrgFloatingZoomPill({
  zoom,
  autoFit,
  onZoomChange,
  onEnableAutoFit
}: {
  zoom: number
  autoFit: boolean
  onZoomChange: (updater: (z: number) => number) => void
  onEnableAutoFit?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div
      data-pelago-org-zoom-pill=""
      className="pointer-events-auto absolute bottom-[calc(0.75rem+var(--pelago-floating-bar-reserve,0px))] left-1/2 z-10 flex -translate-x-1/2 items-center gap-0.5 rounded-full border border-border bg-card/90 px-1.5 py-0.5 shadow-sm backdrop-blur-sm"
    >
      <Button
        type="button"
        size="icon-xs"
        variant="ghost"
        disabled={zoom <= 0.35}
        aria-label={t('ztc.org.pyramid.zoomOut', 'Zoom out')}
        onClick={() => onZoomChange((z) => Math.max(0.35, Math.round((z - 0.1) * 100) / 100))}
      >
        <Minus className="size-3" aria-hidden />
      </Button>
      <span className="min-w-10 text-center font-mono text-3xs text-muted-foreground tabular-nums">
        {`${Math.round(zoom * 100)}%`}
      </span>
      <Button
        type="button"
        size="icon-xs"
        variant="ghost"
        disabled={zoom >= 1.4}
        aria-label={t('ztc.org.pyramid.zoomIn', 'Zoom in')}
        onClick={() => onZoomChange((z) => Math.min(1.4, Math.round((z + 0.1) * 100) / 100))}
      >
        <Plus className="size-3" aria-hidden />
      </Button>
      {onEnableAutoFit ? (
        <Button
          type="button"
          size="icon-xs"
          variant={autoFit ? 'secondary' : 'ghost'}
          aria-pressed={autoFit}
          aria-label={t('ztc.org.pyramid.autoFit', 'Auto-Fit')}
          onClick={onEnableAutoFit}
        >
          <Maximize2 className="size-3" aria-hidden />
        </Button>
      ) : null}
    </div>
  )
}
