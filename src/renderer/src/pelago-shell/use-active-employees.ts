// Employees of the selected host for the status strips, and whether they have a model to work with.
import { useSyncExternalStore } from 'react'
import { useBotsWaitingForModel } from '@/components/bots/use-bots-waiting-for-model'
import { useSelectedPelagoHostId } from '@/components/ztc-dashboard/use-pelago-host-selection'
import { useTranslate } from '@/i18n/use-translate'
import { readBotHostState, readBots, subscribeToBotChanges } from '@/lib/bot-catalog-snapshot'

export function useActiveEmployees(): {
  count: number
  waitingForModel: number
  readyLabel: string
} {
  const t = useTranslate()
  const selectedHostId = useSelectedPelagoHostId()
  const bots = useSyncExternalStore(subscribeToBotChanges, readBots, () => [])
  const active = bots.filter(
    (bot) =>
      !bot.paused && bot.hostId === selectedHostId && readBotHostState(bot.hostId) === 'live'
  )
  const count = active.length
  const waitingForModel = useBotsWaitingForModel(active, selectedHostId)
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
