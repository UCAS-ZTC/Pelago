// An approval the owner gave before this call: of the whole matter, or of the workflow plan the call belongs to.
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import type { WorkflowCallApproval } from '../bots/pelago-pipelines/pelago-workflow-tool-approval'
import type { PelagoDirectExecutionGovernanceBridge } from './pelago-direct-exec-governance-helpers'
import type { MatterScope } from './pelago-direct-matter-scope'
import type { PelagoDirectMcpToolMeta } from './pelago-direct-mcp-schema'

export type StandingApproval = {
  approved: true
  interrupted?: undefined
  note?: undefined
  proposalId?: string
  workflowApproval?: WorkflowCallApproval
}

/** Null: nothing given before covers this call, so it is asked about. A failed look-up covers nothing. */
export async function standingApprovalOf(input: {
  bridge: PelagoDirectExecutionGovernanceBridge
  sessionId: string
  matterScope: MatterScope | null
  mcpMeta?: PelagoDirectMcpToolMeta
  governancePolicy: PelagoGovernancePolicy
}): Promise<StandingApproval | null> {
  const { bridge, sessionId, matterScope, mcpMeta, governancePolicy } = input
  if (!matterScope) {
    return null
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
