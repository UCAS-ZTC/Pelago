// Row activation & focus helpers for PelagoNeedsYouInbox (approvals, external CLI asks, bots & live agents).
import { toast } from 'sonner'
import { revealDashboardAgent } from '@/components/dashboard/navigation/reveal-dashboard-agent'
import type { Translate } from '@/i18n/use-translate'
import { reviewAccessRequest } from '@/lib/bot-access-requests'
import { openBotHomeTab } from '@/lib/bot-catalog'
import { openBotAutomation } from '@/components/bots/bot-automation-open'
import { openBotItem } from '@/components/bots/items/bot-item-open'
import type { ZtcDashboardSection } from '@/store/slices/ui/ui-slice-contract-core'
import type { DashboardCard } from '../../../../shared/agent-status/presentation/dashboard-snapshot'
import type { Bot } from '../../../../shared/bot-types'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { requestPelagoOrgRailNavigation } from '../pelago-org/pelago-org-rail-navigation'
import type { PelagoNeedsYouItem } from './pelago-needs-you-inbox-items'

export async function activatePelagoNeedsYouItem(args: {
  item: PelagoNeedsYouItem
  hostId: ExecutionHostId
  bots: readonly Bot[]
  dashboardCards: readonly DashboardCard[]
  onNavigateSection: (section: ZtcDashboardSection) => void
  t: Translate
}): Promise<void> {
  const { item, hostId, bots, dashboardCards, onNavigateSection, t } = args
  if (item.kind === 'restart-check') {
    return
  }
  if (item.kind === 'delegation-question') {
    const matchedBot = item.question.askerBotId
      ? bots.find((b) => b.id === item.question.askerBotId)
      : undefined
    if (matchedBot) {
      await openBotHomeTab(matchedBot).catch(() => false)
      return
    }
    requestPelagoOrgRailNavigation({ tab: 'approvals', focus: 'delegations' })
    onNavigateSection('org')
    return
  }
  if (item.kind === 'approval' || item.kind === 'delegation') {
    requestPelagoOrgRailNavigation({
      tab: 'approvals',
      focus: item.kind === 'approval' ? 'proposals' : 'delegations'
    })
    onNavigateSection('org')
    return
  }
  if (item.kind === 'workflow-draft') {
    onNavigateSection('pipelines')
    return
  }
  if (item.kind === 'access-request') {
    reviewAccessRequest(item.request)
    return
  }
  if (item.kind === 'automation-needs-owner') {
    const matchedBot = item.record.botId
      ? bots.find((b) => b.id === item.record.botId)
      : undefined
    if (matchedBot) {
      await openBotHomeTab(matchedBot).catch(() => false)
      return
    }
    openBotAutomation(hostId, item.record.automationId, item.record.runId)
    return
  }
  if (item.kind === 'bot-item') {
    try {
      const opened = await openBotHomeTab(item.bot)
      if (opened) {
        // The chat alone does not show what is asked.
        openBotItem(item.bot, item.item.uid)
      } else {
        toast.error(
          t('ztc.home.askChief.openChatFailed', 'Could not open {{name}}’s chat right now.', {
            name: item.bot.name
          })
        )
      }
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : t('ztc.home.askChief.openChatFailed', 'Could not open {{name}}’s chat right now.', {
              name: item.bot.name
            })
      )
    }
    return
  }
  if (item.kind === 'external-cli-ask') {
    const paneKey = item.ask.paneKey
    const matchedCard = paneKey
      ? (dashboardCards.find(
          (card) =>
            card.paneKey === paneKey &&
            (card.executionHostId ?? LOCAL_EXECUTION_HOST_ID) === hostId
        ) ?? dashboardCards.find((card) => card.paneKey === paneKey))
      : undefined
    if (matchedCard) {
      revealDashboardAgent({
        repoId: matchedCard.repoId,
        worktreeId: matchedCard.worktreeId,
        tabId: matchedCard.tabId,
        leafId: matchedCard.leafId,
        executionHostId: matchedCard.executionHostId ?? undefined
      })
      return
    }
    const matchedBot = item.ask.botId ? bots.find((b) => b.id === item.ask.botId) : undefined
    if (matchedBot) {
      await openBotHomeTab(matchedBot).catch(() => false)
      return
    }
    requestPelagoOrgRailNavigation({ tab: 'approvals', focus: 'proposals' })
    onNavigateSection('org')
    return
  }
  const revealed = revealDashboardAgent({
    repoId: item.card.repoId,
    worktreeId: item.card.worktreeId,
    tabId: item.card.tabId,
    leafId: item.card.leafId,
    executionHostId: item.card.executionHostId ?? undefined
  })
  if (!revealed) {
    toast.error(
      t(
        'ztc.home.inbox.openSessionFailed',
        'Could not jump to that coding session — it may have closed.'
      )
    )
  }
}
