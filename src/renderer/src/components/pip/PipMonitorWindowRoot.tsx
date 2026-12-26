// Compact bottom-right Non-Stealing PiP Agent Monitor card.
// Renders live thumbnail preview + animated virtual cursor trail + Emergency Stop + Foreground Takeover.
// Uses strictly minimal least-privilege window.api.pip.* channels and Nebula Aura semantic tokens.
import { useEffect, useState } from 'react'
import { Globe, Hand, Monitor, OctagonX, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { PipMonitorWindowSnapshot } from '../../../../shared/window-surfaces/pip-monitor-types'
import { applyWindowSurfaceAppearance } from '../quick-chat/apply-surface-appearance'

export function PipMonitorWindowRoot({ monitorId }: { monitorId: string }): React.JSX.Element {
  const t = useTranslate()
  const [snapshot, setSnapshot] = useState<PipMonitorWindowSnapshot | null>(null)
  const [busyAction, setBusyAction] = useState<'stop' | 'takeover' | null>(null)

  useEffect(() => {
    const api = window.api.pip
    if (!api) {
      return
    }
    let disposed = false
    const applyNext = (next: PipMonitorWindowSnapshot | null): void => {
      if (disposed || !next) {
        return
      }
      setSnapshot(next)
      applyWindowSurfaceAppearance(next.appearance)
    }
    const off = api.onSnapshotChanged(applyNext)
    void api.getSnapshot(monitorId).then(applyNext).catch(() => undefined)
    return () => {
      disposed = true
      off()
    }
  }, [monitorId])

  const handleEmergencyStop = async (): Promise<void> => {
    if (busyAction || !window.api.pip) {
      return
    }
    setBusyAction('stop')
    try {
      await window.api.pip.emergencyStop(monitorId)
    } finally {
      setBusyAction(null)
    }
  }

  const handleTakeover = async (): Promise<void> => {
    if (busyAction || !window.api.pip) {
      return
    }
    setBusyAction('takeover')
    try {
      await window.api.pip.takeover(monitorId)
    } finally {
      setBusyAction(null)
    }
  }

  const handleDismiss = (): void => {
    void window.api.pip?.dismiss(monitorId)
  }

  const item = snapshot?.item
  const trail = item?.cursorTrail ?? []
  const latestPoint = trail.at(-1) ?? null
  const polylinePoints = trail
    .map((pt) => `${Math.round(pt.x * 100)},${Math.round(pt.y * 100)}`)
    .join(' ')

  return (
    <div
      data-testid="pip-monitor-window"
      data-monitor-id={monitorId}
      className="flex h-screen w-screen flex-col overflow-hidden rounded-xl border border-border bg-card text-card-foreground shadow-lg"
    >
      {/* Compact top bar */}
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-border/80 bg-popover/90 px-2.5 py-1.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="relative flex size-2 shrink-0 items-center justify-center">
            <span className="absolute inline-flex size-2.5 animate-ping rounded-full bg-primary/60 motion-reduce:animate-none" />
            <span className="relative inline-flex size-2 rounded-full bg-primary" />
          </span>
          {item?.kind === 'computer' ? (
            <Monitor className="size-3 shrink-0 text-primary" aria-hidden />
          ) : (
            <Globe className="size-3 shrink-0 text-primary" aria-hidden />
          )}
          <span className="truncate text-[11px] font-semibold text-foreground">
            {item?.title || t('pelago.pip.defaultTitle', 'AI Automation Monitor')}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {snapshot && snapshot.totalCount > 1 ? (
            <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
              {snapshot.stackIndex + 1}/{snapshot.totalCount}
            </span>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            onClick={handleDismiss}
            aria-label={t('pelago.pip.dismiss', 'Close monitor')}
          >
            <X className="size-3" aria-hidden />
          </Button>
        </div>
      </header>

      {/* Live preview + animated virtual cursor trail overlay */}
      <div className="relative flex flex-1 items-center justify-center overflow-hidden bg-muted/40">
        {item?.frame?.dataUrl ? (
          <img
            src={item.frame.dataUrl}
            alt={item.title}
            className="h-full w-full object-contain"
          />
        ) : (
          <div className="flex flex-col items-center gap-1 px-4 text-center">
            <span className="text-[11px] font-medium text-foreground">
              {t('pelago.pip.awaitingFrame', 'Monitoring live agent actions...')}
            </span>
            {item?.subtitle ? (
              <span className="max-w-full truncate text-[10px] text-muted-foreground">
                {item.subtitle}
              </span>
            ) : null}
          </div>
        )}

        {trail.length > 0 ? (
          <svg
            data-testid="pip-cursor-trail"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            className="pointer-events-none absolute inset-0 h-full w-full text-primary"
            aria-hidden
          >
            {trail.length > 1 ? (
              <polyline
                fill="none"
                stroke="currentColor"
                strokeOpacity="0.65"
                strokeWidth="1.4"
                strokeLinecap="round"
                strokeLinejoin="round"
                points={polylinePoints}
              />
            ) : null}
            {latestPoint ? (
              <g>
                <circle
                  cx={Math.round(latestPoint.x * 100)}
                  cy={Math.round(latestPoint.y * 100)}
                  r="4.2"
                  fill="currentColor"
                  fillOpacity="0.22"
                />
                <circle
                  cx={Math.round(latestPoint.x * 100)}
                  cy={Math.round(latestPoint.y * 100)}
                  r="1.9"
                  fill="currentColor"
                />
              </g>
            ) : null}
          </svg>
        ) : null}
      </div>

      {/* Emergency Stop & Foreground Takeover controls */}
      <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-border/80 bg-popover/95 px-2.5 py-1.5">
        <Button
          type="button"
          variant="destructive"
          size="xs"
          disabled={busyAction !== null}
          onClick={() => void handleEmergencyStop()}
          aria-label={t('pelago.pip.emergencyStop', 'Emergency Stop')}
        >
          <OctagonX className="size-3" aria-hidden />
          <span>{t('pelago.pip.emergencyStop', 'Emergency Stop')}</span>
        </Button>

        <Button
          type="button"
          variant="secondary"
          size="xs"
          disabled={busyAction !== null}
          onClick={() => void handleTakeover()}
          aria-label={t('pelago.pip.takeover', 'Take Over')}
        >
          <Hand className="size-3" aria-hidden />
          <span>{t('pelago.pip.takeover', 'Take Over')}</span>
        </Button>
      </footer>
    </div>
  )
}
