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
import { automationFailureNoticeText } from '../automation-owner-notice-text'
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

export type AutomationGuardTriggerKind = 'scheduled' | 'event' | 'once'

type SessionTimeWindow = { sinceMs: number; untilMs: number }

function mergeWindows(windows: readonly SessionTimeWindow[]): SessionTimeWindow[] {
  if (windows.length <= 1) {
    return [...windows]
  }
  const sorted = [...windows].sort((a, b) => a.sinceMs - b.sinceMs)
  const merged: SessionTimeWindow[] = [sorted[0]!]
  for (let i = 1; i < sorted.length; i += 1) {
    const next = sorted[i]!
    const prev = merged.at(-1)!
    if (next.sinceMs <= prev.untilMs) {
      prev.untilMs = Math.max(prev.untilMs, next.untilMs)
    } else {
      merged.push({ ...next })
    }
  }
  return merged
}

/** Computes cumulative USD spent today (automation timezone) across all runs of `automation`,
 *  scoping uncollected runs strictly to each run's own `[runStart, runEnd]` window.
 *  Throws on ledger read failure so callers fail closed instead of treating errors as $0. */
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
  const sessionWindows = new Map<string, SessionTimeWindow[]>()
  for (const run of runs) {
    const at = run.startedAt ?? run.dispatchedAt ?? run.createdAt
    if (at < startMs || at >= endMs) {
      continue
    }
    if (run.usage?.status === 'known' && typeof run.usage.estimatedCostUsd === 'number') {
      knownFromRuns += run.usage.estimatedCostUsd
    } else if (run.sessionKind === 'chat' && run.chatSessionId) {
      const sinceMs = Math.max(startMs, at - 1_000)
      const untilMs = Math.min(endMs, Math.max(now, sinceMs))
      const related = await collectAutomationRunRelatedSessions(
        run.chatSessionId,
        input.ports?.pelagoOrg,
        { sinceMs, untilMs }
      )
      for (const sid of related) {
        const list = sessionWindows.get(sid) ?? []
        list.push({ sinceMs, untilMs })
        sessionWindows.set(sid, list)
      }
    }
  }
  let liveSpend = 0
  if (sessionWindows.size > 0) {
    const readSpend =
      input.ports?.readSessionsSpendUsd ??
      ((ids: readonly string[], sinceMs: number, untilMs?: number) =>
        getHostModelLedgerRemote().readSessionsSpendUsd(ids, sinceMs, untilMs))
    // Group sessions that share an identical merged [sinceMs, untilMs] window into one ledger query.
    const grouped = new Map<string, { sinceMs: number; untilMs: number; ids: string[] }>()
    for (const [sid, rawWindows] of sessionWindows) {
      for (const win of mergeWindows(rawWindows)) {
        const key = `${win.sinceMs}:${win.untilMs}`
        const bucket = grouped.get(key)
        if (bucket) {
          bucket.ids.push(sid)
        } else {
          grouped.set(key, { sinceMs: win.sinceMs, untilMs: win.untilMs, ids: [sid] })
        }
      }
    }
    for (const bucket of grouped.values()) {
      liveSpend += await readSpend(bucket.ids, bucket.sinceMs, bucket.untilMs)
    }
  }
  return roundAutomationUsd(knownFromRuns + liveSpend)
}

/**
 * Evaluates pre-launch guards for an automation occurrence:
 * - Overlap lock applies ONLY to `scheduled` triggers (never `event` or `once`).
 * - `needs_owner` daily pause applies to `scheduled` and `event` triggers (never `once`).
 * - Per-bot daily pause (evaluated in each automation's own timezone) and daily cost cap apply to all triggers.
 * - Ledger or guard-store read failures fail closed (`costLedgerUnavailable` / `guardStateUnavailable`).
 */
export async function evaluateScheduledAutomationGuards(input: {
  store: Pick<Store, 'listAutomationRuns'>
  runs: Pick<AutomationRunWriter, 'updateRun'>
  automation: Automation
  ports?: AutomationRunLivenessPorts
  now?: number
  scheduledFor?: number
  trigger?: AutomationGuardTriggerKind
  isRunLaunching?: (runId: string) => boolean
  hasTerminalObserver?: boolean
}): Promise<AutomationRunFailure | null> {
  const { store, runs, automation, ports } = input
  const trigger: AutomationGuardTriggerKind = input.trigger ?? 'scheduled'
  const now = input.now ?? Date.now()
  const dayKey = automationDayKey(automation.timezone, now)
  const bot = automation.bot ? ports?.findBot?.(automation.bot.botId) ?? null : null

  // 0. Global emergency stop (fail-closed: unreadable state is treated as stopped).
  if (ports?.pelagoOrg?.automationGuards?.readEmergencyStop) {
    let stopState
    try {
      stopState = await ports.pelagoOrg.automationGuards.readEmergencyStop()
    } catch {
      return automationRunFailure('emergencyStopUnreadable')
    }
    if (stopState.unreadable) {
      return automationRunFailure('emergencyStopUnreadable')
    }
    if (stopState.stopped) {
      return automationRunFailure('emergencyStop')
    }
  }

  // 1. Overlap prevention (default ON) applies ONLY to scheduled triggers (never event or one-shot).
  if (trigger === 'scheduled' && isAutomationOverlapPrevented(automation)) {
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

  // 2. needs_owner pause (scheduled & event; not one-shot) & per-bot daily pause (timezone-aware).
  if (ports?.pelagoOrg) {
    if (trigger !== 'once') {
      let needsGuard
      try {
        needsGuard = await ports.pelagoOrg.automationGuards.get(automation.id, dayKey, 'needs_owner')
      } catch {
        return automationRunFailure('guardStateUnavailable')
      }
      if (needsGuard && needsGuard.resolvedAt === null) {
        return automationRunFailure('needsOwnerPausedToday', {
          needs: needsGuard.needs || needsGuard.summary || automation.name
        })
      }
    }

    if (automation.bot) {
      let botPause
      try {
        botPause = await ports.pelagoOrg.automationGuards.isBotPausedForDay(
          automation.bot.botId,
          dayKey,
          { timezone: automation.timezone, now }
        )
      } catch {
        return automationRunFailure('guardStateUnavailable')
      }
      if (botPause.paused && botPause.sourceAutomationId !== automation.id) {
        return automationRunFailure('botPausedToday', {
          bot: bot?.name ?? automation.bot.botId
        })
      }
    }
  }

  // 3. Optional daily cost cap (fail-closed if ledger spend cannot be read).
  if (
    typeof automation.maxDailyCostUsd === 'number' &&
    automation.maxDailyCostUsd > 0 &&
    automationCostMeasurability({ agentId: automation.agentId, bot }).measurable
  ) {
    let spent: number
    try {
      spent = await computeAutomationTodaySpendUsd({ store, automation, ports, now })
    } catch {
      return automationRunFailure('costLedgerUnavailable')
    }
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
            body: automationFailureNoticeText(failure)
          })
        }
      }
      return failure
    }
  }

  return null
}
