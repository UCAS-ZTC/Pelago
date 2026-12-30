// RPC client helpers for pre-launch trial run/accept/discard and duplicate automation merge/undo.
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { Automation } from '../../../../../shared/automations/automation-definition'
import type { AutomationRun } from '../../../../../shared/automations/history/automation-run'
import type { AutomationHostTarget } from './automation-host-client'

export type AutomationMergeRpcResult = {
  automation: Automation
  mergeId: string
  mergedCount: number
  preservedRunCount: number
}

export type AutomationMergeUndoRpcResult = {
  restored: true
  automations: Automation[]
}

export async function runAutomationTrialForTarget(
  target: AutomationHostTarget,
  id: string,
  trialKind?: 'new' | 'edit'
): Promise<{ run: AutomationRun; automation: Automation }> {
  return await callRuntimeRpc<{ run: AutomationRun; automation: Automation }>(
    target,
    'automation.trial.run',
    trialKind ? { id, trialKind } : { id },
    { timeoutMs: 15_000 }
  )
}

export async function acceptAutomationTrialForTarget(
  target: AutomationHostTarget,
  id: string
): Promise<Automation> {
  const result = await callRuntimeRpc<{ automation: Automation }>(
    target,
    'automation.trial.accept',
    { id },
    { timeoutMs: 15_000 }
  )
  return result.automation
}

export async function discardAutomationTrialForTarget(
  target: AutomationHostTarget,
  id: string
): Promise<Automation> {
  const result = await callRuntimeRpc<{ automation: Automation }>(
    target,
    'automation.trial.discard',
    { id },
    { timeoutMs: 15_000 }
  )
  return result.automation
}

export async function mergeAutomationsForTarget(
  target: AutomationHostTarget,
  input: { primaryId: string; duplicateIds: readonly string[]; combinedRrule?: string }
): Promise<AutomationMergeRpcResult> {
  return await callRuntimeRpc<AutomationMergeRpcResult>(
    target,
    'automation.merge',
    input,
    { timeoutMs: 15_000 }
  )
}

export async function undoMergeAutomationsForTarget(
  target: AutomationHostTarget,
  input: string | { mergeId?: string; automationId?: string; confirmDiscardEdits?: boolean }
): Promise<AutomationMergeUndoRpcResult> {
  const params = typeof input === 'string' ? { mergeId: input } : input
  return await callRuntimeRpc<AutomationMergeUndoRpcResult>(
    target,
    'automation.mergeUndo',
    params,
    { timeoutMs: 15_000 }
  )
}
