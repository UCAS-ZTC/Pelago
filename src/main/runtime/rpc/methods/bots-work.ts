// A bot's work record over RPC: `pelago bot work list`, and `forget` when its owner starts fresh.
import type { BotWorkListResult } from '../../../../shared/bots/bot-work-list'
import type { Bot } from '../../../../shared/bot-types'
import { BotWorkForget, BotWorkList } from '../../../../shared/rpc-contract/bots-work-params'
import { botOfSession } from '../../../bots/bot-session-tabs'
import { sameSession } from '../../../bots/bot-turn-for'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../core'
import { getContextBotCliAuth } from '../server/bot-cli-auth-tokens'
import {
  assertBotCliSelfTarget,
  assertNonBrowserNonPluginCaller,
  resolveBotForBotCliSession
} from './bots-caller-gates'

/** Transport-bound bot-cli session first, then local explicit callerSessionId; paired claims name none. */
function callerOf(callerSessionId: string | undefined, context: RpcContext): string | undefined {
  const botCliAuth = getContextBotCliAuth(context)
  const explicit =
    context.pairedDeviceId === undefined ? callerSessionId?.trim() || undefined : undefined
  if (botCliAuth !== null && botCliAuth.kind !== 'session') {
    throw new InvalidArgumentError("Run this from a bot's chat.")
  }
  if (botCliAuth?.kind === 'session') {
    if (explicit && !sameSession(botCliAuth.sessionId, explicit)) {
      throw new InvalidArgumentError(
        'callerSessionId does not match the authenticated bot session.'
      )
    }
    return context.pairedDeviceId === undefined ? botCliAuth.sessionId : undefined
  }
  return explicit
}

/** The named bot, else the one whose chat runs the command. A bot acts only on its own work; --bot
 *  is for its owner's own terminal. */
function botOf(params: { botId?: string; callerSessionId?: string }, context: RpcContext): Bot {
  const { runtime } = context
  const botCliAuth = getContextBotCliAuth(context)
  const caller = callerOf(params.callerSessionId, context)
  const callerBot = caller
    ? (botOfSession(runtime.bots, caller) ??
      (typeof runtime.bots.enabled === 'function'
        ? resolveBotForBotCliSession(runtime, caller, context.pairedDeviceId)
        : null))
    : null
  if ((botCliAuth?.kind === 'session' || caller !== undefined) && !callerBot) {
    throw new InvalidArgumentError("Run this from a bot's chat.")
  }
  if (callerBot && params.botId && params.botId !== callerBot.id) {
    throw new InvalidArgumentError('A bot can reach only its own work.')
  }
  const bot = params.botId
    ? runtime.bots.list().find((entry) => entry.id === params.botId)
    : callerBot
  if (!bot) {
    throw new InvalidArgumentError("Run this from a bot's chat, or name the bot with --bot.")
  }
  return bot
}

export const BOT_WORK_METHODS = [
  defineMethod({
    name: 'bots.work.list',
    permission: 'workspace',
    params: BotWorkList,
    handler: async (params, context): Promise<BotWorkListResult> => {
      assertNonBrowserNonPluginCaller(context, "Run this from a bot's chat.")
      context.runtime.bots.assertEnabled()
      const bot = botOf(params, context)
      return { items: await context.runtime.botWork.list(bot.id), botName: bot.name }
    }
  }),
  defineMethod({
    name: 'bots.work.forget',
    permission: 'workspace',
    params: BotWorkForget,
    handler: async (params, context) => {
      assertNonBrowserNonPluginCaller(
        context,
        'Only the owner or the bot itself can reset work history.'
      )
      context.runtime.bots.assertEnabled()
      const botCliAuth = getContextBotCliAuth(context)
      const caller = callerOf(params.callerSessionId, context)
      const callerBot = caller
        ? (botOfSession(context.runtime.bots, caller) ??
          (typeof context.runtime.bots.enabled === 'function'
            ? resolveBotForBotCliSession(context.runtime, caller, context.pairedDeviceId)
            : null))
        : null
      if ((botCliAuth?.kind === 'session' || caller !== undefined) && !callerBot) {
        throw new InvalidArgumentError("Run this from a bot's chat.")
      }
      if (callerBot) {
        assertBotCliSelfTarget(callerBot.id, context, 'A bot can only forget its own work.')
      }
      return { forgotten: caller ? await context.runtime.botWork.forget(caller) : false }
    }
  })
]
