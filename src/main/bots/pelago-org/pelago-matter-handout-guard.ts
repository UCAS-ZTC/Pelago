// Nothing new is handed out from a matter that stops, also not by an employee who was just about to.
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'
import { matterStopPorts } from './pelago-matter-stop-runtime'

const STOPPED = 'The task of this chat was stopped, so nothing new is handed out from it.'

export function assertChatMayHandOut(deps: PelagoSupervisorDeps, sessionId: string | null | undefined): void {
  if (sessionId && matterStopPorts(deps).isChatClosed(sessionId)) {
    throw new Error(STOPPED)
  }
}

/** Looked at once the task is on record and before anybody starts on it: a stop since then has seen it, or is seen here. */
export async function assertNotStoppedMeanwhile(
  deps: PelagoSupervisorDeps,
  created: PelagoDelegationRecord,
  now: number
): Promise<void> {
  const store = deps.store()
  const [own, parent] = await Promise.all([
    store.getDelegation(created.delegationId),
    created.parentDelegationId ? store.getDelegation(created.parentDelegationId) : null
  ])
  const isStopped =
    own?.status === 'canceled' ||
    parent?.status === 'canceled' ||
    (created.issuerSessionId !== null && matterStopPorts(deps).isChatClosed(created.issuerSessionId))
  if (isStopped) {
    await store.updateDelegation(
      created.delegationId,
      { status: 'canceled', settledAt: now, lastActivityAt: now },
      now,
      ['assigned']
    )
    deps.notifyChanged()
    throw new Error(STOPPED)
  }
}
