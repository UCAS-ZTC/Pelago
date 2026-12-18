// Main SOP Pipelines workspace under Automations hub: responsive single-mount trajectory, Blueprints, Import/Export & Composer.
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ChevronDown,
  ChevronRight,
  Plus,
  RefreshCw,
  Sparkles,
  Upload,
  WifiOff,
  Workflow
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { usePelagoCompanyDeskMounted } from '@/pelago-shell/pelago-topbar-context'
import type { Bot } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineRun
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { extractPipelineInputVariables } from '../../../../shared/ztc-bots/pelago-pipeline-input-vars'
import type { ZtcEvidenceRef } from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { usePelagoA2aSnapshot } from '../pelago-a2a/pelago-a2a-client'
import { PelagoPipelineBlueprintsStrip } from './PelagoPipelineBlueprintsStrip'
import { PelagoPipelineCard } from './PelagoPipelineCard'
import { PelagoPipelinesOverlays } from './PelagoPipelinesOverlays'
import { PelagoRecentRunsList } from './PelagoRecentRunsList'
import { PelagoRunTrajectoryPanel } from './PelagoRunTrajectoryPanel'
import {
  consumeFocusedPipelineRun,
  consumePendingPipelineComposerDraft,
  subscribeFocusPipelineRun,
  subscribeOpenPipelineComposerDraft,
  type PelagoPipelineComposerDraft
} from './pelago-pipeline-run-focus'
import { usePelagoPipelinesData, type PelagoPipelinesRpcTarget } from './pelago-pipelines-client'
import { usePelagoPipelineActions } from './use-pelago-pipeline-actions'

const WIDE_SPLIT_PX = 896

export function PelagoPipelinesPanel(props: {
  hostId: ExecutionHostId
  target: PelagoPipelinesRpcTarget
  bots: readonly Bot[]
  offline: boolean
}): React.JSX.Element {
  return <PelagoPipelinesWorkspace key={props.hostId} {...props} />
}

function PelagoPipelinesWorkspace({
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
  const isWideRef = useRef(true)
  const [blueprintsNeedsA2a, setBlueprintsNeedsA2a] = useState(false)

  const { pipelines, runs, loading, unsupported, error, refresh } = usePelagoPipelinesData({
    hostId,
    target,
    enabled: !offline
  })
  const [blueprintsExpanded, setBlueprintsExpanded] = useState<boolean | null>(null)
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null)
  const [narrowRunSheetOpen, setNarrowRunSheetOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [runInputRequest, setRunInputRequest] = useState<{
    pipeline: PelagoPipelineDefinition
    initialWorktreeId?: string | null
  } | null>(null)
  const [composerState, setComposerState] = useState<{
    open: boolean
    editing: PelagoPipelineDefinition | null
    draft?: PelagoPipelineComposerDraft | null
    key: number
  }>({ open: false, editing: null, draft: null, key: 0 })
  const { snapshot: a2aSnapshot } = usePelagoA2aSnapshot({
    hostId,
    target,
    enabled: !offline && (composerState.open || blueprintsNeedsA2a)
  })
  const [evalTarget, setEvalTarget] = useState<{
    pipelineId: string
    pipelineName: string
    runId: string
  } | null>(null)
  const [inspectedEvidence, setInspectedEvidence] = useState<{
    evidence: ZtcEvidenceRef
    title: string
  } | null>(null)

  useEffect(() => {
    const el = containerRef.current
    if (!el || typeof ResizeObserver === 'undefined') {
      return
    }
    const update = (width: number) => {
      const nextWide = width >= WIDE_SPLIT_PX
      isWideRef.current = nextWide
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
  }, [unsupported])

  useEffect(() => {
    const openFocused = (runId: string) => {
      setSelectedRunId(runId)
      if (!isWideRef.current) { setNarrowRunSheetOpen(true) }
      void refresh()
    }
    const openDraft = (draft: PelagoPipelineComposerDraft) => {
      if (draft.hostId && draft.hostId !== hostId) { return }
      setComposerState((prev) => ({ open: true, editing: null, draft, key: prev.key + 1 }))
    }
    const pendingRun = consumeFocusedPipelineRun()
    if (pendingRun) { openFocused(pendingRun) }
    const pendingDraft = consumePendingPipelineComposerDraft(hostId)
    if (pendingDraft) { openDraft(pendingDraft) }
    const unsubRun = subscribeFocusPipelineRun((runId) => openFocused(runId))
    const unsubDraft = subscribeOpenPipelineComposerDraft((draft) => openDraft(draft))
    return () => { unsubRun(); unsubDraft() }
  }, [hostId, refresh])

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

  const {
    busyPipeId,
    handleRunPipeline,
    handleToggle,
    handleDuplicate,
    handleDelete,
    handleExportBlueprint
  } = usePelagoPipelineActions({
    target,
    onInspectRun: (runId) => handleInspectRun(runId),
    onRefresh: () => void refresh()
  })

  const handleTriggerRun = (pipe: PelagoPipelineDefinition, initialWorktreeId?: string | null) => {
    const vars = extractPipelineInputVariables(pipe.rootNode, pipe.defaultState)
    if (vars.length > 0) {
      setRunInputRequest({ pipeline: pipe, initialWorktreeId })
      return
    }
    void handleRunPipeline(pipe, {}, initialWorktreeId)
  }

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
        <div className="flex min-w-0 flex-col gap-4">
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
              <Button size="xs" variant="ghost" onClick={() => setBlueprintsExpanded(!showBlueprints)}>
                {showBlueprints ? <ChevronDown className="size-3" aria-hidden /> : <ChevronRight className="size-3" aria-hidden />}
                <Sparkles className="size-3" aria-hidden />
                {t('pelago.pipelines.blueprintsToggle', 'Blueprints')}
              </Button>
              <Button size="xs" variant="outline" disabled={offline} onClick={() => setImportOpen(true)}>
                <Upload className="size-3" aria-hidden />
                {t('pelago.pipelines.importBlueprint', 'Import')}
              </Button>
              <Button
                size="icon-xs"
                variant="ghost"
                disabled={offline || loading}
                onClick={() => void refresh()}
                aria-label={t('pelago.pipelines.refresh', 'Refresh')}
              >
                <RefreshCw className={cn('size-3', loading && 'animate-spin motion-reduce:animate-none')} aria-hidden />
              </Button>
              <Button
                size="xs"
                disabled={offline}
                onClick={() => setComposerState((prev) => ({ open: true, editing: null, draft: null, key: prev.key + 1 }))}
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

          {showBlueprints ? (
            <PelagoPipelineBlueprintsStrip
              bots={bots}
              existingIds={existingIds}
              a2aPeers={a2aSnapshot?.peers}
              target={target}
              offline={offline}
              onA2aDialogOpenChange={setBlueprintsNeedsA2a}
              onRunPipeline={handleTriggerRun}
              onDeployed={(_pid, runId) => {
                if (runId) {
                  handleInspectRun(runId)
                }
                void refresh()
              }}
            />
          ) : null}

          <div className="flex flex-col gap-2.5">
            {pipelines.map((pipe) => (
              <PelagoPipelineCard
                key={pipe.pipelineId}
                pipeline={pipe}
                lastRun={lastRunByPipeline.get(pipe.pipelineId) ?? null}
                bots={bots}
                offline={offline}
                runningBusy={busyPipeId === pipe.pipelineId}
                onRun={() => handleTriggerRun(pipe)}
                onToggle={(enabled) => void handleToggle(pipe, enabled)}
                onEdit={() =>
                  setComposerState((prev) => ({ open: true, editing: pipe, draft: null, key: prev.key + 1 }))
                }
                onDuplicate={() => void handleDuplicate(pipe)}
                onExport={() => handleExportBlueprint(pipe)}
                onDelete={() => void handleDelete(pipe)}
                onInspectRun={(runId) => handleInspectRun(runId)}
              />
            ))}
          </div>

          {!isWide ? (
            <PelagoRecentRunsList
              runs={runs}
              maxItems={10}
              onSelectRun={(runId) => handleInspectRun(runId)}
            />
          ) : null}
        </div>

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

      <PelagoPipelinesOverlays
        hostId={hostId}
        target={target}
        offline={offline}
        bots={bots}
        pipelines={pipelines}
        runs={runs}
        a2aPeers={a2aSnapshot?.peers}
        composerState={composerState}
        importOpen={importOpen}
        runInputPipeline={runInputRequest?.pipeline ?? null}
        runInputDefaultWorktreeId={runInputRequest?.initialWorktreeId}
        runBusy={busyPipeId !== null}
        evalTarget={evalTarget}
        inspectedEvidence={inspectedEvidence}
        onCloseComposer={() => setComposerState((prev) => ({ ...prev, open: false }))}
        onSavedComposer={(_pid, runId) => {
          if (runId) {
            handleInspectRun(runId)
          }
          void refresh()
        }}
        onCloseImport={() => setImportOpen(false)}
        onTriggerRunFromComposer={handleTriggerRun}
        onCloseRunInput={() => setRunInputRequest(null)}
        onRunWithInput={(pipe, input, worktreeId) => handleRunPipeline(pipe, input, worktreeId)}
        onCloseEval={() => setEvalTarget(null)}
        onCloseEvidence={() => setInspectedEvidence(null)}
        onRefresh={() => void refresh()}
      />
    </div>
  )
}
