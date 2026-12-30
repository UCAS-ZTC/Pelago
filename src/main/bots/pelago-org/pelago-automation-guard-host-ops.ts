// Host-level facade for per-day automation guards persisted in pelago-org.sqlite.
import { automationDayKey } from '../../../shared/automations/automation-limits'
import type { PelagoAutomationNeedsOwnerRecord } from '../../../shared/automations/history/automation-run-outcome'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import type {
  AutomationGuardKind,
  AutomationGuardResolveInput,
  AutomationGuardUpsertInput,
  PelagoAutomationGuardRecord
} from './pelago-automation-guard-queries'
import type { PelagoOrgRemote } from './pelago-org-ops'

export type PelagoAutomationGuardHostOps = {
  upsert(input: AutomationGuardUpsertInput): Promise<{
    record: PelagoAutomationGuardRecord
    shouldNotify: boolean
  }>
  get(
    automationId: string,
    dayKey: string,
    kind: AutomationGuardKind
  ): Promise<PelagoAutomationGuardRecord | null>
  resolve(input: AutomationGuardResolveInput): Promise<number>
  listActiveNeedsOwner(): Promise<PelagoAutomationNeedsOwnerRecord[]>
  setBotPausedForDay(
    botId: string,
    dayKey: string,
    paused: boolean,
    sourceAutomationId?: string | null
  ): Promise<{ botId: string; dayKey: string; paused: boolean }>
  isBotPausedForDay(botId: string, dayKey: string): Promise<{
    paused: boolean
    sourceAutomationId: string | null
  }>
  releaseUnavailableBotRuns(botId: string, reason: string): Promise<void>
}

export function createPelagoAutomationGuardHostOps(deps: {
  hasActiveStore: () => Promise<boolean>
  store: () => PelagoOrgRemote
  runtime: () => OrcaRuntimeService
  notify: () => void
}): PelagoAutomationGuardHostOps {
  return {
    upsert: async (input) => {
      const res = await deps.store().upsertAutomationGuard(input)
      deps.notify()
      return res
    },
    get: async (automationId, dayKey, kind) =>
      (await deps.hasActiveStore())
        ? deps.store().getAutomationGuard(automationId, dayKey, kind)
        : null,
    resolve: async (input) => {
      if (!(await deps.hasActiveStore())) {
        return 0
      }
      const changed = await deps.store().resolveAutomationGuard(input)
      if (changed > 0) {
        deps.notify()
      }
      return changed
    },
    listActiveNeedsOwner: async () => {
      if (!(await deps.hasActiveStore())) {
        return []
      }
      const rows = await deps.store().listActiveAutomationGuards('needs_owner')
      if (rows.length === 0) {
        return []
      }
      const runtime = deps.runtime()
      const automations = (() => {
        try {
          return runtime.listAutomations()
        } catch {
          return []
        }
      })()
      const bots = (() => {
        try {
          return runtime.bots.list()
        } catch {
          return []
        }
      })()
      const byAutoId = new Map(automations.map((a) => [a.id, a]))
      const byBotId = new Map(bots.map((b) => [b.id, b]))
      const now = Date.now()
      const active: PelagoAutomationNeedsOwnerRecord[] = []
      for (const row of rows) {
        const automation = byAutoId.get(row.automationId)
        if (!automation || !automation.enabled) {
          continue
        }
        // Only surface guards belonging to today in the automation's own timezone.
        if (automationDayKey(automation.timezone, now) !== row.dayKey) {
          continue
        }
        const botId = row.botId ?? automation.bot?.botId ?? null
        const bot = botId ? byBotId.get(botId) : null
        active.push({
          automationId: row.automationId,
          automationName: automation.name,
          botId,
          botName: bot?.name ?? null,
          runId: row.runId ?? '',
          sessionId: row.sessionId,
          dayKey: row.dayKey,
          summary: row.summary ?? '',
          needs: row.needs ?? row.summary ?? '',
          createdAt: row.createdAt,
          otherTasksPausedToday: Boolean(row.otherTasksPausedToday)
        })
      }
      return active
    },
    setBotPausedForDay: async (botId, dayKey, paused, sourceAutomationId = null) => {
      const res = await deps
        .store()
        .setBotDailySchedulePause(botId, dayKey, paused, sourceAutomationId)
      deps.notify()
      return res
    },
    isBotPausedForDay: async (botId, dayKey) =>
      (await deps.hasActiveStore())
        ? deps.store().isBotSchedulePausedForDay(botId, dayKey)
        : { paused: false, sourceAutomationId: null },
    releaseUnavailableBotRuns: async (botId, reason) => {
      await deps
        .runtime()
        .releaseActiveAutomationRunsForBot?.(botId, `Run stopped because employee became unavailable (${reason}).`)
        .catch(() => {})
    }
  }
}
