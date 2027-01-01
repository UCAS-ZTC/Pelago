import type { Bot } from '../../../../shared/bot-types'
import { botOfSession } from '../../../bots/bot-session-tabs'
import { sameSession } from '../../../bots/bot-turn-for'
import { InvalidArgumentError, type RpcContext } from '../core'
import { getContextBotCliAuth } from '../server/bot-cli-auth-tokens'
import { resolveBotForBotCliSession } from './bots-caller-gates'

/** The bot `botId` names, else the calling chat's (transport bot-cli auth first, then explicit session
 *  on this host); a paired client's session claim names none. */
export function namedOrCallerBot(
  params: { botId?: string; callerSessionId?: string },
  context: Pick<RpcContext, 'runtime' | 'pairedDeviceId'>
): { bot: Bot; caller: string | undefined; callerBot: Bot | null } {
  const { runtime } = context
  runtime.bots.assertEnabled()
  const botCliAuth = getContextBotCliAuth(context)
  if (botCliAuth !== null && botCliAuth.kind !== 'session') {
    throw new InvalidArgumentError("Run this from a bot's chat.")
  }
  const explicit =
    context.pairedDeviceId === undefined ? params.callerSessionId?.trim() || undefined : undefined
  if (botCliAuth?.kind === 'session' && explicit && !sameSession(botCliAuth.sessionId, explicit)) {
    throw new InvalidArgumentError('callerSessionId does not match the authenticated bot session.')
  }
  const caller =
    botCliAuth?.kind === 'session'
      ? context.pairedDeviceId === undefined
        ? botCliAuth.sessionId
        : undefined
      : explicit
  const callerBot = caller
    ? (botOfSession(runtime.bots, caller) ??
      (typeof runtime.bots.enabled === 'function'
        ? resolveBotForBotCliSession(runtime, caller, context.pairedDeviceId)
        : null))
    : null
  if ((botCliAuth?.kind === 'session' || caller !== undefined) && !callerBot) {
    throw new InvalidArgumentError("Run this from a bot's chat.")
  }
  const bot = params.botId
    ? runtime.bots.list().find((entry) => entry.id === params.botId)
    : callerBot
  if (!bot) {
    throw new InvalidArgumentError(
      params.botId ? 'bot_not_found' : "Run this from a bot's chat, or name the bot with --bot."
    )
  }
  return { bot, caller, callerBot }
}
