import type { Bot } from '../../../shared/bot-types'
import type { BotModelSyncWarning } from '../../../shared/bots/bot-model-sync'
import type { ExecutionHostId } from '../../../shared/execution-host/execution-host'
import { applyBotUpdates, type BotCreateParams, type BotUpdateParams } from '../../../shared/rpc-contract/bots-params'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { publishBots as publish, readHostBots, stampBotHost } from './bot-catalog-snapshot'
import { beginBotHostUpdate, refreshBotHost } from './bot-host-refresh'
import { botHostTarget, callBotRpc, type BotRef } from './bot-hosts'
import { showModelSyncWarning } from './bot-model-sync-warning'

type BotRpcOptions = Parameters<typeof callRuntimeRpc>[3]

/** Makes the bot on `hostId`; it answers stamped with that host, so calls about it go there. */
export async function createBot(
  hostId: ExecutionHostId,
  params: BotCreateParams,
  options?: BotRpcOptions
): Promise<Bot> {
  const target = botHostTarget(hostId)
  const { bot } = await callRuntimeRpc<{ bot: Bot }>(target, 'bots.create', params, options)
  await refreshBotHost(hostId)
  return stampBotHost(hostId, bot)
}

/** Shown at once, so a second change made before the first lands builds on it. */
export async function updateBot(target: BotRef, updates: BotUpdateParams['updates']): Promise<Bot> {
  const { hostId } = target
  publish(
    readHostBots(hostId).map((entry) =>
      entry.id === target.id ? applyBotUpdates(entry, updates) : entry
    ),
    undefined,
    hostId
  )
  const endUpdate = beginBotHostUpdate(hostId)
  try {
    const { bot, modelSyncWarning } = await callBotRpc<{ bot: Bot; modelSyncWarning?: BotModelSyncWarning }>(target, 'bots.update', {
      botId: target.id,
      updates
    })
    if (modelSyncWarning) {
      showModelSyncWarning(target, modelSyncWarning)
    }
    return stampBotHost(hostId, bot)
  } finally {
    await endUpdate()
  }
}
