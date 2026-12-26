// Live IM turn reply delivery helper with Feishu thread-rebind, Telegram continuity & Cloud TTS voice reply.
import type { ImBridgeChannelId } from '../../shared/im-bridge/im-bridge-schemas'
import { getHostCloudTtsService } from '../speech/tts/cloud-tts-service'
import type { FeishuTopicSessionRouter } from './feishu-topic-isolation'
import type { ImBridgeChannelTransports } from './im-bridge-channel-transports'
import { sanitizeImInlineText } from './im-bridge-command-format'
import { isSilentReplySentinel, type TelegramGroupContinueGuard } from './telegram-group-guard'

export type VoiceReplySynthesizer = (input: {
  text: string
}) => Promise<{ bytes: Uint8Array; mimeType: string; fileName: string } | null>

export async function deliverRuntimeImTurnReply(
  deps: {
    transports: ImBridgeChannelTransports
    topicRouter?: FeishuTopicSessionRouter
    telegramGroupGuard?: TelegramGroupContinueGuard
    synthesizeVoiceReply?: VoiceReplySynthesizer
  },
  input: {
    channel: ImBridgeChannelId
    dmChatId: string
    replyToMessageId?: string
    replyInThread?: boolean
    botName: string
    text: string
    failed?: boolean
    plainTextFallback?: boolean
  }
): Promise<void> {
  const safeBot = sanitizeImInlineText(input.botName, 48) || 'Agent'
  const msgId = await deps.transports.sendTextOrMarkdown({
    channel: input.channel,
    dmChatId: input.dmChatId,
    replyToMessageId: input.replyToMessageId,
    replyInThread: input.replyInThread,
    ...(deps.topicRouter
      ? {
          onFeishuThreadCreated: (cid: string, pMsgId: string, tid: string) => {
            deps.topicRouter!.rebindMessageToTopic(cid, pMsgId, tid)
          }
        }
      : {}),
    ...(deps.telegramGroupGuard
      ? {
          onTelegramReplySent: (cid: string) => {
            deps.telegramGroupGuard!.recordBotReply(cid)
          }
        }
      : {}),
    ...(input.plainTextFallback ? {} : { title: input.failed ? `${safeBot} · Error` : safeBot }),
    text: input.text,
    markdown: !input.plainTextFallback,
    template: input.failed ? 'red' : 'blue'
  })
  if (!msgId) {
    if (isSilentReplySentinel(input.text)) {
      return
    }
    throw new Error(`Channel "${input.channel}" transport is not connected.`)
  }
  if (!input.failed && !input.plainTextFallback && !isSilentReplySentinel(input.text)) {
    const synth =
      deps.synthesizeVoiceReply ?? ((i) => getHostCloudTtsService().synthesizeForImVoiceReply(i))
    const voice = await synth({ text: input.text }).catch(() => null)
    if (voice) {
      await deps.transports
        .sendMedia({
          channel: input.channel,
          dmChatId: input.dmChatId,
          replyToMessageId: input.replyToMessageId,
          kind: 'file',
          bytes: voice.bytes,
          fileName: voice.fileName,
          mediaType: voice.mimeType
        })
        .catch(() => undefined)
    }
  }
}
