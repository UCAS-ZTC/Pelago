import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import type { NativeChatComposerImageAttachment } from './native-chat-image-attachment'

/** Missing or failed images hold Send until retried or removed. */
export function nativeChatAttachImagesAgainReason(
  attachments: readonly NativeChatComposerImageAttachment[],
  t: Translate = translate
): string | null {
  const failedCount = attachments.filter((attachment) => attachment.failed === true).length
  if (failedCount > 0) {
    return failedCount === 1
      ? t(
          'pelago.uxGuards.attachmentFailedBlocksOne',
          'An attachment failed. Retry or remove it to send.'
        )
      : t(
          'pelago.uxGuards.attachmentFailedBlocksMany',
          'Some attachments failed. Retry or remove them to send.'
        )
  }
  const count = attachments.filter((attachment) => attachment.unavailableName !== undefined).length
  if (count === 0) {
    return null
  }
  return count === 1
    ? t(
        'components.native-chat.composer.removeImageToSend',
        "An image couldn't be brought back. Remove it to send."
      )
    : t(
        'components.native-chat.composer.removeImagesToSend',
        "Some images couldn't be brought back. Remove them to send."
      )
}

/** A chip still saving, failed, or to attach again has no path the agent can read yet. */
export function nativeChatImagesHoldSend(
  attachments: readonly NativeChatComposerImageAttachment[]
): boolean {
  return attachments.some(
    (attachment) =>
      attachment.pending || attachment.failed === true || attachment.unavailableName !== undefined
  )
}

export function nativeChatImageSendBlock(
  attachments: readonly NativeChatComposerImageAttachment[],
  t?: Translate
): { holdsSend: boolean; reason: string | null } {
  return {
    holdsSend: nativeChatImagesHoldSend(attachments),
    reason: nativeChatAttachImagesAgainReason(attachments, t)
  }
}
