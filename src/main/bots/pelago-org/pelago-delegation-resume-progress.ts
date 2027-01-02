// What a task says of itself while it waits to be resumed.
import type { PelagoDelegationLiveProgress } from '../../../shared/ztc-bots/pelago-delegation-question-contract'
import type { PelagoDigestLocale } from '../../../shared/ztc-bots/pelago-operating-digest-rpc'
import { fillOverviewCopy } from './pelago-company-overview-copy'
import { DELEGATION_PROGRESS_COPY } from './pelago-delegation-progress-copy'
import type { TaskToResume } from './pelago-tasks-to-resume'

/** An open question or request of its own is named before this, and one below it before the work that waits below. */
export function progressToResume(
  progress: PelagoDelegationLiveProgress,
  waits: TaskToResume | undefined,
  botNameById: ReadonlyMap<string, string>,
  locale: PelagoDigestLocale
): PelagoDelegationLiveProgress {
  const asks = progress.source === 'waiting_answer' || progress.source === 'waiting_approval'
  if (!waits || (asks && !(progress.waitingBelowName && waits.belowBotId === null))) {
    return progress
  }
  const copy = DELEGATION_PROGRESS_COPY[locale]
  const below = waits.belowBotId && (botNameById.get(waits.belowBotId) ?? waits.belowBotId)
  return {
    note: below ? fillOverviewCopy(copy.toResumeBelow, { name: below }) : copy.toResume,
    updatedAt: waits.since,
    source: 'waiting_resume',
    waitingOnKind: 'resume',
    waitingOnBotId: null,
    waitingOnName: null,
    waitingBelowName: below,
    waitingSinceAt: waits.since,
    resumeSessionIds: waits.sessionIds,
    ...(progress.elapsedMs === undefined ? {} : { elapsedMs: progress.elapsedMs })
  }
}
