// Opens an existing detail view or employee chat for any row in the Unified Run History (never rebuilds detail pages).
import { openEventTrace } from '@/components/automations/overview/automatic-work-requests'
import { openBotAutomation } from '@/components/bots/bot-automation-open'
import { openBotSession } from '@/components/bots/bot-session-open'
import { requestPelagoOrgRailNavigation } from '@/components/pelago-org/pelago-org-rail-navigation'
import { requestFocusPipelineRun } from '@/components/pelago-pipelines/pelago-pipeline-run-focus'
import { useAppStore } from '@/store/index'
import type { Bot } from '../../../../../shared/bot-types'
import type { UnifiedRunItem } from '../../../../../shared/automations/unified-run-history'
import {
  LOCAL_EXECUTION_HOST_ID,
  normalizeExecutionHostId,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import type { PendingAutomationRunNavigation } from '../../../store/slices/ui/ui-slice-contract-core'
import type { AutomationsPageView } from '../automation-page-state'
import { automationRowHostId } from '../automations-page-navigation'
import type { AutomationListRow } from '../listing/automation-list-row-identity'

export type UnifiedRunOpenContext = {
  bots: readonly Bot[]
  rows: readonly AutomationListRow[]
  setPageView: (view: AutomationsPageView) => void
  selectAutomationRow: (rowKey: string | null) => void
  setPendingAutomationRunNavigation: (navigation: PendingAutomationRunNavigation) => void
  setIsDetailOpen: (open: boolean) => void
}

function findBotForRun(
  bots: readonly Bot[],
  botId: string | undefined | null,
  hostId: ExecutionHostId
): Bot | undefined {
  if (!botId) {
    return undefined
  }
  return (
    bots.find((bot) => bot.id === botId && bot.hostId === hostId) ??
    bots.find((bot) => bot.id === botId)
  )
}

export function openUnifiedRunItem(item: UnifiedRunItem, ctx: UnifiedRunOpenContext): void {
  const hostId: ExecutionHostId =
    (item.hostId ? normalizeExecutionHostId(item.hostId) : null) ?? LOCAL_EXECUTION_HOST_ID
  const target = item.openTarget

  if (target.kind === 'automation_run') {
    const matchedRow = ctx.rows.find(
      (row) =>
        row.automation.id === target.automationId &&
        (automationRowHostId(row) ?? LOCAL_EXECUTION_HOST_ID) === hostId
    )
    if (matchedRow) {
      ctx.setPageView('run')
      ctx.selectAutomationRow(matchedRow.key)
      ctx.setPendingAutomationRunNavigation({
        automationId: target.automationId,
        runId: target.runId,
        hostId,
        origin: 'runs'
      })
      ctx.setIsDetailOpen(true)
      return
    }
    openBotAutomation(hostId, target.automationId, target.runId, 'runs')
    return
  }

  if (target.kind === 'pipeline_run') {
    requestFocusPipelineRun(target.runId)
    useAppStore.getState().openZtcDashboardPage('pipelines')
    return
  }

  if (target.kind === 'delegation') {
    requestPelagoOrgRailNavigation({
      tab: 'approvals',
      focus: 'delegations',
      delegationId: target.delegationId
    })
    useAppStore.getState().openZtcDashboardPage('org')
    return
  }

  if (target.kind === 'event_dispatch') {
    if (target.sessionId && target.botId) {
      const bot = findBotForRun(ctx.bots, target.botId, hostId)
      if (bot) {
        openBotSession(bot, target.sessionId)
        return
      }
    }
    openEventTrace(target.correlationId)
  }
}
