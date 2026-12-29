import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { useUnfinishedWork, type AutomaticWorkRecords } from './pelago-unfinished-work'
import { PelagoUnfinishedWorkNotice } from './PelagoUnfinishedWorkNotice'

const NONE: readonly never[] = []

/** The home page's notice about automatic work that did not finish, and how much there is. */
export function useUnfinishedWorkNotice(
  hostId: ExecutionHostId,
  { events = NONE, rules = NONE, runs = NONE }: Partial<AutomaticWorkRecords>
): { count: number; notice: React.JSX.Element } {
  const { unfinished, markSeen } = useUnfinishedWork(hostId, { events, rules, runs })
  return {
    count: unfinished.length,
    notice: <PelagoUnfinishedWorkNotice hostId={hostId} unfinished={unfinished} onSeen={markSeen} />
  }
}
