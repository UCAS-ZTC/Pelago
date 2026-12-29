// Extends one approval to its whole matter, or to one address of a saved service for good: remembers it for later
// requests and answers those already waiting.
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import { getHostPelagoCredentialVaultStore } from '../pelago-vault/pelago-credential-vault-store'
import {
  getPendingExecutionApprovalWaiter,
  pendingProposalIdsForMatter,
  pendingProposalIdsForVaultCall
} from './pelago-exec-approval-registry'
import { ownTaskOf, recordMatterGrant } from './pelago-matter-approval-grants'
import type {
  DecidePelagoProposalInput,
  DecidePelagoProposalResult
} from './pelago-proposal-decision'

type DecideOther = (
  runtime: OrcaRuntimeService,
  input: DecidePelagoProposalInput
) => Promise<DecidePelagoProposalResult>

async function approveCovered(
  runtime: OrcaRuntimeService,
  input: DecidePelagoProposalInput,
  proposalIds: readonly string[],
  decideOther: DecideOther
): Promise<void> {
  for (const proposalId of proposalIds) {
    await decideOther(runtime, {
      proposalId,
      decision: 'approved',
      note: `Covered by ${input.proposalId}`,
      origin: input.origin ?? 'desktop',
      ...(input.managerBotId ? { managerBotId: input.managerBotId } : {})
    }).catch((error: unknown) => {
      // It stays in the list, so whoever it waits for can still answer it.
      console.warn(`[pelago-org] could not approve ${proposalId} with its matter`, error)
    })
  }
}

/** The owner's "do not ask about this address again". Only they can say it, on this computer. */
async function decideForGood(
  runtime: OrcaRuntimeService,
  input: DecidePelagoProposalInput,
  decide: () => Promise<DecidePelagoProposalResult>,
  decideOther: DecideOther
): Promise<DecidePelagoProposalResult> {
  if ((input.origin ?? 'desktop') !== 'desktop' || input.managerBotId) {
    throw new InvalidArgumentError('Only the owner can allow an address for good, on this computer.')
  }
  // Read before deciding: the waiting request is gone once it is answered.
  const waiter = getPendingExecutionApprovalWaiter(input.proposalId)
  if (waiter && !waiter.vaultCall) {
    throw new InvalidArgumentError(`Request ${input.proposalId} can only be approved this once.`)
  }
  const outcome = await decide()
  if (!outcome.ok || !waiter?.vaultCall) {
    return outcome
  }
  try {
    await getHostPelagoCredentialVaultStore().allowCallForGood(waiter.vaultCall)
  } catch (error) {
    throw new InvalidArgumentError(
      `Approved this once, but not remembered: ${error instanceof Error ? error.message : 'the saved key could not be changed.'}`
    )
  }
  runtime.notifyBotsChanged?.({ kinds: ['settings'] })
  await approveCovered(runtime, input, pendingProposalIdsForVaultCall(waiter.vaultCall), decideOther)
  return outcome
}

/**
 * Runs `decide` for this request. When the whole matter was approved and `decide` succeeded, later requests of
 * the same kind pass, and the ones waiting now are approved through `decideOther`. A manager's approval covers
 * the employee's own task only.
 */
export async function decideWithMatterScope(
  runtime: OrcaRuntimeService,
  input: DecidePelagoProposalInput,
  decide: () => Promise<DecidePelagoProposalResult>,
  decideOther: DecideOther
): Promise<DecidePelagoProposalResult> {
  if (input.scope === 'address' && input.decision === 'approved') {
    return decideForGood(runtime, input, decide, decideOther)
  }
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
  await approveCovered(runtime, input, pendingProposalIdsForMatter(matter), decideOther)
  return outcome
}
