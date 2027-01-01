// Interactive action buttons for Home Briefing & live dashboard cards (including Engineering review & delegation decisions).
import { useContext, useState } from 'react'
import { Check, Code2, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import { ConfirmationDialogContext } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { runWithFinally } from '@/lib/run-with-finally'
import { actOnPelagoDelegationRpc } from '@/components/pelago-org/pelago-org-client'
import {
  cameUnderTheClick,
  correctedReportOf,
  reportCorrectedWords,
  shownCorrectionOf
} from '@/components/pelago-org/pelago-report-correction'
import { askAboutOpenParts } from '@/components/pelago-org/PelagoMatterStopQuestions'
import { openPartsOfRefusal } from '@/components/pelago-org/pelago-matter-stop-words'
import { openWorktreeDiffInEngineeringMode } from '@/pelago-shell/pelago-engineering-review-jump'
import type { PelagoCodeDeliverySummary } from '../../../../shared/ztc-bots/pelago-code-delivery-contract'
import type { ZtcCardAction, ZtcCardRecord } from '../../../../shared/ztc-cards/ztc-card-types'
import { executeZtcCardAction, type ZtcCardsRuntimeTarget } from './ztc-cards-client'

export function ZtcCardActionButtons({
  card,
  actions,
  context,
  target,
  onActionCompleted
}: {
  card: Pick<ZtcCardRecord, 'cardId' | 'ownerBotId'>
  actions: readonly ZtcCardAction[]
  context?: Record<string, unknown>
  target?: ZtcCardsRuntimeTarget
  onActionCompleted?: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const confirm = useContext(ConfirmationDialogContext)
  const actionSignature = `${card.cardId}:${actions.map((a) => `${a.id}:${a.kind}`).join(',')}`
  const [prevSignature, setPrevSignature] = useState(actionSignature)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [reworkOpenId, setReworkOpenId] = useState<string | null>(null)
  const [reworkNote, setReworkNote] = useState('')
  const [feedback, setFeedback] = useState<{ text: string; isError: boolean } | null>(null)

  if (prevSignature !== actionSignature) {
    setPrevSignature(actionSignature)
    setConfirmId(null)
    setReworkOpenId(null)
    setReworkNote('')
    setFeedback(null)
  }

  const isLocalHost = !target || target.kind === 'local'
  const isServerDirectiveCard = /^directive-/i.test(card.cardId)
  const visibleActions = actions.filter((a) => {
    if (a.kind === 'review_worktree') {
      return isLocalHost && isServerDirectiveCard
    }
    if (a.kind === 'delegation_decision') {
      return isServerDirectiveCard
    }
    return true
  })
  if (visibleActions.length === 0) {
    return null
  }

  const runReviewWorktree = async (action: ZtcCardAction) => {
    if (!action.worktreeId) {
      return
    }
    setBusyId(action.id)
    setFeedback(null)
    await runWithFinally(
      async () => {
        const delivery: PelagoCodeDeliverySummary = {
          worktreeId: action.worktreeId!,
          ...(action.repoId ? { repoId: action.repoId } : {}),
          branch: action.branch ?? '',
          ...(action.baseRef ? { baseRef: action.baseRef } : {}),
          changedFileCount: 0,
          addedLines: 0,
          removedLines: 0,
          files: [],
          checks: [],
          collectedAt: new Date().toISOString()
        }
        const opened = await openWorktreeDiffInEngineeringMode({
          codeDelivery: delivery,
          bindBotId: action.botId ?? card.ownerBotId
        })
        if (!opened) {
          const msg = t(
            'pelago.org.delegation.reviewWorktreeUnavailable',
            'Isolated code branch is no longer available locally.'
          )
          setFeedback({ text: msg, isError: true })
          toast.error(msg)
        }
      },
      () => setBusyId(null)
    )
  }

  const runDelegationDecision = async (action: ZtcCardAction, reworkFeedback?: string) => {
    if (!action.delegationId || !action.decision) {
      return
    }
    const shown = action.decision === 'accept' ? shownCorrectionOf(action) : null
    if (shown && cameUnderTheClick(action.delegationId, shown)) {
      setFeedback({ text: reportCorrectedWords(t), isError: false })
      return
    }
    setBusyId(action.id)
    setFeedback(null)
    let wentBack = false
    await runWithFinally(
      async () => {
        try {
          const params = {
            delegationId: action.delegationId!,
            action: action.decision!,
            ...(reworkFeedback?.trim() ? { feedback: reworkFeedback.trim() } : {}),
            ...(shown ? { reportVersion: shown.version } : {})
          }
          await actOnPelagoDelegationRpc(params, target).catch(async (error: unknown) => {
            const parts = openPartsOfRefusal(error)
            if (!parts || !confirm) {
              throw error
            }
            const openParts = await askAboutOpenParts(confirm, t, parts)
            wentBack = openParts === null
            return openParts ? actOnPelagoDelegationRpc({ ...params, openParts }, target) : null
          })
          if (wentBack) {
            return
          }
          const msg =
            action.decision === 'accept'
              ? t('pelago.org.delegation.acceptedToast', 'Deliverable accepted and closed.')
              : t('pelago.org.delegation.reworkSentToast', 'Rework feedback sent to employee.')
          setReworkOpenId(null)
          setReworkNote('')
          setFeedback(null)
          toast.success(msg)
          onActionCompleted?.()
        } catch (error) {
          if (correctedReportOf(error)) {
            setFeedback({ text: reportCorrectedWords(t), isError: false })
            onActionCompleted?.()
            return
          }
          const msg =
            error instanceof Error
              ? error.message
              : t('ztc.cards.actionFailed', 'Action failed.')
          setFeedback({ text: msg, isError: true })
          toast.error(msg)
        }
      },
      () => setBusyId(null)
    )
  }

  const runAction = async (action: ZtcCardAction) => {
    if (action.kind === 'review_worktree') {
      await runReviewWorktree(action)
      return
    }
    if (action.kind === 'delegation_decision') {
      if (action.decision === 'accept') {
        await runDelegationDecision(action)
      }
      return
    }
    if (action.confirm && confirmId !== action.id) {
      setConfirmId(action.id)
      return
    }
    setConfirmId(null)
    setBusyId(action.id)
    setFeedback(null)
    await runWithFinally(
      async () => {
        try {
          const res = await executeZtcCardAction(
            {
              cardId: card.cardId,
              ownerBotId: card.ownerBotId,
              actionId: action.id,
              ...(context ? { context } : {})
            },
            target
          )
          setFeedback({
            text:
              res.kind === 'ask_bot'
                ? t('ztc.cards.sentToBotChat', 'Sent to bot chat.')
                : res.kind === 'run_automation'
                  ? t('ztc.cards.automationStarted', 'Scheduled task started.')
                  : t('ztc.cards.eventDispatched', '"{{type}}" was sent.', {
                      type: action.label
                    }),
            isError: false
          })
        } catch (error) {
          setFeedback({
            text:
              error instanceof Error
                ? error.message
                : t('ztc.cards.actionFailed', 'Action failed.'),
            isError: true
          })
        }
      },
      () => setBusyId(null)
    )
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        {visibleActions.map((action) => {
          if (action.kind === 'delegation_decision' && action.decision === 'reject') {
            const isOpen = reworkOpenId === action.id
            return (
              <Popover
                key={action.id}
                open={isOpen}
                onOpenChange={(open) => {
                  setReworkOpenId(open ? action.id : null)
                  if (!open) {
                    setReworkNote('')
                  }
                }}
              >
                <PopoverTrigger asChild>
                  <Button
                    type="button"
                    size="xs"
                    variant={action.variant ?? 'outline'}
                    disabled={busyId !== null}
                    data-pelago-briefing-rework={action.delegationId}
                  >
                    <RotateCcw className="size-3" aria-hidden />
                    <span>{action.label}</span>
                  </Button>
                </PopoverTrigger>
                <PopoverContent align="start" className="w-72">
                  <div className="flex flex-col gap-2">
                    <div className="text-xs font-medium text-foreground">
                      {t('pelago.org.delegation.reworkTitle', 'Request rework')}
                    </div>
                    <Textarea
                      rows={3}
                      value={reworkNote}
                      aria-label={t('pelago.org.delegation.reworkTitle', 'Request rework')}
                      onChange={(e) => setReworkNote(e.target.value)}
                      placeholder={t(
                        'pelago.org.delegation.reworkPlaceholder',
                        'Describe what needs to be revised or verified…'
                      )}
                    />
                    <div className="flex justify-end gap-1.5">
                      <Button
                        type="button"
                        size="xs"
                        variant="ghost"
                        onClick={() => {
                          setReworkOpenId(null)
                          setReworkNote('')
                        }}
                      >
                        {t('ztc.cards.cancel', 'Cancel')}
                      </Button>
                      <Button
                        type="button"
                        size="xs"
                        variant="destructive"
                        disabled={busyId !== null || !reworkNote.trim()}
                        onClick={() => void runDelegationDecision(action, reworkNote)}
                      >
                        {t('pelago.org.delegation.confirmRework', 'Send rework')}
                      </Button>
                    </div>
                  </div>
                </PopoverContent>
              </Popover>
            )
          }

          const confirming = confirmId === action.id
          return (
            <Button
              key={action.id}
              type="button"
              size="xs"
              variant={confirming ? 'destructive' : (action.variant ?? 'secondary')}
              disabled={busyId !== null}
              data-pelago-briefing-review-code={
                action.kind === 'review_worktree' ? action.worktreeId : undefined
              }
              data-pelago-briefing-accept={
                action.kind === 'delegation_decision' && action.decision === 'accept'
                  ? action.delegationId
                  : undefined
              }
              onClick={() => void runAction(action)}
            >
              {action.kind === 'review_worktree' ? (
                <Code2 className="size-3" aria-hidden />
              ) : action.kind === 'delegation_decision' && action.decision === 'accept' ? (
                <Check className="size-3" aria-hidden />
              ) : null}
              <span>
                {confirming
                  ? t('ztc.cards.confirmAction', 'Confirm: {{label}}', { label: action.label })
                  : action.label}
              </span>
            </Button>
          )
        })}
        {confirmId ? (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={busyId !== null}
            onClick={() => setConfirmId(null)}
          >
            {t('ztc.cards.cancel', 'Cancel')}
          </Button>
        ) : null}
      </div>
      {confirmId ? (
        <div className="text-2xs text-muted-foreground">
          {visibleActions.find((a) => a.id === confirmId)?.confirm}
        </div>
      ) : null}
      {feedback ? (
        <div
          role={feedback.isError ? 'alert' : 'status'}
          className={cn(
            'text-2xs',
            feedback.isError ? 'text-destructive' : 'text-muted-foreground'
          )}
        >
          {feedback.text}
        </div>
      ) : null}
    </div>
  )
}
