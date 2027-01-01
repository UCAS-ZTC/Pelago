// Plain-language formatting helpers for delegation live progress, elapsed duration, waiting state, and question context.
import { toast } from 'sonner'
import type { Translate } from '@/i18n/use-translate'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type {
  PelagoDelegationLiveProgress,
  PelagoDelegationQuestionRecord
} from '../../../../shared/ztc-bots/pelago-delegation-question-contract'
import { withoutRecordIds } from '../../../../shared/ztc-bots/pelago-record-ids'
import type { AnswerPelagoDelegationQuestionRpcResult } from './pelago-org-question-client'

const INTERNAL_ID_TOKEN_RE = /\b(?:D|Q)-[0-9a-zA-Z]{6,32}\b|\bdlg_[0-9a-zA-Z_-]+\b/g

export function stripDelegationInternalIds(raw: string): string {
  return withoutRecordIds(raw, INTERNAL_ID_TOKEN_RE)
    .replace(/\s{2,}/g, ' ')
    .trim()
}

export function formatDelegationElapsed(ms: number | undefined, t: Translate): string {
  if (ms === undefined || !Number.isFinite(ms)) {
    return ''
  }
  const mins = Math.max(0, Math.floor(ms / 60_000))
  if (mins < 1) {
    return t('pelago.org.delegation.elapsed.underOneMin', 'under 1 min')
  }
  if (mins < 60) {
    return t('pelago.org.delegation.elapsed.minutes', '{{count}} min', { count: mins })
  }
  const hours = Math.floor(mins / 60)
  const rem = mins % 60
  if (rem === 0) {
    return t('pelago.org.delegation.elapsed.hours', '{{hours}}h', { hours })
  }
  return t('pelago.org.delegation.elapsed.hoursMinutes', '{{hours}}h {{minutes}}m', {
    hours,
    minutes: rem
  })
}

export function formatDelegationWaitingLabel(
  lp: PelagoDelegationLiveProgress | null | undefined,
  t: Translate
): string | null {
  if (!lp?.waitingOnKind) {
    return null
  }
  const below = lp.waitingBelowName
  if (lp.waitingOnKind === 'resume') {
    return below
      ? t('pelago.org.delegation.waiting.belowResume', '{{name}} waits to resume', { name: below })
      : t('pelago.org.delegation.waiting.resume', 'Waiting to resume')
  }
  if (below) {
    return lp.waitingOnKind === 'approval'
      ? t('pelago.org.delegation.waiting.belowApproval', '{{name}} waits for your approval', {
          name: below
        })
      : t('pelago.org.delegation.waiting.belowAnswer', '{{name}} waits for your answer', {
          name: below
        })
  }
  if (lp.waitingOnKind === 'owner_answer') {
    return t('pelago.org.delegation.waiting.ownerAnswer', 'Waiting for your answer')
  }
  if (lp.waitingOnKind === 'answer') {
    return lp.waitingOnName
      ? t('pelago.org.delegation.waiting.personAnswer', 'Waiting for {{name}} to answer', {
          name: lp.waitingOnName
        })
      : t('pelago.org.delegation.waiting.ownerAnswer', 'Waiting for your answer')
  }
  if (lp.waitingOnKind === 'approval') {
    return lp.waitingOnName
      ? t('pelago.org.delegation.waiting.personApproval', 'Waiting for {{name}} to approve', {
          name: lp.waitingOnName
        })
      : t('pelago.org.delegation.waiting.ownerApproval', 'Waiting for your approval')
  }
  return lp.waitingOnName
    ? t('pelago.org.delegation.waiting.subordinate', 'Waiting on {{name}}', {
        name: lp.waitingOnName
      })
    : null
}

/** Formats the active task's current step. Returns empty string when no real activity exists so UI omits filler. */
export function formatDelegationNowDoing(
  item: Pick<PelagoDelegationRecord, 'status' | 'progressNote' | 'liveProgress'>,
  t: Translate
): string {
  const lp = item.liveProgress
  if (lp?.source === 'waiting_answer') {
    const q = lp.openQuestionText ? stripDelegationInternalIds(lp.openQuestionText) : ''
    const wait = formatDelegationWaitingLabel(lp, t)
    if (wait && q) {
      return `${wait}: ${q}`
    }
    return wait ?? stripDelegationInternalIds(lp.note)
  }
  if (lp?.source === 'waiting_approval' || lp?.source === 'waiting_subordinate') {
    return formatDelegationWaitingLabel(lp, t) ?? stripDelegationInternalIds(lp.note)
  }
  if (lp?.source === 'waiting_resume') {
    return t('pelago.org.delegation.activity.cutOff', 'Cut off when Pelago closed. Resume it to go on.')
  }
  if (lp?.source === 'explicit' && lp.note.trim()) {
    return stripDelegationInternalIds(lp.note)
  }
  if (lp?.source === 'tool_activity' && lp.note.trim()) {
    const raw = stripDelegationInternalIds(lp.note)
    if (raw.startsWith('Writing ')) {
      return t('pelago.org.delegation.activity.writingFile', 'Writing {{file}}', {
        file: raw.slice('Writing '.length)
      })
    }
    if (raw === 'Editing files') {
      return t('pelago.org.delegation.activity.editingFiles', 'Editing files')
    }
    if (raw.startsWith('Reading ')) {
      return t('pelago.org.delegation.activity.readingFile', 'Reading {{file}}', {
        file: raw.slice('Reading '.length)
      })
    }
    if (raw === 'Inspecting files') {
      return t('pelago.org.delegation.activity.inspectingFiles', 'Inspecting files')
    }
    if (raw === 'Running commands or checks') {
      return t('pelago.org.delegation.activity.runningChecks', 'Running checks')
    }
    if (raw === 'Checking web sources') {
      return t('pelago.org.delegation.activity.checkingWeb', 'Checking web sources')
    }
    if (raw === 'Assigning subtasks') {
      return t('pelago.org.delegation.activity.assigningSubtasks', 'Assigning subtasks')
    }
    return raw
  }
  if (item.progressNote?.trim()) {
    return stripDelegationInternalIds(item.progressNote)
  }
  if (item.status === 'submitted') {
    return t('pelago.org.delegation.activity.reported', 'Reported, waiting for review')
  }
  if (item.status === 'accepted') {
    return t('pelago.org.delegation.activity.accepted', 'Completed and accepted')
  }
  return ''
}

export function formatQuestionAskedAgo(
  createdAt: number,
  now: number,
  t: Translate
): string {
  const elapsed = formatDelegationElapsed(Math.max(0, now - createdAt), t)
  if (!elapsed) {
    return ''
  }
  return t('pelago.org.delegation.question.askedAgo', '{{elapsed}} ago', { elapsed })
}

/** Explains in plain language why an open question reached the owner (timeout, paused manager, forwarded, direct, etc.). */
export function formatDelegationQuestionReason(
  question: Pick<PelagoDelegationQuestionRecord, 'hopChain' | 'sourceKind'>,
  botNameById: ReadonlyMap<string, string> | undefined,
  t: Translate
): string {
  const hops = question.hopChain ?? []
  const lastHop = hops.at(-1)
  const prevHop = hops.length >= 2 ? hops.at(-2) : undefined
  const prevName = prevHop?.botId
    ? (botNameById?.get(prevHop.botId) ?? prevHop.botId)
    : t('pelago.org.delegation.question.managerFallback', 'Their manager')
  const reason = lastHop?.escalatedReason ?? ''

  if (reason === 'timeout_10m') {
    return t(
      'pelago.org.delegation.question.reason.timeout10m',
      '{{name}} did not reply within 10 minutes',
      { name: prevName }
    )
  }
  if (reason === 'target_paused') {
    return t('pelago.org.delegation.question.reason.paused', '{{name}} is paused', {
      name: prevName
    })
  }
  if (reason === 'target_deleted') {
    return t(
      'pelago.org.delegation.question.reason.deleted',
      '{{name}} is no longer available',
      { name: prevName }
    )
  }
  if (reason === 'chat_missing' || reason === 'session_missing' || reason === 'delivery_failed') {
    return t(
      'pelago.org.delegation.question.reason.chatMissing',
      'Could not reach {{name}}',
      { name: prevName }
    )
  }
  if (reason === 'manager_forwarded') {
    return t('pelago.org.delegation.question.reason.forwarded', 'Passed on by {{name}}', {
      name: prevName
    })
  }
  if (reason === 'cycle_detected') {
    return t(
      'pelago.org.delegation.question.reason.cycle',
      'Sent to you to avoid waiting in a loop'
    )
  }
  if (question.sourceKind === 'pipeline_step') {
    return t('pelago.org.delegation.question.reason.workflow', 'From a workflow step')
  }
  return t('pelago.org.delegation.question.reason.direct', 'Asked you directly')
}

/** Shows the truthful toast matching `answerPelagoDelegationQuestionRpc`'s exact outcome. */
export function showDelegationQuestionAnswerToast(
  res: AnswerPelagoDelegationQuestionRpcResult,
  t: Translate
): void {
  if (res.taskEnded) {
    toast.info(
      t(
        'pelago.org.delegation.question.taskEndedToast',
        'This task has already ended, so the answer was not sent.'
      )
    )
    return
  }
  if (res.alreadyAnswered) {
    const existing = res.existingAnswerText?.trim()
    toast.info(
      existing
        ? t(
            'pelago.org.delegation.question.alreadyAnsweredToast',
            'Someone already answered this: {{answer}}',
            { answer: existing.slice(0, 140) }
          )
        : t(
            'pelago.org.delegation.question.alreadyAnsweredFallbackToast',
            'Someone already answered this.'
          )
    )
    return
  }
  if (res.deliveryFailed || !res.ok) {
    toast.error(
      res.message ||
        t(
          'pelago.org.delegation.question.deliveryFailedToast',
          'Could not deliver the answer. The question stays open so you can try again.'
        )
    )
    return
  }
  if (res.deferredUntilResumed) {
    toast.info(
      t(
        'pelago.org.delegation.question.deferredToast',
        'Answer saved. It will be sent when the employee resumes.'
      )
    )
    return
  }
  toast.success(
    t(
      'pelago.org.delegation.question.answeredToast',
      'Answer sent. The employee will continue the task.'
    )
  )
}
