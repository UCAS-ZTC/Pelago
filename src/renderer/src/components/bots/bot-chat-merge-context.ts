// Shared helper for merging a historical bot chat's context back into the employee's Home Chat.
import { toast } from 'sonner'
import type { Translate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { ipcOrRuntimeTargetForHostId } from '@/runtime/rpc/targets/runtime-client-target'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { isBotGroupMemberSession } from '../../../../shared/bots/bot-group'

const inFlightContextMerges = new Set<string>()

export function botChatMergeSourceSessionId(chat: BotChatTreeChat): string {
  return chat.liveSessionId ?? chat.chatId
}

export function botChatMergeKey(bot: Bot, chat: BotChatTreeChat): string {
  return `${bot.hostId}:${bot.id}:${botChatMergeSourceSessionId(chat)}`
}

export function isBotChatContextMergeInFlight(bot: Bot, chat: BotChatTreeChat): boolean {
  return inFlightContextMerges.has(botChatMergeKey(bot, chat))
}

export function canBotChatMergeContext(bot: Bot, chat: BotChatTreeChat): boolean {
  const isLiveHome = chat.origin === 'home' && !chat.closed
  const sourceSessionId = botChatMergeSourceSessionId(chat)
  return Boolean(
    !isLiveHome &&
      !chat.run &&
      bot.chatSessionId &&
      !isBotGroupMemberSession(chat.chatId) &&
      !isBotGroupMemberSession(sourceSessionId)
  )
}

export async function mergeBotChatContextIntoHome({
  bot,
  chat,
  offline,
  t
}: {
  bot: Bot
  chat: BotChatTreeChat
  offline: boolean
  t: Translate
}): Promise<void> {
  const mergeKey = botChatMergeKey(bot, chat)
  if (offline || !bot.chatSessionId || inFlightContextMerges.has(mergeKey)) {
    return
  }
  const sourceSessionId = botChatMergeSourceSessionId(chat)
  const target = ipcOrRuntimeTargetForHostId(bot.hostId)
  if (!target) {
    toast.error(t('ztc.modelSwitch.mergeContextFailed', 'Could not merge chat context'))
    return
  }
  inFlightContextMerges.add(mergeKey)
  await runWithFinally(
    async () => {
      try {
        const res = await callRuntimeRpc<{ messageCount: number; sourceTitle: string }>(
          target,
          'bots.chat.mergeContext',
          { botId: bot.id, sourceSessionId }
        )
        toast.success(
          t(
            'ztc.modelSwitch.mergeContextSuccess',
            'Merged {{count}} messages from "{{title}}" into Home Chat. They will be included on your next message.',
            { count: res.messageCount, title: res.sourceTitle }
          )
        )
      } catch (error) {
        const msg = error instanceof Error ? error.message : ''
        toast.error(
          /method_not_found|unknown method/i.test(msg)
            ? t(
                'ztc.modelSwitch.mergeUpgradeRequired',
                'This host needs an update to merge historical chat context.'
              )
            : msg || t('ztc.modelSwitch.mergeContextFailed', 'Could not merge chat context')
        )
      }
    },
    () => {
      inFlightContextMerges.delete(mergeKey)
    }
  )
}
