// Side effects when an employee is paused: drop unread requests, notify org/pipelines, and settle rooms.
import type { Bot } from '../../../../shared/bot-types'
import type { OrcaRuntimeService } from '../../orca-runtime'
import { dropUnreadBotRequests } from './orchestration/messaging/bot-request-outcome'

/** Notifies org, pipelines, unread mail, and group rooms after an employee is paused. */
export async function handleBotPausedEffects(
  runtime: OrcaRuntimeService,
  bot: Pick<Bot, 'id' | 'name'>
): Promise<void> {
  await dropUnreadBotRequests(runtime, bot.id, 'paused')
  await Promise.resolve(runtime.pelagoOrg.onBotUnavailable(bot.id, `${bot.name} was paused.`)).catch(
    (error: unknown) => {
      console.warn('[bots] pelagoOrg.onBotUnavailable failed on pause:', error)
    }
  )
  runtime.pelagoPipelines.onBotUnavailable(bot.id, `${bot.name} was paused.`)
  void import('../../../bots/bot-group-runtime')
    .then(({ settleBotGroupPausedBot }) => settleBotGroupPausedBot(runtime, bot.id))
    .catch(() => undefined)
}
