// Dedicated Needs-You inbox row for an open delegation/workflow question waiting for the owner's answer.
import { MessageCircleQuestion } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useNow } from '@/lib/window-activity/use-now'
import { PelagoDelegationQuestionForm } from '@/components/pelago-org/PelagoDelegationQuestionForm'
import {
  formatDelegationQuestionReason,
  formatQuestionAskedAgo
} from '@/components/pelago-org/pelago-delegation-progress-format'
import type { PelagoDelegationQuestionRecord } from '../../../../shared/ztc-bots/pelago-delegation-question-contract'

export function PelagoNeedsYouQuestionRow({
  question,
  title,
  subtitle,
  botNameById,
  selected,
  busy,
  onFocusRow,
  onActivate,
  onAnswer
}: {
  question: PelagoDelegationQuestionRecord
  title: string
  subtitle: string
  botNameById?: ReadonlyMap<string, string>
  selected: boolean
  busy: boolean
  onFocusRow: () => void
  onActivate: () => void
  onAnswer: (questionId: string, text: string) => Promise<boolean>
}): React.JSX.Element {
  const t = useTranslate()
  const now = useNow(60_000)
  const askedAgo = formatQuestionAskedAgo(question.createdAt, now, t)
  const reason = formatDelegationQuestionReason(question, botNameById, t)
  const contextMeta = [askedAgo, reason].filter(Boolean).join(' · ')

  return (
    <li
      data-pelago-needs-you-tier="attention"
      data-pelago-needs-you-question={question.questionId}
      className={cn(
        'flex shrink-0 flex-col gap-2 rounded-md px-2.5 py-2.5 transition-colors',
        selected ? 'bg-accent/55' : 'hover:bg-muted/35'
      )}
    >
      <div className="flex min-w-0 items-start justify-between gap-2">
        <button
          type="button"
          onFocus={onFocusRow}
          onClick={onActivate}
          className="flex min-w-0 flex-1 items-start gap-2.5 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <MessageCircleQuestion
            className="mt-0.5 size-4 shrink-0 text-primary"
            aria-hidden
          />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-xs font-medium text-foreground" title={title}>
              {title}
            </span>
            {contextMeta ? (
              <span
                data-pelago-question-context=""
                className="mt-0.5 block truncate text-3xs text-muted-foreground"
                title={contextMeta}
              >
                {contextMeta}
              </span>
            ) : null}
            <span
              className="mt-0.5 block whitespace-pre-wrap break-words text-xs text-foreground/90"
              title={subtitle}
            >
              {subtitle}
            </span>
          </span>
        </button>
        <Badge variant="warning" className="shrink-0">
          {t('pelago.org.delegation.waiting.ownerAnswer', 'Waiting for your answer')}
        </Badge>
      </div>

      <div className="pl-6.5">
        <PelagoDelegationQuestionForm
          question={question}
          busy={busy}
          showDetails
          onAnswer={(text) => onAnswer(question.questionId, text)}
        />
      </div>
    </li>
  )
}
