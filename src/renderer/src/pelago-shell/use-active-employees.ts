// Employees of the selected host for the sidebar header, and whether they have a model to work with.
import { useSyncExternalStore } from 'react'
import { useBotsWaitingForModel } from '@/components/bots/use-bots-waiting-for-model'
import { useSelectedPelagoHostId } from '@/components/ztc-dashboard/use-pelago-host-selection'
import { useTranslate } from '@/i18n/use-translate'
import { readBotHostState, readBots, subscribeToBotChanges } from '@/lib/bot-catalog-snapshot'
import type { ExecutionHostId } from '../../../shared/execution-host/execution-host'

export function useActiveEmployees(hostIdOverride?: ExecutionHostId): {
  count: number
  waitingForModel: number
  readyLabel: string
} {
  const t = useTranslate()
  const selectedHostId = useSelectedPelagoHostId()
  const targetHostId = hostIdOverride ?? selectedHostId
  const bots = useSyncExternalStore(subscribeToBotChanges, readBots, () => [])
  const active = bots.filter(
    (bot) => !bot.paused && bot.hostId === targetHostId && readBotHostState(bot.hostId) === 'live'
  )
  const count = active.length
  const waitingForModel = useBotsWaitingForModel(active, targetHostId)
  const readyLabel =
    waitingForModel === 0
      ? t('pelago.quotaBar.activeBots', '{{count}} ready', { count })
      : waitingForModel === count
        ? t('pelago.connectModel.dockNone', 'Connect a model first')
        : t('pelago.connectModel.dockSome', '{{ready}} ready · {{waiting}} need a model', {
            ready: count - waitingForModel,
            waiting: waitingForModel
          })
  return { count, waitingForModel, readyLabel }
}
