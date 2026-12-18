// Cross-panel focus & composer-draft handoffs for deep-linking into Pelago SOP Pipelines.
import type {
  PelagoPipelineSchedule,
  PelagoPipelineSequenceNode
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'

export type PelagoPipelineComposerDraft = {
  hostId?: ExecutionHostId
  name: string
  description: string
  schedule: PelagoPipelineSchedule | null
  rootNode: PelagoPipelineSequenceNode
}

let pendingRunId: string | null = null
const listeners = new Set<(runId: string) => void>()

let pendingComposerDraft: PelagoPipelineComposerDraft | null = null
const composerDraftListeners = new Set<(draft: PelagoPipelineComposerDraft) => void>()

export function requestFocusPipelineRun(runId: string): void {
  const trimmed = runId.trim()
  if (!trimmed) {
    return
  }
  pendingRunId = trimmed
  for (const listener of listeners) {
    listener(trimmed)
  }
}

export function consumeFocusedPipelineRun(): string | null {
  const value = pendingRunId
  pendingRunId = null
  return value
}

export function subscribeFocusPipelineRun(listener: (runId: string) => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function requestOpenPipelineComposerDraft(draft: PelagoPipelineComposerDraft): void {
  pendingComposerDraft = draft
  for (const listener of composerDraftListeners) {
    listener(draft)
  }
}

export function consumePendingPipelineComposerDraft(
  hostId?: ExecutionHostId
): PelagoPipelineComposerDraft | null {
  if (!pendingComposerDraft) {
    return null
  }
  if (hostId && pendingComposerDraft.hostId && pendingComposerDraft.hostId !== hostId) {
    return null
  }
  const value = pendingComposerDraft
  pendingComposerDraft = null
  return value
}

export function subscribeOpenPipelineComposerDraft(
  listener: (draft: PelagoPipelineComposerDraft) => void
): () => void {
  composerDraftListeners.add(listener)
  return () => {
    composerDraftListeners.delete(listener)
  }
}
