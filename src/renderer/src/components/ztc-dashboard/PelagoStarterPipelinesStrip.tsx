// Compact 1-click starter workflow launcher surfaced on Pelago Home right after blueprint deployment.
import { AlertCircle, ArrowRight, CheckCircle2, Loader2, Play, Sparkles, Workflow, X } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineRun
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { ACTIVE_STARTER_RUN_STATUSES } from './use-pelago-starter-pipelines-runner'

function countPipelineSteps(def: PelagoPipelineDefinition): number {
  const walk = (node: PelagoPipelineDefinition['rootNode']['steps'][number]): number => {
    if (
      node.kind === 'agent_step' ||
      node.kind === 'remote_agent_step' ||
      node.kind === 'subpipeline' ||
      node.kind === 'gate_step'
    ) {
      return 1
    }
    if (node.kind === 'sequence') {
      return node.steps.reduce((acc, child) => acc + walk(child), 0)
    }
    if (node.kind === 'parallel') {
      return node.branches.reduce((acc, branch) => acc + walk(branch), 0)
    }
    if (node.kind === 'loop') {
      return node.body.reduce((acc, child) => acc + walk(child), 0)
    }
    if (node.kind === 'branch') {
      return (
        node.thenSteps.reduce((acc, child) => acc + walk(child), 0) +
        (node.elseSteps ? node.elseSteps.reduce((acc, child) => acc + walk(child), 0) : 0)
      )
    }
    return 0
  }
  return def.rootNode.steps.reduce((acc, step) => acc + walk(step), 0)
}

export function PelagoStarterPipelinesStrip({
  offline,
  pipelines,
  runs,
  startingIds,
  compact = false,
  onRunOneClick,
  onFocusRun,
  onOpenPipelines,
  onDismiss
}: {
  offline: boolean
  pipelines: readonly PelagoPipelineDefinition[]
  runs: readonly PelagoPipelineRun[]
  startingIds: ReadonlySet<string>
  compact?: boolean
  onRunOneClick: (pipeline: PelagoPipelineDefinition) => void
  onFocusRun: (runId: string) => void
  onOpenPipelines: () => void
  onDismiss?: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  if (pipelines.length === 0) {
    return null
  }

  const latestRunByPipeline = new Map<string, PelagoPipelineRun>()
  for (const run of runs) {
    const existing = latestRunByPipeline.get(run.pipelineId)
    if (!existing || run.createdAt > existing.createdAt) {
      latestRunByPipeline.set(run.pipelineId, run)
    }
  }

  return (
    <section
      data-pelago-starter-pipelines=""
      aria-label={t('pelago.home.starterPipelines.title', 'Ready-to-run starter workflows')}
      className="pelago-surface-card flex flex-col gap-3 rounded-xl border border-border bg-card p-4 shadow-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 basis-56 items-center gap-2">
          <Sparkles className="size-3.5 shrink-0 text-primary" aria-hidden />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-foreground">
              <span>{t('pelago.home.starterPipelines.title', 'Ready-to-run starter workflows')}</span>
              <Badge variant="secondary">{pipelines.length}</Badge>
            </div>
            {!compact ? (
              <p className="text-3xs text-muted-foreground">
                {t(
                  'pelago.home.starterPipelines.subtitle',
                  'Try a workflow in one click — your AI team will publish a live card right onto Briefing.'
                )}
              </p>
            ) : null}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button type="button" size="xs" variant="ghost" onClick={onOpenPipelines}>
            <span>{t('pelago.home.starterPipelines.openStudio', 'All workflows')}</span>
            <ArrowRight className="size-3" aria-hidden />
          </Button>
          {onDismiss ? (
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label={t('pelago.common.dismiss', 'Dismiss')}
              onClick={onDismiss}
            >
              <X className="size-3" aria-hidden />
            </Button>
          ) : null}
        </div>
      </div>

      <div className={pipelines.length === 1 ? 'grid grid-cols-1 gap-2.5' : 'grid grid-cols-1 gap-2.5 sm:grid-cols-2'}>
        {pipelines.map((pipeline) => {
          const latestRun = latestRunByPipeline.get(pipeline.pipelineId) ?? null
          const isRunning =
            startingIds.has(pipeline.pipelineId) ||
            (latestRun !== null && ACTIVE_STARTER_RUN_STATUSES.has(latestRun.status))
          const isCompleted = latestRun?.status === 'completed'
          const isFailed = latestRun?.status === 'failed'
          const stepCount = countPipelineSteps(pipeline)
          return (
            <div
              key={pipeline.pipelineId}
              data-pelago-starter-pipeline-card={pipeline.pipelineId}
              className="flex min-w-0 flex-col justify-between gap-2.5 rounded-lg border border-border/80 bg-muted/20 p-3"
            >
              <div className="flex flex-col gap-1">
                <div className="flex items-start justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-foreground">
                    <Workflow className="size-3.5 shrink-0 text-primary" aria-hidden />
                    <span className="truncate">{pipeline.name}</span>
                  </span>
                  <Badge variant="outline" className="shrink-0">
                    {t('pelago.home.starterPipelines.stepCount', '{{count}} step(s)', {
                      count: stepCount
                    })}
                  </Badge>
                </div>
                {pipeline.description ? (
                  <p className="line-clamp-2 break-words text-2xs leading-relaxed text-muted-foreground">
                    {pipeline.description}
                  </p>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                {latestRun ? (
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 rounded-sm text-3xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    onClick={() => onFocusRun(latestRun.runId)}
                  >
                    {isRunning ? (
                      <Loader2 className="size-3 animate-spin text-primary motion-reduce:animate-none" aria-hidden />
                    ) : isCompleted ? (
                      <CheckCircle2 className="size-3 text-status-success" aria-hidden />
                    ) : isFailed ? (
                      <AlertCircle className="size-3 text-destructive" aria-hidden />
                    ) : null}
                    <span className={isFailed ? 'text-destructive' : undefined}>
                      {isRunning
                        ? t('pelago.home.starterPipelines.runningStatus', 'Running · View trace')
                        : isCompleted
                          ? t('pelago.home.starterPipelines.completedStatus', 'Completed · Trace')
                          : isFailed
                            ? t('pelago.home.starterPipelines.failedStatus', 'Failed · View trace')
                            : t('pelago.home.starterPipelines.latestTrace', 'View latest trace')}
                    </span>
                  </button>
                ) : (
                  <span className="text-3xs text-muted-foreground">
                    {t('pelago.home.starterPipelines.readyHint', 'Ready · 1-click trial')}
                  </span>
                )}
                <Button
                  type="button"
                  size="xs"
                  variant={isCompleted ? 'outline' : 'default'}
                  disabled={offline || isRunning}
                  data-pelago-starter-run-btn={pipeline.pipelineId}
                  onClick={() => onRunOneClick(pipeline)}
                >
                  {isRunning ? (
                    <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden />
                  ) : (
                    <Play className="size-3" aria-hidden />
                  )}
                  <span>
                    {isRunning
                      ? t('pelago.home.starterPipelines.runningBtn', 'Running...')
                      : isCompleted
                        ? t('pelago.home.starterPipelines.runAgainBtn', 'Run again')
                        : t('pelago.home.starterPipelines.runNowBtn', 'Try now')}
                  </span>
                </Button>
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}
