// Inline chat dock panel showing pending owner delegation questions and active task progress cards issued from this chat.
import { useEffect, useState } from 'react'
import { Clock, ListChecks, MessageCircleQuestion } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { useTranslate } from '@/i18n/use-translate'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { PELAGO_ACTIVE_DELEGATION_STATUSES } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import { PelagoDelegationQuestionForm } from './PelagoDelegationQuestionForm'
import { orgBotNames } from './PelagoManagerApprovals'
import {
  answerPelagoDelegationQuestionRpc,
  usePelagoOrgState
} from './pelago-org-client'
import {
  formatDelegationElapsed,
  formatDelegationNowDoing,
  formatDelegationWaitingLabel
} from './pelago-delegation-progress-format'

const ACTIVE_STATUS_SET = new Set<string>(PELAGO_ACTIVE_DELEGATION_STATUSES)

export function PelagoChatDelegationPanel({
  sessionId,
  target
}: {
  sessionId: string
  target: RuntimeClientTarget
}): React.JSX.Element | null {
  const t = useTranslate()
  const [now, setNow] = useState(() => Date.now())
  const { state, refresh } = usePelagoOrgState({ target })
  const [busyQuestionId, setBusyQuestionId] = useState<string | null>(null)
  const botNameById = orgBotNames(state?.tree)

  const questions = (state?.pendingDelegationQuestions ?? []).filter(
    (q) =>
      q.status === 'open' &&
      q.currentTargetBotId === null &&
      (q.originOwnerSessionId === sessionId || q.currentTargetSessionId === sessionId)
  )
  const issuedTasks = (state?.delegations ?? []).filter(
    (d) => d.issuerSessionId === sessionId && ACTIVE_STATUS_SET.has(d.status)
  )

  useEffect(() => {
    if (issuedTasks.length === 0) {
      return
    }
    const timer = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(timer)
  }, [issuedTasks.length])

  if (questions.length === 0 && issuedTasks.length === 0) {
    return null
  }

  const handleAnswer = async (questionId: string, text: string): Promise<boolean> => {
    setBusyQuestionId(questionId)
    try {
      const res = await answerPelagoDelegationQuestionRpc({ questionId, text }, target)
      await refresh()
      if (res.taskEnded) {
        toast.info(
          t(
            'pelago.org.delegation.question.taskEndedToast',
            'This task has already ended, so the answer was not sent.'
          )
        )
      } else {
        toast.success(
          t(
            'pelago.org.delegation.question.answeredToast',
            'Answer sent. The employee will continue the task.'
          )
        )
      }
      return true
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : t('ztc.org.actionFailed', 'Action failed.')
      )
      return false
    } finally {
      setBusyQuestionId(null)
    }
  }

  return (
    <div
      data-pelago-chat-delegations=""
      className="mx-auto flex w-full max-w-(--chat-content-max-width) shrink-0 flex-col gap-2 px-3 pt-2 sm:px-4"
    >
      {questions.map((q) => {
        const asker =
          (q.askerBotId ? botNameById.get(q.askerBotId) : null) ??
          q.askerBotId ??
          t('pelago.org.delegation.question.employeeFallback', 'Employee')
        return (
          <section
            key={q.questionId}
            data-pelago-chat-question={q.questionId}
            aria-label={t('pelago.org.delegation.question.chatTitle', 'Question waiting for your answer')}
            className="flex flex-col gap-2 rounded-lg border border-primary/35 bg-card p-3 shadow-xs"
          >
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-foreground">
                <MessageCircleQuestion className="size-3.5 shrink-0 text-primary" aria-hidden />
                <span className="truncate">
                  {t('pelago.org.delegation.question.askedBy', '{{name}} asks', { name: asker })}
                </span>
                {q.taskTitle ? (
                  <span className="truncate font-normal text-muted-foreground">
                    · {q.taskTitle}
                  </span>
                ) : null}
              </div>
              <Badge variant="warning">
                {t('pelago.org.delegation.waiting.ownerAnswer', 'Waiting for your answer')}
              </Badge>
            </div>
            <p className="min-w-0 whitespace-pre-wrap break-words text-xs text-foreground">
              {q.questionText}
            </p>
            <PelagoDelegationQuestionForm
              question={q}
              busy={busyQuestionId === q.questionId}
              showDetails
              onAnswer={(text) => handleAnswer(q.questionId, text)}
            />
          </section>
        )
      })}

      {issuedTasks.length > 0 ? (
        <section
          aria-label={t('pelago.org.delegation.chatCardsTitle', 'Tasks handed out from this chat')}
          data-pelago-chat-task-cards=""
          className="flex flex-col gap-1.5 rounded-lg border border-border/70 bg-muted/20 p-2.5"
        >
          <div className="flex items-center gap-1.5 text-2xs font-medium text-muted-foreground">
            <ListChecks className="size-3.5 shrink-0 text-primary" aria-hidden />
            <span>
              {t('pelago.org.delegation.chatCardsHeading', 'In progress from this chat ({{count}})', {
                count: issuedTasks.length
              })}
            </span>
          </div>
          <div className="flex flex-col gap-1.5">
            {issuedTasks.map((task) => {
              const assignee = botNameById.get(task.assigneeBotId) ?? task.assigneeBotId
              const waitingLabel = formatDelegationWaitingLabel(task.liveProgress, t)
              const nowDoing = formatDelegationNowDoing(task, t)
              const elapsed = formatDelegationElapsed(Math.max(0, now - task.createdAt), t)
              return (
                <div
                  key={task.delegationId}
                  data-pelago-chat-task-card={task.delegationId}
                  className="flex flex-col gap-1 rounded-md border border-border/60 bg-card px-2.5 py-2"
                >
                  <div className="flex min-w-0 flex-wrap items-center justify-between gap-1.5">
                    <span className="min-w-0 truncate text-xs font-medium text-foreground">
                      {assignee} · {task.title}
                    </span>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {waitingLabel ? (
                        <Badge variant="warning">{waitingLabel}</Badge>
                      ) : (
                        <Badge variant="default">
                          {t('ztc.org.delegation.status.inProgress', 'In Progress')}
                        </Badge>
                      )}
                      {elapsed ? (
                        <span className="inline-flex items-center gap-0.5 text-3xs text-muted-foreground tabular-nums">
                          <Clock className="size-3" aria-hidden />
                          <span>{elapsed}</span>
                        </span>
                      ) : null}
                    </div>
                  </div>
                  <p className="min-w-0 truncate text-2xs text-muted-foreground" title={nowDoing}>
                    {nowDoing}
                  </p>
                  <details className="min-w-0 text-3xs text-muted-foreground">
                    <summary className="cursor-pointer select-none">
                      {t('ztc.org.proposals.rawRecord', 'Raw record (for troubleshooting)')}
                    </summary>
                    <span className="mt-0.5 block font-mono break-all select-text">
                      {task.delegationId}
                    </span>
                  </details>
                </div>
              )
            })}
          </div>
        </section>
      ) : null}
    </div>
  )
}
