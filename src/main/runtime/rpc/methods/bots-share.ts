// Sharing a bot by link: build the candidate, publish it, move or stop the bot's one link.
import type { Bot } from '../../../../shared/bot-types'
import { botPackageName } from '../../../../shared/bots/bot-share-status'
import {
  BotSharePartView,
  BotSharePublish,
  BotSharePrepare,
  BotShareStatusParams,
  BotShareStop
} from '../../../../shared/rpc-contract/bots-share-params'
import type { OrcaRuntimeService } from '../../orca-runtime'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../core'
import { getContextBotCliAuth } from '../server/bot-cli-auth-tokens'
import {
  assertBotCliSelfTarget,
  assertNonBrowserNonPluginCaller
} from './bots-caller-gates'

export const BOT_SHARE_UNKNOWN_CALLER = 'Share a bot from Orca or its `orca` CLI.'

/** Anyone who can reach the bot through Orca (a desktop window, a paired desktop/mobile, or a bot's own CLI)
 *  may share; missing callers, browser-paired clients, and plugins are refused. */
export function assertTrustedCaller(context: RpcContext): void {
  context.runtime.bots.assertEnabled()
  assertNonBrowserNonPluginCaller(context, BOT_SHARE_UNKNOWN_CALLER)
}

function authorizedBot(context: RpcContext, botId: string): Bot {
  assertTrustedCaller(context)
  assertBotCliSelfTarget(botId, context, 'A bot can only share itself.')
  return botOf(context.runtime, botId)
}

function botOf(runtime: OrcaRuntimeService, botId: string): Bot {
  const bot = runtime.bots.list().find((entry) => entry.id === botId)
  if (!bot) {
    throw new InvalidArgumentError('No such bot.')
  }
  return bot
}

export const BOT_SHARE_METHODS = [
  defineMethod({
    name: 'bots.share.prepare',
    permission: 'workspace',
    params: BotSharePrepare,
    handler: async (
      { botId, setupNote, last, localOnly, skillsSession, reuseSkills, ...selection },
      context
    ) =>
      (await context.runtime.botShares()).prepare(authorizedBot(context, botId), selection, {
        setupNote,
        last,
        localOnly,
        session: skillsSession,
        reuseSkills
      })
  }),
  defineMethod({
    name: 'bots.share.publish',
    permission: 'workspace',
    params: BotSharePublish,
    handler: async ({ botId, candidateId, setupNote = '', link }, context) => {
      const bot = authorizedBot(context, botId)
      const shares = await context.runtime.botShares()
      return link
        ? shares.update(bot, candidateId, setupNote, link)
        : shares.publish(bot, candidateId, setupNote)
    }
  }),
  defineMethod({
    name: 'bots.share.view',
    permission: 'workspace',
    params: BotSharePartView,
    handler: async ({ botId, candidateId, part }, context) => ({
      files: await (
        await context.runtime.botShares()
      ).view(authorizedBot(context, botId), candidateId, part)
    })
  }),
  defineMethod({
    name: 'bots.share.stop',
    permission: 'workspace',
    params: BotShareStop,
    handler: async ({ shareId, botId }, context) => {
      assertTrustedCaller(context)
      const botCliAuth = getContextBotCliAuth(context)
      if (botCliAuth !== null) {
        if (!botId) {
          throw new InvalidArgumentError('A bot can only stop its own share link.')
        }
        assertBotCliSelfTarget(botId, context, 'A bot can only stop its own share link.')
        const shares = await context.runtime.botShares()
        const listed = await shares.list(context.runtime.bots.list(), botId)
        const ownsShare =
          listed.status === 'ok' &&
          listed.value.some((share) => share.id === shareId && share.name === botPackageName(botId))
        if (!ownsShare) {
          throw new InvalidArgumentError('A bot can only stop its own share link.')
        }
        return shares.stop(shareId, botId)
      }
      return (await context.runtime.botShares()).stop(shareId, botId)
    }
  }),
  defineMethod({
    name: 'bots.share.status',
    permission: 'workspace',
    params: BotShareStatusParams,
    // Every live bot link the owner has; botShareStatusOf reads one bot's from it.
    handler: async ({ botId }, context) => {
      assertTrustedCaller(context)
      return (await context.runtime.botShares()).list(context.runtime.bots.list(), botId)
    }
  })
]
