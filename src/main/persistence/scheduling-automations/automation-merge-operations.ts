// Atomic duplicate-automation merge and 30-day persisted undo preserving every run in history.
import { randomUUID } from 'node:crypto'
import {
  AUTOMATION_MERGE_UNDO_WINDOW_MS,
  type Automation,
  type AutomationMergeMovedRun
} from '../../../shared/automations/automation-definition'
import { evaluateAutomationMergeCompatibility } from '../../../shared/automations/automation-duplicates'
import {
  describePostMergeEdits,
  stripMergeHistory
} from '../../../shared/automations/automation-merge-undo'
import { automationWithLaunchSetup } from '../../../shared/automations/launch/automation-launch-setup'
import { canonicalAutomationSchedule } from '../../../shared/automations/scheduling/automation-schedule-canonical-form'
import { nextAutomationOccurrenceAfter } from '../../../shared/automations/scheduling/automation-schedule-occurrences'
import type { AutomationDefinitionOperations } from './automation-definition-operations'
import { automationScheduleZone } from './automation-schedule-operations'

export type AutomationMergeResult = {
  automation: Automation
  mergeId: string
  mergedCount: number
  preservedRunCount: number
}

export type AutomationMergeUndoInput =
  | string
  | {
      mergeId?: string
      automationId?: string
      confirmDiscardEdits?: boolean
    }

export type AutomationMergeUndoResult = {
  restored: true
  automations: Automation[]
}

/** Retained as a no-op because undo snapshots are now persisted directly on the merged automation. */
export function clearAutomationMergeUndoSnapshotsForTests(): void {}

/**
 * Merges `duplicateIds` into `primaryId` with `combinedRrule`, migrating every historical run
 * onto `primaryId` without evicting any run, and persists a 30-day undo record on the merged task.
 */
export function mergeAutomations(
  operations: AutomationDefinitionOperations,
  input: { primaryId: string; duplicateIds: readonly string[]; combinedRrule?: string }
): AutomationMergeResult {
  const uniqueDupIds = [...new Set(input.duplicateIds.filter((id) => id && id !== input.primaryId))]
  if (uniqueDupIds.length === 0) {
    throw new Error('Select at least two automations to merge.')
  }
  const all = operations.state.automations ?? []
  const primary = all.find((entry) => entry.id === input.primaryId)
  if (!primary) {
    throw new Error('Primary automation not found.')
  }
  const duplicates: Automation[] = []
  for (const id of uniqueDupIds) {
    const found = all.find((entry) => entry.id === id)
    if (!found) {
      throw new Error(`Automation not found: ${id}`)
    }
    duplicates.push(found)
  }
  const group = [primary, ...duplicates]
  const compat = evaluateAutomationMergeCompatibility(group)
  if (!compat.canMerge || !compat.combinedRrule) {
    throw new Error(
      `Cannot merge these automations (${compat.conflictReasons.join(', ') || 'incompatible settings'}).`
    )
  }
  const rrule = canonicalAutomationSchedule(input.combinedRrule ?? compat.combinedRrule)
  const now = Date.now()
  const zone = automationScheduleZone(primary, operations.storageAuthority)
  const nextRunAt = nextAutomationOccurrenceAfter(rrule, primary.dtstart, now, zone)

  const dupIdSet = new Set(uniqueDupIds)
  const prevRuns = operations.state.automationRuns ?? []
  const movedRuns: AutomationMergeMovedRun[] = []
  let preservedRunCount = 0
  const nextRuns = prevRuns.map((run) => {
    if (run.automationId === primary.id) {
      preservedRunCount += 1
      return run
    }
    if (dupIdSet.has(run.automationId)) {
      preservedRunCount += 1
      movedRuns.push({
        runId: run.id,
        fromAutomationId: run.automationId,
        ...(run.runNumber !== undefined ? { originalRunNumber: run.runNumber } : {})
      })
      return {
        ...run,
        automationId: primary.id
      }
    }
    return run
  })

  const mergeId = randomUUID()
  const updatedPrimary: Automation = {
    ...primary,
    rrule,
    nextRunAt,
    updatedAt: now,
    mergeHistory: {
      mergeId,
      mergedAt: now,
      expiresAt: now + AUTOMATION_MERGE_UNDO_WINDOW_MS,
      mergedRrule: rrule,
      previousPrimary: stripMergeHistory(primary),
      removedDuplicates: duplicates.map(stripMergeHistory),
      movedRuns
    }
  }

  operations.state.automations = all
    .filter((entry) => !dupIdSet.has(entry.id))
    .map((entry) => (entry.id === primary.id ? updatedPrimary : entry))
  operations.state.automationRuns = nextRuns
  operations.recordAutomationRunsDelta?.(null, prevRuns, nextRuns)
  operations.flush()

  return {
    automation: automationWithLaunchSetup(updatedPrimary),
    mergeId,
    mergedCount: group.length,
    preservedRunCount
  }
}

/**
 * Reverses a persisted merge within 30 days, restoring removed tasks and pre-merge run assignments
 * while keeping any runs created after the merge on the primary task. Refuses unless confirmed when
 * the merged task was edited after merging.
 */
export function undoMergeAutomations(
  operations: AutomationDefinitionOperations,
  input: AutomationMergeUndoInput
): AutomationMergeUndoResult {
  const opts = typeof input === 'string' ? { mergeId: input } : input
  const all = operations.state.automations ?? []
  const currentPrimary = all.find(
    (entry) =>
      (opts.mergeId && entry.mergeHistory?.mergeId === opts.mergeId) ||
      (opts.automationId && entry.id === opts.automationId && Boolean(entry.mergeHistory))
  )
  const snapshot = currentPrimary?.mergeHistory
  if (!currentPrimary || !snapshot) {
    throw new Error('This merge can no longer be undone.')
  }
  const now = Date.now()
  if (now > snapshot.expiresAt) {
    throw new Error('This merge is older than 30 days and can no longer be undone.')
  }
  const postMergeEdits = describePostMergeEdits(currentPrimary)
  if (postMergeEdits.length > 0 && !opts.confirmDiscardEdits) {
    throw new Error(
      `This merged task was edited after merging (${postMergeEdits.join(', ')}). Confirm to undo and discard those post-merge edits.`
    )
  }

  const existingIds = new Set(all.map((entry) => entry.id))
  const primaryZone = automationScheduleZone(snapshot.previousPrimary, operations.storageAuthority)
  const restoredPrimary: Automation = {
    ...structuredClone(snapshot.previousPrimary),
    nextRunAt: nextAutomationOccurrenceAfter(
      snapshot.previousPrimary.rrule,
      snapshot.previousPrimary.dtstart,
      now,
      primaryZone
    ),
    updatedAt: now
  }
  const restoredDuplicates = snapshot.removedDuplicates
    .filter((dup) => !existingIds.has(dup.id))
    .map((dup) => {
      const zone = automationScheduleZone(dup, operations.storageAuthority)
      return {
        ...structuredClone(dup),
        nextRunAt: nextAutomationOccurrenceAfter(dup.rrule, dup.dtstart, now, zone),
        updatedAt: now
      }
    })

  // Only runs moved from merged-in duplicates move back; runs added after the merge remain on primary.
  const movedByRunId = new Map(snapshot.movedRuns.map((item) => [item.runId, item]))
  const prevRuns = operations.state.automationRuns ?? []
  const nextRuns = prevRuns.map((run) => {
    const moved = movedByRunId.get(run.id)
    if (!moved) {
      return run
    }
    return {
      ...run,
      automationId: moved.fromAutomationId,
      ...(moved.originalRunNumber !== undefined ? { runNumber: moved.originalRunNumber } : {})
    }
  })

  operations.state.automations = [
    ...all.map((entry) => (entry.id === currentPrimary.id ? restoredPrimary : entry)),
    ...restoredDuplicates
  ]
  operations.state.automationRuns = nextRuns
  operations.recordAutomationRunsDelta?.(null, prevRuns, nextRuns)
  operations.flush()

  return {
    restored: true,
    automations: [restoredPrimary, ...restoredDuplicates].map(automationWithLaunchSetup)
  }
}
