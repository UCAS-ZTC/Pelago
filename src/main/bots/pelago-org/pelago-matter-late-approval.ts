// Answers a request that was still being written when its whole matter was approved.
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
  const managerBotId = (await runtime.pelagoOrg.getProposal(coveredBy))?.approverBotId
  await decideAndApplyPelagoProposal(runtime, {
    proposalId,
    decision: 'approved',
    note: `Covered by ${coveredBy}`,
    ...(managerBotId ? { origin: 'manager' as const, managerBotId } : {})
  }).catch((error: unknown) => {
    // It stays in the list, so whoever it waits for can still answer it.
    console.warn(`[pelago-org] could not approve ${proposalId} with its matter`, error)
  })
}
