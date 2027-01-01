import type { AutomationUsageClient } from '../../../shared/backend/backend-service-contract'
import type { Automation } from '../../../shared/automations/automation-definition'
import type {
  AutomationRun,
  AutomationRunUsage
} from '../../../shared/automations/history/automation-run'
import { agentSessionProviderHandleChainHead } from '../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import type { Store } from '../../persistence/loading-store/store'
import { AutomationRunNotFoundError } from '../../persistence/scheduling-automations/automation-run-update-guard'
import { readAgentSessionRecordStore } from '../../runtime/orchestration/addressing/session-lineage/structured-session-lineage'
import {
  collectRoutedRunUsage,
  createUnavailableAutomationUsage,
  getAutomationUsageProvider
} from './run-routed-usage'
import type { AutomationRunWriter } from './run-writer'

/** The run's chat record names Claude's session id, which the usage index keys exactly (#55925). */
function resolveRunProviderSessionId(run: AutomationRun): string | null {
  if (run.sessionKind !== 'chat' || !run.chatSessionId) {
    return null
  }
  const record = readAgentSessionRecordStore()?.getRecord(run.chatSessionId)
  if (record?.provider !== 'claude') {
    return null
  }
  return agentSessionProviderHandleChainHead(record.providerHandleChain)?.handle.nativeId ?? null
}

export async function collectAutomationRunUsage({
  automation,
  run,
  claudeUsage,
  codexUsage
}: {
  automation: Automation | undefined
  run: AutomationRun
  claudeUsage: AutomationUsageClient | null
  codexUsage: AutomationUsageClient | null
}): Promise<AutomationRunUsage> {
  const collectedAt = Date.now()
  const unavailable = (
    provider: AutomationRunUsage['provider'],
    unavailableReason: AutomationRunUsage['unavailableReason'],
    unavailableMessage: string | null
  ): AutomationRunUsage =>
    createUnavailableAutomationUsage(collectedAt, provider, unavailableReason, unavailableMessage)

  if (!automation || run.status !== 'completed') {
    return unavailable(
      getAutomationUsageProvider(automation),
      // The reason says it all; a sentence here would be shown untranslated beside every failed run.
      'run_not_finished',
      null
    )
  }
  if (automation.executionTargetType === 'ssh') {
    return unavailable(
      getAutomationUsageProvider(automation),
      'remote_usage_unavailable',
      'Remote automation usage is not available from local usage logs.'
    )
  }
  if (automation.agentId === 'claude') {
    // When Claude routes through Model Routing Center, count calls from the center's ledger first
    // so custom models & subruns are accurately billed without double counting native JSONL logs.
    const routed = await collectRoutedRunUsage(automation, run, collectedAt)
    if (routed) {
      return routed
    }
    if (!claudeUsage) {
      return unavailable('claude', 'scan_failed', 'Claude usage store is unavailable.')
    }
    return claudeUsage
      .getAutomationRunUsage({
        worktreeId: run.workspaceId,
        terminalSessionId: run.terminalSessionId,
        providerSessionId: resolveRunProviderSessionId(run),
        startedAt: run.startedAt,
        completedAt: collectedAt
      })
      .catch(() =>
        unavailable('claude', 'scan_failed', 'Claude usage was unavailable when this run finished.')
      )
  }
  if (automation.agentId === 'codex') {
    // On a model of the Model Routing Center the calls are counted there; Codex's own records have them only for
    // its own login.
    const routed = await collectRoutedRunUsage(automation, run, collectedAt)
    if (routed) {
      return routed
    }
    if (!codexUsage) {
      return unavailable('codex', 'scan_failed', 'Codex usage store is unavailable.')
    }
    return codexUsage
      .getAutomationRunUsage({
        worktreeId: run.workspaceId,
        terminalSessionId: run.terminalSessionId,
        startedAt: run.startedAt,
        completedAt: collectedAt
      })
      .catch(() =>
        unavailable('codex', 'scan_failed', 'Codex usage was unavailable when this run finished.')
      )
  }
  const routed = await collectRoutedRunUsage(automation, run, collectedAt)
  if (routed) {
    return routed
  }
  if (automation.agentId === 'antigravity') {
    return unavailable(
      'antigravity',
      'engine_own_login',
      'Antigravity runs on its own login and does not say what a run used.'
    )
  }
  return automation.agentId === 'pelago-direct'
    ? unavailable('pelago-direct', 'no_matching_session', 'No model call was recorded for this run.')
    : unavailable(null, 'provider_unsupported', 'This agent does not report usage to Pelago yet.')
}

export async function writeAutomationRunUsage(input: {
  store: Store
  runs: AutomationRunWriter
  run: AutomationRun
  claudeUsage: AutomationUsageClient | null
  codexUsage: AutomationUsageClient | null
}): Promise<AutomationRun> {
  const { store, run } = input
  const usage = await collectAutomationRunUsage({
    automation: store.listAutomations().find((entry) => entry.id === run.automationId),
    run,
    claudeUsage: input.claudeUsage,
    codexUsage: input.codexUsage
  })
  // Retention may prune the finalized run while usage collection awaits.
  try {
    return await input.runs.updateRun({
      runId: run.id,
      expectedAutomationId: run.automationId,
      status: run.status,
      workspaceId: run.workspaceId,
      terminalSessionId: run.terminalSessionId,
      usage,
      error: run.error
    })
  } catch (error) {
    if (error instanceof AutomationRunNotFoundError) {
      return run
    }
    throw error
  }
}
