// The buttons under a proposed workflow. Nothing runs by itself before one of them is pressed.
import { useEffect, useRef, useState } from 'react'
import { Check, FlaskConical, Loader2, PencilLine } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useActionSettleGuard } from '@/hooks/use-action-settle-guard'
import { useTranslate } from '@/i18n/use-translate'
import { PelagoWorkflowChangeBox } from './PelagoWorkflowChangeBox'
import { usesOwnTools } from './pelago-workflow-own-tools'
import type { WorkflowDraftCard } from './use-workflow-draft-card'

function DiscardQuestion({
  busy,
  onKeep,
  onDiscard
}: {
  busy: boolean
  onKeep: () => void
  onDiscard: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const keep = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    keep.current?.focus()
  }, [])
  return (
    <div
      role="group"
      aria-label={t('pelago.workflows.discardQuestion', 'Drop this plan?')}
      className="flex w-full flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/30 px-2.5 py-2"
    >
      <p className="min-w-0 text-xs text-foreground">
        {t('pelago.workflows.discardQuestion', 'Drop this plan?')}
      </p>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          ref={keep}
          type="button"
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={onKeep}
        >
          {t('pelago.workflows.keep', 'Keep it')}
        </Button>
        <Button type="button" size="sm" variant="destructive" disabled={busy} onClick={onDiscard}>
          {busy ? (
            <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
          ) : null}
          {t('pelago.workflows.discard', 'Drop it')}
        </Button>
      </div>
    </div>
  )
}

export function PelagoWorkflowDraftAnswers({
  card,
  offline = false,
  trialRunning,
  asksEveryCall,
  onTry,
  inChat = false
}: {
  card: WorkflowDraftCard
  offline?: boolean
  trialRunning: boolean
  /** The strict mode, in which a yes to the plan covers no call; null while that is not known. */
  asksEveryCall: boolean | null
  onTry: () => void
  /** The wish goes into the chat the card stands in, so nobody else has to be at work. */
  inChat?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const [asking, setAsking] = useState<'change' | 'discard' | null>(null)
  const { draft, busy, contact } = card
  const off = offline || busy !== null
  const scheduled = draft.plan.schedule !== null
  const canAsk = inChat || contact !== null
  const buttons = useRef<HTMLDivElement>(null)
  const settleGuard = useActionSettleGuard({
    resetKey: `${draft.pipelineId}:${draft.revision}`,
    enabled: !off
  })
  const close = (): void => {
    setAsking(null)
    // The button that opened the box is there again only after the next paint.
    requestAnimationFrame(() => buttons.current?.querySelector('button')?.focus())
  }

  if (asking === 'change') {
    return (
      <PelagoWorkflowChangeBox
        employeeName={contact?.name ?? t('pelago.workflows.theEmployee', 'the employee')}
        busy={busy === 'change'}
        onSend={card.askForChange}
        onClose={close}
      />
    )
  }
  if (asking === 'discard') {
    return (
      <DiscardQuestion
        busy={busy === 'discard'}
        onKeep={close}
        onDiscard={() => void card.discard()}
      />
    )
  }
  return (
    <div ref={settleGuard.containerRef} className="flex w-full min-w-0 flex-col gap-2">
      {usesOwnTools(draft.plan) ? (
        <p data-workflow-tool-consent="" className="text-xs leading-relaxed text-foreground">
          {asksEveryCall === null
            ? t(
                'pelago.workflows.consent.unknown',
                'This workflow uses the tools of your own that are listed above.'
              )
            : asksEveryCall
              ? t(
                  'pelago.workflows.consent.strict',
                  'Your approval settings are strict, so you are still asked before every single use of the tools listed above. A run waits until you answer.'
                )
              : t(
                  'pelago.workflows.consent.covered',
                  'Once you confirm, this workflow may use the tools listed above without asking you each time. Other tools still ask first.'
                )}
        </p>
      ) : null}
      {card.changeAsked ? (
        <p role="status" className="text-xs text-muted-foreground">
          {t(
            'pelago.workflows.change.waiting',
            'Your changes were passed on. The new plan replaces this one when it is ready.'
          )}
        </p>
      ) : null}
      <div ref={buttons} className="flex min-w-0 flex-wrap items-center gap-1.5">
        <Button
          type="button"
          size="sm"
          disabled={off}
          aria-disabled={settleGuard.guarded || undefined}
          data-action-guarded={settleGuard.guarded ? 'true' : undefined}
          data-action-blocked={settleGuard.blockedFeedback ? 'true' : undefined}
          onKeyDown={settleGuard.guardKeyDown}
          onClick={settleGuard.guardClick(() => void card.confirm())}
        >
          {busy === 'confirm' ? (
            <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
          ) : (
            <Check className="size-3.5" aria-hidden />
          )}
          {scheduled
            ? t('pelago.workflows.confirm', 'Confirm and switch on')
            : t('pelago.workflows.confirmSave', 'Confirm and save')}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={off || trialRunning}
          onClick={onTry}
        >
          {busy === 'trial' ? (
            <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
          ) : (
            <FlaskConical className="size-3.5" aria-hidden />
          )}
          {card.trialRunId
            ? t('pelago.workflows.tryAgain', 'Try it once more')
            : t('pelago.workflows.tryOnce', 'Try it once first')}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={off || !canAsk}
          onClick={() => setAsking('change')}
        >
          <PencilLine className="size-3.5" aria-hidden />
          {t('pelago.workflows.askChange', 'Ask for changes')}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost-muted"
          disabled={off}
          onClick={() => setAsking('discard')}
        >
          {t('pelago.workflows.discard', 'Drop it')}
        </Button>
      </div>
      <p className="text-2xs leading-relaxed text-muted-foreground">
        {offline
          ? t(
              'pelago.workflows.offline',
              'This computer is not connected right now. You can answer once it is back.'
            )
          : scheduled
            ? t(
                'pelago.workflows.beforeConfirm',
                'Nothing runs by itself before you confirm. A trial does the work once and starts no schedule.'
              )
            : t(
                'pelago.workflows.beforeSave',
                'It has no set time: it runs when you start it. A trial does the work once.'
              )}
      </p>
    </div>
  )
}
