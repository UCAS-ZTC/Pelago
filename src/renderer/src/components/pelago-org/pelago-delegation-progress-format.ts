// Plain-language formatting helpers for delegation live progress, elapsed duration, and waiting state.
import type { Translate } from '@/i18n/use-translate'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDelegationLiveProgress } from '../../../../shared/ztc-bots/pelago-delegation-question-contract'

const INTERNAL_ID_TOKEN_RE = /\b(?:D|Q)-[0-9a-zA-Z]{6,32}\b|\bdlg_[0-9a-zA-Z_-]+\b/g

export function stripDelegationInternalIds(raw: string): string {
  return raw
    .replace(INTERNAL_ID_TOKEN_RE, '')
    .replace(/\(\s*\)/g, '')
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
  if (lp?.source === 'waiting_approval') {
    return formatDelegationWaitingLabel(lp, t) ?? stripDelegationInternalIds(lp.note)
  }
  if (lp?.source === 'waiting_subordinate') {
    return formatDelegationWaitingLabel(lp, t) ?? stripDelegationInternalIds(lp.note)
  }
  if (lp?.source === 'explicit' && lp.note.trim()) {
    return stripDelegationInternalIds(lp.note)
  }
  if (item.progressNote?.trim()) {
    return stripDelegationInternalIds(item.progressNote)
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
  if (item.status === 'submitted') {
    return t('pelago.org.delegation.activity.reported', 'Reported, waiting for review')
  }
  if (item.status === 'accepted') {
    return t('pelago.org.delegation.activity.accepted', 'Completed and accepted')
  }
  return t('pelago.org.delegation.activity.working', 'Working on task')
}
