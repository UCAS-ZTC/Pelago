// A manager may leave work that was handed in undecided while it waits for somebody's answer. It asked, so it needs no
// reminder, and the owner must not hear that nobody looks at the work. The answer itself wakes the manager.
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoOrgRemote } from './pelago-org-ops'

/** `open` while the one who decides waits for an answer in the same matter; else when the last one came, 0 for never. */
export async function lastAnswerFor(
  store: PelagoOrgRemote,
  { parentDelegationId }: Pick<PelagoDelegationRecord, 'parentDelegationId'>,
  decidingBotId: string
): Promise<'open' | number> {
  if (!parentDelegationId) {
    return 0
  }
  const asked = (await store.listDelegationQuestions({ delegationId: parentDelegationId })).filter(
    ({ askerBotId, direction }) => askerBotId === decidingBotId && direction === 'upward'
  )
  return asked.some(({ status }) => status === 'open')
    ? 'open'
    : Math.max(0, ...asked.map(({ answeredAt }) => answeredAt ?? 0))
}
