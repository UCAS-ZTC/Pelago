// Non-blocking pre-send hint shown near composer image chips when the active model cannot read images.
import { AlertTriangle } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import type { AgentSessionImageInputSupport } from '../../../../../../shared/agent-session/options/protocol/agent-session-options-result'
import { isAgentInlineImagePath } from '../../../../../../shared/native-chat/input/composer/agent-inline-image-types'
import type { NativeChatComposerImageAttachment } from './native-chat-image-attachment'

/** True when at least one composer chip represents an image rather than a pending non-image file upload. */
export function hasImageInputAttachment(
  imageAttachments: readonly NativeChatComposerImageAttachment[]
): boolean {
  return imageAttachments.some(
    (attachment) =>
      attachment.pending !== true ||
      attachment.pendingName === undefined ||
      isAgentInlineImagePath(attachment.pendingName)
  )
}

export function NativeChatImageInputWarning({
  imageAttachments,
  imageInput
}: {
  imageAttachments: readonly NativeChatComposerImageAttachment[]
  imageInput?: AgentSessionImageInputSupport
}): React.JSX.Element | null {
  const t = useTranslate()
  if (imageInput !== 'unsupported' || !hasImageInputAttachment(imageAttachments)) {
    return null
  }
  return (
    <div
      role="status"
      data-native-chat-image-input-warning=""
      className="mb-1.5 flex items-center gap-1.5 px-2 text-xs text-status-warning-text"
    >
      <AlertTriangle className="size-3.5 shrink-0 text-status-warning" aria-hidden />
      <span>
        {t(
          'pelago.chat.composer.modelNoImageInput',
          "The current model can't read images. Switch to a model that supports images, or describe it in text."
        )}
      </span>
    </div>
  )
}
