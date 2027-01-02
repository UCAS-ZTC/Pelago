// Pure section builders for 24h failures, company tools, model tier health, and employee states.
import type { AgentStatusIpcPayload } from '../../../shared/agent-status/contracts/agent-status-ipc-payload'
import type { Automation } from '../../../shared/automations/automation-definition'
import {
  AUTOMATION_RUN_CANCELLED_ERROR,
  getAutomationRunLastRunAt,
  type AutomationRun
} from '../../../shared/automations/history/automation-run'
import { getToneForAutomationRunStatus } from '../../../shared/automation-last-run'
import type { Bot } from '../../../shared/bot-types'
import { chatPaneKey } from '../../../shared/agent-session/view/structured-agent-session-projection'
import { folderWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import type { PelagoCompanyToolRow } from '../../../shared/ztc-bots/pelago-company-tool'
import type { PelagoDigestLocale } from '../../../shared/ztc-bots/pelago-operating-digest-rpc'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { isCatalogEntryHealthyForRouting } from '../../../shared/ztc-bots/pelago-model-policy-resolution'
import type { PelagoModelCatalogEntry } from '../../../shared/ztc-bots/pelago-model-registry-schema'
import { summarizePelagoTierHealth } from '../../../shared/ztc-bots/pelago-model-tier-health'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineRun
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { eventReasonText, eventTextAt } from '../../../shared/ztc-events/ztc-event-result-words'
import type {
  ZtcEventEnvelope,
  ZtcEventRule,
  ZtcEventRuleLastRuns
} from '../../../shared/ztc-events/ztc-event-types'
import { pipelineRunCommand } from './pelago-company-overview-commands'
import { COMPANY_OVERVIEW_COPY, fillOverviewCopy } from './pelago-company-overview-copy'
import { routesStayWithinBotIds } from './pelago-governance-route-scope'
import {
  OVERVIEW_MAX_EXAMPLES,
  overviewSafeText,
  pipelineInOverviewScope,
  type OverviewScopeFilter
} from './pelago-company-overview-sections'
import type {
  OverviewBrokenToolItem,
  OverviewCompanyToolsSection,
  OverviewEmployeeItem,
  OverviewEmployeesSection,
  OverviewFailureItem,
  OverviewFailures24hSection,
  OverviewModelsSection,
  OverviewUnusableModelItem
} from './pelago-company-overview-types'

export function buildFailures24hSection(input: {
  automations: readonly Automation[]
  automationRunsById: ReadonlyMap<string, readonly AutomationRun[]>
  rules: readonly ZtcEventRule[]
  latestRuleRuns: ZtcEventRuleLastRuns
  pipelineRuns: readonly PelagoPipelineRun[]
  pipelinesById: ReadonlyMap<string, PelagoPipelineDefinition>
  events: readonly ZtcEventEnvelope[]
  allBots: readonly Bot[]
  scope: OverviewScopeFilter
}): OverviewFailures24hSection {
  const { scope } = input
  const { builder } = COMPANY_OVERVIEW_COPY[scope.locale]
  const in24h = (ts: number | null | undefined): boolean =>
    typeof ts === 'number' && Number.isFinite(ts) && ts >= scope.windowStart && ts <= scope.now

  const autoMap = new Map<string, { item: OverviewFailureItem; at: number }>()
  for (const auto of input.automations) {
    if (!scope.isCompanyWide && (!auto.bot?.botId || !scope.subordinateIds.has(auto.bot.botId))) { continue }
    for (const run of input.automationRunsById.get(auto.id) ?? []) {
      const at = getAutomationRunLastRunAt(run)
      const cancelled = run.error === AUTOMATION_RUN_CANCELLED_ERROR
      const isFail =
        getToneForAutomationRunStatus(run.status, cancelled) === 'failed' ||
        Boolean(run.error && !cancelled && run.status !== 'completed')
      if (!isFail || !in24h(at)) { continue }
      const existing = autoMap.get(auto.id)
      if (existing) {
        existing.item.times = (existing.item.times ?? 1) + 1
        if (at > existing.at) {
          existing.at = at
          existing.item.reason = overviewSafeText(run.error || run.status, scope, 90) || builder.executionFailed
        }
      } else {
        autoMap.set(auto.id, {
          at,
          item: {
            id: auto.id,
            name: overviewSafeText(auto.name, scope, 60) || auto.id,
            reason: overviewSafeText(run.error || run.status, scope, 90) || builder.executionFailed,
            command: `pelago automations runs --id ${auto.id}`,
            times: 1
          }
        })
      }
    }
  }
  for (const ev of input.events) {
    if (ev.type !== 'automation.failed' || !in24h(ev.occurredAt)) { continue }
    const botId = eventTextAt(ev.payload, 'botId') || ev.actorBotId
    if (!scope.isCompanyWide && (!botId || !scope.subordinateIds.has(botId))) { continue }
    const autoId = eventTextAt(ev.payload, 'automationId') || ev.subject || ev.eventId
    if (autoMap.has(autoId)) { continue }
    autoMap.set(autoId, {
      at: ev.occurredAt,
      item: {
        id: autoId,
        name: overviewSafeText(eventTextAt(ev.payload, 'automationName') || autoId, scope, 60),
        reason: overviewSafeText(eventReasonText(ev, scope.locale), scope, 90) || builder.executionFailed,
        command: `pelago automations runs --id ${autoId}`,
        times: 1
      }
    })
  }
  const autoItems = [...autoMap.values()].toSorted((a, b) => b.at - a.at).map((e) => e.item)

  const ruleItems: { item: OverviewFailureItem; at: number }[] = []
  for (const rule of input.rules) {
    if (!scope.isCompanyWide && !routesStayWithinBotIds(rule.routes, scope.subordinateIds, input.allBots)) {
      continue
    }
    const last = input.latestRuleRuns[rule.id]
    const lastFailedIn24h = Boolean(last && !last.ok && in24h(last.at))
    const trippedIn24h = Boolean(rule.circuitBroken && in24h(rule.trippedAt ?? rule.updatedAt))
    if (!lastFailedIn24h && !trippedIn24h) { continue }
    const at = lastFailedIn24h ? last!.at : (rule.trippedAt ?? rule.updatedAt)
    const reason = overviewSafeText(
      last?.error || (rule.circuitBroken ? builder.ruleCircuitBroken : builder.ruleTriggerFailed),
      scope,
      90
    )
    ruleItems.push({
      at,
      item: {
        id: rule.id,
        name: overviewSafeText(rule.name, scope, 60) || rule.id,
        reason: reason || builder.ruleTriggerFailed,
        command: 'pelago event rules list'
      }
    })
  }
  ruleItems.sort((a, b) => b.at - a.at)

  const workflowItems = input.pipelineRuns
    .filter((run) => {
      const at = run.settledAt ?? run.updatedAt
      return (
        run.status === 'failed' &&
        in24h(at) &&
        pipelineInOverviewScope(run.pipelineId, run.initiatedByBotId, input.pipelinesById, scope)
      )
    })
    .toSorted((a, b) => (b.settledAt ?? b.updatedAt) - (a.settledAt ?? a.updatedAt))
    .map((run): OverviewFailureItem => ({
      id: run.runId,
      name: overviewSafeText(run.pipelineName, scope, 60) || run.pipelineId,
      reason: overviewSafeText(run.errorMessage, scope, 90) || builder.executionFailed,
      command: pipelineRunCommand(run, 'failed', scope)
    }))

  return {
    automations: { total: autoItems.length, items: autoItems.slice(0, OVERVIEW_MAX_EXAMPLES) },
    eventRules: { total: ruleItems.length, items: ruleItems.slice(0, OVERVIEW_MAX_EXAMPLES).map((e) => e.item) },
    workflows: { total: workflowItems.length, items: workflowItems.slice(0, OVERVIEW_MAX_EXAMPLES) }
  }
}

export function buildCompanyToolsSection(
  rows: readonly PelagoCompanyToolRow[],
  scope: OverviewScopeFilter
): OverviewCompanyToolsSection {
  const copy = COMPANY_OVERVIEW_COPY[scope.locale]
  const broken: OverviewBrokenToolItem[] = []
  for (const row of rows) {
    if (row.state !== 'fails') { continue }
    const visible =
      scope.isCompanyWide ||
      row.forWhom.who === 'everyone' ||
      (row.forWhom.who === 'employees' && row.forWhom.names.some((n) => scope.subordinateNames.has(n))) ||
      (row.forWhom.who === 'departments' && row.forWhom.names.some((n) => scope.subordinateDeptNames.has(n)))
    if (!visible) { continue }
    const baseReason = row.problem ? copy.toolProblems[row.problem] : copy.toolProblems.other
    const detail = overviewSafeText(row.detail, scope, 70)
    broken.push({
      id: row.id,
      name: overviewSafeText(row.name, scope, 60) || row.id,
      reason:
        detail && detail !== baseReason
          ? fillOverviewCopy(copy.builder.toolReasonWithDetail, { reason: baseReason, detail })
          : baseReason
    })
  }
  return { total: broken.length, items: broken.slice(0, OVERVIEW_MAX_EXAMPLES) }
}

function modelUnusableReason(entry: PelagoModelCatalogEntry, locale: PelagoDigestLocale): string {
  const { builder } = COMPANY_OVERVIEW_COPY[locale]
  if (entry.health === 'unauthenticated') { return builder.modelUnauthenticated }
  if (entry.health === 'rate_limited' || (typeof entry.usedPercent === 'number' && entry.usedPercent >= 95)) {
    return builder.modelRateLimited
  }
  if (entry.health === 'not_installed' || (!entry.installed && !(entry.agent === 'pelago-direct' && entry.providerId))) {
    return builder.modelNotInstalled
  }
  if (entry.botToolsOff) { return builder.modelNoTools }
  return builder.modelUnavailable
}

export function buildModelsSection(
  entries: readonly PelagoModelCatalogEntry[],
  scope: OverviewScopeFilter
): OverviewModelsSection {
  const summary = summarizePelagoTierHealth(entries)
  const tiers = {
    economy: {
      tier: 'economy' as const,
      healthy: summary.economy.healthyCount,
      unhealthy: summary.economy.totalCount - summary.economy.healthyCount,
      total: summary.economy.totalCount
    },
    balanced: {
      tier: 'balanced' as const,
      healthy: summary.balanced.healthyCount,
      unhealthy: summary.balanced.totalCount - summary.balanced.healthyCount,
      total: summary.balanced.totalCount
    },
    frontier: {
      tier: 'frontier' as const,
      healthy: summary.frontier.healthyCount,
      unhealthy: summary.frontier.totalCount - summary.frontier.healthyCount,
      total: summary.frontier.totalCount
    }
  }
  const unusableAll: OverviewUnusableModelItem[] = []
  for (const entry of entries) {
    if (entry.tier === 'excluded' || isCatalogEntryHealthyForRouting(entry)) { continue }
    unusableAll.push({
      key: overviewSafeText(entry.key, scope, 80),
      label: overviewSafeText(entry.displayName || entry.modelId, scope, 60),
      tier: entry.tier,
      reason: modelUnusableReason(entry, scope.locale)
    })
  }
  return {
    tiers,
    totalHealthy: tiers.economy.healthy + tiers.balanced.healthy + tiers.frontier.healthy,
    totalUnhealthy: tiers.economy.unhealthy + tiers.balanced.unhealthy + tiers.frontier.unhealthy,
    unusableTotal: unusableAll.length,
    unusable: unusableAll.slice(0, OVERVIEW_MAX_EXAMPLES)
  }
}

export function buildEmployeesSection(input: {
  allBots: readonly Bot[]
  delegations: readonly PelagoDelegationRecord[]
  statusRows: readonly AgentStatusIpcPayload[]
  sessionBotIdOf: (sessionId: string) => string | null
  scope: OverviewScopeFilter
}): OverviewEmployeesSection {
  const { scope } = input
  const scopedBots = input.allBots.filter((b) => scope.isCompanyWide || scope.subordinateIds.has(b.id))
  const botByFolderWs = new Map<string, string>()
  const botByChatPane = new Map<string, string>()
  for (const bot of scopedBots) {
    if (bot.folderWorkspaceId) { botByFolderWs.set(folderWorkspaceKey(bot.folderWorkspaceId), bot.id) }
    if (bot.chatSessionId) { botByChatPane.set(chatPaneKey(bot.chatSessionId), bot.id) }
  }
  // Detect busy bots strictly from live working status / active delegation IDs — never read private chat text.
  const { builder } = COMPANY_OVERVIEW_COPY[scope.locale]
  const busyTaskRefByBot = new Map<string, string>()
  for (const d of input.delegations) {
    if (d.status === 'in_progress' || (d.status === 'assigned' && Boolean(d.assigneeSessionId))) {
      if (!busyTaskRefByBot.has(d.assigneeBotId)) {
        busyTaskRefByBot.set(
          d.assigneeBotId,
          fillOverviewCopy(builder.busyDelegationRef, { id: d.delegationId })
        )
      }
    }
  }
  for (const row of input.statusRows) {
    if (row.state !== 'working') { continue }
    const fromPane = botByChatPane.get(row.paneKey)
    const fromWs = row.worktreeId ? botByFolderWs.get(row.worktreeId) : undefined
    const sessionFromPane = row.paneKey.startsWith('session:') ? row.paneKey.slice('session:'.length) : null
    const fromSession = sessionFromPane ? input.sessionBotIdOf(sessionFromPane) : null
    const botId = fromPane ?? fromWs ?? fromSession
    if (botId && !busyTaskRefByBot.has(botId)) {
      busyTaskRefByBot.set(botId, builder.busyWorking)
    }
  }
  const paused: OverviewEmployeeItem[] = []
  const busy: OverviewEmployeeItem[] = []
  for (const bot of scopedBots) {
    const cleanName = overviewSafeText(bot.name, scope, 48) || bot.id
    if (bot.paused) {
      paused.push({ botId: bot.id, name: cleanName })
    } else if (busyTaskRefByBot.has(bot.id)) {
      busy.push({ botId: bot.id, name: cleanName, taskRef: busyTaskRefByBot.get(bot.id) })
    }
  }
  return {
    pausedTotal: paused.length,
    paused: paused.slice(0, OVERVIEW_MAX_EXAMPLES),
    busyTotal: busy.length,
    busy: busy.slice(0, OVERVIEW_MAX_EXAMPLES)
  }
}
