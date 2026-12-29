import { ShieldAlert } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'

export type NativeChatApprovalTypingGuardCue = 'typing' | 'redirect'

/**
 * Non-intrusive visual cue shown above an approval card while the user is actively typing in the
 * composer so keyboard focus stays in the composer and Enter sends/redirects safely.
 */
export function NativeChatApprovalTypingGuardBanner({
  cue,
  onFocusApproval
}: {
  cue: NativeChatApprovalTypingGuardCue
  onFocusApproval?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const message =
    cue === 'typing'
      ? t(
          'pelago.uxGuards.approvalTypingGuardCue',
          'Approval waiting — keep typing; pressing Enter sends your message without approving.'
        )
      : t(
          'pelago.uxGuards.approvalRedirectCue',
          'Approval waiting — press Enter to send new instructions, or choose an option below.'
        )
  return (
    <div
      role="status"
      aria-live="polite"
      data-native-chat-approval-typing-guard={cue}
      className="mx-auto mb-1.5 flex w-full max-w-(--chat-content-max-width) flex-wrap items-center justify-between gap-2 px-3 sm:px-4"
    >
      <div className="flex min-w-0 flex-1 items-center gap-2 rounded-md border border-border bg-muted/40 px-2.5 py-1.5 text-xs text-muted-foreground">
        <ShieldAlert aria-hidden="true" className="size-3.5 shrink-0 text-chat-warning" />
        <span className="min-w-0 flex-1 leading-snug text-foreground">{message}</span>
        {onFocusApproval ? (
          <button
            type="button"
            onClick={onFocusApproval}
            className="shrink-0 rounded-sm px-1.5 py-0.5 text-xs font-medium text-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {t('pelago.uxGuards.approvalReviewAction', 'Review approval')}
          </button>
        ) : null}
      </div>
    </div>
  )
}
