// Header toolbar and narrow-viewport trajectory sheet extracted from PelagoPipelinesPanel.
import { ChevronDown, ChevronRight, Plus, RefreshCw, Sparkles, Upload, Workflow } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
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
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-2">
        <Workflow className="size-4 shrink-0 text-primary" aria-hidden />
        <h2 className="truncate text-sm font-semibold text-foreground">
          {t('pelago.pipelines.title', 'SOP Pipelines')}
        </h2>
        <Badge variant="outline">
          <span className="font-mono tabular-nums">{pipelineCount}</span>
        </Badge>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button size="xs" variant="ghost" onClick={onToggleBlueprints}>
          {showBlueprints ? (
            <ChevronDown className="size-3" aria-hidden />
          ) : (
            <ChevronRight className="size-3" aria-hidden />
          )}
          <Sparkles className="size-3" aria-hidden />
          {t('pelago.pipelines.blueprintsToggle', 'Blueprints')}
        </Button>
        <Button size="xs" variant="outline" disabled={offline} onClick={onOpenImport}>
          <Upload className="size-3" aria-hidden />
          {t('pelago.pipelines.importBlueprint', 'Import')}
        </Button>
        <Button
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
        <Button size="xs" disabled={offline} onClick={onNewPipeline}>
          <Plus className="size-3" aria-hidden />
          {t('pelago.pipelines.newPipeline', 'New Pipeline')}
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
            {t('pelago.pipelines.runInspectorTitle', 'Pipeline Run Trajectory')}
          </SheetTitle>
          <SheetDescription>
            {t(
              'pelago.pipelines.runInspectorDesc',
              'Live step execution timeline and 0-token gate status.'
            )}
          </SheetDescription>
        </div>
        <div className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto p-3">{children}</div>
      </SheetContent>
    </Sheet>
  )
}
