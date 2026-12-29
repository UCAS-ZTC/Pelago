// What one line of the event history says: names, task titles and short sentences instead of ids and JSON.
import type { Translate } from '@/i18n/use-translate'
import { formatPelagoUiError } from '@/lib/pelago-user-error'
import { isQuietBotResult, stripQuietBotMarker } from '../../../../shared/bot-quiet-result'
import { botChatPreviewText } from '../../../../shared/bots/bot-chat-preview-text'
import { ellipsizeCodeUnits } from '../../../../shared/text/surrogate-safe-text-slice'
import type { ZtcEventEnvelope } from '../../../../shared/ztc-events/ztc-event-types'
import { localizePelagoDirectTurnNotice } from '../native-chat/messages/notices/pelago-direct-notice-i18n'
import { eventTextAt } from '../../../../shared/ztc-events/ztc-event-result-words'
import { formatLocalizedDelegationNote } from '../pelago-org/pelago-delegation-localized-messages'

const PREVIEW_MAX_CHARS = 200
const MAX_LISTED_FIELDS = 3
const HEX_ID = /^(?:[a-z]+[-_:])?[0-9a-f]{8}(?:-?[0-9a-f]{4}){3}-?[0-9a-f]{12}$/i
/** Pelago's own numbers: tasks, events, actions, pipeline runs and workers' terminals. */
const PELAGO_ID = /^(?:D|evt|dsp|prun|term)[-_][0-9a-z_-]{4,}$/i
/** "worker_lost": a reason written for a program. */
const REASON_CODE = /^[a-z]+(?:_[a-z]+)*$/
const ONLY_ASCII = /^[\x20-\x7e\s]+$/
const TEXT_FIELDS = ['outputPreview', 'message', 'summary'] as const
/** Said by the event's own name already, or only useful to a program. */
const QUIET_FIELDS = new Set([
  'ok',
  'status',
  'outcome',
  'reason',
  'tier',
  'durationMs',
  'elapsedMinutes',
  'revisionCount',
  'autoCaptured',
  'repoName',
  'headSha',
  'prKey',
  'changedWorktrees',
  'checksCount',
  'fullReportPath'
])

export type EventEmployeeNames = ReadonlyMap<string, { name: string }>
type EventRow = Pick<ZtcEventEnvelope, 'type' | 'source'> &
  Partial<Pick<ZtcEventEnvelope, 'subject' | 'payload' | 'result'>>

function looksLikeId(text: string): boolean {
  return HEX_ID.test(text) || PELAGO_ID.test(text)
}

/** Task titles by task number: only some events carry the title, the others carry the number. */
export function eventTaskTitles(events: readonly EventRow[]): ReadonlyMap<string, string> {
  const titles = new Map<string, string>()
  for (const { payload } of events) {
    const id = eventTextAt(payload, 'delegationId')
    const title = eventTextAt(payload, 'title')
    if (id && title) {
      titles.set(id, title)
    }
  }
  return titles
}

/** Who or what the event came from, by name. */
export function eventSourceName(
  event: Pick<EventRow, 'source' | 'payload'>,
  employees: EventEmployeeNames,
  t: Translate
): string {
  const { source, payload } = event
  const at = source.indexOf(':')
  const kind = at === -1 ? source : source.slice(0, at)
  const rest = at === -1 ? '' : source.slice(at + 1)
  const actor = eventTextAt(payload, 'actor', 'name')
  switch (kind) {
    case 'owner':
      return t('ztc.events.source.you', 'You')
    case 'bot':
      return (
        employees.get(rest)?.name ??
        (actor || t('ztc.events.source.goneEmployee', 'An employee who left'))
      )
    case 'automation':
      return eventTextAt(payload, 'automationName') || t('ztc.events.source.automation', 'Scheduled task')
    case 'pipeline':
      return eventTextAt(payload, 'pipelineName') || t('ztc.events.source.pipeline', 'Workflow')
    case 'worker':
      return actor || t('ztc.events.source.worker', 'Background task')
    case 'batch':
      return t('ztc.events.source.batch', 'A batch of tasks')
    case 'card':
      return eventTextAt(payload, 'actionLabel') || t('ztc.events.source.card', 'Home card')
    case 'rule':
      return t('ztc.events.source.rule', 'Event rule')
    case 'local.webhook':
      return t('ztc.events.source.localProgram', 'A program on this computer')
    case 'cli':
      return t('ztc.events.source.cli', 'Command line')
    case 'agent':
      return t('ztc.events.source.agent', 'An employee')
    case 'replay':
      return t('ztc.events.source.replay', 'Run again by you')
    case 'git':
    case 'pr':
      return rest || source
    default:
      return source
  }
}

/** The task or thing the event is about; null when only an id is known, which stays in the details. */
export function readableEventSubject(
  event: Pick<EventRow, 'source' | 'subject' | 'payload'>,
  taskTitles: ReadonlyMap<string, string>
): string | null {
  const { subject, payload, source } = event
  const title =
    eventTextAt(payload, 'title') ||
    taskTitles.get(eventTextAt(payload, 'delegationId') || (subject ?? ''))
  if (title) {
    return title
  }
  const automation = eventTextAt(payload, 'automationName')
  if (automation && !source.startsWith('automation:')) {
    return automation
  }
  if (!subject || looksLikeId(subject) || source.includes(subject) || source.startsWith('card:')) {
    return null
  }
  return /^(?:bot|automation|worker|batch|git):/.test(source) ? null : subject
}

/** Why something went wrong, in the reader's language when Pelago knows the reason. */
export function readableEventError(text: string, t: Translate): string {
  const note = formatLocalizedDelegationNote(t, text)
  const known = note === text ? localizePelagoDirectTurnNotice(text, t) : note
  if (known !== text) {
    return known
  }
  // Somebody's own words are kept; only a program's English message is explained.
  return ONLY_ASCII.test(text) ? formatPelagoUiError(text, t) : text
}

function listedFields(result: Readonly<Record<string, unknown>>): string {
  return Object.entries(result)
    .flatMap(([key, value]) => {
      const shown =
        (typeof value === 'string' && value.trim() !== '' && !looksLikeId(value.trim())) ||
        typeof value === 'number' ||
        typeof value === 'boolean'
      return !shown || QUIET_FIELDS.has(key) || /ids?$/i.test(key) ? [] : [`${key}: ${String(value)}`]
    })
    .slice(0, MAX_LISTED_FIELDS)
    .join(' \u00b7 ')
}

/** One short sentence about the outcome; empty when the event's name already says it all. */
export function eventResultPreview(event: EventRow, t: Translate): string {
  const { type, result, payload } = event
  const clip = (text: string): string => ellipsizeCodeUnits(text, PREVIEW_MAX_CHARS)
  if (typeof result !== 'object' || result === null) {
    return ''
  }
  const reason = eventTextAt(result, 'reason') || eventTextAt(payload, 'reason')
  const error = eventTextAt(result, 'error') || (REASON_CODE.test(reason) ? '' : reason)
  if (error) {
    return clip(readableEventError(error, t))
  }
  for (const field of TEXT_FIELDS) {
    const text = stripQuietBotMarker(eventTextAt(result, field))
    if (isQuietBotResult(text)) {
      return t('bots.chat.nothingToReport', 'Nothing to report')
    }
    if (text) {
      return clip(botChatPreviewText(formatLocalizedDelegationNote(t, text)) || text)
    }
  }
  if (type === 'local.pr.checks_finished') {
    return result.ok === true
      ? t('ztc.events.result.checksPassed', 'All checks passed.')
      : t('ztc.events.result.checksFailed', 'Some checks did not pass.')
  }
  const { total, score, costUsd } = result
  const step = eventTextAt(result, 'nodeTitle')
  if (step) {
    return clip(step)
  }
  if (typeof costUsd === 'number') {
    return costUsd > 0
      ? t('ztc.events.result.cost', 'It cost about {{amount}}', {
          amount: `$${costUsd.toFixed(costUsd < 0.01 ? 4 : 2)}`
        })
      : ''
  }
  if (type === 'delegation.batch.completed' && typeof total === 'number') {
    return t('ztc.events.result.batchTotal', '{{count}} tasks in this batch', { count: total })
  }
  if (typeof score === 'number') {
    return t('ztc.events.result.score', 'Score: {{score}}', { score })
  }
  return clip(listedFields(result))
}
