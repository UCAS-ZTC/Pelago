// Compare accepted messages to the saved cursor across handle closes; persist independent proven starts.
// Reads/replays and the offer’s own continuation/start never withdraw it.

import type { AgentSessionJournalReads } from '../../agent-session-journal/journal-reads'
import type { AgentSessionRecoveryCapsule } from '../../../runtime/agent-session/records/agent-session-recovery-capsule'
import type { AgentSessionResumeMarker } from '../../../../shared/agent-session/lifecycle/resume/agent-session-resume-marker'
import type { AgentJournalSubmission } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import { isQueuedAgentJournalSubmission } from '../../../../shared/agent-session/requests/agent-session-queued-submission'
import type { StructuredAgentSessionHostSession } from '../host/structured-agent-session-host-types'
import { isRestartContinuationOf } from './structured-agent-session-restart-continuation-envelope'
import type { StructuredAgentSessionLogger } from '../host/structured-agent-session-logger'

export type StructuredAgentSessionRestartOfferWithdrawal = ReturnType<
  typeof createStructuredAgentSessionRestartOfferWithdrawal
>

export type StructuredAgentSessionRestartOfferSession = Pick<
  StructuredAgentSessionHostSession,
  'journal' | 'child' | 'lastEndedChild' | 'restartResume'
>

export function createStructuredAgentSessionRestartOfferWithdrawal(deps: {
  sessions: ReadonlyMap<string, StructuredAgentSessionRestartOfferSession>
  /** The saved chat of one nobody opened yet, so that a list counts what a click would find; null when it has none. */
  savedReads: (sessionId: string) => Promise<Pick<AgentSessionJournalReads, 'restartProgress'> | null>
  capsule?: Pick<AgentSessionRecoveryCapsule, 'dismiss'>
  logger: StructuredAgentSessionLogger
  now: () => number
  enqueue: <T>(operation: () => Promise<T>) => Promise<T>
}) {
  /** Legacy offers lack cursors, so only proven startup can withdraw them. */
  const sentSince = async (
    marker: AgentSessionResumeMarker,
    counts: (submission: AgentJournalSubmission) => boolean
  ): Promise<boolean> => {
    const taken = marker.journalCursor
    if (!taken) {
      return false
    }
    const reads =
      deps.sessions.get(marker.sessionId)?.journal.reads ?? (await deps.savedReads(marker.sessionId).catch(() => null))
    const progress = await reads?.restartProgress(taken)
    return (
      progress !== undefined &&
      (progress.epoch !== taken.epoch ||
        progress.acceptedInputs.some(
          (submission) => (submission.acceptedSequence ?? 0) > taken.sequence && counts(submission)
        ))
    )
  }

  const movedOn = async (marker: AgentSessionResumeMarker): Promise<boolean> => {
    const session = deps.sessions.get(marker.sessionId)
    // Own queued/rejected continuations allow retry; handover may have delivered despite no answer.
    const accepted = await sentSince(
      marker,
      (submission) =>
        !(
          (isQueuedAgentJournalSubmission(submission) || submission.dispatchState === 'rejected') &&
          isRestartContinuationOf(marker, submission.clientMessageId)
        )
    )
    // Require proven startup and its immutable opening-send identity, even after rejection.
    const started =
      session?.child?.phase === 'ready'
        ? session.child
        : session?.lastEndedChild?.duringStartup === false
          ? session.lastEndedChild
          : undefined
    return (
      accepted ||
      (started !== undefined &&
        !(started.startedFor !== undefined && isRestartContinuationOf(marker, started.startedFor)))
    )
  }

  return {
    movedOn,
    /** A provider-accepted message since the restart, unlike movedOn's admitted-but-unanswered sends, settles a failure. */
    /** Its work was stopped: nobody gave it up by hand, so nobody is told, and the same cut is not offered again. */
    withdraw: async (sessionIds: readonly string[]): Promise<number> =>
      (await deps.enqueue(async () => deps.capsule?.dismiss(sessionIds, deps.now())))?.count ?? 0,
    deliveredSince: (marker: AgentSessionResumeMarker): Promise<boolean> =>
      sentSince(marker, (submission) => submission.dispatchState === 'accepted'),
    /** Retire offer/failure after independent proven startup; failures log without blocking. */
    onAgentStarted: (sessionId: string): void => {
      const session = deps.sessions.get(sessionId)
      const capsule = deps.capsule
      if (!capsule || !session) {
        return
      }
      const startedFor = session.child?.startedFor
      void deps
        .enqueue(() =>
          capsule.dismiss([sessionId], deps.now(), (marker) =>
            startedFor === undefined ? false : isRestartContinuationOf(marker, startedFor)
          )
        )
        .catch(() => {
          deps.logger.warn('withdrawing a restart offer failed', {
            scope: 'restart-offer-withdraw',
            sessionId
          })
        })
    }
  }
}
