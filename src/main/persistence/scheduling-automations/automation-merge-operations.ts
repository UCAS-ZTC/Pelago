// Atomic duplicate-automation merge and reversible undo preserving every run in history.
import { randomUUID } from 'node:crypto'
import type { Automation } from '../../../shared/automations/automation-definition'
import { evaluateAutomationMergeCompatibility } from '../../../shared/automations/automation-duplicates'
import { automationWithLaunchSetup } from '../../../shared/automations/launch/automation-launch-setup'
import { canonicalAutomationSchedule } from '../../../shared/automations/scheduling/automation-schedule-canonical-form'
import { nextAutomationOccurrenceAfter } from '../../../shared/automations/scheduling/automation-schedule-occurrences'
import type { AutomationDefinitionOperations } from './automation-definition-operations'
import { automationScheduleZone } from './automation-schedule-operations'

const MAX_UNDO_SNAPSHOTS = 50

export type AutomationMergeResult = {
  automation: Automation
  mergeId: string
  mergedCount: number
  preservedRunCount: number
}

export type AutomationMergeUndoResult = {
  restored: true
  automations: Automation[]
}

type MovedRunRecord = {
  runId: string
  fromAutomationId: string
  originalRunNumber?: number
}

type AutomationMergeUndoSnapshot = {
  mergeId: string
  mergedAt: number
  primaryId: string
  previousPrimary: Automation
  removedDuplicates: Automation[]
  movedRuns: MovedRunRecord[]
}

const undoSnapshots = new Map<string, AutomationMergeUndoSnapshot>()

export function clearAutomationMergeUndoSnapshotsForTests(): void {
  undoSnapshots.clear()
}

function storeUndoSnapshot(snapshot: AutomationMergeUndoSnapshot): void {
  if (undoSnapshots.size >= MAX_UNDO_SNAPSHOTS) {
    const oldestKey = undoSnapshots.keys().next().value
    if (oldestKey !== undefined) {
      undoSnapshots.delete(oldestKey)
    }
  }
  undoSnapshots.set(snapshot.mergeId, snapshot)
}

/**
 * Merges `duplicateIds` into `primaryId` with `combinedRrule`, migrating every historical run
 * onto `primaryId` without evicting any run, and stores a snapshot for full undo.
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
  const updatedPrimary: Automation = {
    ...primary,
    rrule,
    nextRunAt,
    updatedAt: now
  }

  const dupIdSet = new Set(uniqueDupIds)
  const prevRuns = operations.state.automationRuns ?? []
  const movedRuns: MovedRunRecord[] = []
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
  storeUndoSnapshot({
    mergeId,
    mergedAt: now,
    primaryId: primary.id,
    previousPrimary: structuredClone(primary),
    removedDuplicates: duplicates.map((entry) => structuredClone(entry)),
    movedRuns
  })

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

/** Reverses a previous `mergeAutomations` call, restoring every removed task and run assignment. */
export function undoMergeAutomations(
  operations: AutomationDefinitionOperations,
  mergeId: string
): AutomationMergeUndoResult {
  const snapshot = undoSnapshots.get(mergeId)
  if (!snapshot) {
    throw new Error('This merge can no longer be undone.')
  }
  const all = operations.state.automations ?? []
  const currentPrimary = all.find((entry) => entry.id === snapshot.primaryId)
  if (!currentPrimary) {
    undoSnapshots.delete(mergeId)
    throw new Error('The merged automation no longer exists and cannot be undone.')
  }
  const existingIds = new Set(all.map((entry) => entry.id))
  const now = Date.now()
  const primaryZone = automationScheduleZone(snapshot.previousPrimary, operations.storageAuthority)
  const restoredPrimary: Automation = {
    ...snapshot.previousPrimary,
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
        ...dup,
        nextRunAt: nextAutomationOccurrenceAfter(dup.rrule, dup.dtstart, now, zone),
        updatedAt: now
      }
    })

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
    ...all.map((entry) => (entry.id === snapshot.primaryId ? restoredPrimary : entry)),
    ...restoredDuplicates
  ]
  operations.state.automationRuns = nextRuns
  operations.recordAutomationRunsDelta?.(null, prevRuns, nextRuns)
  operations.flush()
  undoSnapshots.delete(mergeId)

  return {
    restored: true,
    automations: [restoredPrimary, ...restoredDuplicates].map(automationWithLaunchSetup)
  }
}
