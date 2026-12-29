// An approval the owner gave before this call: of the whole matter, of the workflow plan the call belongs to, or
// of this address of a saved service for good.
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import type { WorkflowCallApproval } from '../bots/pelago-pipelines/pelago-workflow-tool-approval'
import type { PelagoDirectExecutionGovernanceBridge } from './pelago-direct-exec-governance-helpers'
import type { MatterScope } from './pelago-direct-matter-scope'
import type { PelagoDirectMcpToolMeta } from './pelago-direct-mcp-schema'
import type { PinnedVaultApprovalState, VaultProxyPrecheckSuccess } from './pelago-direct-vault-precheck'

export type StandingApproval = {
  approved: true
  interrupted?: undefined
  note?: undefined
  proposalId?: string
  workflowApproval?: WorkflowCallApproval
  /** The owner allowed this address of the saved service for good. */
  isAddressRule?: true
}

/** Null: nothing given before covers this call, so it is asked about. A failed look-up covers nothing. */
export async function standingApprovalOf(input: {
  bridge: PelagoDirectExecutionGovernanceBridge
  sessionId: string
  matterScope: MatterScope | null
  mcpMeta?: PelagoDirectMcpToolMeta
  governancePolicy: PelagoGovernancePolicy
  /** The live check of the saved key this call uses. */
  vault?: VaultProxyPrecheckSuccess | null
}): Promise<StandingApproval | null> {
  const { bridge, sessionId, matterScope, mcpMeta, governancePolicy } = input
  if (!matterScope) {
    return null
  }
  // The scope is there only for a turn of the owner and outside the mode in which they approve everything.
  if (matterScope.kind === 'service' && input.vault?.standing?.isAllowedForGood) {
    return { approved: true, isAddressRule: true }
  }
  const proposalId = await bridge
    .approvedMatterProposalId?.({ sessionId, matterScope, governancePolicy })
    .catch(() => null)
  if (proposalId) {
    return { approved: true, proposalId }
  }
  // A server without a digest cannot be told from one whose configuration changed.
  if (!mcpMeta?.serverDigest || matterScope.kind !== 'tool') {
    return null
  }
  const workflowApproval = await bridge
    .workflowApprovalOf?.({
      sessionId,
      matterKey: matterScope.key,
      readOnlyHint: mcpMeta.readOnlyHint,
      governancePolicy
    })
    .catch(() => null)
  return workflowApproval ? { approved: true, workflowApproval } : null
}

/** The key of the matter a call of a saved service belongs to; none while the owner approves everything. */
export function vaultMatterKeyOf(
  vault: VaultProxyPrecheckSuccess | null,
  governancePolicy: PelagoGovernancePolicy
): string | undefined {
  return governancePolicy === 'approval' ? undefined : vault?.standing?.matterKey
}

/** The check of the saved key with what let the call through, for its use record. */
export function withApprovalBasis(
  pinned: PinnedVaultApprovalState,
  standing: StandingApproval | null,
  proposalId: string | undefined
): PinnedVaultApprovalState {
  const basis = standing?.isAddressRule
    ? 'address_rule'
    : `${standing ? 'matter' : 'asked'}:${proposalId ?? 'unknown'}`
  return { ...pinned, basis }
}
