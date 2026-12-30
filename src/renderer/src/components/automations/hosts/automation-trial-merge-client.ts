// RPC client helpers for pre-launch trial acceptance/discard and duplicate automation merge/undo.
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { Automation } from '../../../../../shared/automations/automation-definition'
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
  mergeId: string
): Promise<AutomationMergeUndoRpcResult> {
  return await callRuntimeRpc<AutomationMergeUndoRpcResult>(
    target,
    'automation.mergeUndo',
    { mergeId },
    { timeoutMs: 15_000 }
  )
}
