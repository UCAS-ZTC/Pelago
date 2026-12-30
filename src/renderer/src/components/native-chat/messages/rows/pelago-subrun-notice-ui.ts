// Plain-language formatting for background model-subtask completion rows in native chat.
// Keeps the collapsed line free of internal IDs/model strings and tucks technical details inside expand.
import type { Translate } from '@/i18n/use-translate'
import {
  parseModelSubrunNotice,
  type ModelSubrunNoticeOutcome,
  type ParsedModelSubrunItem
} from '../../../../../../shared/ztc-bots/pelago-subrun-notice-text'

export type ModelSubrunNoticeView = {
  headline: string
  detailsMarkdown: string
  hasDetails: boolean
}

const MAX_TASK_PREVIEW_CHARS = 30

function clipTaskPreview(raw: string | undefined): string {
  const cleaned = raw?.replace(/\s+/g, ' ').trim() ?? ''
  if (!cleaned) {
    return ''
  }
  const chars = Array.from(cleaned)
  return chars.length <= MAX_TASK_PREVIEW_CHARS
    ? cleaned
    : `${chars.slice(0, MAX_TASK_PREVIEW_CHARS).join('').trimEnd()}\u2026`
}

function singleHeadline(
  outcome: ModelSubrunNoticeOutcome,
  item: ParsedModelSubrunItem | undefined,
  t: Translate
): string {
  const task = clipTaskPreview(item?.task)
  const effective =
    outcome === 'restarted'
      ? 'restarted'
      : item?.status === 'timeout' || outcome === 'timeout'
        ? 'timeout'
        : item?.status === 'failed' || outcome === 'failed'
          ? 'failed'
          : 'completed'
  if (effective === 'restarted') {
    return task
      ? t(
          'pelago.subrun.restartedWithTask',
          'App restarted; background subtask was interrupted: {{task}}',
          { task }
        )
      : t('pelago.subrun.restarted', 'App restarted; background subtask was interrupted')
  }
  if (effective === 'timeout') {
    return task
      ? t('pelago.subrun.timeoutWithTask', 'Background subtask timed out: {{task}}', { task })
      : t('pelago.subrun.timeout', 'Background subtask timed out')
  }
  if (effective === 'failed') {
    return task
      ? t('pelago.subrun.failedWithTask', 'Background subtask failed: {{task}}', { task })
      : t('pelago.subrun.failed', 'Background subtask failed')
  }
  return task
    ? t('pelago.subrun.completedWithTask', 'Background subtask finished: {{task}}', { task })
    : t('pelago.subrun.completed', 'Background subtask finished')
}

function batchHeadline(
  outcome: ModelSubrunNoticeOutcome,
  items: readonly ParsedModelSubrunItem[],
  t: Translate
): string {
  const total = items.length
  const done = items.filter((item) => item.status === 'completed').length
  const unfinished = total - done
  if (outcome === 'restarted') {
    return t(
      'pelago.subrun.batchRestarted',
      'App restarted; {{total}} background subtasks were interrupted',
      { total }
    )
  }
  if (unfinished === 0) {
    return t('pelago.subrun.batchCompleted', 'All {{total}} background subtasks finished', { total })
  }
  if (done === 0) {
    return t('pelago.subrun.batchUnfinished', '{{total}} background subtasks did not finish', {
      total
    })
  }
  return t(
    'pelago.subrun.batchMixed',
    '{{total}} background subtasks returned: {{done}} finished, {{unfinished}} unfinished',
    { total, done, unfinished }
  )
}

function formatItemDetails(item: ParsedModelSubrunItem, t: Translate): string {
  const parts: string[] = []
  if (item.task) {
    parts.push(`**${item.task.replace(/[*_`\\]/g, '\\$&')}**`)
  }
  if (item.body) {
    parts.push(item.body)
  }
  if (item.modifiedFiles.length > 0) {
    parts.push(
      `${t('pelago.subrun.detailFiles', 'Changed files')}: ${item.modifiedFiles.join(', ')}`
    )
  }
  const metaLines: string[] = []
  if (item.runId) {
    metaLines.push(`- ${t('pelago.subrun.detailId', 'Subtask ID')}: \`${item.runId}\``)
  }
  if (item.model) {
    const tierSuffix = item.tier ? ` (${item.tier})` : ''
    metaLines.push(`- ${t('pelago.subrun.detailModel', 'Model')}: \`${item.model}\`${tierSuffix}`)
  }
  if (metaLines.length > 0) {
    parts.push(metaLines.join('\n'))
  }
  return parts.join('\n\n')
}

export function formatModelSubrunNoticeView(
  rawText: string,
  t: Translate
): ModelSubrunNoticeView | null {
  const parsed = parseModelSubrunNotice(rawText)
  if (!parsed) {
    return null
  }
  const headline =
    parsed.items.length > 1
      ? batchHeadline(parsed.outcome, parsed.items, t)
      : singleHeadline(parsed.outcome, parsed.items[0], t)
  const detailsMarkdown = parsed.items
    .map((item) => formatItemDetails(item, t))
    .filter(Boolean)
    .join('\n\n---\n\n')
  return {
    headline,
    detailsMarkdown,
    hasDetails: detailsMarkdown.trim().length > 0
  }
}
