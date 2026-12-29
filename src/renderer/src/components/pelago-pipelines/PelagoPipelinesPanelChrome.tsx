// Toolbar, empty state card, and narrow-viewport trajectory sheet extracted from PelagoPipelinesPanel.
import { ChevronDown, ChevronRight, Plus, RefreshCw, Sparkles, Upload, Workflow } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'

export function PelagoPipelinesToolbar({
  pipelineCount,
  showBlueprints,
  offline,
  loading,
  onToggleBlueprints,
  onOpenImport,
  onRefresh,
  onNewPipeline
}: {
  pipelineCount: number
  showBlueprints: boolean
  offline: boolean
  loading: boolean
  onToggleBlueprints: () => void
  onOpenImport: () => void
  onRefresh: () => void
  onNewPipeline: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div
      role="toolbar"
      aria-label={t('pelago.pipelines.title', 'Workflows')}
      className="flex flex-wrap items-center justify-between gap-2"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <span className="inline-flex items-center gap-1.5 rounded-lg border border-border/70 bg-muted/40 px-2.5 py-1 text-2xs font-medium text-muted-foreground">
          <Workflow className="size-3.5 shrink-0 text-primary" aria-hidden />
          <span className="tabular-nums text-foreground">
            {t('pelago.pipelines.savedCount', '{{count}} saved', { count: pipelineCount })}
          </span>
        </span>
        <Button
          type="button"
          size="xs"
          variant={showBlueprints ? 'secondary' : 'ghost'}
          aria-pressed={showBlueprints}
          onClick={onToggleBlueprints}
        >
          {showBlueprints ? (
            <ChevronDown className="size-3" aria-hidden />
          ) : (
            <ChevronRight className="size-3" aria-hidden />
          )}
          <Sparkles className="size-3" aria-hidden />
          {t('pelago.pipelines.blueprintsToggle', 'Templates')}
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button type="button" size="xs" variant="outline" disabled={offline} onClick={onOpenImport}>
          <Upload className="size-3" aria-hidden />
          {t('pelago.pipelines.importBlueprint', 'Import')}
        </Button>
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          disabled={offline || loading}
          onClick={onRefresh}
          aria-label={t('pelago.pipelines.refresh', 'Refresh')}
        >
          <RefreshCw
            className={cn('size-3', loading && 'animate-spin motion-reduce:animate-none')}
            aria-hidden
          />
        </Button>
        <Button type="button" size="xs" disabled={offline} onClick={onNewPipeline}>
          <Plus className="size-3" aria-hidden />
          {t('pelago.pipelines.newPipeline', 'New Workflow')}
        </Button>
      </div>
    </div>
  )
}

export function PelagoPipelinesEmptyCard({
  offline,
  onShowBlueprints,
  onNewPipeline
}: {
  offline: boolean
  onShowBlueprints: () => void
  onNewPipeline: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="pelago-surface-card pelago-empty-stage flex min-h-56 flex-1 flex-col items-center justify-center gap-3 rounded-xl border border-border/80 bg-card px-6 py-9 text-center shadow-xs">
      <div className="flex size-11 items-center justify-center rounded-2xl bg-primary/10 text-primary ring-1 ring-primary/15">
        <Workflow className="size-5" aria-hidden />
      </div>
      <div className="space-y-1">
        <div className="text-sm font-semibold tracking-tight text-foreground">
          {t('pelago.pipelines.emptyTitle', 'No workflows yet')}
        </div>
        <p className="mx-auto max-w-[46ch] text-xs leading-relaxed text-muted-foreground">
          {t(
            'pelago.pipelines.emptyDesc',
            'Say what you want done regularly, and an employee makes a plan for you to check. You can also start from a template.'
          )}
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <Button type="button" size="xs" variant="outline" onClick={onShowBlueprints}>
          <Sparkles className="size-3" aria-hidden />
          {t('pelago.pipelines.blueprintsToggle', 'Templates')}
        </Button>
        <Button type="button" size="xs" disabled={offline} onClick={onNewPipeline}>
          <Plus className="size-3" aria-hidden />
          {t('pelago.pipelines.newPipeline', 'New Workflow')}
        </Button>
      </div>
    </div>
  )
}

export function PelagoPipelinesNarrowRunSheet({
  open,
  onClose,
  children
}: {
  open: boolean
  onClose: () => void
  children: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetContent
        side="right"
        className="flex w-full max-w-[min(48rem,92vw)] flex-col sm:max-w-[min(48rem,92vw)]"
      >
        <div className="shrink-0 border-b border-border px-4 py-3 pr-10">
          <SheetTitle>
            {t('pelago.pipelines.runInspectorTitle', 'Run progress')}
          </SheetTitle>
          <SheetDescription>
            {t(
              'pelago.pipelines.runInspectorDesc',
              'See how far each step has got and whether the checks passed.'
            )}
          </SheetDescription>
        </div>
        <div className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto p-3">{children}</div>
      </SheetContent>
    </Sheet>
  )
}
