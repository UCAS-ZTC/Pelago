// Calls about workflows an employee proposed and the owner has not answered yet (`pelago.pipelines.drafts.*`).
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { PelagoPipelinesRpcTarget } from '@/components/pelago-pipelines/pelago-pipelines-client'
import type { PelagoPipelineDefinition } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  PELAGO_WORKFLOW_DRAFT_METHODS,
  type PelagoWorkflowDraftAnswerParams,
  type PelagoWorkflowDraftConfirmParams,
  type PelagoWorkflowDraftConfirmResult,
  type PelagoWorkflowDraftGetResult,
  type PelagoWorkflowDraftListResult,
  type PelagoWorkflowDraftTrialResult,
  type PelagoWorkflowDraftUndoConfirmResult
} from '../../../../shared/ztc-bots/pelago-workflow-plan'

export function listWorkflowDrafts(
  target: PelagoPipelinesRpcTarget
): Promise<PelagoWorkflowDraftListResult> {
  return callRuntimeRpc(target, PELAGO_WORKFLOW_DRAFT_METHODS.list, {})
}

export function getWorkflowDraft(
  target: PelagoPipelinesRpcTarget,
  pipelineId: string
): Promise<PelagoWorkflowDraftGetResult> {
  return callRuntimeRpc(target, PELAGO_WORKFLOW_DRAFT_METHODS.get, { pipelineId })
}

export function tryWorkflowDraft(
  target: PelagoPipelinesRpcTarget,
  answer: PelagoWorkflowDraftAnswerParams,
  /** What the owner fills in before each run, for this one. */
  input: Record<string, unknown>
): Promise<PelagoWorkflowDraftTrialResult> {
  return callRuntimeRpc(target, PELAGO_WORKFLOW_DRAFT_METHODS.trial, {
    ...answer,
    ...(Object.keys(input).length > 0 ? { input } : {})
  })
}

export function confirmWorkflowDraft(
  target: PelagoPipelinesRpcTarget,
  answer: PelagoWorkflowDraftConfirmParams
): Promise<PelagoWorkflowDraftConfirmResult> {
  return callRuntimeRpc(target, PELAGO_WORKFLOW_DRAFT_METHODS.confirm, answer)
}

export function undoConfirmWorkflowDraft(
  target: PelagoPipelinesRpcTarget,
  answer: PelagoWorkflowDraftAnswerParams
): Promise<PelagoWorkflowDraftUndoConfirmResult> {
  return callRuntimeRpc(target, PELAGO_WORKFLOW_DRAFT_METHODS.undoConfirm, answer)
}

export function discardWorkflowDraft(
  target: PelagoPipelinesRpcTarget,
  answer: PelagoWorkflowDraftAnswerParams
): Promise<unknown> {
  return callRuntimeRpc(target, PELAGO_WORKFLOW_DRAFT_METHODS.discard, answer)
}

/** The version in use now, which a proposed change would replace. */
export function getSavedWorkflow(
  target: PelagoPipelinesRpcTarget,
  pipelineId: string
): Promise<{ pipeline: PelagoPipelineDefinition | null }> {
  return callRuntimeRpc(target, 'pelago.pipelines.get', { pipelineId })
}
