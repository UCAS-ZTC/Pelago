// Extends one approval to its whole matter: remembers it for later requests and answers those already waiting.
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import {
  getPendingExecutionApprovalWaiter,
  pendingProposalIdsForMatter
} from './pelago-exec-approval-registry'
import { recordMatterGrant } from './pelago-matter-approval-grants'
import type { DecidePelagoProposalResult, ProposalDecisionOrigin } from './pelago-proposal-decision'

type DecisionInput = {
  proposalId: string
  decision: 'approved' | 'rejected'
  note?: string | null
  origin?: ProposalDecisionOrigin
  scope?: 'once' | 'matter'
}

/**
 * Runs `decide` for this request. When the owner approved the whole matter and `decide` succeeded, later
 * requests of the same kind pass, and the ones waiting now are approved through `decideOther`.
 */
export async function decideWithMatterScope(
  runtime: OrcaRuntimeService,
  input: DecisionInput,
  decide: () => Promise<DecidePelagoProposalResult>,
  decideOther: (
    runtime: OrcaRuntimeService,
    input: DecisionInput
  ) => Promise<DecidePelagoProposalResult>
): Promise<DecidePelagoProposalResult> {
  if (input.scope !== 'matter' || input.decision !== 'approved') {
    return decide()
  }
  if ((input.origin ?? 'desktop') !== 'desktop') {
    throw new InvalidArgumentError('Approving a whole matter is possible only on the desktop host.')
  }
  // Read before deciding: the waiting request is gone once it is answered.
  const waiter = getPendingExecutionApprovalWaiter(input.proposalId)
  if (waiter && !waiter.matter) {
    throw new InvalidArgumentError(
      `Request ${input.proposalId} can only be approved on its own, not for the whole matter.`
    )
  }
  const outcome = await decide()
  if (!outcome.ok || !waiter?.matter) {
    return outcome
  }
  recordMatterGrant(waiter.matter, input.proposalId)
  for (const proposalId of pendingProposalIdsForMatter(waiter.matter)) {
    await decideOther(runtime, {
      proposalId,
      decision: 'approved',
      note: `Covered by ${input.proposalId}`,
      origin: 'desktop'
    }).catch((error: unknown) => {
      // It stays in the list, so the owner can still answer it.
      console.warn(`[pelago-org] could not approve ${proposalId} with its matter`, error)
    })
  }
  return outcome
}
