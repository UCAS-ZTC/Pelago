// Aggregates cross-app Needs-You items (Governance Approvals, Delegations, Access Requests, Bot Items, Live Coding Agents).
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useLiveAccessRequests } from '@/components/activity/inbox/use-live-access-requests'
import { useLiveDashboardSnapshot } from '@/components/dashboard/snapshot/useLiveDashboardSnapshot'
import type { PelagoPipelinesRpcTarget } from '@/components/pelago-pipelines/pelago-pipelines-client'
import {
  refreshWorkflowDrafts,
  useWorkflowDrafts,
  type WorkflowDraftsState
} from '@/components/pelago-workflows/pelago-workflow-drafts-store'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { readBotItemsNeedingOwner } from '@/lib/bot-catalog-snapshot'
import { botTarget } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { useNow } from '@/lib/window-activity/use-now'
import { runWithFinally } from '@/lib/run-with-finally'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { DashboardCard } from '../../../../shared/agent-status/presentation/dashboard-snapshot'
import type { Bot } from '../../../../shared/bot-types'
import type { BotItem } from '../../../../shared/bots/bot-items'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { PelagoOrgStateSnapshot } from '../pelago-org/pelago-org-client'
import {
  buildPelagoNeedsYouItems,
  type BotNeedsYouEntry,
  type PelagoNeedsYouItem
} from './pelago-needs-you-inbox-items'

export type { PelagoNeedsYouItem } from './pelago-needs-you-inbox-items'

const BOT_FETCH_BATCH_SIZE = 6

export function usePelagoNeedsYouInbox({
  hostId,
  target,
  bots,
  orgState
}: {
  hostId: ExecutionHostId
  /** Without it, proposed workflows are not listed. */
  target?: PelagoPipelinesRpcTarget
  bots: readonly Bot[]
  orgState: PelagoOrgStateSnapshot | null
}): {
  items: PelagoNeedsYouItem[]
  dashboardCards: readonly DashboardCard[]
  botItemsLoading: boolean
  botItemsError: string | null
  workflowDraftsStatus: WorkflowDraftsState['status']
  refreshBotItems: () => Promise<void>
  refreshWorkflowDrafts: () => Promise<void>
} {
  const t = useTranslate()
  const dashboard = useLiveDashboardSnapshot()
  const accessRequests = useLiveAccessRequests()
  const intlLocale = useIntlLocale()
  const { drafts: workflowDrafts, status: workflowDraftsStatus } = useWorkflowDrafts({ hostId, target })
  const [botNeedsYou, setBotNeedsYou] = useState<BotNeedsYouEntry[]>([])
  const [botItemsLoading, setBotItemsLoading] = useState(false)
  const [botItemsError, setBotItemsError] = useState<string | null>(null)
  const seqRef = useRef(0)
  const activeHostIdRef = useRef(hostId)
  const botsRef = useRef(bots)
  useLayoutEffect(() => {
    activeHostIdRef.current = hostId
    botsRef.current = bots
  }, [bots, hostId])

  const liveBotById = useMemo(() => new Map(bots.map((b) => [b.id, b])), [bots])
  const botNameById = useMemo(() => new Map(bots.map((b) => [b.id, b.name])), [bots])

  // Key on active (non-paused) bots that may actually have needs_you items so paused bots match rail attention counts.
  const candidateBotsKey = useMemo(
    () =>
      bots
        .filter((bot) => !bot.paused && readBotItemsNeedingOwner(bot) !== 0)
        .map((bot) => `${bot.id}:${readBotItemsNeedingOwner(bot) ?? '?'}`)
        .join('\0'),
    [bots]
  )

  const refreshBotItems = useCallback(async () => {
    const seq = ++seqRef.current
    const currentBots = botsRef.current.filter(
      (bot) => bot.hostId === hostId && !bot.paused && readBotItemsNeedingOwner(bot) !== 0
    )
    if (currentBots.length === 0) {
      setBotNeedsYou([])
      setBotItemsError(null)
      setBotItemsLoading(false)
      return
    }
    setBotItemsLoading(true)
    setBotItemsError(null)
    await runWithFinally(
      async () => {
        const collected: BotNeedsYouEntry[] = []
        let firstError: string | null = null
        for (let i = 0; i < currentBots.length; i += BOT_FETCH_BATCH_SIZE) {
          if (seq !== seqRef.current || activeHostIdRef.current !== hostId) {
            return
          }
          const batch = currentBots.slice(i, i + BOT_FETCH_BATCH_SIZE)
          const results = await Promise.all(
            batch.map(async (bot) => {
              try {
                const res = await callRuntimeRpc<{ items: BotItem[] }>(
                  botTarget(bot),
                  'bots.items.owner.list',
                  { botId: bot.id, summary: true }
                )
                return {
                  entries: res.items
                    .filter((item) => item.status === 'needs_you')
                    .map((item) => ({ bot, item })),
                  error: null as string | null
                }
              } catch (err) {
                return {
                  entries: [] as BotNeedsYouEntry[],
                  error: err instanceof Error ? err.message : String(err)
                }
              }
            })
          )
          for (const result of results) {
            collected.push(...result.entries)
            if (!firstError && result.error) {
              firstError = result.error
            }
          }
        }
        if (seq !== seqRef.current || activeHostIdRef.current !== hostId) {
          return
        }
        setBotNeedsYou(collected)
        setBotItemsError(firstError)
      },
      () => {
        if (seq === seqRef.current && activeHostIdRef.current === hostId) {
          setBotItemsLoading(false)
        }
      }
    )
  }, [hostId])

  const reloadWorkflowDrafts = useCallback(
    () => (target ? refreshWorkflowDrafts(hostId) : Promise.resolve()),
    [hostId, target]
  )

  useEffect(() => {
    setBotNeedsYou([])
    setBotItemsError(null)
    void refreshBotItems()
    return onBotsChanged(() => void refreshBotItems(), hostId, { kinds: ['items'] })
  }, [candidateBotsKey, hostId, refreshBotItems])

  const minute = useNow(60_000)
  const items = useMemo<PelagoNeedsYouItem[]>(
    () =>
      buildPelagoNeedsYouItems({
        hostId,
        orgState,
        accessRequests,
        botNeedsYou,
        dashboardCards: dashboard.cards,
        workflowDrafts,
        liveBotById,
        botNameById,
        t,
        intlLocale,
        now: minute
      }),
    [accessRequests, botNameById, botNeedsYou, dashboard.cards, hostId, intlLocale, liveBotById, minute, orgState, t, workflowDrafts]
  )

  return {
    items,
    dashboardCards: dashboard.cards,
    botItemsLoading,
    botItemsError,
    workflowDraftsStatus,
    refreshBotItems,
    refreshWorkflowDrafts: reloadWorkflowDrafts
  }
}
