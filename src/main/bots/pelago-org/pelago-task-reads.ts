// Reads of the task table for the owner's window. A table that cannot be read throws; "no tasks" is said only of a
// company that has none.
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type {
  PelagoDelegationState,
  PelagoOwnerWaiting,
  PelagoTaskTally
} from '../../../shared/ztc-bots/pelago-owner-waiting-contract'
import type { PelagoDelegationQuestionRecord } from '../../../shared/ztc-bots/pelago-delegation-question-contract'
import type { PelagoGovernanceProposalRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoDelegationsKeysetFilter } from './pelago-delegation-keyset-queries'
import type { ChatFile, MatterRecordsQuery } from './pelago-matter-queries'
import type { OrderNote } from './pelago-order-note-queries'
import type { PelagoOrgRemote } from './pelago-org-ops'
import type { OwnerWaitingFilter } from './pelago-owner-waiting-queries'

export type PelagoTaskReads = {
  listKeyset(filter?: PelagoDelegationsKeysetFilter): Promise<PelagoDelegationRecord[]>
  ownerWaiting(filter: OwnerWaitingFilter): Promise<PelagoOwnerWaiting>
  states(ids: readonly string[]): Promise<PelagoDelegationState[]>
  tallies(): Promise<PelagoTaskTally[]>
  get(delegationId: string): Promise<PelagoDelegationRecord | null>
  /** For one matter; settled records too. */
  topTask(delegationId: string): Promise<PelagoDelegationRecord | null>
  taskOfChatAt(sessionIds: readonly string[], at: number): Promise<PelagoDelegationRecord | null>
  tasksHandedOutFrom(sessionIds: readonly string[], from: number): Promise<PelagoDelegationRecord[]>
  sheetsOfMatter(query: MatterRecordsQuery): Promise<PelagoGovernanceProposalRecord[]>
  questionsOfMatter(
    query: Pick<MatterRecordsQuery, 'delegationIds' | 'runIds'>
  ): Promise<PelagoDelegationQuestionRecord[]>
  /** What held at each time, as whoever is responsible wrote it down. */
  agreementsOfMatter(delegationIds: readonly string[]): Promise<OrderNote[]>
  filesOfChats(chats: MatterRecordsQuery['chats']): Promise<ChatFile[]>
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
      (await hasActiveStoreStrict()) ? store().getDelegation(delegationId) : null,
    topTask: async (delegationId) =>
      (await hasActiveStoreStrict()) ? store().readMatterTopTask(delegationId) : null,
    taskOfChatAt: async (sessionIds, at) =>
      (await hasActiveStoreStrict()) ? store().readTaskOfChatAt(sessionIds, at) : null,
    tasksHandedOutFrom: async (sessionIds, from) =>
      (await hasActiveStoreStrict()) ? store().listLooseTasksOfChats(sessionIds, from) : [],
    sheetsOfMatter: async (query) =>
      (await hasActiveStoreStrict()) ? store().listMatterSheetsOfAllTime(query) : [],
    questionsOfMatter: async (query) =>
      (await hasActiveStoreStrict()) ? store().listMatterQuestions(query) : [],
    agreementsOfMatter: async (ids) =>
      (await hasActiveStoreStrict()) ? store().listAgreements(ids) : [],
    filesOfChats: async (chats) =>
      (await hasActiveStoreStrict()) ? store().listFilesOfChats(chats) : []
  }
}
