// Extends one approval to its whole matter: remembers it for later requests and answers those already waiting.
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import {
  getPendingExecutionApprovalWaiter,
  pendingProposalIdsForMatter
} from './pelago-exec-approval-registry'
import { ownTaskOf, recordMatterGrant } from './pelago-matter-approval-grants'
import type {
  DecidePelagoProposalInput,
  DecidePelagoProposalResult
} from './pelago-proposal-decision'

/**
 * Runs `decide` for this request. When the whole matter was approved and `decide` succeeded, later requests of
 * the same kind pass, and the ones waiting now are approved through `decideOther`. A manager's approval covers
 * the employee's own task only.
 */
export async function decideWithMatterScope(
  runtime: OrcaRuntimeService,
  input: DecidePelagoProposalInput,
  decide: () => Promise<DecidePelagoProposalResult>,
  decideOther: (
    runtime: OrcaRuntimeService,
    input: DecidePelagoProposalInput
  ) => Promise<DecidePelagoProposalResult>
): Promise<DecidePelagoProposalResult> {
  if (input.scope !== 'matter' || input.decision !== 'approved') {
    return decide()
  }
  const origin = input.origin ?? 'desktop'
  if (origin !== 'desktop' && origin !== 'manager') {
    throw new InvalidArgumentError('Approving a whole matter is possible only on the desktop host.')
  }
  // Read before deciding: the waiting request is gone once it is answered.
  const waiter = getPendingExecutionApprovalWaiter(input.proposalId)
  const matter =
    waiter?.matter && origin === 'manager' ? ownTaskOf(waiter.matter) : (waiter?.matter ?? null)
  if (waiter && !matter) {
    throw new InvalidArgumentError(
      `Request ${input.proposalId} can only be approved on its own, not for the whole matter.`
    )
  }
  const outcome = await decide()
  if (!outcome.ok || !matter) {
    return outcome
  }
  recordMatterGrant(matter, input.proposalId)
  for (const proposalId of pendingProposalIdsForMatter(matter)) {
    await decideOther(runtime, {
      proposalId,
      decision: 'approved',
      note: `Covered by ${input.proposalId}`,
      origin,
      ...(input.managerBotId ? { managerBotId: input.managerBotId } : {})
    }).catch((error: unknown) => {
      // It stays in the list, so whoever it waits for can still answer it.
      console.warn(`[pelago-org] could not approve ${proposalId} with its matter`, error)
    })
  }
  return outcome
}
