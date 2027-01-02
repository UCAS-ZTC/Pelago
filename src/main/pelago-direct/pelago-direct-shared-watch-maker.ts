// For a file in the shared folder that changed while a command ran: whether its time can be trusted to say so, and whose
// it was before.
import type { PelagoDirectExecutionGovernanceBridge } from './pelago-direct-exec-governance-helpers'
import type { SharedFileBefore } from './pelago-direct-shared-shell-gate'

type Inspect = NonNullable<PelagoDirectExecutionGovernanceBridge['inspectSharedFileWrite']>
/** Whose it was before the command, and a free name beside it. */
export type MakerBefore = { isOwn: boolean; author?: string | null; freeName?: string }

/** A disk may keep times as coarse as two seconds. */
const COARSE_TIME_MS = 2_000

/** Its size and time are as before, and it may still have changed: it was written just before the command started, or
 *  something about it did change, as when a program sets the old time again. */
export const isTimeInDoubt = (
  before: { changedAt: number },
  now: { changedAt: number },
  since: number
): boolean => now.changedAt !== before.changedAt || before.changedAt >= since - COARSE_TIME_MS

/** The same rule as for `cp`, for the content that stood there. */
export async function makerBefore(
  saved: SharedFileBefore & { isNamed: boolean; modifiedAt: number },
  since: number,
  inspect: Inspect,
  question: Parameters<Inspect>[0]
): Promise<MakerBefore> {
  const stoodBefore = { sha256: saved.before.sha256, mtimeMs: saved.modifiedAt, at: since }
  const found = await inspect({ ...question, stoodBefore }).catch(() => null)
  return {
    // A file without any record is the employee's to write when the command names it, like with `cp`.
    isOwn: found?.kind === 'allow' && (found.reason !== 'no_record' || saved.isNamed),
    ...(found?.kind === 'block'
      ? { author: found.author.actorName, freeName: found.suggestedFileName }
      : {})
  }
}
