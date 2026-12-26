import { AlertCircle, RotateCcw, X } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { basename } from '@/lib/path'
import { isNativeChatPastedImagePath } from '../../../../../../shared/native-chat/attachments/native-chat-image-label'
import { nativeChatImageNumberLabel } from '../../composer/editor/NativeChatImageReferencePill'
import type { NativeChatComposerImageAttachment } from './native-chat-image-attachment'

/** Inline error attachment pill kept in the composer strip with one-click Retry and Remove actions. */
export function NativeChatFailedAttachmentChip({
  attachment,
  number,
  onRetry,
  onRemove
}: {
  attachment: NativeChatComposerImageAttachment
  number?: number
  onRetry?: (id: string) => void
  onRemove?: (id: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const rawName = attachment.failedName ?? attachment.pendingName ?? attachment.path
  const label =
    rawName && !isNativeChatPastedImagePath(rawName)
      ? basename(rawName)
      : t('components.native-chat.composer.pastedImageLabel', 'Pasted image')
  const errorHint =
    attachment.failedReason?.trim() || t('pelago.uxGuards.attachmentFailedShort', 'Upload failed')
  const fullLabel =
    number === undefined
      ? `${label}: ${errorHint}`
      : `${nativeChatImageNumberLabel(number, t)}: ${label}: ${errorHint}`

  return (
    <div
      data-native-chat-failed-attachment={attachment.id}
      className="relative h-14 max-w-60 shrink-0"
    >
      <div
        role="group"
        aria-label={fullLabel}
        title={errorHint}
        className="flex h-full items-center gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-2"
      >
        <div className="relative flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-sm bg-muted">
          {attachment.previewUrl ? (
            <img
              src={attachment.previewUrl}
              alt={label}
              className="size-full object-cover opacity-40"
            />
          ) : null}
          <AlertCircle aria-hidden="true" className="absolute size-4 text-destructive" />
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5 text-xs">
          <span className="truncate font-medium text-foreground">{label}</span>
          <div className="flex items-center gap-1.5">
            <span className="min-w-0 truncate text-destructive">
              {t('pelago.uxGuards.attachmentFailedShort', 'Upload failed')}
            </span>
            {onRetry ? (
              <button
                type="button"
                data-native-chat-attachment-retry={attachment.id}
                onClick={() => onRetry(attachment.id)}
                className="inline-flex shrink-0 items-center gap-0.5 rounded-sm px-1 py-0.5 text-2xs font-medium text-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <RotateCcw aria-hidden="true" className="size-3" />
                <span>{t('pelago.uxGuards.attachmentRetryButton', 'Retry')}</span>
              </button>
            ) : null}
          </div>
        </div>
        {number !== undefined ? (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute bottom-0.5 left-0.5 rounded-full bg-background/85 px-1 text-3xs font-medium text-foreground tabular-nums"
          >
            #{number}
          </span>
        ) : null}
      </div>
      {onRemove ? (
        <button
          type="button"
          onClick={() => onRemove(attachment.id)}
          aria-label={t('components.native-chat.composer.removeAttachment', 'Remove attachment')}
          className="absolute -right-1.5 -top-1.5 flex size-4 items-center justify-center rounded-full border border-border bg-chat-canvas text-muted-foreground shadow-xs transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="size-3" />
        </button>
      ) : null}
    </div>
  )
}
