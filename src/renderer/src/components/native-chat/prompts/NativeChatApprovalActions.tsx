// Action button bar for `NativeChatApprovalCard`, sharing the 1s anti-misclick settle guard.
import { ChevronDown } from 'lucide-react'
import type { ActionSettleGuard } from '@/hooks/use-action-settle-guard'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  readApprovalUrl,
  URL_APPROVAL_OPEN_OPTION_ID
} from '../../../../../shared/agent-session/requests/prompts/agent-session-approval-subject'
import type { ChatApproval } from '../../../../../shared/native-chat/input/native-chat-interactive-prompt'
import { NativeChatApprovalOption } from './NativeChatApprovalOption'
import { openUrlRequestPage } from './NativeChatUrlRequest'

export type NativeChatApprovalActionsProps = {
  approval: ChatApproval
  url: string | null
  hasContext: boolean
  contentId: string
  quiet: boolean
  stacked: boolean
  wrapOptions: boolean
  newerSubject: boolean
  isSubmitting: boolean
  submittingOption?: string
  settleGuard: ActionSettleGuard
  optionLabel: (opt: ChatApproval['options'][number]) => string
  onChoose: (option: string) => void
  onOpenTerminal?: () => void
  showsQuietDetailToggle: boolean
  quietDetailOpen: boolean
  onToggleQuietDetail: () => void
}

export function NativeChatApprovalActions({
  approval,
  url,
  hasContext,
  contentId,
  quiet,
  stacked,
  wrapOptions,
  newerSubject,
  isSubmitting,
  submittingOption,
  settleGuard,
  optionLabel,
  onChoose,
  onOpenTerminal,
  showsQuietDetailToggle,
  quietDetailOpen,
  onToggleQuietDetail
}: NativeChatApprovalActionsProps) {
  const t = useTranslate()

  return (
    <div
      data-native-chat-approval-actions="true"
      data-native-chat-dock-pinned={stacked ? undefined : ''}
      className={cn(
        'flex shrink-0 flex-wrap',
        quiet ? 'gap-1.5 pl-5' : 'gap-2',
        wrapOptions && '[&>button]:h-auto [&>button]:min-h-6 [&>button]:py-1'
      )}
    >
      {approval.options.map((opt, i) => {
        const opensUrl = url !== null && opt.send === URL_APPROVAL_OPEN_OPTION_ID
        return (
          <NativeChatApprovalOption
            key={`${opt.label}-${i}`}
            label={optionLabel(opt)}
            primary={i === 0 && !approval.neutralOptions}
            describedBy={hasContext ? contentId : undefined}
            urlRequest={url !== null}
            quiet={quiet}
            disabled={newerSubject || isSubmitting || (opensUrl && readApprovalUrl(url) === null)}
            guarded={settleGuard.guarded}
            blocked={settleGuard.blockedFeedback}
            sending={isSubmitting && opt.send === submittingOption}
            onKeyDown={settleGuard.guardKeyDown}
            onClick={settleGuard.guardClick(() => {
              if (opensUrl) {
                openUrlRequestPage(url)
              }
              onChoose(opt.send)
            })}
          />
        )
      })}
      {approval.options.length === 0 && onOpenTerminal ? (
        <button
          type="button"
          onClick={onOpenTerminal}
          className={cn(
            'rounded-md bg-primary text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            quiet ? 'h-6 px-2.5 text-xs font-medium' : 'px-4 py-1.5 text-sm font-semibold'
          )}
        >
          {t('components.native-chat.question.openTerminal', 'Answer in terminal')}
        </button>
      ) : null}
      {showsQuietDetailToggle ? (
        <button
          type="button"
          aria-expanded={quietDetailOpen}
          onClick={onToggleQuietDetail}
          className="inline-flex h-6 items-center gap-0.5 rounded-md px-1.5 text-xs font-medium text-chat-foreground-faint transition-colors hover:bg-chat-foreground/5 hover:text-chat-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {t('components.native-chat.notices.details', 'Details')}
          <ChevronDown
            className={cn('size-3.5', quietDetailOpen && 'rotate-180')}
            aria-hidden
          />
        </button>
      ) : null}
    </div>
  )
}
