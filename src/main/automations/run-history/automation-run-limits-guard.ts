// Pre-launch safety guards (overlap lock, needs_owner daily pause, per-bot daily pause, daily cost cap).
import type { Automation } from '../../../shared/automations/automation-definition'
import {
  automationCostMeasurability,
  automationDayBounds,
  automationDayKey,
  formatAutomationUsd,
  isAutomationOverlapPrevented,
  roundAutomationUsd
} from '../../../shared/automations/automation-limits'
import {
  automationRunFailure,
  type AutomationRunFailure
} from '../../../shared/automations/history/automation-run-failure-copy'
import { getHostModelLedgerRemote } from '../../bots/pelago-model-routing/pelago-model-ledger-store'
import type { Store } from '../../persistence/loading-store/store'
import { collectAutomationRunRelatedSessions } from './automation-run-watchdog'
import {
  AutomationOverlapError,
  findLiveActiveAutomationRun,
  releaseActiveAutomationRunsForBot,
  type AutomationRunLivenessPorts
} from './automation-run-liveness'
import type { AutomationRunWriter } from './run-writer'

export {
  AutomationOverlapError,
  findLiveActiveAutomationRun,
  releaseActiveAutomationRunsForBot,
  type AutomationRunLivenessPorts
}

/** Computes cumulative USD spent today (automation timezone) across all runs of `automation`, subtasks included. */
export async function computeAutomationTodaySpendUsd(input: {
  store: Pick<Store, 'listAutomationRuns'>
  automation: Automation
  ports?: AutomationRunLivenessPorts
  now?: number
}): Promise<number> {
  const now = input.now ?? Date.now()
  const { startMs, endMs } = automationDayBounds(input.automation.timezone, now)
  const runs = input.store.listAutomationRuns(input.automation.id)
  let knownFromRuns = 0
  const uncollectedSessionIds = new Set<string>()
  for (const run of runs) {
    const at = run.startedAt ?? run.dispatchedAt ?? run.createdAt
    if (at < startMs || at >= endMs) {
      continue
    }
    if (run.usage?.status === 'known' && typeof run.usage.estimatedCostUsd === 'number') {
      knownFromRuns += run.usage.estimatedCostUsd
    } else if (run.sessionKind === 'chat' && run.chatSessionId) {
      const related = await collectAutomationRunRelatedSessions(
        run.chatSessionId,
        input.ports?.pelagoOrg
      )
      for (const sid of related) {
        uncollectedSessionIds.add(sid)
      }
    }
  }
  let liveSpend = 0
  if (uncollectedSessionIds.size > 0) {
    const readSpend =
      input.ports?.readSessionsSpendUsd ??
      ((ids: readonly string[], sinceMs: number, untilMs?: number) =>
        getHostModelLedgerRemote().readSessionsSpendUsd(ids, sinceMs, untilMs))
    liveSpend = await readSpend([...uncollectedSessionIds], startMs, endMs).catch(() => 0)
  }
  return roundAutomationUsd(knownFromRuns + liveSpend)
}

/**
 * Evaluates all pre-launch guards for a scheduled or event-triggered automation occurrence:
 * overlap lock (default ON), needs_owner daily pause, per-bot daily pause, and daily cost cap.
 */
export async function evaluateScheduledAutomationGuards(input: {
  store: Pick<Store, 'listAutomationRuns'>
  runs: Pick<AutomationRunWriter, 'updateRun'>
  automation: Automation
  ports?: AutomationRunLivenessPorts
  now?: number
  scheduledFor?: number
  isRunLaunching?: (runId: string) => boolean
  hasTerminalObserver?: boolean
}): Promise<AutomationRunFailure | null> {
  const { store, runs, automation, ports } = input
  const now = input.now ?? Date.now()
  const dayKey = automationDayKey(automation.timezone, now)
  const bot = automation.bot ? ports?.findBot?.(automation.bot.botId) ?? null : null

  // 1. Overlap prevention (default ON for both old and new automations).
  if (isAutomationOverlapPrevented(automation)) {
    const live = await findLiveActiveAutomationRun({
      store,
      runs,
      automation,
      ports,
      now,
      excludeScheduledFor: input.scheduledFor,
      isRunLaunching: input.isRunLaunching,
      hasTerminalObserver: input.hasTerminalObserver
    })
    if (live) {
      return automationRunFailure('overlapRunning')
    }
  }

  // 2. needs_owner pause for the remainder of today (auto-resumes next calendar day).
  if (ports?.pelagoOrg) {
    const needsGuard = await ports.pelagoOrg.automationGuards
      .get(automation.id, dayKey, 'needs_owner')
      .catch(() => null)
    if (needsGuard && needsGuard.resolvedAt === null) {
      return automationRunFailure('needsOwnerPausedToday', {
        needs: needsGuard.needs || needsGuard.summary || automation.name
      })
    }

    // 3. Secondary owner action: pause this employee's other scheduled tasks for today (default OFF).
    if (automation.bot) {
      const botPause = await ports.pelagoOrg.automationGuards
        .isBotPausedForDay(automation.bot.botId, dayKey)
        .catch(() => ({ paused: false, sourceAutomationId: null }))
      if (botPause.paused && botPause.sourceAutomationId !== automation.id) {
        return automationRunFailure('botPausedToday', {
          bot: bot?.name ?? automation.bot.botId
        })
      }
    }
  }

  // 4. Optional daily cost cap (enforced when cost is measurable; notifies owner once per day).
  if (
    typeof automation.maxDailyCostUsd === 'number' &&
    automation.maxDailyCostUsd > 0 &&
    automationCostMeasurability({ agentId: automation.agentId, bot }).measurable
  ) {
    const spent = await computeAutomationTodaySpendUsd({ store, automation, ports, now })
    if (spent >= automation.maxDailyCostUsd) {
      const failure = automationRunFailure('dailyCostCapReached', {
        spent: formatAutomationUsd(spent),
        limit: formatAutomationUsd(automation.maxDailyCostUsd)
      })
      if (ports?.pelagoOrg) {
        const res = await ports.pelagoOrg.automationGuards
          .upsert({
            automationId: automation.id,
            dayKey,
            kind: 'daily_cost_cap',
            botId: automation.bot?.botId ?? null,
            summary: failure.error,
            claimNotification: true
          })
          .catch(() => null)
        if (res?.shouldNotify) {
          ports.notifyOwner?.({
            bot,
            automation,
            title: bot ? `${bot.name} · ${automation.name}` : automation.name,
            body: failure.error
          })
        }
      }
      return failure
    }
  }

  return null
}
