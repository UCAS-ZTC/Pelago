// The tasks that wait for the owner, counted by the host and read page by page in the order they are shown.
import { useMemo } from 'react'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import {
  OWNER_WAITING_MAX_HIDDEN,
  OWNER_WAITING_MAX_ROWS,
  type PelagoOwnerWaiting
} from '../../../../shared/ztc-bots/pelago-owner-waiting-contract'
import { cannotReadSingleTasks } from '../pelago-org/pelago-delegation-read-client'
import type { PelagoOrgRpcTarget } from '../pelago-org/pelago-org-client'
import { createHostSharedRead, type HostSharedView } from './pelago-host-shared-read'
import { usePelagoTriageLocalState, type PelagoTriageSnapshot } from './pelago-triage-snooze-store'

export const OWNER_WAITING_PAGE = 30
const INBOX_ID_PREFIX = 'delegation:'

/** `null`: the host is older and cannot say; its newest tasks are all there is. */
export type OwnerWaitingRead = PelagoOwnerWaiting | null

type Question = { target: PelagoOrgRpcTarget; triage: PelagoTriageSnapshot }
type Pages = { stuck: number; results: number }

const FIRST_PAGE: Pages = { stuck: OWNER_WAITING_PAGE, results: OWNER_WAITING_PAGE }
const pagesByHost = new Map<ExecutionHostId, Pages>()

function delegationIds(inboxIds: Iterable<string>): string[] {
  return [...inboxIds]
    .filter((id) => id.startsWith(INBOX_ID_PREFIX))
    .map((id) => id.slice(INBOX_ID_PREFIX.length))
    .slice(-OWNER_WAITING_MAX_HIDDEN)
}

const store = createHostSharedRead<{ waiting: OwnerWaitingRead }, Question>({
  kinds: ['org', 'bot'],
  sameQuestion: (before, after) => before.triage === after.triage,
  nextChangeAt: ({ waiting }) => waiting?.nextAt ?? null,
  read: async ({ target, triage }, hostId) => {
    const pages = pagesByHost.get(hostId) ?? FIRST_PAGE
    try {
      const waiting = await callRuntimeRpc<Partial<PelagoOwnerWaiting>>(
        target,
        'bots.org.ownerWaiting',
        {
          stuckLimit: pages.stuck,
          resultLimit: pages.results,
          settledIds: delegationIds(triage.settledItemIds),
          snoozed: delegationIds(triage.snoozedUntilById.keys()).map((id) => ({
            id,
            until: triage.snoozedUntilById.get(INBOX_ID_PREFIX + id) ?? 0
          }))
        }
      )
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a host that has the method sends the whole answer.
      return { waiting: waiting.stuck && waiting.results ? (waiting as PelagoOwnerWaiting) : null }
    } catch (error) {
      if (cannotReadSingleTasks(error)) {
        return { waiting: null }
      }
      throw error
    }
  }
})

export function useOwnerWaiting(
  hostId: ExecutionHostId,
  target: PelagoOrgRpcTarget | undefined,
  enabled: boolean
): HostSharedView<{ waiting: OwnerWaitingRead }> {
  const triage = usePelagoTriageLocalState()
  const question = useMemo<Question>(
    () => ({ target: target ?? { kind: 'local' }, triage }),
    [target, triage]
  )
  return store.useRead(hostId, question, enabled && target !== undefined)
}

export const refreshOwnerWaiting = store.refresh

export function loadMoreOwnerWaiting(hostId: ExecutionHostId, list: keyof Pages): Promise<void> {
  const pages = pagesByHost.get(hostId) ?? FIRST_PAGE
  pagesByHost.set(hostId, {
    ...pages,
    [list]: Math.min(OWNER_WAITING_MAX_ROWS, pages[list] + OWNER_WAITING_PAGE)
  })
  return store.refresh(hostId)
}

/** Back to the first page once the long list is closed; the next change reads no more than that. */
export function forgetOwnerWaitingPages(hostId: ExecutionHostId): void {
  pagesByHost.delete(hostId)
}

export function resetOwnerWaitingForTests(): void {
  pagesByHost.clear()
  store.resetForTests()
}
