// The tasks a window or a chat app shows: the newest ones, and every task in progress or without progress however old
// it is, so that these two counted from this list are the numbers of the table.
import {
  PELAGO_ACTIVE_DELEGATION_STATUSES,
  type PelagoDelegationRecord
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoOrgHost } from './pelago-org-host'

const COUNTED = [...PELAGO_ACTIVE_DELEGATION_STATUSES, 'stalled'] as const
const ALL_COUNTED = 1_000

export async function listDelegationsForWindow(
  org: Pick<PelagoOrgHost, 'listDelegations'>,
  newest: { limit: number; activeOnly?: boolean }
): Promise<PelagoDelegationRecord[]> {
  const [latest, counted] = await Promise.all([
    org.listDelegations(newest),
    org.listDelegations({ statuses: COUNTED, limit: ALL_COUNTED })
  ])
  const shown = new Set(latest.map((task) => task.delegationId))
  return [...latest, ...counted.filter((task) => !shown.has(task.delegationId))]
}
