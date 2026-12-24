// Main SOP Pipelines workspace under Automations hub: responsive single-mount trajectory, Blueprints, Import/Export & Composer.
import { useEffect, useMemo, useRef, useState } from 'react'
import { WifiOff } from 'lucide-react'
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
import {
  PelagoPipelinesEmptyCard,
  PelagoPipelinesNarrowRunSheet,
  PelagoPipelinesToolbar
} from './PelagoPipelinesPanelChrome'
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
import {
  usePelagoPipelineActions,
  usePelagoPipelineWorkspaceOptions
} from './use-pelago-pipeline-actions'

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

  const { pipelines, runs, totalRuns, loading, unsupported, error, refresh } = usePelagoPipelinesData({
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

  const enabledPipelineCount = useMemo(
    () => pipelines.filter((p) => p.enabled).length,
    [pipelines]
  )
  const showBlueprints = blueprintsExpanded ?? pipelines.length === 0

  const openNewComposer = () =>
    setComposerState((prev) => ({ open: true, editing: null, draft: null, key: prev.key + 1 }))

  const handleInspectRun = (runId: string | null) => {
    setSelectedRunId(runId)
    if (runId && !isWide) {
      setNarrowRunSheetOpen(true)
    }
  }

  const {
    busyPipeIds,
    busyActionByPipeId,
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

  const { options: liveWorkspaceOptions } = usePelagoPipelineWorkspaceOptions(hostId)
  const handleTriggerRun = (pipe: PelagoPipelineDefinition, initialWorktreeId?: string | null) => {
    const resolvedWorktreeId =
      initialWorktreeId !== undefined
        ? initialWorktreeId
        : (pipe.defaultWorktreeId ?? pipe.schedule?.worktreeId ?? null)
    const isResolvedWorkspaceLive =
      Boolean(resolvedWorktreeId) &&
      liveWorkspaceOptions.some((w) => w.id === resolvedWorktreeId)
    const vars = extractPipelineInputVariables(pipe.rootNode, pipe.defaultState)
    if (vars.length > 0 || (pipe.requiresWorkspace && !isResolvedWorkspaceLive)) {
      setRunInputRequest({
        pipeline: pipe,
        initialWorktreeId: isResolvedWorkspaceLive ? resolvedWorktreeId : null
      })
      return
    }
    void handleRunPipeline(pipe, {}, resolvedWorktreeId)
  }

  if (unsupported) {
    return (
      <div className="pelago-surface-card rounded-xl border bg-card p-6 text-center text-xs text-muted-foreground shadow-xs">
        <p className="mx-auto max-w-[68ch] leading-relaxed">
          {t(
            'pelago.pipelines.legacyHostUnsupported',
            'This remote host is running an older version without SOP Pipelines support. Upgrade the host to enable Pipelines.'
          )}
        </p>
      </div>
    )
  }

  const renderTrajectoryPanel = (fillHeight = false) => (
    <PelagoRunTrajectoryPanel
      runs={runs}
      totalRuns={totalRuns}
      selectedRunId={selectedRunId}
      bots={bots}
      hostId={hostId}
      target={target}
      offline={offline}
      fillHeight={fillHeight}
      totalPipelines={pipelines.length}
      enabledPipelines={enabledPipelineCount}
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
    <div ref={containerRef} className="@container flex min-h-0 min-w-0 flex-1 flex-col gap-4">
      <div
        className={cn(
          'grid min-h-0 flex-1 grid-cols-1 gap-4',
          isWide && 'grid-cols-[minmax(0,1fr)_clamp(22rem,28%,30rem)] items-stretch'
        )}
      >
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4">
          <PelagoPipelinesToolbar
            pipelineCount={pipelines.length}
            showBlueprints={showBlueprints}
            offline={offline}
            loading={loading}
            onToggleBlueprints={() => setBlueprintsExpanded(!showBlueprints)}
            onOpenImport={() => setImportOpen(true)}
            onRefresh={() => void refresh()}
            onNewPipeline={openNewComposer}
          />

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
              hostId={hostId}
              target={target}
              offline={offline}
              fillSpace={pipelines.length === 0}
              onA2aDialogOpenChange={setBlueprintsNeedsA2a}
              onRunPipeline={handleTriggerRun}
              onNewPipeline={openNewComposer}
              onOpenImport={() => setImportOpen(true)}
              onDeployed={(_pid, runId) => {
                if (runId) {
                  handleInspectRun(runId)
                }
                void refresh()
              }}
            />
          ) : null}

          {pipelines.length > 0 ? (
            <div className="flex flex-col gap-2.5">
              {pipelines.map((pipe) => (
                <PelagoPipelineCard
                  key={pipe.pipelineId}
                  pipeline={pipe}
                  lastRun={lastRunByPipeline.get(pipe.pipelineId) ?? null}
                  bots={bots}
                  offline={offline}
                  runningBusy={busyPipeIds.has(pipe.pipelineId)}
                  busyAction={busyActionByPipeId.get(pipe.pipelineId) ?? null}
                  onRun={() => handleTriggerRun(pipe)}
                  onToggle={(enabled) => void handleToggle(pipe, enabled)}
                  onEdit={() =>
                    setComposerState((prev) => ({
                      open: true,
                      editing: pipe,
                      draft: null,
                      key: prev.key + 1
                    }))
                  }
                  onDuplicate={() => void handleDuplicate(pipe)}
                  onExport={() => handleExportBlueprint(pipe)}
                  onDelete={() => void handleDelete(pipe)}
                  onInspectRun={(runId) => handleInspectRun(runId)}
                />
              ))}
            </div>
          ) : !showBlueprints ? (
            <PelagoPipelinesEmptyCard
              offline={offline}
              onShowBlueprints={() => setBlueprintsExpanded(true)}
              onNewPipeline={openNewComposer}
            />
          ) : null}

          {!isWide ? (
            <PelagoRecentRunsList
              runs={runs}
              maxItems={10}
              onSelectRun={(runId) => handleInspectRun(runId)}
            />
          ) : null}
        </div>

        {isWide ? (
          <aside className="flex min-h-0 flex-col">
            <div
              className={cn(
                'sticky top-0 flex min-h-0 flex-1 flex-col overflow-y-auto scrollbar-sleek',
                isCompanyDesk
                  ? 'max-h-[calc(100dvh-5.75rem-var(--pelago-status-bar-height,0px)-var(--pelago-floating-bar-reserve,0px))]'
                  : 'max-h-[calc(100dvh-6rem-var(--pelago-status-bar-height,0px)-var(--pelago-floating-bar-reserve,0px))]'
              )}
            >
              {renderTrajectoryPanel(true)}
            </div>
          </aside>
        ) : null}
      </div>

      {!isWide ? (
        <PelagoPipelinesNarrowRunSheet
          open={narrowRunSheetOpen && selectedRunId !== null}
          onClose={() => {
            setNarrowRunSheetOpen(false)
            setSelectedRunId(null)
          }}
        >
          {selectedRunId ? renderTrajectoryPanel() : null}
        </PelagoPipelinesNarrowRunSheet>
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
        runBusy={runInputRequest ? busyPipeIds.has(runInputRequest.pipeline.pipelineId) : false}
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
