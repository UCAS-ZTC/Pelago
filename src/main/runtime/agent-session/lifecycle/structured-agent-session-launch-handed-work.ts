// Handed-over work branch of startup launch continuation, extracted to keep launch continuation focused.

import { AGENT_SESSION_RESTART_AUTO_CONTINUATION_NOTE } from '../../../../shared/agent-session/lifecycle/stopping/agent-session-restart-continuation'
import type { StructuredAgentSessionRestartResume } from '../../../native-chat/agent-session-wire/recovery/structured-agent-session-restart-resume-contract'
import type { StructuredAgentSessionResumeCandidate } from '../../../native-chat/agent-session-wire/recovery/structured-agent-session-restart-resume-set'

export const HANDED_WORK_LAUNCH_CONCURRENCY = 2

export type HandedWorkClassificationBatch = {
  /** Eligible handed-work sessions mapped to their durable per-work-item dedupe keys (max 1 auto-resume). */
  workKeys: ReadonlyMap<string, string>
  /** Sessions that must never auto-resume even if the global preference is enabled. */
  blocked: ReadonlySet<string>
}

export type HandedWorkLaunchContinuationDeps = {
  /** Wait until accounts/models/org/pipelines have finished startup initialization. */
  waitUntilReady: () => Promise<void>
  classify: (
    candidates: readonly StructuredAgentSessionResumeCandidate[]
  ) => Promise<HandedWorkClassificationBatch>
  pruneUpdateSnapshot?: (sessionIds: readonly string[]) => Promise<void>
  onFailed?: (sessionIds: readonly string[]) => void
}

type HandedWorkLaunchResult = {
  continued: ReadonlySet<string>
  handedOff: ReadonlySet<string>
}

/** Auto-resumes eligible handed-over work when global restart auto-resume is off, keeping owner offers clean. */
export async function continueHandedWorkOnlyAtLaunch(input: {
  restartResume: Pick<StructuredAgentSessionRestartResume, 'list' | 'continueAfterRestart'>
  handedWork: HandedWorkLaunchContinuationDeps
  owner: string
  recordedSince: number
  onReserved: (rows: StructuredAgentSessionResumeCandidate[]) => void
}): Promise<HandedWorkLaunchResult> {
  const { restartResume, handedWork, owner, recordedSince, onReserved } = input
  await handedWork.waitUntilReady()
  const fresh = (await restartResume.list()).filter(
    (candidate) => candidate.recordedAt >= recordedSince
  )
  if (fresh.length === 0) {
    return { continued: new Set(), handedOff: new Set() }
  }
  const { workKeys } = await handedWork.classify(fresh)
  if (workKeys.size === 0) {
    return { continued: new Set(), handedOff: new Set() }
  }
  const answer = await restartResume.continueAfterRestart([...workKeys.keys()], owner, undefined, {
    automatic: true,
    automaticWorkKeys: workKeys,
    maxConcurrency: HANDED_WORK_LAUNCH_CONCURRENCY,
    continuedNote: AGENT_SESSION_RESTART_AUTO_CONTINUATION_NOTE,
    recordedSince,
    onReserved: (rows) => {
      const reservedIds = rows.map((row) => row.sessionId)
      if (reservedIds.length > 0 && handedWork.pruneUpdateSnapshot) {
        void handedWork
          .pruneUpdateSnapshot(reservedIds)
          .catch(() => undefined)
          // Release launch.taken with [] so owner toast/count only reflects remaining manual offers.
          .finally(() => onReserved([]))
        return
      }
      onReserved([])
    }
  })
  const continued = new Set(
    answer.continued.flatMap((outcome) =>
      outcome.outcome === 'continued' ? [outcome.sessionId] : []
    )
  )
  const handedOff = new Set(
    answer.continued.flatMap((outcome) =>
      outcome.outcome === 'refused' ? [] : [outcome.sessionId]
    )
  )
  const failedIds = answer.continued.flatMap((outcome) =>
    outcome.outcome === 'continued' ? [] : [outcome.sessionId]
  )
  if (failedIds.length > 0) {
    handedWork.onFailed?.(failedIds)
  }
  return { continued, handedOff }
}

/** Filters & keys pending offers when global restart auto-resume is on, preserving forbidden-state guards. */
export async function prepareGlobalAutoResumeWithHandedWork(input: {
  restartResume: Pick<StructuredAgentSessionRestartResume, 'list'>
  handedWork: HandedWorkLaunchContinuationDeps
  recordedSince: number
}): Promise<{
  eligibleIds: string[]
  workKeys: ReadonlyMap<string, string>
  continuedNote: (sessionId: string) => string | undefined
}> {
  await input.handedWork.waitUntilReady()
  const fresh = (await input.restartResume.list()).filter(
    (candidate) => candidate.recordedAt >= input.recordedSince
  )
  if (fresh.length === 0) {
    return { eligibleIds: [], workKeys: new Map(), continuedNote: () => undefined }
  }
  const { workKeys, blocked } = await input.handedWork.classify(fresh)
  const eligibleIds = fresh
    .filter((candidate) => !blocked.has(candidate.sessionId))
    .map((candidate) => candidate.sessionId)
  return {
    eligibleIds,
    workKeys,
    continuedNote: (sessionId) =>
      workKeys.has(sessionId) ? AGENT_SESSION_RESTART_AUTO_CONTINUATION_NOTE : undefined
  }
}

/** Prunes reserved sessions from the update-recovery snapshot before resolving `launch.taken`. */
export function onReservedPruningUpdateSnapshot(
  pruneUpdateSnapshot: ((sessionIds: readonly string[]) => Promise<void>) | undefined,
  onReserved: (rows: StructuredAgentSessionResumeCandidate[]) => void
): (rows: StructuredAgentSessionResumeCandidate[]) => void {
  return (rows) => {
    const ids = rows.map((row) => row.sessionId)
    if (ids.length > 0 && pruneUpdateSnapshot) {
      void pruneUpdateSnapshot(ids)
        .catch(() => undefined)
        .finally(() => onReserved(rows))
      return
    }
    onReserved(rows)
  }
}
