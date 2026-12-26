// Safe callback invocation and Auto-CI-Fix dispatch execution helpers for PelagoPrCiSupervisor.
import type { PelagoPrGhClient } from './pelago-pr-ci-gh-client'
import { buildAutoCiFixPrompt } from './pelago-pr-ci-state-machine'
import type {
  PelagoPrCiFixDispatchInput,
  PelagoPrEscalationEvent,
  PelagoPrSnapshot,
  PelagoPrStateChangeEvent,
  PelagoPrTrackRecord
} from './pelago-pr-ci-types'

export async function invokePrCallbackSafe<T>(
  label: string,
  fn: ((event: T) => void | Promise<void>) | undefined,
  event: T
): Promise<void> {
  if (!fn) {
    return
  }
  try {
    await fn(event)
  } catch (error) {
    console.warn(`[pelago-pr-ci] ${label} callback failed`, error)
  }
}

export async function executeAutoCiFixDispatch(input: {
  id: string
  record: PelagoPrTrackRecord
  snapshot: PelagoPrSnapshot
  ghClient: PelagoPrGhClient
  signal: AbortSignal
  now: () => number
  isActive: () => boolean
  commitRecord: (record: PelagoPrTrackRecord) => void
  dispatchCiFix?: (args: PelagoPrCiFixDispatchInput) => Promise<void>
  isFixRunning?: (record: PelagoPrTrackRecord) => boolean | Promise<boolean>
  onStateChange?: (event: PelagoPrStateChangeEvent) => void | Promise<void>
  notifyFounder?: (event: PelagoPrEscalationEvent) => void | Promise<void>
}): Promise<PelagoPrTrackRecord> {
  const { record, snapshot, ghClient, signal, now, isActive, commitRecord } = input
  const checksWithLogs = await ghClient
    .fetchFailedCheckLogs(record.repoPath, snapshot.failedChecks, signal)
    .catch(() => snapshot.failedChecks)
  if (!isActive()) {
    return record
  }
  if (!input.dispatchCiFix) {
    const done: PelagoPrTrackRecord = {
      ...record,
      fixInFlight: false,
      lastFixCompletedAtMs: now(),
      updatedAtMs: now()
    }
    commitRecord(done)
    return done
  }
  const prompt = buildAutoCiFixPrompt(record, snapshot, checksWithLogs)
  try {
    await input.dispatchCiFix({
      record,
      snapshot,
      failedChecks: checksWithLogs,
      prompt,
      attempt: record.fixAttempts
    })
    if (!isActive()) {
      return record
    }
    const stillRunning = input.isFixRunning
      ? await Promise.resolve(input.isFixRunning(record)).catch(() => false)
      : false
    const finishedAt = now()
    const updated: PelagoPrTrackRecord = {
      ...record,
      fixInFlight: stillRunning,
      ...(stillRunning ? {} : { lastFixCompletedAtMs: finishedAt }),
      updatedAtMs: finishedAt
    }
    commitRecord(updated)
    return updated
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    const message = `PR #${snapshot.number} auto-CI-fix dispatch failed: ${detail}`
    const failedAt = now()
    const escalated: PelagoPrTrackRecord = {
      ...record,
      fixInFlight: false,
      lastFixCompletedAtMs: failedAt,
      lifecycleState: 'escalated',
      idlePollCount: 0,
      escalationReason: 'dispatch_failed',
      escalationDetail: message,
      updatedAtMs: failedAt
    }
    commitRecord(escalated)
    await invokePrCallbackSafe('onStateChange', input.onStateChange, {
      record: escalated,
      previousState: record.lifecycleState,
      nextState: 'escalated'
    })
    await invokePrCallbackSafe('notifyFounder', input.notifyFounder, {
      record: escalated,
      reason: 'dispatch_failed',
      message,
      snapshot
    })
    return escalated
  }
}
