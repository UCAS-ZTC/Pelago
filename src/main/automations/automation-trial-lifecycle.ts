// Trial run settlement classification, active-trial superseding, startup recovery, and pause cleanup.
import type {
  Automation,
  AutomationTrialFailureKind,
  AutomationTrialState
} from '../../shared/automations/automation-definition'
import {
  isFinalAutomationRunStatus,
  type AutomationRun
} from '../../shared/automations/history/automation-run'
import { wasRunStopped } from '../../shared/automations/history/automation-run-stopped'
import { sanitizePelagoUserText } from '../../shared/i18n/pelago-brand-copy'
import type { PelagoOrgHost } from '../bots/pelago-org/pelago-org-host'
import type { Store } from '../persistence/loading-store/store'
import { unregisterActiveAutomationRun } from './run-history/automation-run-result-registry'
import {
  collectAutomationRunRelatedSessions,
  getActiveAutomationRunWatchdog,
  type AutomationRunWatchdogDeps
} from './run-history/automation-run-watchdog'
import type { AutomationRunWriter } from './run-history/run-writer'

export const SUPERSEDED_TRIAL_ERROR = 'Superseded by a newer trial run.'

/** Marks an automation's active trial as ready or failed when its trial run settles. */
export function markAutomationTrialRunFinished(
  store: Pick<Store, 'listAutomations' | 'updateAutomation'>,
  run: Pick<
    AutomationRun,
    | 'id'
    | 'automationId'
    | 'trial'
    | 'status'
    | 'error'
    | 'errorCode'
    | 'outputSnapshot'
    | 'outcomeSummary'
    | 'deliverables'
  >
): Automation | null {
  if (run.trial !== true || run.error === SUPERSEDED_TRIAL_ERROR) {
    return null
  }
  const automation = store.listAutomations().find((entry) => entry.id === run.automationId)
  if (!automation?.trial) {
    return null
  }
  if (automation.trial.lastTrialRunId && automation.trial.lastTrialRunId !== run.id) {
    return null
  }
  const settlement = classifyTrialRunSettlement(run)
  const now = Date.now()
  const baseTrial: AutomationTrialState = {
    kind: automation.trial.kind,
    status: settlement.status,
    lastTrialRunId: run.id,
    ...(automation.trial.originSessionId ? { originSessionId: automation.trial.originSessionId } : {}),
    ...(automation.trial.pendingChanges ? { pendingChanges: automation.trial.pendingChanges } : {}),
    ...(settlement.status === 'failed'
      ? { failureKind: settlement.failureKind, failureReason: settlement.failureReason }
      : {}),
    resultShownAt: now,
    createdAt: automation.trial.createdAt,
    updatedAt: now
  }
  try {
    return store.updateAutomation(automation.id, { trial: baseTrial })
  } catch {
    return null
  }
}

export async function settleCommittedTrialRun(input: {
  store: Pick<Store, 'listAutomations' | 'updateAutomation' | 'flushPendingOrThrowAsync'>
  run: AutomationRun
  markFinished: (
    store: Pick<Store, 'listAutomations' | 'updateAutomation'>,
    run: AutomationRun
  ) => Automation | null
  onDefinitionChanged: () => void
}): Promise<void> {
  if (input.run.trial !== true || !isFinalAutomationRunStatus(input.run.status)) {
    return
  }
  if (input.markFinished(input.store, input.run)) {
    await input.store
      .flushPendingOrThrowAsync({ drainToStableGeneration: false, trackedOnly: true })
      .catch(() => {})
    input.onDefinitionChanged()
  }
}

export type TrialSettlement =
  | { status: 'ready' }
  | { status: 'failed'; failureKind: AutomationTrialFailureKind; failureReason: string }

/**
 * Classifies a settled trial run as `'ready'` only when it completed cleanly with real output;
 * failures, timeouts, cap trips, stops, interruptions, and empty replies settle as `'failed'`.
 */
export function classifyTrialRunSettlement(
  run: Pick<
    AutomationRun,
    'status' | 'error' | 'errorCode' | 'outputSnapshot' | 'outcomeSummary' | 'deliverables'
  >
): TrialSettlement {
  if (run.status === 'completed') {
    const hasOutput =
      Boolean(run.outputSnapshot?.content?.trim()) ||
      Boolean(run.outcomeSummary?.trim()) ||
      Boolean(run.deliverables?.length)
    if (!hasOutput) {
      return {
        status: 'failed',
        failureKind: 'empty_reply',
        failureReason: 'The trial finished without a reply.'
      }
    }
    return { status: 'ready' }
  }
  const rawError = run.error ? sanitizePelagoUserText(run.error).trim() : ''
  if (run.errorCode === 'runCostCapExceeded' || run.errorCode === 'dailyCostCapReached') {
    return {
      status: 'failed',
      failureKind: 'cost_cap',
      failureReason: rawError || 'The trial reached its cost limit.'
    }
  }
  if (run.errorCode === 'runDurationCapExceeded' || /\btimed?\s*out\b/i.test(rawError)) {
    return {
      status: 'failed',
      failureKind: 'timeout',
      failureReason: rawError || 'The trial timed out before finishing.'
    }
  }
  if (
    /app (?:stopped|closed)|restarted|lost the terminal|stopped before this run/i.test(rawError)
  ) {
    return {
      status: 'failed',
      failureKind: 'interrupted',
      failureReason: rawError || 'The app stopped before this trial finished.'
    }
  }
  if (wasRunStopped(run) || /\bpaused\b/i.test(rawError)) {
    return {
      status: 'failed',
      failureKind: 'stopped',
      failureReason: rawError || 'The trial was stopped before finishing.'
    }
  }
  return {
    status: 'failed',
    failureKind: 'failed',
    failureReason: rawError || 'The trial did not finish.'
  }
}

/**
 * Cancels and marks superseded any non-final trial run on `automationId` before a newer trial starts
 * (or when the owner discards a pending trial), so stale results can never overwrite newer edits.
 */
export async function supersedeActiveTrialRuns(input: {
  store: Pick<Store, 'listAutomationRuns'>
  runs: Pick<AutomationRunWriter, 'updateRun'>
  automationId: string
  cancelSession?: AutomationRunWatchdogDeps['cancelSession']
  forgetTerminal?: (runId: string) => void
  pelagoOrg?: Pick<PelagoOrgHost, 'listDelegations'>
}): Promise<number> {
  const activeTrials = input.store
    .listAutomationRuns(input.automationId)
    .filter((run) => run.trial === true && !isFinalAutomationRunStatus(run.status))
  for (const run of activeTrials) {
    getActiveAutomationRunWatchdog(run.id)?.dispose()
    input.forgetTerminal?.(run.id)
    if (run.sessionKind === 'chat' && run.chatSessionId && input.cancelSession) {
      const startedAt = run.startedAt ?? run.dispatchedAt ?? run.createdAt
      const related = await collectAutomationRunRelatedSessions(
        run.chatSessionId,
        input.pelagoOrg,
        { sinceMs: startedAt - 1_000 }
      )
      for (const sid of related) {
        await input
          .cancelSession(sid, { runId: run.id, isMainSession: sid === run.chatSessionId })
          .catch(() => {})
      }
    }
    unregisterActiveAutomationRun(run.id)
    await input.runs
      .updateRun({
        runId: run.id,
        expectedAutomationId: input.automationId,
        status: 'dispatch_failed',
        errorCode: 'stopped',
        error: SUPERSEDED_TRIAL_ERROR
      })
      .catch(() => {})
  }
  return activeTrials.length
}

/**
 * Settles any `trial.status === 'running'` left behind across an app restart so the UI never hangs
 * on "Trying once…" after an unexpected exit or restart.
 */
export async function reconcileInterruptedTrialsOnStartup(input: {
  store: Pick<Store, 'listAutomations' | 'listAutomationRuns' | 'updateAutomation' | 'flushPendingOrThrowAsync'>
  runs: Pick<AutomationRunWriter, 'updateRun'>
  hasTerminalObserver: boolean
  onDefinitionChanged: () => void
}): Promise<number> {
  const automations = input.store
    .listAutomations()
    .filter((entry) => entry.trial?.status === 'running')
  if (automations.length === 0) {
    return 0
  }
  let settledCount = 0
  for (const automation of automations) {
    const trial = automation.trial!
    const run = trial.lastTrialRunId
      ? input.store
          .listAutomationRuns(automation.id)
          .find((entry) => entry.id === trial.lastTrialRunId)
      : undefined
    if (!run) {
      const now = Date.now()
      const nextTrial: AutomationTrialState = {
        ...trial,
        status: 'failed',
        failureKind: 'interrupted',
        failureReason: 'The app stopped before this trial finished.',
        resultShownAt: now,
        updatedAt: now
      }
      input.store.updateAutomation(automation.id, { trial: nextTrial })
      settledCount += 1
      continue
    }
    if (isFinalAutomationRunStatus(run.status)) {
      const settled = classifyTrialRunSettlement(run)
      const now = Date.now()
      const nextTrial: AutomationTrialState = {
        ...trial,
        status: settled.status,
        ...(settled.status === 'failed'
          ? { failureKind: settled.failureKind, failureReason: settled.failureReason }
          : { failureKind: undefined, failureReason: undefined }),
        lastTrialRunId: run.id,
        resultShownAt: now,
        updatedAt: now
      }
      input.store.updateAutomation(automation.id, { trial: nextTrial })
      settledCount += 1
      continue
    }
    // Non-final chat/pending/dispatching trial runs cannot resume after restart; finalize now.
    if (run.sessionKind !== 'terminal' || !input.hasTerminalObserver) {
      await input.runs
        .updateRun({
          runId: run.id,
          expectedAutomationId: automation.id,
          status: 'dispatch_failed',
          error: 'The app closed before this trial run finished.'
        })
        .catch(() => {})
      settledCount += 1
    }
  }
  if (settledCount > 0) {
    await input.store
      .flushPendingOrThrowAsync({ drainToStableGeneration: false, trackedOnly: true })
      .catch(() => {})
    input.onDefinitionChanged()
  }
  return settledCount
}

/** Fallback when a bot is paused while a trial has `status: 'running'` with no active run left. */
export function settleRunningTrialsForPausedBot(
  store: Pick<Store, 'listAutomations' | 'updateAutomation'>,
  botId: string,
  reason: string
): Automation[] {
  const updated: Automation[] = []
  for (const automation of store.listAutomations()) {
    if (automation.bot?.botId !== botId || automation.trial?.status !== 'running') {
      continue
    }
    const now = Date.now()
    const nextTrial: AutomationTrialState = {
      ...automation.trial,
      status: 'failed',
      failureKind: 'stopped',
      failureReason: sanitizePelagoUserText(reason).trim() || 'Employee was paused.',
      resultShownAt: now,
      updatedAt: now
    }
    try {
      updated.push(store.updateAutomation(automation.id, { trial: nextTrial }))
    } catch {
      // Ignore concurrently deleted automation.
    }
  }
  return updated
}
