// The words of the page of a matter.
import type { Translate } from '@/i18n/use-translate'
import type {
  PelagoMatterDetails,
  PelagoMatterEvent,
  PelagoMatterInstructResult,
  PelagoMatterOwnerWaits,
  PelagoMatterSource,
  PelagoMatterState,
  PelagoMatterWait
} from '../../../../shared/ztc-bots/pelago-matter-contract'
import { formatLocalizedDelegationNote } from '../pelago-org/pelago-delegation-localized-messages'
import { approvalMatterTitle } from '../pelago-org/pelago-approval-matter-title'
import { workflowGateAsk } from '../pelago-org/pelago-workflow-gate-ask'
import { formatFinopsUsd } from '../pelago-org/use-pelago-finops-preview'
import { formatDecisionWaitAgo } from '../ztc-dashboard/pelago-briefing-decisions-model'
import { withoutRecordIds } from '../../../../shared/ztc-bots/pelago-record-ids'
import { reportCorrectionTime } from '../../../../shared/ztc-bots/pelago-delegation-correction'

export const DOT = ' \u00b7 '

export function matterStateWords(state: PelagoMatterState, t: Translate): string {
  switch (state) {
    case 'needs_owner':
      return t('pelago.matter.state.needsOwner', 'Needs your action')
    case 'to_resume':
      return t('pelago.org.delegation.waiting.resume', 'Waiting to resume')
    case 'stuck':
      return t('pelago.matter.state.stuck', 'Stuck')
    case 'waiting':
      return t('pelago.matter.state.waiting', 'Waiting')
    case 'running':
      return t('pelago.matter.state.running', 'In progress')
    case 'failed':
      return t('pelago.matter.state.failed', 'Failed')
    case 'stopped':
      return t('pelago.matter.state.stopped', 'Stopped')
    case 'done':
      return t('pelago.matter.state.done', 'Done')
  }
}

/** Null when nothing was worked yet, so nothing can have cost anything. */
export function matterCostWords({ usd, isPartUnknown }: PelagoMatterDetails['cost'], t: Translate): string | null {
  if (usd === null) {
    return isPartUnknown ? t('pelago.matter.cost.unknown', 'Cost unknown') : null
  }
  const cost = formatFinopsUsd(usd)
  return isPartUnknown
    ? t('pelago.matter.cost.partUnknown', 'Cost at least {{cost}}, part unknown', { cost })
    : t('pelago.matter.cost.known', 'Cost {{cost}}', { cost })
}

function originWords({ kind, holder, givenBy }: PelagoMatterDetails, t: Translate): string {
  const name = holder?.name
  switch (kind) {
    case 'task':
      return givenBy
        ? t('pelago.matter.givenBy', 'Given by {{by}} to {{name}}', { by: givenBy, name: name ?? '' })
        : t('pelago.matter.given', 'Given by you to {{name}}', { name: name ?? '' })
    case 'chat':
      return name
        ? t('pelago.matter.asked', 'Ordered by you in the chat with {{name}}', { name })
        : t('pelago.matter.askedNoName', 'Ordered by you in a chat')
    case 'schedule':
      return name
        ? t('pelago.matter.schedule', 'Scheduled task of {{name}}', { name })
        : t('pelago.matter.scheduleNoName', 'Scheduled task')
    case 'workflow':
      return t('pelago.matter.workflow', 'Workflow run')
  }
}

function earlierWords(runs: PelagoMatterDetails['earlierRuns'], t: Translate): string | null {
  if (!runs) {
    return null
  }
  const { checked: count, fine } = runs
  return fine < count
    ? t('pelago.matter.earlier.some', '{{fine}} of the last {{count}} runs were fine', { fine, count })
    : count === 1
      ? t('pelago.matter.earlier.fineOne', 'The last run was fine')
      : t('pelago.matter.earlier.fine', 'The last {{count}} runs were fine', { count })
}

/** From whom to whom, since when, what it cost: one line under the name. */
export function matterMetaWords(matter: PelagoMatterDetails, now: number, t: Translate): string {
  return [
    originWords(matter, t),
    formatDecisionWaitAgo(matter.startedAt, now, t),
    matter.endedAt ? t('pelago.matter.endedAt', 'ended {{time}}', { time: reportCorrectionTime(matter.endedAt, now) }) : null,
    matterCostWords(matter.cost, t),
    earlierWords(matter.earlierRuns, t)
  ]
    .filter(Boolean)
    .join(DOT)
}

export function unreadWords(unread: readonly PelagoMatterSource[], t: Translate): string {
  const names: Record<PelagoMatterSource, [string, string]> = {
    tasks: ['pelago.matter.unread.tasks', 'tasks'],
    sheets: ['pelago.matter.unread.sheets', 'approvals'],
    questions: ['pelago.matter.unread.questions', 'questions'],
    workflows: ['pelago.matter.unread.workflows', 'workflows'],
    schedules: ['pelago.matter.unread.schedules', 'scheduled tasks'],
    colleagues: ['pelago.matter.unread.colleagues', 'requests to colleagues'],
    files: ['pelago.matter.unread.files', 'files'],
    costs: ['pelago.matter.unread.costs', 'cost'],
    chat: ['pelago.matter.unread.chat', 'chat']
  }
  return t('pelago.matter.unread.text', 'Could not be read: {{names}}', {
    names: unread.map((source) => t(...names[source])).join(t('pelago.matter.unread.separator', ', '))
  })
}

export function waitWords({ kind, who }: PelagoMatterWait, t: Translate): string {
  const name = who ?? t('pelago.matter.you', 'You')
  switch (kind) {
    case 'answer':
      return t('pelago.matter.wait.answer', '{{name}} to answer', { name })
    case 'approval':
      return t('pelago.matter.wait.approval', '{{name}} to approve', { name })
    case 'review':
      return t('pelago.matter.wait.review', '{{name}} to accept the result', { name })
    case 'handle':
      return t('pelago.matter.wait.handle', '{{name}} to solve a problem', { name })
    case 'colleague':
      return t('pelago.matter.wait.colleague', '{{name}} to help', { name })
  }
}

export function pausedRunWords(
  reason: PelagoMatterOwnerWaits['workflows'][number]['reason'],
  t: Translate
): string {
  switch (reason) {
    case 'owner_paused':
      return t('pelago.matter.run.paused', 'Paused by you')
    case 'budget_locked':
      return t('pelago.matter.run.budget', 'Cost limit reached')
    case 'interrupted':
      return t('pelago.matter.run.interrupted', 'Interrupted')
    default:
      return t('pelago.matter.run.waits', 'Waiting for a decision')
  }
}

/** ok: it came to a good end; open: somebody still has to act; bad: it went wrong; plain: it happened. */
export type MatterEventTone = 'ok' | 'open' | 'bad' | 'plain'

export function eventWords(
  event: PelagoMatterEvent,
  t: Translate
): { line: string; note: string; tone: MatterEventTone } {
  const you = t('pelago.matter.you', 'You')
  const who = event.who ?? you
  const title = event.title ?? ''
  const files = event.files?.join(t('pelago.matter.unread.separator', ', '))
  const said = event.note ? withoutRecordIds(formatLocalizedDelegationNote(t, event.note)) : undefined
  const says = (
    line: string,
    tone: MatterEventTone,
    ...note: (string | null | undefined)[]
  ): { line: string; note: string; tone: MatterEventTone } => ({ line, tone, note: note.filter(Boolean).join(DOT) })
  switch (event.kind) {
    case 'instructed':
      return event.outcome === 'open'
        ? says(t('pelago.matter.event.instructedWaits', '{{who}} added instructions (queued)', { who }), 'open', event.note)
        : says(t('pelago.matter.event.instructed', '{{who}} added instructions', { who }), 'plain', event.note)
    case 'handed_on':
      if ((event.count ?? 1) > 1) {
        return says(
          t('pelago.matter.event.handedOnSome', '{{who}} assigned {{count}} tasks', { who, count: event.count ?? 1 }),
          'plain',
          event.receivers?.join(t('pelago.matter.unread.separator', ', '))
        )
      }
      return says(t('pelago.matter.event.handedOn', '{{who}} gave {{to}}: {{title}}', { who, to: event.to ?? you, title }), 'plain')
    case 'handed_in':
      return says(
        t('pelago.matter.event.handedIn', '{{who}} reported the result', { who }),
        event.outcome === 'open' ? 'open' : 'ok',
        title,
        said,
        files,
        event.outcome === 'yes'
          ? t('pelago.matter.outcome.accepted', 'accepted')
          : event.outcome === 'open'
            ? t('pelago.matter.outcome.toAccept', 'to accept')
            : null
      )
    case 'corrected':
      return says(t('pelago.matter.event.corrected', '{{who}} corrected the result', { who }), 'plain', title, said)
    case 'sent_back':
      return says(t('pelago.matter.event.sentBack', 'Result of {{who}} sent back', { who }), 'plain', title, said)
    case 'failed':
      return event.who
        ? says(t('pelago.matter.event.failed', '{{who}} could not do it', { who }), 'bad', title, said)
        : says(t('pelago.matter.event.failedRun', 'Failed: {{title}}', { title }), 'bad', said)
    case 'escalated':
      return says(t('pelago.matter.event.escalated', '{{who}} asked for help', { who }), 'bad', title, said)
    case 'stalled':
      return says(t('pelago.matter.event.stalled', '{{who}} made no progress', { who }), 'bad', title, said)
    case 'stopped':
      return event.who
        ? says(t('pelago.matter.event.stopped', '{{who}} was stopped', { who }), 'plain', title, said)
        : says(t('pelago.matter.event.stoppedRun', 'Stopped: {{title}}', { title }), 'plain', said)
    case 'question':
      return says(
        t('pelago.matter.event.question', '{{who}} asked: {{title}}', { who, title }),
        event.outcome === 'open' ? 'open' : 'plain',
        event.outcome === 'yes' && said
          ? t('pelago.matter.event.answer', '{{who}}: {{text}}', { who: event.to ?? you, text: said })
          : event.outcome === 'open'
            ? t('pelago.matter.outcome.toAnswer', 'not answered yet')
            : t('pelago.matter.outcome.notAnswered', 'not answered')
      )
    case 'sheet': {
      const count = event.count ?? 1
      const refused = event.refused ?? 0
      const isOpen = event.outcome === 'open'
      const gate = event.sheet ? workflowGateAsk(event.sheet, t) : null
      const line = gate
        ? t('pelago.matter.event.gate', 'The workflow \u201c{{name}}\u201d asked you to confirm', {
            name: event.sheet?.actorBotName ?? ''
          })
        : count > 1
          ? t('pelago.matter.event.sheets', '{{who}} made {{count}} requests', { who, count })
          : t('pelago.matter.event.sheet', '{{who}} requested: {{title}}', {
              who,
              title: event.sheet ? approvalMatterTitle(event.sheet, t) : ''
            })
      const note = isOpen
        ? t('pelago.matter.outcome.toApprove', 'to approve')
        : refused === 0
          ? t('pelago.matter.outcome.approved', 'approved')
          : refused === count
            ? t('pelago.matter.outcome.refused', 'refused')
            : t('pelago.matter.outcome.counts', '{{approved}} approved, {{refused}} refused', {
                approved: count - refused,
                refused
              })
      return says(line, isOpen ? 'open' : 'plain', count > 1 ? null : gate?.reason, note, said)
    }
    case 'step':
      return says(
        title,
        event.outcome === 'yes' ? 'ok' : 'bad',
        event.who,
        event.outcome === 'yes' ? t('pelago.matter.outcome.done', 'done') : t('pelago.matter.outcome.failed', 'failed'),
        said
      )
    case 'run':
      return event.outcome === 'yes'
        ? says(t('pelago.matter.event.runDone', 'Workflow finished: {{title}}', { title }), 'ok')
        : says(t('pelago.matter.event.runStarted', 'Workflow started: {{title}}', { title }), 'plain')
    case 'file':
      return says(t('pelago.matter.event.file', '{{who}} delivered a file', { who }), 'ok', files)
  }
}

export function instructWords(
  { outcome, name }: PelagoMatterInstructResult,
  t: Translate
): { isSent: boolean; text: string } {
  switch (outcome) {
    case 'now':
    case 'started':
      return { isSent: true, text: t('pelago.matter.instruct.sentNow', 'Sent. {{name}} takes it into account now.', { name }) }
    case 'waits':
      return {
        isSent: true,
        text: t('pelago.matter.instruct.queued', 'Queued. {{name}} gets it once the approval of the current step is decided.', {
          name
        })
      }
    case 'next':
      return {
        isSent: true,
        text: t('pelago.matter.instruct.sentNext', 'Sent. {{name}} reads it after the current step.', { name })
      }
    case 'handed_in':
      return {
        isSent: false,
        text: t(
          'pelago.matter.instruct.handedIn',
          '{{name}} has reported the result. Use "Request Rework" to say what should change.',
          { name }
        )
      }
    case 'ended':
      return { isSent: false, text: t('pelago.matter.instruct.ended', 'Not sent: this matter has ended.') }
    case 'paused':
      return { isSent: false, text: t('pelago.matter.instruct.paused', 'Not sent: {{name}} is paused.', { name }) }
    case 'unreachable':
      return {
        isSent: false,
        text: t('pelago.matter.instruct.unreachable', 'Not sent: the chat of this matter cannot be reached.')
      }
  }
}
