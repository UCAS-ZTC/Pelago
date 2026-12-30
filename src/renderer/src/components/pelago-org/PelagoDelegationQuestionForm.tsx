// Reusable inline answer control (option buttons + text input) for owner-facing delegation questions.
import { useState, type FormEvent } from 'react'
import { Send } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoDelegationQuestionRecord } from '../../../../shared/ztc-bots/pelago-delegation-question-contract'

export function PelagoDelegationQuestionForm({
  question,
  busy,
  onAnswer,
  showDetails = false
}: {
  question: PelagoDelegationQuestionRecord
  busy: boolean
  onAnswer: (text: string) => Promise<boolean> | void
  showDetails?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const [draft, setDraft] = useState('')

  const submitAnswer = async (raw: string) => {
    const text = raw.trim()
    if (!text || busy) {
      return
    }
    const ok = await onAnswer(text)
    if (ok !== false) {
      setDraft('')
    }
  }

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    void submitAnswer(draft)
  }

  return (
    <div
      data-pelago-question-form={question.questionId}
      className="flex w-full min-w-0 flex-col gap-1.5"
    >
      {question.readExternalContent ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant="warning" data-pelago-question-external-badge="">
            {t(
              'pelago.org.delegation.question.externalContentBadge',
              'Includes external content'
            )}
          </Badge>
        </div>
      ) : null}

      {question.options.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {question.options.map((opt, idx) => (
            <Button
              key={`${idx}:${opt}`}
              type="button"
              size="xs"
              variant="outline"
              disabled={busy}
              data-pelago-question-option={opt}
              onClick={() => void submitAnswer(opt)}
            >
              <span>{opt}</span>
            </Button>
          ))}
        </div>
      ) : null}

      <form onSubmit={handleSubmit} className="flex min-w-0 items-center gap-1.5">
        <Input
          density="compact"
          value={draft}
          disabled={busy}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={t(
            'pelago.org.delegation.question.inputPlaceholder',
            'Type your answer so they can continue…'
          )}
          aria-label={t('pelago.org.delegation.question.inputLabel', 'Answer this question')}
          data-pelago-question-input={question.questionId}
          className="min-w-0 flex-1"
        />
        <Button
          type="submit"
          size="xs"
          disabled={busy || draft.trim().length === 0}
          data-pelago-question-submit={question.questionId}
        >
          <Send className="size-3" aria-hidden />
          <span>{t('pelago.org.delegation.question.sendButton', 'Answer')}</span>
        </Button>
      </form>

      {showDetails ? (
        <details className="min-w-0 text-3xs text-muted-foreground">
          <summary className="cursor-pointer select-none">
            {t('ztc.org.proposals.rawRecord', 'Raw record (for troubleshooting)')}
          </summary>
          <div className="mt-1 font-mono break-all select-text">
            {[question.questionId, question.delegationId, question.pipelineRunId]
              .filter(Boolean)
              .join(' \u00b7 ')}
          </div>
        </details>
      ) : null}
    </div>
  )
}
