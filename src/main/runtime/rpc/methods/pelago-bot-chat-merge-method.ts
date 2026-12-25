import { BotChatMergeContext } from '../../../../shared/rpc-contract/bots-params'
import { mergeLegacyBotChatContext } from '../../../bots/pelago-bot-chat-merge-context'
import { defineMethod, InvalidArgumentError } from '../core'
import { assertBotManagementOwner } from './bots-caller-gates'

export const BOT_CHATS_MERGE_CONTEXT_METHOD = defineMethod({
  name: 'bots.chat.mergeContext',
  permission: 'workspace',
  params: BotChatMergeContext,
  handler: async (params, context) => {
    assertBotManagementOwner(
      context,
      'Only the owner can merge historical chat context into Home Chat.'
    )
    context.runtime.bots.assertEnabled()
    const key = params.botId.toLowerCase()
    const bot =
      context.runtime.bots.list().find((entry) => entry.id === params.botId) ??
      context.runtime.bots.list().find((entry) => entry.name.toLowerCase() === key)
    if (!bot) {
      throw new InvalidArgumentError(`No bot named ${params.botId}`)
    }
    return mergeLegacyBotChatContext(context.runtime, bot, params.sourceSessionId)
  }
})
