import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import type { Automation } from '../../../../../shared/automations/automation-definition'
import {
  getAutomationRunListedAt,
  type AutomationRun,
  type AutomationRunOutcome,
  type AutomationRunStatus,
  type AutomationRunUsageUnavailableReason
} from '../../../../../shared/automations/history/automation-run'
import { wasRunStopped } from '../../../../../shared/automations/history/automation-run-stopped'
import type { ExternalAutomationJob } from '../../../../../shared/automations/external/external-automation'
import {
  formatAutomationDateTime,
  formatAutomationPastTime,
  getAutomationRunStatusLabel
} from '../automation-page-parts'
import {
  getToneForAutomationRunStatus,
  type AutomationLastRunTone
} from '../../../../../shared/automation-last-run'

export type AutomationLastRunSnapshot = {
  at: number | null
  tone: AutomationLastRunTone
  statusLabel: string
  outcome?: AutomationRunOutcome | null
  outcomeSummary?: string | null
  costUsd?: number | null
  costUnavailableReason?: AutomationRunUsageUnavailableReason | null
}

const EXTERNAL_FAILED_STATUSES = new Set(['failed', 'fail', 'error', 'dispatch_failed'])
const EXTERNAL_SUCCEEDED_STATUSES = new Set([
  'ok',
  'completed',
  'success',
  'succeeded',
  'done',
  'healthy'
])

/** Use the authority-projected newest retained run without fetching history; legacy servers fall back to stored lastRunAt alone. */
export function getAutomationRowLastRunSnapshot(
  row: {
    automation: Automation
    usageSummary: {
      lastRunStatus?: AutomationRunStatus | null
      lastRunStopped?: true
      lastRunAt?: number | null
      lastRunListedAt?: number | null
      lastRunOutcome?: AutomationRunOutcome | null
      lastRunOutcomeSummary?: string | null
      lastRunCostUsd?: number | null
      lastRunCostUnavailableReason?: AutomationRunUsageUnavailableReason | null
    } | null
  },
  t?: Translate
): AutomationLastRunSnapshot {
  const status = row.usageSummary?.lastRunStatus
  if (status) {
    const stopped = row.usageSummary?.lastRunStopped === true
    return {
      // Why: rows, rail and run pages name a run by its slot; older hosts only send lastRunAt.
      at:
        row.usageSummary?.lastRunListedAt ??
        row.usageSummary?.lastRunAt ??
        row.automation.lastRunAt ??
        null,
      tone: getToneForAutomationRunStatus(status, stopped),
      statusLabel: getAutomationRunStatusLabel(status, t, stopped),
      ...(row.usageSummary?.lastRunOutcome ? { outcome: row.usageSummary.lastRunOutcome } : {}),
      ...(row.usageSummary?.lastRunOutcomeSummary
        ? { outcomeSummary: row.usageSummary.lastRunOutcomeSummary }
        : {}),
      ...(row.usageSummary?.lastRunCostUsd !== undefined
        ? { costUsd: row.usageSummary.lastRunCostUsd }
        : {}),
      ...(row.usageSummary?.lastRunCostUnavailableReason
        ? { costUnavailableReason: row.usageSummary.lastRunCostUnavailableReason }
        : {})
    }
  }
  return getLocalAutomationLastRunSnapshot(row.automation, undefined, t)
}

export function getLocalAutomationLastRunSnapshot(
  automation: Automation,
  lastRun: AutomationRun | undefined,
  t?: Translate
): AutomationLastRunSnapshot {
  if (lastRun) {
    const stopped = wasRunStopped(lastRun)
    return {
      at: getAutomationRunListedAt(lastRun),
      tone: getToneForAutomationRunStatus(lastRun.status, stopped),
      statusLabel: getAutomationRunStatusLabel(lastRun.status, t, stopped),
      ...(lastRun.outcome ? { outcome: lastRun.outcome } : {}),
      ...(lastRun.outcomeSummary ? { outcomeSummary: lastRun.outcomeSummary } : {}),
      ...(lastRun.usage?.status === 'known' && lastRun.usage.estimatedCostUsd !== null
        ? { costUsd: lastRun.usage.estimatedCostUsd }
        : lastRun.usage?.unavailableReason
          ? { costUnavailableReason: lastRun.usage.unavailableReason }
          : {})
    }
  }
  if (automation.lastRunAt) {
    return {
      at: automation.lastRunAt,
      tone: 'unknown',
      statusLabel: ''
    }
  }
  return { at: null, tone: 'never', statusLabel: '' }
}

function parseExternalLastRunAt(value: string | null): number | null {
  if (!value) {
    return null
  }
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : null
}

export function getExternalAutomationLastRunSnapshot(
  job: ExternalAutomationJob,
  t: Translate = translate
): AutomationLastRunSnapshot {
  const at = parseExternalLastRunAt(job.lastRunAt)
  const raw = job.lastStatus?.trim() ?? ''
  const normalized = raw.toLowerCase()
  if (!at && !raw && !job.lastError) {
    return { at: null, tone: 'never', statusLabel: '' }
  }
  if (EXTERNAL_SUCCEEDED_STATUSES.has(normalized)) {
    return {
      at,
      tone: 'succeeded',
      statusLabel: t('auto.components.automations.automation.list.last.run.done', 'Done')
    }
  }
  if (EXTERNAL_FAILED_STATUSES.has(normalized) || Boolean(job.lastError)) {
    return {
      at,
      tone: 'failed',
      statusLabel: t('auto.components.automations.automation.list.last.run.failed', 'Failed')
    }
  }
  if (raw) {
    return { at, tone: 'unknown', statusLabel: raw }
  }
  return { at, tone: 'unknown', statusLabel: '' }
}

export function formatAutomationLastRunCell(
  snapshot: AutomationLastRunSnapshot,
  now: number,
  t: Translate = translate,
  intlLocale?: string
): { text: string; title: string; tone: AutomationLastRunTone } {
  const status = snapshot.statusLabel.trim()
  if (snapshot.tone === 'never') {
    const never = formatAutomationDateTime(null, t, intlLocale)
    return { text: never, title: never, tone: 'never' }
  }
  if (snapshot.at == null) {
    return {
      text: status || formatAutomationDateTime(null, t, intlLocale),
      title: status,
      tone: snapshot.tone
    }
  }
  const relative = formatAutomationPastTime(snapshot.at, now, t, intlLocale)
  const absolute = formatAutomationDateTime(snapshot.at, t, intlLocale)
  const text =
    status && relative
      ? t(
          'auto.components.automations.automation.list.last.run.statusWithRelative',
          '{{status}} {{relative}}',
          { status, relative }
        )
      : status || relative || absolute
  return {
    text,
    title: status ? `${status} · ${absolute}` : absolute,
    tone: snapshot.tone
  }
}
