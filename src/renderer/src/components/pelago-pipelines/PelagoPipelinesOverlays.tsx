// Modal/Drawer overlay cluster extracted from PelagoPipelinesPanel (Composer, Import, Run Inputs, Eval, Evidence).
import type { Bot } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { PelagoA2aPeerConfig } from '../../../../shared/pelago-a2a/pelago-a2a-contract'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineRun
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import type { ZtcEvidenceRef } from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { PelagoEvidenceDrawer } from '../pelago-evidence/PelagoEvidenceDrawer'
import { PelagoPipelineBlueprintImportDialog } from './PelagoPipelineBlueprintImportDialog'
import { PelagoPipelineComposerSheet } from './PelagoPipelineComposerSheet'
import { PelagoPipelineEvalDialog } from './PelagoPipelineEvalDialog'
import { PelagoPipelineRunInputDialog } from './PelagoPipelineRunInputDialog'
import type { PelagoPipelineComposerDraft } from './pelago-pipeline-run-focus'
import type { PelagoPipelinesRpcTarget } from './pelago-pipelines-client'

export function PelagoPipelinesOverlays({
  hostId,
  target,
  offline,
  bots,
  pipelines,
  runs,
  a2aPeers,
  composerState,
  importOpen,
  runInputPipeline,
  runInputDefaultWorktreeId,
  runBusy,
  evalTarget,
  inspectedEvidence,
  onCloseComposer,
  onSavedComposer,
  onTriggerRunFromComposer,
  onCloseImport,
  onCloseRunInput,
  onRunWithInput,
  onCloseEval,
  onCloseEvidence,
  onRefresh
}: {
  hostId: ExecutionHostId
  target: PelagoPipelinesRpcTarget
  offline: boolean
  bots: readonly Bot[]
  pipelines: readonly PelagoPipelineDefinition[]
  runs: readonly PelagoPipelineRun[]
  a2aPeers?: readonly PelagoA2aPeerConfig[]
  composerState: {
    open: boolean
    editing: PelagoPipelineDefinition | null
    draft?: PelagoPipelineComposerDraft | null
    key: number
  }
  importOpen: boolean
  runInputPipeline: PelagoPipelineDefinition | null
  runInputDefaultWorktreeId?: string | null
  runBusy: boolean
  evalTarget: { pipelineId: string; pipelineName: string; runId: string } | null
  inspectedEvidence: { evidence: ZtcEvidenceRef; title: string } | null
  onCloseComposer: () => void
  onSavedComposer: (pipelineId: string, runId?: string) => void
  onTriggerRunFromComposer?: (
    pipeline: PelagoPipelineDefinition,
    worktreeId?: string | null
  ) => void
  onCloseImport: () => void
  onCloseRunInput: () => void
  onRunWithInput: (
    pipe: PelagoPipelineDefinition,
    input: Record<string, unknown>,
    worktreeId?: string | null
  ) => Promise<boolean>
  onCloseEval: () => void
  onCloseEvidence: () => void
  onRefresh: () => void
}): React.JSX.Element {
  return (
    <>
      <PelagoPipelineComposerSheet
        key={composerState.key}
        open={composerState.open}
        editing={composerState.editing}
        initialDraft={composerState.draft}
        bots={bots}
        availablePipelines={pipelines}
        a2aPeers={a2aPeers}
        target={target}
        offline={offline}
        onClose={onCloseComposer}
        onSaved={onSavedComposer}
        onRunPipeline={onTriggerRunFromComposer}
      />

      <PelagoPipelineBlueprintImportDialog
        key={hostId}
        open={importOpen}
        hostId={hostId}
        bots={bots}
        target={target}
        offline={offline}
        existingPipelines={pipelines}
        onClose={onCloseImport}
        onImported={onRefresh}
      />

      <PelagoPipelineRunInputDialog
        key={
          runInputPipeline
            ? `${hostId}:${runInputPipeline.pipelineId}:${runInputDefaultWorktreeId ?? ''}`
            : 'closed'
        }
        pipeline={runInputPipeline}
        hostId={hostId}
        target={target}
        initialWorktreeId={runInputDefaultWorktreeId}
        offline={offline}
        busy={runBusy}
        onClose={onCloseRunInput}
        onRun={onRunWithInput}
      />

      <PelagoPipelineEvalDialog
        key={evalTarget ? `${evalTarget.pipelineId}:${evalTarget.runId}` : 'closed'}
        open={evalTarget !== null}
        pipeline={pipelines.find((p) => p.pipelineId === evalTarget?.pipelineId) ?? null}
        pipelineId={evalTarget?.pipelineId ?? null}
        pipelineName={evalTarget?.pipelineName ?? ''}
        candidateRuns={runs.filter(
          (r) =>
            r.pipelineId === evalTarget?.pipelineId && !r.dryRunSinks && r.status === 'completed'
        )}
        initialRunId={evalTarget?.runId ?? null}
        hostId={hostId}
        target={target}
        offline={offline}
        onClose={onCloseEval}
      />

      <PelagoEvidenceDrawer
        evidence={inspectedEvidence?.evidence ?? null}
        title={inspectedEvidence?.title}
        hostId={hostId}
        target={target}
        onClose={onCloseEvidence}
      />
    </>
  )
}
