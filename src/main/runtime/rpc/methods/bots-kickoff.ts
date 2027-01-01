import { BotChat, BotChatSend } from '../../../../shared/rpc-contract/bots-params'
import type { Bot } from '../../../../shared/bot-types'
import { botFirstKickoff } from '../../../../shared/bots/bot-import'
import { releaseReplacedHomes } from '../../../bots/bot-home-chat-name'
import { retryBotKickoff } from '../../../bots/bot-kickoff-retry'
import { BotSendRejectedError, BotSessionRefusedError } from '../../../bots/bot-session-refused-error'
import { requireStructuredHost, runtimeBotChats } from '../../../bots/bot-chat-session'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../core'
import { typedByOf } from '../callers/rpc-caller-typed-by'
import { assertBotManagementOwner, localDesktopOwnerOnly } from './bots-caller-gates'

/** A kickoff retry reads each send's fingerprint first, and the chat from its start only once that
 *  shows Orca's kickoff (and, on Try again, the owner's sends to check none reached the agent).
 *  Naming every send keeps a refused one that left no row. */
function kickoffReads(runtime: RpcContext['runtime']) {
  const reads = async (id: string) => (await requireStructuredHost(runtime)).journalReads(id)
  return {
    fingerprints: async (id: string) => (await reads(id)).sendFingerprints(),
    snapshot: async (id: string, sends: readonly string[]) =>
      (
        await (
          await reads(id)
        ).operationWindow({
          afterSequence: 0,
          operationIds: sends,
          withoutToolOutput: true
        })
      ).snapshot
  }
}

export async function sendOfferKickoff(runtime: RpcContext['runtime'], bot: Bot) {
  if (!bot.firstRun) {
    return
  }
  runtime.bots.assertEnabled()
  if (bot.chatSessionId && (await kickoffReads(runtime).fingerprints(bot.chatSessionId)).length) {
    return
  }
  const { outcome } = await runtimeBotChats(runtime).sendToChat(
    bot.id,
    botFirstKickoff(bot),
    'bot-created'
  )
  if (outcome.kind === 'refused') {
    throw new BotSessionRefusedError(bot.agent, outcome.refusal)
  }
}

export const BOT_KICKOFF_METHODS = [
  defineMethod({
    name: 'bots.chat.open',
    permission: 'workspace',
    params: BotChat,
    handler: async (params, context) => {
      assertBotManagementOwner(context, 'Only the owner can open a bot chat.')
      const { runtime } = context
      runtime.bots.assertEnabled()
      const chats = runtimeBotChats(runtime)
      const current = () => runtime.bots.list().find((entry) => entry.id === params.botId)
      // Under the Chat's lock, a Home replaced before replaced Homes were renamed is renamed too.
      const sessionId = await chats.withChat(params.botId, async (id) => {
        const opened = current()
        if (opened) {
          await releaseReplacedHomes(await requireStructuredHost(runtime), opened)
        }
        return id
      })
      // The bot's page opens this, at launch too: a kickoff that ended silent gets its one retry.
      const bot = current()
      if (bot) {
        void retryBotKickoff(bot, {
          ...kickoffReads(runtime),
          send: (botId) => chats.sendToChat(botId, botFirstKickoff(bot), 'bot-created')
        }).catch((error: unknown) => console.warn('[bots] first-run kickoff retry failed:', error))
      }
      return { sessionId }
    }
  }),
  defineMethod({
    name: 'bots.chat.send',
    permission: 'workspace',
    params: BotChatSend,
    handler: async (params, context) => {
      localDesktopOwnerOnly(
        context,
        'Only the local desktop owner can send direct messages to a bot chat from Pelago.'
      )
      const { runtime } = context
      runtime.bots.assertEnabled()
      const bot = runtime.bots.list().find((entry) => entry.id === params.botId)
      if (!bot) {
        throw new InvalidArgumentError('bot_not_found')
      }
      if (bot.paused) {
        throw new InvalidArgumentError(`Bot "${bot.name}" is paused. Resume it first.`)
      }
      const chats = runtimeBotChats(runtime)
      const delivered = await chats.sendToChat(
        bot.id,
        params.text,
        undefined,
        {
          // "60 people now, not 40", said on the home page, waited until everything was made for 40. There is no card
          // here to send at once, as in the chat itself.
          delivery: 'now',
          beforeDelivery: () => {
            const live = runtime.bots.list().find((entry) => entry.id === bot.id)
            if (!live) {
              throw new InvalidArgumentError('bot_not_found')
            }
            if (live.paused) {
              throw new InvalidArgumentError(`Bot "${live.name}" is paused. Resume it first.`)
            }
            return true
          }
        },
        {
          ensureVisible: true,
          // As the chat's own box marks it, or a file the owner names here would have to be asked for again.
          ...(params.ownWords ? { typedBy: typedByOf(context) } : {}),
          onOpened: async (opened) => {
            await releaseReplacedHomes(await requireStructuredHost(runtime), opened)
          }
        }
      )
      if (delivered.outcome.kind === 'refused') {
        throw new BotSessionRefusedError(bot.agent, delivered.outcome.refusal)
      }
      if (
        delivered.outcome.kind === 'sent' &&
        delivered.outcome.submission?.dispatchState === 'rejected'
      ) {
        const { reason, rejection } = delivered.outcome.submission
        const words = reason || 'Message delivery was rejected by the bot session.'
        throw rejection
          ? new BotSendRejectedError(words, rejection)
          : new InvalidArgumentError(words)
      }
      return { sessionId: delivered.sessionId }
    }
  }),
  defineMethod({
    name: 'bots.kickoff.retry',
    permission: 'workspace',
    params: BotChat,
    // A new bot's Try again: its first turn ended without a word.
    handler: async (params, context) => {
      assertBotManagementOwner(context, 'Only the owner can retry bot kickoff.')
      const { runtime } = context
      runtime.bots.assertEnabled()
      const bot = runtime.bots.list().find((entry) => entry.id === params.botId)
      if (!bot) {
        throw new InvalidArgumentError('bot_not_found')
      }
      const chats = runtimeBotChats(runtime)
      const retried = await retryBotKickoff(
        bot,
        {
          ...kickoffReads(runtime),
          send: (botId) => chats.sendToChat(botId, botFirstKickoff(bot), 'bot-created')
        },
        true
      )
      return { retried }
    }
  })
]
