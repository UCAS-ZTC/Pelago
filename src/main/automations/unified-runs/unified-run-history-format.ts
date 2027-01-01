// Plain-language text formatter for Unified Run History (CLI & native tools, in the owner's UI language).
import type {
  UnifiedRunItem,
  UnifiedRunKind,
  UnifiedRunsPageResponse
} from '../../../shared/automations/unified-run-history'
import type { UnifiedRunTranslate } from '../../../shared/automations/unified-run-reason-format'
import { englishTranslate } from '../../../shared/i18n/english-translate'
import { getRuntimeDesktopSurface } from '../../runtime/construction/runtime-desktop-surface'

function outcomeText(item: UnifiedRunItem, t: UnifiedRunTranslate): string {
  if (item.waitingFor?.kind === 'resume') {
    return t('pelago.org.delegation.waiting.resume', 'Waiting to resume')
  }
  if (item.waitingFor) {
    return item.waitingFor.kind === 'review'
      ? t('automations.unifiedRuns.outcome.waitingReview', 'Waiting on {{name}} to review', {
          name: item.waitingFor.botName
        })
      : t('automations.unifiedRuns.outcome.waitingHandle', 'Waiting on {{name}}', {
          name: item.waitingFor.botName
        })
  }
  if (item.isAnswered) {
    return t('automations.unifiedRuns.outcome.answered', 'Answered')
  }
  switch (item.outcome) {
    case 'done':
      return t('automations.unifiedRuns.outcome.done', 'Done')
    case 'nothing_to_do':
      return t('automations.unifiedRuns.outcome.nothingToDo', 'Nothing to do')
    case 'needs_owner':
      return t('automations.unifiedRuns.outcome.needsOwner', 'Needs your action')
    case 'failed':
      return t('automations.unifiedRuns.outcome.failed', 'Failed')
    case 'running':
      return t('automations.unifiedRuns.outcome.running', 'In progress')
    case 'stopped':
      return t('automations.unifiedRuns.outcome.stopped', 'Stopped')
    case 'skipped':
      return t('automations.unifiedRuns.outcome.skipped', 'Did not run')
    case 'trial':
      return t('automations.unifiedRuns.outcome.trial', 'Trial run')
    default:
      return t('automations.unifiedRuns.outcome.unspecified', 'Not reported')
  }
}

function kindText(kind: UnifiedRunKind, t: UnifiedRunTranslate): string {
  switch (kind) {
    case 'scheduled':
      return t('automations.unifiedRuns.kind.scheduled', 'Scheduled')
    case 'event':
      return t('automations.unifiedRuns.kind.event', 'Event')
    case 'workflow':
      return t('automations.unifiedRuns.kind.workflow', 'Workflow')
    case 'delegation':
      return t('automations.unifiedRuns.kind.delegation', 'Assigned')
  }
}

function formatDurationShort(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) {
    return '-'
  }
  if (ms < 1_000) {
    return '<1s'
  }
  const sec = Math.round(ms / 1_000)
  if (sec < 60) {
    return `${sec}s`
  }
  const min = Math.floor(sec / 60)
  const rem = sec % 60
  return rem > 0 ? `${min}m ${rem}s` : `${min}m`
}

function formatCostShort(cost: UnifiedRunItem['cost'], t: UnifiedRunTranslate): string {
  if (cost.status !== 'known') {
    return t('automations.unifiedRuns.costUnknown', 'Unknown')
  }
  return cost.usd < 0.01 && cost.usd > 0 ? '<$0.01' : `$${cost.usd.toFixed(2)}`
}

/** Formats a unified run history page for CLI and native employee tool output in the owner's UI language. */
export function formatUnifiedRunsText(
  page: UnifiedRunsPageResponse,
  translate?: UnifiedRunTranslate
): string {
  const t = translate ?? getRuntimeDesktopSurface().translateNotification ?? englishTranslate
  const s = page.todaySummary
  const lines: string[] = [
    `${t('automations.unifiedRuns.todayLabel', 'Today')}: ${t('automations.unifiedRuns.summaryTotal', 'Total {{count}}', { count: s.total })} | ${t('automations.unifiedRuns.summaryDone', 'Done {{count}}', { count: s.done })} | ${t('automations.unifiedRuns.summaryNeedsYou', 'Needs your action {{count}}', { count: s.needsOwner })} | ${t('automations.unifiedRuns.summaryFailed', 'Failed {{count}}', { count: s.failed })} | ${t('automations.unifiedRuns.summaryRunning', 'In progress {{count}}', { count: s.running })}`
  ]
  for (const err of page.sourceErrors) {
    lines.push(
      t(
        'automations.unifiedRuns.sourceLoadFailed',
        'Could not load {{source}} records; other records are still shown.',
        { source: kindText(err.source, t) }
      )
    )
  }
  if (page.items.length === 0) {
    lines.push(
      page.sourceErrors.length > 0
        ? t('automations.unifiedRuns.someSourcesFailedTitle', 'Some run records could not be loaded')
        : t('automations.unifiedRuns.noMatchingRuns', 'No matching runs')
    )
    return lines.join('\n')
  }
  const costCol = t('automations.unifiedRuns.col.cost', 'Cost')
  const filesCol = t('automations.unifiedRuns.col.deliverables', 'Files')
  for (const item of page.items) {
    const when = new Date(item.occurredAt).toISOString().replace('T', ' ').slice(0, 16)
    const who = item.botName ?? '-'
    const dur = formatDurationShort(item.durationMs)
    const cost = formatCostShort(item.cost, t)
    const files =
      item.deliverables.length > 0
        ? ` | ${filesCol}: ${item.deliverables.map((d) => d.name).join(', ')}`
        : ''
    const note = item.needsText || item.errorText || item.summary
    const notePart = note ? ` — ${note}` : ''
    lines.push(
      `- [${kindText(item.kind, t)}] ${item.title} | ${who} | ${when} | ${dur} | ${outcomeText(item, t)} | ${costCol}: ${cost}${files}${notePart}`
    )
  }
  if (page.nextCursor) {
    lines.push(`More runs available (cursor: ${page.nextCursor})`)
  }
  return lines.join('\n')
}
