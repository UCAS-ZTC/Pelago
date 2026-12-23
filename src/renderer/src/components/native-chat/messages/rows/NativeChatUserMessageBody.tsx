// The words of something the person said in the chat: their prompts, and their comments on items.
import { Mic } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import { NativeChatMarkdown } from '../../markdown/NativeChatMarkdown'
import { NativeChatCodeBlock } from '../../markdown/code/NativeChatCodeBlock'
import { NativeChatTextAttachments } from '../../media/text/NativeChatTextAttachments'
import { NativeChatUserMessageFold } from './NativeChatUserMessageFold'

const IM_VOICE_PREFIX_RE = /^🎤\s*\[(?:Voice|语音转写|語音轉寫)(?:\s*·\s*(\d+s))?\]\s*/u

function extractImVoicePrefix(content: string): { duration?: string; body: string } | null {
  const match = IM_VOICE_PREFIX_RE.exec(content)
  if (!match) {
    return null
  }
  const body = content.slice(match[0].length)
  return body.trim().length > 0 ? { duration: match[1], body } : null
}

export function NativeChatUserMessageBody({
  messageId,
  markdown,
  drawnMarkdown,
  structuredAttachments = false,
  runtimeContext,
  onRefolded
}: {
  messageId: string
  markdown: string
  /** A Slack message's drawn form; copy and folding keep `markdown`. */
  drawnMarkdown?: string
  structuredAttachments?: boolean
  runtimeContext?: RuntimeFileOperationArgs | null
  onRefolded?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const rawDisplay = drawnMarkdown ?? markdown
  const voice = extractImVoicePrefix(rawDisplay)
  const displayContent = voice ? voice.body : rawDisplay

  return (
    <NativeChatUserMessageFold
      messageId={messageId}
      markdown={markdown}
      onRefolded={onRefolded}
      // List numbers hang into the bubble's padding; clipping at the text edge cut them off.
      className="-mx-3.5 px-3.5"
    >
      {voice ? (
        <div
          data-pelago-im-voice-badge=""
          className="mb-1 inline-flex items-center gap-1 rounded-full border border-border/70 bg-muted/60 px-2 py-0.5 text-3xs font-medium text-muted-foreground"
        >
          <Mic className="size-3 shrink-0 text-primary" aria-hidden />
          <span>
            {voice.duration
              ? t('pelago.imBridge.voice.transcriptBadgeDuration', 'Voice · {{duration}}', {
                  duration: voice.duration
                })
              : t('pelago.imBridge.voice.transcriptBadge', 'Voice transcript')}
          </span>
        </div>
      ) : null}
      <NativeChatTextAttachments
        content={displayContent}
        structured={structuredAttachments}
        runtimeContext={runtimeContext}
        renderText={(text) => (
          <NativeChatMarkdown
            rowKey={messageId}
            data-native-chat-find-entry={messageId}
            content={text}
            variant="document"
            slackMentions={drawnMarkdown !== undefined}
            className="text-sm"
            renderCodeBlock={NativeChatCodeBlock}
          />
        )}
      />
    </NativeChatUserMessageFold>
  )
}
