// A task's card on Home says that the task, or one below it, waits for an approval; so it changes with the request.
import type { PelagoGovernanceProposalRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'

export function refreshTaskCardOfProposal(
  deps: Pick<PelagoSupervisorDeps, 'store' | 'syncDelegationBriefingCard'>,
  proposal: Pick<PelagoGovernanceProposalRecord, 'delegationId'> | null
): void {
  const delegationId = proposal?.delegationId
  if (!delegationId) {
    return
  }
  void (async () => {
    const task = await deps.store().getDelegation(delegationId)
    if (task) {
      await deps.syncDelegationBriefingCard?.(task)
    }
  })().catch((error: unknown) => console.warn('[pelago-org] the task card could not be updated:', error))
}
