// Self-healing overlap liveness inspection and bot-unavailability run release for automations.
import type { Automation } from '../../../shared/automations/automation-definition'
import {
  isFinalAutomationRunStatus,
  type AutomationRun
} from '../../../shared/automations/history/automation-run'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoOrgHost } from '../../bots/pelago-org/pelago-org-host'
import type { Store } from '../../persistence/loading-store/store'
import {
  isActiveAutomationRunLive,
  unregisterActiveAutomationRun
} from './automation-run-result-registry'
import {
  collectAutomationRunRelatedSessions,
  getActiveAutomationRunWatchdog,
  type AutomationRunWatchdogDeps
} from './automation-run-watchdog'
import type { AutomationRunWriter } from './run-writer'

/** Grace window for a freshly created pending/dispatching run before liveness considers it stale. */
const FRESH_START_GRACE_MS = 3_000

/** Thrown on manual `runNow` when overlap protection is ON and an earlier run is still live. */
export class AutomationOverlapError extends Error {
  readonly code = 'automation_already_running'
  readonly data: {
    code: 'automation_already_running'
    automationId: string
    activeRunId: string
    activeRunTitle: string
    startedAt: number | null
    chatSessionId: string | null
  }

  constructor(automation: Pick<Automation, 'id' | 'name'>, activeRun: AutomationRun) {
    super(`"${automation.name}" is already running: automation_already_running`)
    this.name = 'AutomationOverlapError'
    this.data = {
      code: 'automation_already_running',
      automationId: automation.id,
      activeRunId: activeRun.id,
      activeRunTitle: activeRun.title,
      startedAt: activeRun.startedAt ?? activeRun.dispatchedAt ?? activeRun.createdAt,
      chatSessionId: activeRun.chatSessionId
    }
  }
}

export type AutomationRunLivenessPorts = {
  /** Returns whether a structured chat session still exists and whether its agent is actively working. */
  inspectChatSession?: (sessionId: string) => { exists: boolean; running: boolean } | null
  /** Returns whether a terminal run is still live in its window/observer. */
  isTerminalRunLive?: (run: AutomationRun) => boolean
  /** Looks up the bot record for bot-targeted automations. */
  findBot?: (botId: string) => Bot | null
  /** PelagoOrgHost for persisted daily guards & delegation child-session resolution. */
  pelagoOrg?: Pick<PelagoOrgHost, 'automationGuards' | 'listDelegations'>
  /** Optional override for multi-session spend lookup. */
  readSessionsSpendUsd?: (sessionIds: readonly string[], sinceMs: number, untilMs?: number) => Promise<number>
  /** Fires a single owner alert (desktop / Home notification). */
  notifyOwner?: (input: {
    bot: Bot | null
    automation: Automation
    title: string
    body: string
    sessionId?: string | null
  }) => void
}

/**
 * Finds a genuinely live non-final run for `automation`, automatically healing stale locks left by
 * closed chat sessions, paused/deleted employees, missing terminals, or abrupt app restarts.
 */
export async function findLiveActiveAutomationRun(input: {
  store: Pick<Store, 'listAutomationRuns'>
  runs: Pick<AutomationRunWriter, 'updateRun'>
  automation: Automation
  ports?: AutomationRunLivenessPorts
  now?: number
  excludeRunId?: string
  excludeScheduledFor?: number
  isRunLaunching?: (runId: string) => boolean
  hasTerminalObserver?: boolean
}): Promise<AutomationRun | null> {
  const now = input.now ?? Date.now()
  const activeCandidates = input.store
    .listAutomationRuns(input.automation.id)
    .filter((run) => {
      if (isFinalAutomationRunStatus(run.status) || run.id === input.excludeRunId) {
        return false
      }
      // An already-saved pending row for this exact scheduled slot (e.g. held across restart) is this occurrence itself.
      if (
        input.excludeScheduledFor !== undefined &&
        run.status === 'pending' &&
        run.trigger === 'scheduled' &&
        run.scheduledFor === input.excludeScheduledFor
      ) {
        return false
      }
      return true
    })
  if (activeCandidates.length === 0) {
    return null
  }
  const bot = input.automation.bot ? input.ports?.findBot?.(input.automation.bot.botId) ?? null : null
  const botUnavailable = Boolean(
    input.automation.bot && input.ports?.findBot && (!bot || bot.paused)
  )

  for (const candidate of activeCandidates) {
    if (botUnavailable) {
      await input.runs
        .updateRun({
          runId: candidate.id,
          expectedAutomationId: input.automation.id,
          status: 'dispatch_failed',
          error: !bot
            ? 'Previous run ended because its employee was removed.'
            : `Previous run ended because ${bot.name} was paused.`
        })
        .catch(() => {})
      continue
    }

    if (candidate.status === 'pending') {
      const ageMs = now - (candidate.startedAt ?? candidate.createdAt)
      if (input.isRunLaunching?.(candidate.id) || isActiveAutomationRunLive(candidate.id)) {
        return candidate
      }
      if (input.isRunLaunching !== undefined) {
        continue
      }
      if (ageMs <= FRESH_START_GRACE_MS) {
        return candidate
      }
      continue
    }

    if (candidate.status === 'dispatching') {
      const ageMs = now - (candidate.startedAt ?? candidate.createdAt)
      if (
        input.isRunLaunching?.(candidate.id) ||
        isActiveAutomationRunLive(candidate.id) ||
        ageMs < 60_000
      ) {
        return candidate
      }
      await input.runs
        .updateRun({
          runId: candidate.id,
          expectedAutomationId: input.automation.id,
          status: 'dispatch_failed',
          error: 'Previous run did not finish starting.'
        })
        .catch(() => {})
      continue
    }

    // Dispatched run: verify live watcher OR active chat session / terminal so locks never outlive the run.
    if (isActiveAutomationRunLive(candidate.id)) {
      return candidate
    }
    if (candidate.sessionKind === 'chat' && candidate.chatSessionId && input.ports?.inspectChatSession) {
      const state = input.ports.inspectChatSession(candidate.chatSessionId)
      if (state && (!state.exists || !state.running)) {
        const ageMs = now - (candidate.dispatchedAt ?? candidate.startedAt ?? candidate.createdAt)
        if (!state.exists || ageMs > FRESH_START_GRACE_MS) {
          await input.runs
            .updateRun({
              runId: candidate.id,
              expectedAutomationId: input.automation.id,
              status: 'dispatch_failed',
              error: state.exists
                ? 'Previous run ended without reporting completion.'
                : 'Previous run ended because its chat session was closed.'
            })
            .catch(() => {})
          continue
        }
      }
      return candidate
    }
    if (candidate.sessionKind === 'terminal') {
      if (input.ports?.isTerminalRunLive) {
        if (!input.ports.isTerminalRunLive(candidate)) {
          await input.runs
            .updateRun({
              runId: candidate.id,
              expectedAutomationId: input.automation.id,
              status: 'dispatch_failed',
              error: 'Previous run ended because its terminal closed.'
            })
            .catch(() => {})
          continue
        }
        return candidate
      }
      // Without a terminal liveness port or completion observer, a dispatched terminal run can never transition to final.
      if (input.hasTerminalObserver === false) {
        continue
      }
      return candidate
    }
    return candidate
  }
  return null
}

/** Stops active running turns and releases run locks when an employee is paused or removed. */
export async function releaseActiveAutomationRunsForBot(input: {
  store: Pick<Store, 'listAutomations' | 'listAutomationRuns'>
  runs: Pick<AutomationRunWriter, 'updateRun'>
  botId: string
  reason: string
  cancelSession?: AutomationRunWatchdogDeps['cancelSession']
  pelagoOrg?: Pick<PelagoOrgHost, 'listDelegations'>
}): Promise<number> {
  const automations = input.store
    .listAutomations()
    .filter((entry) => entry.bot?.botId === input.botId)
  let released = 0
  for (const automation of automations) {
    const active = input.store
      .listAutomationRuns(automation.id)
      .filter((run) => !isFinalAutomationRunStatus(run.status))
    for (const run of active) {
      getActiveAutomationRunWatchdog(run.id)?.dispose()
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
          expectedAutomationId: automation.id,
          status: 'dispatch_failed',
          error: input.reason
        })
        .catch(() => {})
      released += 1
    }
  }
  return released
}
