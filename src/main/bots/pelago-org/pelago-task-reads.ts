// Reads of the task table for the owner's window. A table that cannot be read throws; "no tasks" is said only of a
// company that has none.
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type {
  PelagoDelegationState,
  PelagoOwnerWaiting,
  PelagoTaskTally
} from '../../../shared/ztc-bots/pelago-owner-waiting-contract'
import type { PelagoDelegationsKeysetFilter } from './pelago-delegation-keyset-queries'
import type { PelagoOrgRemote } from './pelago-org-ops'
import type { OwnerWaitingFilter } from './pelago-owner-waiting-queries'

export type PelagoTaskReads = {
  listKeyset(filter?: PelagoDelegationsKeysetFilter): Promise<PelagoDelegationRecord[]>
  ownerWaiting(filter: OwnerWaitingFilter): Promise<PelagoOwnerWaiting>
  states(ids: readonly string[]): Promise<PelagoDelegationState[]>
  tallies(): Promise<PelagoTaskTally[]>
  get(delegationId: string): Promise<PelagoDelegationRecord | null>
}

export function createPelagoTaskReads(
  hasActiveStoreStrict: () => Promise<boolean>,
  store: () => PelagoOrgRemote
): PelagoTaskReads {
  return {
    listKeyset: async (filter = {}) =>
      (await hasActiveStoreStrict()) ? store().listDelegationsKeyset(filter) : [],
    ownerWaiting: async (filter) =>
      (await hasActiveStoreStrict())
        ? store().readOwnerWaiting(filter)
        : { stuck: [], stuckCount: 0, results: [], resultCount: 0, quiet: [], nextAt: null },
    states: async (ids) =>
      (await hasActiveStoreStrict()) ? store().readDelegationStates(ids) : [],
    tallies: async () => ((await hasActiveStoreStrict()) ? store().readTaskTallies() : []),
    get: async (delegationId) =>
      (await hasActiveStoreStrict()) ? store().getDelegation(delegationId) : null
  }
}
