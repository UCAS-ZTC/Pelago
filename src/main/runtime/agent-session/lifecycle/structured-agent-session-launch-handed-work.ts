// Handed-over work branch of startup launch continuation, extracted to keep launch continuation focused.

import { AGENT_SESSION_RESTART_AUTO_CONTINUATION_NOTE } from '../../../../shared/agent-session/lifecycle/stopping/agent-session-restart-continuation'
import type { StructuredAgentSessionRestartResume } from '../../../native-chat/agent-session-wire/recovery/structured-agent-session-restart-resume-contract'
import type { StructuredAgentSessionResumeCandidate } from '../../../native-chat/agent-session-wire/recovery/structured-agent-session-restart-resume-set'
import type { AgentSessionRecordStore } from '../records/agent-session-record-store'
import {
  listProviderRelaysAtLaunch,
  providerRelayRunLiveness
} from '../../../provider-relay/app-provider-relays'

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

/** Ends what a kept agent still does when its work was stopped. A stop that the end of the app cut short is finished
 *  first; its records say what was stopped. */
export async function endStoppedWorkOfKept(
  deps: {
    handedWork?: Pick<HandedWorkLaunchContinuationDeps, 'waitUntilReady'>
    endStoppedWork?: (sessionId: string) => Promise<void>
  },
  sessionId: string
): Promise<void> {
  try {
    await deps.handedWork?.waitUntilReady()
    await deps.endStoppedWork?.(sessionId)
  } catch (error) {
    console.warn('[agent-session] ending stopped work of a kept chat agent failed', error)
  }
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
  suppressSession?: (sessionId: string) => Promise<boolean>
}): Promise<HandedWorkLaunchResult> {
  const { restartResume, handedWork, owner, recordedSince, onReserved, suppressSession } = input
  await handedWork.waitUntilReady()
  const fresh = (await restartResume.list()).filter(
    (candidate) => candidate.recordedAt >= recordedSince
  )
  if (fresh.length === 0) {
    return { continued: new Set(), handedOff: new Set() }
  }
  const { workKeys: rawWorkKeys } = await handedWork.classify(fresh)
  const workKeys = new Map<string, string>()
  for (const [sessionId, key] of rawWorkKeys) {
    if (suppressSession && (await suppressSession(sessionId).catch(() => false))) {
      continue
    }
    workKeys.set(sessionId, key)
  }
  if (workKeys.size === 0) {
    return { continued: new Set(), handedOff: new Set() }
  }
  const pruning = createPruningReservationCallback(
    handedWork.pruneUpdateSnapshot,
    onReserved,
    () => []
  )
  let answer: Awaited<ReturnType<typeof restartResume.continueAfterRestart>>
  try {
    answer = await restartResume.continueAfterRestart([...workKeys.keys()], owner, undefined, {
      automatic: true,
      automaticWorkKeys: workKeys,
      maxConcurrency: HANDED_WORK_LAUNCH_CONCURRENCY,
      continuedNote: AGENT_SESSION_RESTART_AUTO_CONTINUATION_NOTE,
      recordedSince,
      onReserved: pruning.onReserved
    })
  } finally {
    await pruning.waitForPrune()
  }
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
  suppressSession?: (sessionId: string) => Promise<boolean>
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
  const eligibleIds: string[] = []
  for (const candidate of fresh) {
    if (blocked.has(candidate.sessionId)) {
      continue
    }
    if (input.suppressSession && (await input.suppressSession(candidate.sessionId).catch(() => false))) {
      continue
    }
    eligibleIds.push(candidate.sessionId)
  }
  return {
    eligibleIds,
    workKeys,
    continuedNote: (sessionId) =>
      workKeys.has(sessionId) ? AGENT_SESSION_RESTART_AUTO_CONTINUATION_NOTE : undefined
  }
}

/** Resolves a per-session suppression predicate when global emergency stop is active. */
export async function resolveLaunchEmergencyStopSuppression(
  isEmergencyStopped?: () => Promise<boolean>,
  isAutomaticSession?: (sessionId: string) => Promise<boolean>
): Promise<((sessionId: string) => Promise<boolean>) | undefined> {
  const emergencyStopped = isEmergencyStopped
    ? await isEmergencyStopped().catch(() => true)
    : false
  if (!emergencyStopped) {
    return undefined
  }
  return async (sessionId: string): Promise<boolean> =>
    isAutomaticSession ? isAutomaticSession(sessionId).catch(() => false) : false
}

/** Prepares eligible restart continuation IDs for global auto-resume, respecting handed-work and emergency-stop guards. */
export async function resolveGlobalLaunchContinuationBatch(input: {
  restartResume: Pick<StructuredAgentSessionRestartResume, 'list'>
  handedWork?: HandedWorkLaunchContinuationDeps
  recordedSince: number
  suppressSession?: (sessionId: string) => Promise<boolean>
}): Promise<{
  eligibleIds: string[]
  workKeys: ReadonlyMap<string, string>
  continuedNote: (sessionId: string) => string | undefined
} | null> {
  if (input.handedWork) {
    return prepareGlobalAutoResumeWithHandedWork({
      restartResume: input.restartResume,
      handedWork: input.handedWork,
      recordedSince: input.recordedSince,
      suppressSession: input.suppressSession
    })
  }
  if (input.suppressSession) {
    return filterCandidatesByEmergencyStop(
      input.restartResume,
      input.recordedSince,
      input.suppressSession
    )
  }
  return null
}

/** Filters restart offers during emergency stop when handed-work classifier is not configured. */
export async function filterCandidatesByEmergencyStop(
  restartResume: Pick<StructuredAgentSessionRestartResume, 'list'>,
  recordedSince: number,
  suppressSession: (sessionId: string) => Promise<boolean>
): Promise<{
  eligibleIds: string[]
  workKeys: ReadonlyMap<string, string>
  continuedNote: (sessionId: string) => string | undefined
}> {
  const fresh = (await restartResume.list()).filter(
    (candidate) => candidate.recordedAt >= recordedSince
  )
  const eligibleIds: string[] = []
  for (const candidate of fresh) {
    if (!(await suppressSession(candidate.sessionId).catch(() => false))) {
      eligibleIds.push(candidate.sessionId)
    }
  }
  return { eligibleIds, workKeys: new Map(), continuedNote: () => undefined }
}

/** Lists held sessions whose daemon-relayed provider agent is still alive at launch. */
export async function listKeptRunningProviderRelays(
  store: Pick<AgentSessionRecordStore, 'listHeldSessionIds' | 'getRecord'>
): Promise<ReadonlySet<string>> {
  await listProviderRelaysAtLaunch()
  // Held chats whose run may still be going; each relayed run asks only its daemon start.
  const held = store.listHeldSessionIds()
  const verdicts = await Promise.all(
    held.map(async (sessionId) => {
      const record = store.getRecord(sessionId)
      return record ? providerRelayRunLiveness(record) : 'gone'
    })
  )
  return new Set(held.filter((_, index) => verdicts[index] !== 'gone'))
}

/** Prunes reserved sessions from the update-recovery snapshot and exposes a handle to await completion. */
export function createPruningReservationCallback(
  pruneUpdateSnapshot: ((sessionIds: readonly string[]) => Promise<void>) | undefined,
  onReserved: (rows: StructuredAgentSessionResumeCandidate[]) => void,
  mapRows: (
    rows: StructuredAgentSessionResumeCandidate[]
  ) => StructuredAgentSessionResumeCandidate[] = (rows) => rows
): {
  onReserved: (rows: StructuredAgentSessionResumeCandidate[]) => void
  waitForPrune: () => Promise<void>
} {
  let pending: Promise<void> = Promise.resolve()
  return {
    onReserved: (rows) => {
      const ids = rows.map((row) => row.sessionId)
      const forwarded = mapRows(rows)
      if (ids.length > 0 && pruneUpdateSnapshot) {
        pending = pruneUpdateSnapshot(ids)
          .catch(() => undefined)
          .finally(() => onReserved(forwarded))
        return
      }
      onReserved(forwarded)
    },
    waitForPrune: () => pending
  }
}

/** Prunes reserved sessions from the update-recovery snapshot before resolving `launch.taken`. */
export function onReservedPruningUpdateSnapshot(
  pruneUpdateSnapshot: ((sessionIds: readonly string[]) => Promise<void>) | undefined,
  onReserved: (rows: StructuredAgentSessionResumeCandidate[]) => void
): (rows: StructuredAgentSessionResumeCandidate[]) => void {
  return createPruningReservationCallback(pruneUpdateSnapshot, onReserved).onReserved
}
