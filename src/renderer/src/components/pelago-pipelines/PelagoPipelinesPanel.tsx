// Main SOP Pipelines workspace under Automations hub: responsive single-mount trajectory, 4 Blueprints, Library & Composer.
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ChevronDown,
  ChevronRight,
  Plus,
  RefreshCw,
  Sparkles,
  WifiOff,
  Workflow
} from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { runWithFinally } from '@/lib/run-with-finally'
import { usePelagoCompanyDeskMounted } from '@/pelago-shell/pelago-topbar-context'
import type { Bot } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineRun
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import type { ZtcEvidenceRef } from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { PelagoEvidenceDrawer } from '../pelago-evidence/PelagoEvidenceDrawer'
import { PelagoPipelineBlueprintsStrip } from './PelagoPipelineBlueprintsStrip'
import { PelagoPipelineCard } from './PelagoPipelineCard'
import { PelagoPipelineComposerSheet } from './PelagoPipelineComposerSheet'
import { PelagoPipelineEvalDialog } from './PelagoPipelineEvalDialog'
import { PelagoRunTrajectoryPanel } from './PelagoRunTrajectoryPanel'
import {
  deletePelagoPipeline,
  startPelagoPipelineRun,
  togglePelagoPipeline,
  upsertPelagoPipeline,
  usePelagoPipelinesData,
  type PelagoPipelinesRpcTarget
} from './pelago-pipelines-client'
import { pelagoTaskStateBadgeVariant, pelagoTaskStateLabel } from './pelago-pipeline-status-styles'

const WIDE_SPLIT_PX = 896

export function PelagoPipelinesPanel({
  hostId,
  target,
  bots,
  offline
}: {
  hostId: ExecutionHostId
  target: PelagoPipelinesRpcTarget
  bots: readonly Bot[]
  offline: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const isCompanyDesk = usePelagoCompanyDeskMounted()
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [isWide, setIsWide] = useState(true)

  const { pipelines, runs, loading, unsupported, error, refresh } = usePelagoPipelinesData({
    hostId,
    target,
    enabled: !offline
  })

  const [blueprintsExpanded, setBlueprintsExpanded] = useState<boolean | null>(null)
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null)
  const [narrowRunSheetOpen, setNarrowRunSheetOpen] = useState(false)
  const [composerState, setComposerState] = useState<{
    open: boolean
    editing: PelagoPipelineDefinition | null
    key: number
  }>({ open: false, editing: null, key: 0 })
  const [evalTarget, setEvalTarget] = useState<{
    pipelineId: string
    pipelineName: string
    runId: string
  } | null>(null)
  const [inspectedEvidence, setInspectedEvidence] = useState<{
    evidence: ZtcEvidenceRef
    title: string
  } | null>(null)
  const [busyPipeId, setBusyPipeId] = useState<string | null>(null)

  useEffect(() => {
    const el = containerRef.current
    if (!el || typeof ResizeObserver === 'undefined') {
      return
    }
    const update = (width: number) => {
      const nextWide = width >= WIDE_SPLIT_PX
      setIsWide(nextWide)
      if (nextWide) {
        setNarrowRunSheetOpen(false)
      }
    }
    update(el.getBoundingClientRect().width)
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (entry) {
        update(entry.contentRect.width)
      }
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const existingIds = useMemo(() => new Set(pipelines.map((p) => p.pipelineId)), [pipelines])
  const lastRunByPipeline = useMemo(() => {
    const map = new Map<string, PelagoPipelineRun>()
    for (const run of runs) {
      if (!map.has(run.pipelineId)) {
        map.set(run.pipelineId, run)
      }
    }
    return map
  }, [runs])

  const showBlueprints = blueprintsExpanded ?? pipelines.length === 0

  const handleInspectRun = (runId: string | null) => {
    setSelectedRunId(runId)
    if (runId && !isWide) {
      setNarrowRunSheetOpen(true)
    }
  }

  const runPipeAction = async (pipeId: string, fn: () => Promise<void>) => {
    if (busyPipeId) {
      return
    }
    setBusyPipeId(pipeId)
    await runWithFinally(fn, () => setBusyPipeId(null))
  }

  const handleRunPipeline = (pipe: PelagoPipelineDefinition) =>
    runPipeAction(pipe.pipelineId, async () => {
      try {
        const res = await startPelagoPipelineRun({ pipelineId: pipe.pipelineId, input: {} }, target)
        toast.success(t('pelago.pipelines.startedRun', 'Started "{{name}}".', { name: pipe.name }))
        handleInspectRun(res.run.runId)
        void refresh()
      } catch (err) {
        toast.error(
          err instanceof Error
            ? err.message
            : t('pelago.pipelines.runFailed', 'Failed to start run.')
        )
      }
    })

  const handleToggle = (pipe: PelagoPipelineDefinition, enabled: boolean) =>
    runPipeAction(pipe.pipelineId, async () => {
      try {
        const res = await togglePelagoPipeline(pipe.pipelineId, enabled, target)
        if (res.proposed) {
          toast.info(
            t(
              'pelago.pipelines.proposedNotice',
              'Pipeline queued for Owner approval under governance policy.'
            )
          )
        }
        void refresh()
      } catch (err) {
        toast.error(
          err instanceof Error ? err.message : t('pelago.pipelines.actionFailed', 'Action failed.')
        )
      }
    })

  const handleDuplicate = (pipe: PelagoPipelineDefinition) =>
    runPipeAction(pipe.pipelineId, async () => {
      try {
        const suffix = t('pelago.pipelines.copySuffix', '(Copy)')
        await upsertPelagoPipeline(
          {
            name: `${pipe.name} ${suffix}`,
            description: pipe.description,
            enabled: pipe.enabled,
            rootNode: pipe.rootNode,
            defaultState: pipe.defaultState,
            maxTotalCostUsd: pipe.maxTotalCostUsd,
            maxDurationMs: pipe.maxDurationMs,
            maxConcurrentRuns: pipe.maxConcurrentRuns,
            cooldownMs: pipe.cooldownMs,
            ownerBotId: pipe.ownerBotId
          },
          target
        )
        toast.success(t('pelago.pipelines.duplicated', 'Duplicated pipeline.'))
        void refresh()
      } catch (err) {
        toast.error(
          err instanceof Error
            ? err.message
            : t('pelago.pipelines.saveFailed', 'Failed to save pipeline.')
        )
      }
    })

  const handleDelete = (pipe: PelagoPipelineDefinition) =>
    runPipeAction(pipe.pipelineId, async () => {
      try {
        const res = await deletePelagoPipeline(pipe.pipelineId, target)
        if (res.proposed) {
          toast.info(
            t(
              'pelago.pipelines.proposedNotice',
              'Pipeline queued for Owner approval under governance policy.'
            )
          )
        } else {
          toast.success(t('pelago.pipelines.deleted', 'Deleted "{{name}}".', { name: pipe.name }))
        }
        void refresh()
      } catch (err) {
        toast.error(
          err instanceof Error ? err.message : t('pelago.pipelines.actionFailed', 'Action failed.')
        )
      }
    })

  if (unsupported) {
    return (
      <div className="rounded-xl border bg-card p-6 text-center text-xs text-muted-foreground">
        {t(
          'pelago.pipelines.legacyHostUnsupported',
          'This remote host is running an older version without SOP Pipelines support. Upgrade the host to enable Pipelines.'
        )}
      </div>
    )
  }

  const renderTrajectoryPanel = () => (
    <PelagoRunTrajectoryPanel
      runs={runs}
      selectedRunId={selectedRunId}
      bots={bots}
      hostId={hostId}
      target={target}
      offline={offline}
      onSelectRun={(id) => {
        setSelectedRunId(id)
        if (!id) {
          setNarrowRunSheetOpen(false)
        }
      }}
      onOpenEval={(pipelineId, pipelineName, runId) =>
        setEvalTarget({ pipelineId, pipelineName, runId })
      }
      onInspectEvidence={(evidence, title) => setInspectedEvidence({ evidence, title })}
      onMutated={() => void refresh()}
    />
  )

  return (
    <div ref={containerRef} className="@container flex min-w-0 flex-col gap-4">
      <div
        className={cn(
          'grid grid-cols-1 gap-4',
          isWide && 'grid-cols-[minmax(0,1fr)_24rem] items-start'
        )}
      >
        {/* Left Main Column */}
        <div className="flex min-w-0 flex-col gap-4">
          {/* Header */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <Workflow className="size-4 shrink-0 text-primary" aria-hidden />
              <h2 className="truncate text-sm font-semibold text-foreground">
                {t('pelago.pipelines.title', 'SOP Pipelines')}
              </h2>
              <Badge variant="outline">
                <span className="font-mono tabular-nums">{pipelines.length}</span>
              </Badge>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                size="xs"
                variant="ghost"
                onClick={() => setBlueprintsExpanded(!showBlueprints)}
              >
                {showBlueprints ? (
                  <ChevronDown className="size-3" aria-hidden />
                ) : (
                  <ChevronRight className="size-3" aria-hidden />
                )}
                <Sparkles className="size-3" aria-hidden />
                {t('pelago.pipelines.blueprintsToggle', 'Blueprints')}
              </Button>
              <Button
                size="icon-xs"
                variant="ghost"
                disabled={offline || loading}
                onClick={() => void refresh()}
                aria-label={t('pelago.pipelines.refresh', 'Refresh')}
              >
                <RefreshCw
                  className={cn('size-3', loading && 'animate-spin motion-reduce:animate-none')}
                  aria-hidden
                />
              </Button>
              <Button
                size="xs"
                disabled={offline}
                onClick={() =>
                  setComposerState((prev) => ({ open: true, editing: null, key: prev.key + 1 }))
                }
              >
                <Plus className="size-3" aria-hidden />
                {t('pelago.pipelines.newPipeline', 'New Pipeline')}
              </Button>
            </div>
          </div>

          {offline ? (
            <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2 text-2xs text-muted-foreground">
              <WifiOff className="size-3.5 shrink-0" aria-hidden />
              <span>
                {t(
                  'pelago.pipelines.offlineBanner',
                  'Host is currently offline. Reconnect to start, edit, or approve SOP pipeline runs.'
                )}
              </span>
            </div>
          ) : null}

          {error ? (
            <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {error}
            </div>
          ) : null}

          {/* 1-Click SOP Blueprints Strip */}
          {showBlueprints ? (
            <PelagoPipelineBlueprintsStrip
              bots={bots}
              existingIds={existingIds}
              target={target}
              offline={offline}
              onDeployed={(_pid, runId) => {
                if (runId) {
                  handleInspectRun(runId)
                }
                void refresh()
              }}
            />
          ) : null}

          {/* Pipeline Library */}
          <div className="flex flex-col gap-2.5">
            {pipelines.map((pipe) => (
              <PelagoPipelineCard
                key={pipe.pipelineId}
                pipeline={pipe}
                lastRun={lastRunByPipeline.get(pipe.pipelineId) ?? null}
                bots={bots}
                offline={offline}
                runningBusy={busyPipeId === pipe.pipelineId}
                onRun={() => void handleRunPipeline(pipe)}
                onToggle={(enabled) => void handleToggle(pipe, enabled)}
                onEdit={() =>
                  setComposerState((prev) => ({ open: true, editing: pipe, key: prev.key + 1 }))
                }
                onDuplicate={() => void handleDuplicate(pipe)}
                onDelete={() => void handleDelete(pipe)}
                onInspectRun={(runId) => handleInspectRun(runId)}
              />
            ))}
          </div>

          {/* Narrow viewport (< 896px): lightweight recent runs list (clicking opens Sheet) */}
          {!isWide ? (
            <section className="flex flex-col gap-2 rounded-xl border bg-card p-3.5 shadow-xs">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-foreground">
                  {t('pelago.pipelines.recentRuns', 'Recent Runs')}
                </h3>
                <Badge variant="outline">
                  <span className="font-mono tabular-nums">{runs.length}</span>
                </Badge>
              </div>
              {runs.length === 0 ? (
                <p className="py-4 text-center text-2xs text-muted-foreground">
                  {t(
                    'pelago.pipelines.noRunsYet',
                    'No pipeline runs yet. Deploy a blueprint or click Run to watch live step execution.'
                  )}
                </p>
              ) : (
                <ul className="flex flex-col gap-1.5">
                  {runs.slice(0, 10).map((item) => (
                    <li key={item.runId}>
                      <button
                        type="button"
                        onClick={() => handleInspectRun(item.runId)}
                        className="flex w-full items-center justify-between gap-2 rounded-lg border border-border/70 bg-background px-2.5 py-2 text-left transition-colors hover:border-primary/40 hover:bg-muted/20"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-medium text-foreground">
                            {item.pipelineName}
                          </div>
                          <div className="mt-0.5 font-mono text-3xs text-muted-foreground tabular-nums">
                            {item.runId.slice(0, 12)} · ${item.totalCostUsd.toFixed(4)}
                          </div>
                        </div>
                        <Badge variant={pelagoTaskStateBadgeVariant(item.status)}>
                          <span>{pelagoTaskStateLabel(t, item.status)}</span>
                        </Badge>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ) : null}
        </div>

        {/* Desktop Wide Sticky Right Column (>= 896px) — single mounted trajectory panel */}
        {isWide ? (
          <aside
            className={cn(
              'sticky top-0 overflow-y-auto scrollbar-sleek',
              isCompanyDesk ? 'max-h-[calc(100vh-8.5rem)]' : 'max-h-[calc(100vh-6rem)]'
            )}
          >
            {renderTrajectoryPanel()}
          </aside>
        ) : null}
      </div>

      {/* Narrow-viewport Run Trajectory Sheet (< 896px) */}
      {!isWide ? (
        <Sheet
          open={narrowRunSheetOpen && selectedRunId !== null}
          onOpenChange={(open) => {
            setNarrowRunSheetOpen(open)
            if (!open) {
              setSelectedRunId(null)
            }
          }}
        >
          <SheetContent side="right" className="flex w-full max-w-xl flex-col sm:max-w-xl">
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
            <div className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto p-3">
              {selectedRunId ? renderTrajectoryPanel() : null}
            </div>
          </SheetContent>
        </Sheet>
      ) : null}

      {/* Visual Step Spine Composer Sheet */}
      <PelagoPipelineComposerSheet
        key={composerState.key}
        open={composerState.open}
        editing={composerState.editing}
        bots={bots}
        target={target}
        offline={offline}
        onClose={() => setComposerState((prev) => ({ ...prev, open: false }))}
        onSaved={(_pid, runId) => {
          if (runId) {
            handleInspectRun(runId)
          }
          void refresh()
        }}
      />

      {/* 1-Click Model-Swap Replay Eval Dialog */}
      <PelagoPipelineEvalDialog
        key={evalTarget ? `${evalTarget.pipelineId}:${evalTarget.runId}` : 'closed'}
        open={evalTarget !== null}
        pipelineId={evalTarget?.pipelineId ?? null}
        pipelineName={evalTarget?.pipelineName ?? ''}
        candidateRuns={runs.filter(
          (r) => r.pipelineId === evalTarget?.pipelineId && !r.dryRunSinks
        )}
        initialRunId={evalTarget?.runId ?? null}
        hostId={hostId}
        target={target}
        offline={offline}
        onClose={() => setEvalTarget(null)}
      />

      {/* Evidence Provenance Drawer (jumps to Monaco in Engineering Mode!) */}
      <PelagoEvidenceDrawer
        evidence={inspectedEvidence?.evidence ?? null}
        title={inspectedEvidence?.title}
        hostId={hostId}
        target={target}
        onClose={() => setInspectedEvidence(null)}
      />
    </div>
  )
}
