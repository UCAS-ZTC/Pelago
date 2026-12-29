import type { AutomationUsageClient } from '../../../shared/backend/backend-service-contract'
import type { Automation } from '../../../shared/automations/automation-definition'
import type {
  AutomationRun,
  AutomationRunUsage
} from '../../../shared/automations/history/automation-run'
import { agentSessionProviderHandleChainHead } from '../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import { ANSWERED_TOGETHER_NOTICE } from '../../../shared/automations/history/automation-run-answered-together'
import { getHostModelLedgerRemote } from '../../bots/pelago-model-routing/pelago-model-ledger-store'
import { GATEWAY_USAGE_WAIT_MS } from '../../bots/pelago-model-routing/pelago-model-usage-recorder'
import type { Store } from '../../persistence/loading-store/store'
import { AutomationRunNotFoundError } from '../../persistence/scheduling-automations/automation-run-update-guard'
import { readAgentSessionRecordStore } from '../../runtime/orchestration/addressing/session-lineage/structured-session-lineage'
import { readAutomationRunOwnTurn } from './run-own-turn'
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

function createUnavailableAutomationUsage(
  collectedAt: number,
  provider: AutomationRunUsage['provider'],
  unavailableReason: AutomationRunUsage['unavailableReason'],
  unavailableMessage: string | null
): AutomationRunUsage {
  return {
    status: 'unavailable',
    provider,
    model: null,
    inputTokens: null,
    outputTokens: null,
    cacheReadTokens: null,
    cacheWriteTokens: null,
    reasoningOutputTokens: null,
    totalTokens: null,
    estimatedCostUsd: null,
    estimatedCostSource: null,
    providerSessionId: null,
    attribution: null,
    collectedAt,
    unavailableReason,
    unavailableMessage
  }
}

function getAutomationUsageProvider(
  automation: Automation | undefined
): AutomationRunUsage['provider'] {
  if (automation?.agentId === 'codex') {
    return 'codex'
  }
  if (automation?.agentId === 'claude') {
    return 'claude'
  }
  return null
}

/** The Model Routing Center records every call it makes for a chat, whichever model answered. */
async function collectRoutedRunUsage(
  automation: Automation,
  run: AutomationRun,
  collectedAt: number
): Promise<AutomationRunUsage | null> {
  if (run.sessionKind !== 'chat' || !run.chatSessionId) {
    return null
  }
  // The chat may answer others before, between and after this run, so only its own turn counts.
  const turn = await readAutomationRunOwnTurn(run, Boolean(automation.bot)).catch(() => null)
  if (!turn) {
    return null
  }
  if (turn.kind === 'shared') {
    return createUnavailableAutomationUsage(
      collectedAt,
      automation.agentId === 'pelago-direct' ? 'pelago-direct' : null,
      'ambiguous_session',
      ANSWERED_TOGETHER_NOTICE
    )
  }
  const used = await getHostModelLedgerRemote()
    .readSessionUsage(
      run.chatSessionId,
      turn.startedAt ?? run.startedAt ?? run.createdAt,
      turn.completedAt === null ? collectedAt : turn.completedAt + GATEWAY_USAGE_WAIT_MS,
      turn.turnId
    )
    .catch(() => null)
  if (!used || used.calls === 0) {
    return null
  }
  const { model, inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, costUsd } = used
  return {
    status: 'known',
    provider: 'pelago-direct',
    model,
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    reasoningOutputTokens: null,
    totalTokens: inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens,
    estimatedCostUsd: costUsd,
    estimatedCostSource: 'api_equivalent',
    providerSessionId: run.chatSessionId,
    attribution: 'provider_session_time_window',
    collectedAt,
    unavailableReason: null,
    unavailableMessage: null
  }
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
  const direct = await collectRoutedRunUsage(automation, run, collectedAt)
  if (direct) {
    return direct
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
