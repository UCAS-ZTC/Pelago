// Active per-run watchdog enforcing optional `maxRunCostUsd` (including subtask spend) and
// optional `maxRunDurationMinutes` (never defaulted). Stops the running session immediately on breach.
import type { Automation } from '../../../shared/automations/automation-definition'
import {
  automationCostMeasurability,
  formatAutomationUsd
} from '../../../shared/automations/automation-limits'
import type { AutomationDispatchResult, AutomationRun } from '../../../shared/automations/history/automation-run'
import {
  automationRunFailure,
  type AutomationRunFailure
} from '../../../shared/automations/history/automation-run-failure-copy'
import type { Bot } from '../../../shared/bot-types'
import { getHostModelLedgerRemote } from '../../bots/pelago-model-routing/pelago-model-ledger-store'
import { descendantSessionsOf } from '../../bots/pelago-model-routing/pelago-model-subrun-slots'
import { subscribeImmediateModelUsage } from '../../bots/pelago-model-routing/pelago-model-usage-hooks'
import type { PelagoOrgHost } from '../../bots/pelago-org/pelago-org-host'

export type AutomationRunWatchdogDeps = {
  /** Cancels a running chat session (main + descendant subrun sessions). */
  cancelSession: (
    sessionId: string,
    options?: { runId?: string; isMainSession?: boolean }
  ) => Promise<void>
  /** Ends the run with everything handed out from it. False when it knows nothing of the run; then the chats are only
   *  cancelled. */
  stopWorkOfRun?: (runId: string, reason: string) => Promise<boolean>
  /** Persists the run failure with its cost/duration failure code & message. */
  markDispatchResult: (result: AutomationDispatchResult) => Promise<unknown>
  /** Optional owner notice when a run is stopped for exceeding its cap. */
  notifyOwner?: (input: { bot: Bot | null; automation: Automation; failure: AutomationRunFailure; sessionId: string | null }) => void
  /** Optional PelagoOrgHost to discover delegation child sessions issued from this run. */
  pelagoOrg?: Pick<PelagoOrgHost, 'listDelegations'>
  /** Optional override for reading multi-session spend (defaults to host model ledger). */
  readSessionsSpendUsd?: (sessionIds: readonly string[], sinceMs: number) => Promise<number>
}

export type ActiveAutomationRunWatchdog = {
  /** Non-null once the watchdog stopped this run for hitting a cap. */
  trippedFailure: () => AutomationRunFailure | null
  dispose: () => void
}

const activeWatchdogs = new Map<string, ActiveAutomationRunWatchdog>()

export function getActiveAutomationRunWatchdog(runId: string): ActiveAutomationRunWatchdog | null {
  return activeWatchdogs.get(runId) ?? null
}

/** Collects the run's chat session plus child model subruns and delegations created within the run window. */
export async function collectAutomationRunRelatedSessions(
  rootSessionId: string,
  pelagoOrg?: Pick<PelagoOrgHost, 'listDelegations'>,
  options?: { sinceMs?: number; untilMs?: number }
): Promise<string[]> {
  const sessions = new Set<string>(descendantSessionsOf(rootSessionId, options))
  if (!pelagoOrg) {
    return [...sessions]
  }
  try {
    const delegations = await pelagoOrg.listDelegations({ limit: 200 })
    let added = true
    while (added) {
      added = false
      for (const del of delegations) {
        if (options?.sinceMs !== undefined && del.createdAt < options.sinceMs) {
          continue
        }
        if (options?.untilMs !== undefined && del.createdAt > options.untilMs) {
          continue
        }
        if (del.issuerSessionId && sessions.has(del.issuerSessionId) && del.assigneeSessionId) {
          for (const child of descendantSessionsOf(del.assigneeSessionId, options)) {
            if (!sessions.has(child)) {
              sessions.add(child)
              added = true
            }
          }
        }
      }
    }
  } catch {
    // Non-fatal: fall back to direct + model subrun sessions.
  }
  return [...sessions]
}

const RESTART_GRACE_MS = 30_000

/**
 * Starts a per-run watchdog when `maxRunCostUsd` (for cost-measurable engines) or
 * `maxRunDurationMinutes` is explicitly configured on `automation`. Never imposes default limits.
 */
export function startAutomationRunWatchdog(input: {
  automation: Automation
  run: Pick<AutomationRun, 'id' | 'automationId' | 'startedAt' | 'dispatchedAt' | 'createdAt' | 'chatSessionId'>
  bot: Bot | null
  deps: AutomationRunWatchdogDeps
}): ActiveAutomationRunWatchdog {
  const { automation, run, bot, deps } = input
  const existing = activeWatchdogs.get(run.id)
  existing?.dispose()

  const maxRunCostUsd =
    typeof automation.maxRunCostUsd === 'number' && automation.maxRunCostUsd > 0
      ? automation.maxRunCostUsd
      : null
  const maxDurationMinutes =
    typeof automation.maxRunDurationMinutes === 'number' && automation.maxRunDurationMinutes > 0
      ? automation.maxRunDurationMinutes
      : null
  const measurable = automationCostMeasurability({ agentId: automation.agentId, bot }).measurable
  const sessionId = run.chatSessionId
  const startedAt = run.startedAt ?? run.dispatchedAt ?? run.createdAt

  let disposed = false
  let tripped: AutomationRunFailure | null = null
  let checkingCost = false
  let pendingCostRecheck = false
  let durationTimer: ReturnType<typeof setTimeout> | null = null
  let unsubscribeUsage: (() => void) | null = null

  const stopRunForLimit = async (failure: AutomationRunFailure) => {
    if (disposed || tripped) {
      return
    }
    tripped = failure
    cleanup()
    try {
      await deps.markDispatchResult({
        runId: run.id,
        expectedAutomationId: automation.id,
        status: 'dispatch_failed',
        ...failure
      })
    } catch (error) {
      console.warn('[automations] watchdog failed to mark limit breach', error)
    }
    const isStopped = await deps.stopWorkOfRun?.(run.id, failure.error).catch((error: unknown) => {
      console.warn('[automations] work of a run over its limit could not be ended:', error)
      return false
    })
    if (sessionId && isStopped !== true) {
      const related = await collectAutomationRunRelatedSessions(sessionId, deps.pelagoOrg, {
        sinceMs: startedAt - 1_000
      })
      for (const sid of related) {
        await deps
          .cancelSession(sid, { runId: run.id, isMainSession: sid === sessionId })
          .catch(() => {})
      }
    }
    deps.notifyOwner?.({ bot, automation, failure, sessionId })
  }

  const checkCostCap = async () => {
    if (disposed || tripped || !maxRunCostUsd || !sessionId) {
      return
    }
    if (checkingCost) {
      pendingCostRecheck = true
      return
    }
    checkingCost = true
    try {
      const related = await collectAutomationRunRelatedSessions(sessionId, deps.pelagoOrg, {
        sinceMs: startedAt - 1_000
      })
      const readSpend =
        deps.readSessionsSpendUsd ??
        ((ids: readonly string[], sinceMs: number) =>
          getHostModelLedgerRemote().readSessionsSpendUsd(ids, sinceMs))
      const spent = await readSpend(related, startedAt - 1_000)
      if (!disposed && !tripped && spent >= maxRunCostUsd) {
        const failure = automationRunFailure('runCostCapExceeded', {
          spent: formatAutomationUsd(spent),
          limit: formatAutomationUsd(maxRunCostUsd)
        })
        await stopRunForLimit(failure)
      }
    } catch {
      // Non-fatal ledger read failure; next usage event will recheck.
    } finally {
      checkingCost = false
      if (pendingCostRecheck && !disposed && !tripped) {
        pendingCostRecheck = false
        void checkCostCap()
      }
    }
  }

  if (maxRunCostUsd !== null && measurable && sessionId) {
    unsubscribeUsage = subscribeImmediateModelUsage((event) => {
      if (disposed || tripped) {
        return
      }
      if (
        event.sessionId === sessionId ||
        descendantSessionsOf(sessionId, { sinceMs: startedAt - 1_000 }).includes(event.sessionId)
      ) {
        void checkCostCap()
        return
      }
      // Also recheck when any bot usage lands while a delegation from this run may be active.
      if (deps.pelagoOrg) {
        void checkCostCap()
      }
    })
  }

  if (maxDurationMinutes !== null) {
    const capMs = maxDurationMinutes * 60_000
    // A run picked up again after a restart has part of its time behind it; the chats need a moment to open.
    const remainingMs = Math.max(
      Math.min(RESTART_GRACE_MS, capMs),
      capMs - Math.max(0, Date.now() - startedAt)
    )
    durationTimer = setTimeout(() => {
      const failure = automationRunFailure('runDurationCapExceeded', {
        minutes: String(maxDurationMinutes)
      })
      void stopRunForLimit(failure)
    }, remainingMs)
    durationTimer.unref?.()
  }

  const cleanup = () => {
    if (durationTimer !== null) {
      clearTimeout(durationTimer)
      durationTimer = null
    }
    if (unsubscribeUsage) {
      unsubscribeUsage()
      unsubscribeUsage = null
    }
  }

  const handle: ActiveAutomationRunWatchdog = {
    trippedFailure: () => tripped,
    dispose: () => {
      if (disposed) {
        return
      }
      disposed = true
      cleanup()
      if (activeWatchdogs.get(run.id) === handle) {
        activeWatchdogs.delete(run.id)
      }
    }
  }
  activeWatchdogs.set(run.id, handle)
  return handle
}
