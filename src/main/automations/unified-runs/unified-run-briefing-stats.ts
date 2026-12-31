// Server-side window counts and consecutive scheduled-task failure streaks for Briefing Home.
import type { Automation } from '../../../shared/automations/automation-definition'
import {
  compareUnifiedRunsDesc,
  type UnifiedRunFailingSchedule,
  type UnifiedRunItem,
  type UnifiedRunRangeSummary
} from '../../../shared/automations/unified-run-history'

const IGNORED_STREAK_OUTCOMES = new Set(['running', 'skipped', 'trial'])
const MAX_FAILING_SCHEDULES = 5

/** Splits mapped rows into `today` (`[todayStartMs, now]`) and optional caller window `[rangeSinceMs, rangeUntilMs]`. */
export function partitionSummaryRows<T extends { occurredAt: number }>(
  rows: readonly T[],
  bounds: {
    todayStartMs: number
    now: number
    rangeSinceMs: number | undefined
    rangeUntilMs: number
  }
): { todayItems: T[]; rangeItems: T[] } {
  const todayItems: T[] = []
  const rangeItems: T[] = []
  for (const item of rows) {
    if (item.occurredAt >= bounds.todayStartMs && item.occurredAt <= bounds.now) {
      todayItems.push(item)
    }
    if (
      bounds.rangeSinceMs !== undefined &&
      item.occurredAt >= bounds.rangeSinceMs &&
      item.occurredAt <= bounds.rangeUntilMs
    ) {
      rangeItems.push(item)
    }
  }
  return { todayItems, rangeItems }
}

/** Counts `done` and `failed` runs within `[sinceMs, untilMs]` without shipping full history to the renderer. */
export function buildUnifiedRangeSummary(input: {
  items: readonly UnifiedRunItem[]
  sinceMs: number
  untilMs: number
  truncated: boolean
}): UnifiedRunRangeSummary {
  let done = 0
  let failed = 0
  for (const item of input.items) {
    if (item.occurredAt < input.sinceMs || item.occurredAt > input.untilMs) {
      continue
    }
    if (item.outcome === 'done') {
      done += 1
    } else if (item.outcome === 'failed') {
      failed += 1
    }
  }
  return {
    done,
    failed,
    ...(input.truncated ? { truncated: true } : {})
  }
}

/**
 * Computes enabled scheduled tasks whose most recent final runs failed at least twice in a row.
 * Ignores in-progress, skipped, and trial runs so only genuine consecutive failures trigger a notice.
 */
export function computeConsecutiveFailingSchedules(
  scheduledItems: readonly UnifiedRunItem[],
  autoById: ReadonlyMap<string, Automation>
): UnifiedRunFailingSchedule[] {
  const byAutomation = new Map<string, UnifiedRunItem[]>()
  for (const item of scheduledItems) {
    if (item.kind !== 'scheduled' || item.openTarget.kind !== 'automation_run') {
      continue
    }
    const auto = autoById.get(item.openTarget.automationId)
    if (auto && !auto.enabled) {
      continue
    }
    let list = byAutomation.get(item.openTarget.automationId)
    if (!list) {
      list = []
      byAutomation.set(item.openTarget.automationId, list)
    }
    list.push(item)
  }

  const failing: UnifiedRunFailingSchedule[] = []
  for (const [automationId, runs] of byAutomation) {
    const ordered = [...runs].sort(compareUnifiedRunsDesc)
    let streak = 0
    let latestFailed: UnifiedRunItem | null = null
    for (const run of ordered) {
      if (IGNORED_STREAK_OUTCOMES.has(run.outcome)) {
        continue
      }
      if (run.outcome === 'failed') {
        streak += 1
        if (!latestFailed) {
          latestFailed = run
        }
      } else {
        break
      }
    }
    if (streak >= 2 && latestFailed && latestFailed.openTarget.kind === 'automation_run') {
      const auto = autoById.get(automationId)
      failing.push({
        automationId,
        automationName: auto?.name || latestFailed.title,
        botId: latestFailed.botId,
        botName: latestFailed.botName,
        consecutiveFailures: streak,
        latestRunId: latestFailed.openTarget.runId,
        latestOccurredAt: latestFailed.occurredAt
      })
    }
  }

  return failing
    .sort((a, b) => b.consecutiveFailures - a.consecutiveFailures || b.latestOccurredAt - a.latestOccurredAt)
    .slice(0, MAX_FAILING_SCHEDULES)
}
