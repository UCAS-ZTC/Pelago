// Inline chat dock panel: owner questions stay expanded, active tasks collapse to 1 summary line (expandable, paginated at 5) with deduplication.
import { useEffect, useState } from 'react'
import { ChevronDown, ChevronRight, Clock, ListChecks, MessageCircleQuestion } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { isDelegationOpen, isDelegationToResume } from '../../../../shared/ztc-bots/pelago-delegation-in-progress'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import { openPelagoMatter } from '../pelago-matter/pelago-matter-open'
import { PelagoDelegationQuestionForm } from './PelagoDelegationQuestionForm'
import { PelagoResumeButton } from './PelagoResumeButton'
import { orgBotNames } from './PelagoManagerApprovals'
import { openDelegationAssigneeSession } from './pelago-delegation-session-open'
import {
  answerPelagoDelegationQuestionRpc,
  usePelagoOrgState
} from './pelago-org-client'
import {
  formatDelegationElapsed,
  formatDelegationNowDoing,
  formatDelegationQuestionReason,
  formatDelegationWaitingLabel,
  formatQuestionAskedAgo,
  showDelegationQuestionAnswerToast
} from './pelago-delegation-progress-format'

const INITIAL_VISIBLE_TASKS = 5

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
  const [tasksExpanded, setTasksExpanded] = useState(false)
  const [showAllTasks, setShowAllTasks] = useState(false)
  const botNameById = orgBotNames(state?.tree)

  const questions = (state?.pendingDelegationQuestions ?? []).filter(
    (q) =>
      q.status === 'open' &&
      q.currentTargetBotId === null &&
      (q.originOwnerSessionId === sessionId || q.currentTargetSessionId === sessionId)
  )
  const issuedTasks = (state?.delegations ?? []).filter(
    (d) => d.issuerSessionId === sessionId && isDelegationOpen(d)
  )

  // Avoid showing the same task twice: exclude delegations already shown in an expanded question or approval card.
  const shownInQuestionIds = new Set(
    questions.map((q) => q.delegationId).filter((id): id is string => Boolean(id))
  )
  const shownInApprovalIds = new Set(
    (state?.pendingProposals ?? [])
      .filter((p) => p.status === 'pending' && Boolean(p.delegationId))
      .map((p) => p.delegationId as string)
  )
  const expandableTasks = issuedTasks.filter(
    (d) => !shownInQuestionIds.has(d.delegationId) && !shownInApprovalIds.has(d.delegationId)
  )

  useEffect(() => {
    if (issuedTasks.length === 0 && questions.length === 0) {
      return
    }
    const timer = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(timer)
  }, [issuedTasks.length, questions.length])

  if (questions.length === 0 && expandableTasks.length === 0) {
    return null
  }

  const handleAnswer = async (questionId: string, text: string): Promise<boolean> => {
    setBusyQuestionId(questionId)
    let answered = false
    try {
      const res = await answerPelagoDelegationQuestionRpc({ questionId, text }, target)
      await refresh()
      showDelegationQuestionAnswerToast(res, t)
      answered = !res.deliveryFailed
    } catch (err) {
      const failedText = t('ztc.org.actionFailed', 'Action failed.')
      toast.error(err instanceof Error ? err.message : failedText)
    }
    setBusyQuestionId(null)
    return answered
  }

  const waitingForAnswerCount = issuedTasks.filter(
    (d) =>
      shownInQuestionIds.has(d.delegationId) || d.liveProgress?.waitingOnKind === 'owner_answer'
  ).length
  const toResumeCount = issuedTasks.filter((d) => !shownInQuestionIds.has(d.delegationId) && isDelegationToResume(d)).length
  const workingCount = Math.max(0, issuedTasks.length - waitingForAnswerCount - toResumeCount)
  const summaryParts = [
    waitingForAnswerCount > 0
      ? t('pelago.org.delegation.chatSummaryWaiting', '{{count}} waiting for your answer', {
          count: waitingForAnswerCount
        })
      : null,
    toResumeCount > 0
      ? t('pelago.org.delegation.chatSummaryToResume', '{{count}} waiting to resume', { count: toResumeCount })
      : null,
    workingCount > 0
      ? t('pelago.org.delegation.chatSummaryWorking', '{{count}} in progress', {
          count: workingCount
        })
      : null
  ].filter(Boolean)
  const summaryLine = t(
    'pelago.org.delegation.chatSummaryLine',
    'Assigned {{total}} tasks: {{parts}}',
    {
      total: issuedTasks.length,
      parts: summaryParts.join(', ')
    }
  )
  const visibleTasks = showAllTasks
    ? expandableTasks
    : expandableTasks.slice(0, INITIAL_VISIBLE_TASKS)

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
        const askedAgo = formatQuestionAskedAgo(q.createdAt, now, t)
        const reason = formatDelegationQuestionReason(q, botNameById, t)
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
            <p className="min-w-0 text-3xs text-muted-foreground">
              {[askedAgo, reason].filter(Boolean).join(' · ')}
            </p>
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

      {expandableTasks.length > 0 ? (
        <section
          aria-label={t('pelago.org.delegation.chatCardsTitle', 'Tasks assigned in this chat')}
          data-pelago-chat-task-cards=""
          className="flex flex-col gap-1.5 rounded-lg border border-border/70 bg-muted/20 px-2.5 py-2"
        >
          <button
            type="button"
            data-pelago-chat-tasks-toggle=""
            aria-expanded={tasksExpanded}
            onClick={() => setTasksExpanded((prev) => !prev)}
            className="flex w-full items-center justify-between gap-2 rounded-sm text-left text-2xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="flex min-w-0 items-center gap-1.5">
              <ListChecks className="size-3.5 shrink-0 text-primary" aria-hidden />
              <span className="truncate">{summaryLine}</span>
            </span>
            {tasksExpanded ? (
              <ChevronDown className="size-3.5 shrink-0" aria-hidden />
            ) : (
              <ChevronRight className="size-3.5 shrink-0" aria-hidden />
            )}
          </button>

          {tasksExpanded ? (
            <div className="flex flex-col gap-1.5 pt-1">
              {visibleTasks.map((task) => {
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
                      <button
                        type="button"
                        data-pelago-open-matter={task.delegationId}
                        title={task.title}
                        onClick={() =>
                          openPelagoMatter({
                            hostId: getRuntimeTargetHostId(target),
                            ref: { kind: 'task', id: task.delegationId },
                            otherwise: () =>
                              void openDelegationAssigneeSession({ delegation: task, assigneeName: assignee, target, t })
                          })
                        }
                        className="min-w-0 cursor-pointer truncate rounded-sm text-left text-xs font-medium text-foreground underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {assignee} · {task.title}
                      </button>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {waitingLabel ? (
                          <Badge variant="warning">{waitingLabel}</Badge>
                        ) : (
                          <Badge variant="default">
                            {t('ztc.org.delegation.status.inProgress', 'In Progress')}
                          </Badge>
                        )}
                        {isDelegationToResume(task) ? (
                          <PelagoResumeButton target={target} sessionIds={task.liveProgress?.resumeSessionIds} />
                        ) : null}
                        {elapsed ? (
                          <span className="inline-flex items-center gap-0.5 text-3xs text-muted-foreground tabular-nums">
                            <Clock className="size-3" aria-hidden />
                            <span>{elapsed}</span>
                          </span>
                        ) : null}
                      </div>
                    </div>
                    {nowDoing ? (
                      <p className="min-w-0 truncate text-2xs text-muted-foreground" title={nowDoing}>
                        {nowDoing}
                      </p>
                    ) : null}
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

              {expandableTasks.length > INITIAL_VISIBLE_TASKS ? (
                <div className="flex justify-start pt-0.5">
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    onClick={() => setShowAllTasks((prev) => !prev)}
                  >
                    {showAllTasks
                      ? t('pelago.org.delegation.showFewerTasks', 'Show fewer')
                      : t('pelago.org.delegation.showAllTasks', 'Show all ({{count}})', {
                          count: expandableTasks.length
                        })}
                  </Button>
                </div>
              ) : null}
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  )
}
