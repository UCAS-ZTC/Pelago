// Semantic badge variant mapping, localized state labels, and duration formatting for SOP Pipelines UI.
import type { Translate } from '@/i18n/use-translate'
import type { PelagoPipelinePausedReason } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import type { PelagoTaskState } from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'

export type PelagoStatusBadgeVariant =
  | 'default'
  | 'secondary'
  | 'destructive'
  | 'outline'
  | 'success'
  | 'warning'

export function pelagoTaskStateBadgeVariant(status: PelagoTaskState): PelagoStatusBadgeVariant {
  switch (status) {
    case 'completed':
      return 'success'
    case 'working':
      return 'default'
    case 'input-required':
      return 'warning'
    case 'failed':
      return 'destructive'
    case 'canceled':
      return 'outline'
    case 'submitted':
      return 'secondary'
  }
}

export function pelagoTaskStateLabel(
  t: Translate,
  status: PelagoTaskState,
  pausedReason?: PelagoPipelinePausedReason | null
): string {
  switch (status) {
    case 'submitted':
      return t('pelago.pipelines.state.submitted', 'Queued')
    case 'working':
      return t('pelago.pipelines.state.working', 'Running')
    case 'input-required':
      if (pausedReason === 'interrupted') {
        return t('pelago.pipelines.state.interrupted', 'Interrupted')
      }
      if (pausedReason === 'owner_paused') {
        return t('pelago.pipelines.state.paused', 'Paused')
      }
      if (pausedReason === 'budget_locked') {
        return t('pelago.pipelines.state.budgetLocked', 'Budget locked')
      }
      if (pausedReason === 'gate_escalated') {
        return t('pelago.pipelines.state.waitsForYou', 'Needs your action')
      }
      return t('pelago.pipelines.state.inputRequired', 'Waiting Approval')
    case 'completed':
      return t('pelago.pipelines.state.completed', 'Completed')
    case 'failed':
      return t('pelago.pipelines.state.failed', 'Failed')
    case 'canceled':
      return t('pelago.pipelines.state.canceled', 'Canceled')
  }
}

export function formatPipelineDurationMs(rawMs: number): string {
  const ms = Math.max(0, Math.round(rawMs))
  if (ms < 1_000) {
    return `${ms}ms`
  }
  if (ms < 60_000) {
    return `${(ms / 1_000).toFixed(1)}s`
  }
  const min = Math.floor(ms / 60_000)
  const sec = Math.round((ms % 60_000) / 1_000)
  return `${min}m ${sec}s`
}

export function formatPipelineDuration(
  startedAt: number | null,
  finishedAt: number | null,
  nowMs?: number
): string {
  if (!startedAt) {
    return '—'
  }
  const end = finishedAt ?? nowMs ?? Date.now()
  return formatPipelineDurationMs(end - startedAt)
}

export function formatPipelineCostCapUsd(usd: number): string {
  if (usd > 0 && usd < 0.01) {
    return usd.toFixed(4).replace(/0$/, '')
  }
  return usd.toFixed(2)
}
