// Answers a request that was still being written when the owner approved its whole matter.
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { hasPendingExecutionApprovalWaiter } from './pelago-exec-approval-registry'
import { findMatterGrant, type ApprovalMatter } from './pelago-matter-approval-grants'
import { decideAndApplyPelagoProposal } from './pelago-proposal-decision'

export async function approveIfMatterIsApproved(
  runtime: OrcaRuntimeService,
  proposalId: string,
  matter: ApprovalMatter
): Promise<void> {
  const coveredBy = findMatterGrant(matter)
  if (!coveredBy || !hasPendingExecutionApprovalWaiter(proposalId)) {
    return
  }
  await decideAndApplyPelagoProposal(runtime, {
    proposalId,
    decision: 'approved',
    note: `Covered by ${coveredBy}`
  }).catch((error: unknown) => {
    // It stays in the list, so the owner can still answer it.
    console.warn(`[pelago-org] could not approve ${proposalId} with its matter`, error)
  })
}
