// Whether the owner has said yes to a call of another engine before: to the whole matter, to the workflow plan
// that lists it, or via a persistent standing permission. The same keys as on Pelago Direct decide.
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import type { PelagoDirectMcpToolMeta } from '../pelago-direct/pelago-direct-mcp-schema'
import { isActiveAutomationTrialSession } from '../automations/run-history/automation-run-result-registry'
import {
  standingApprovalOf,
  type StandingApproval
} from '../pelago-direct/pelago-direct-standing-approval'
import { resolveStandingCallScope } from '../pelago-direct/pelago-direct-standing-call-scope'
import type { DirectToolDispatchContext } from '../pelago-direct/pelago-direct-tool-dispatch-helpers'
import { isTestOfOwnWorkflow } from '../pelago-direct/pelago-direct-workflow-tests'
import type { EmployeeAction } from './employee-action'
import type { RecordedCall } from './employee-action-record'
import type { EmployeeToolCall } from './employee-action-rules'

export function withApprovalMeta(
  call: EmployeeToolCall,
  meta: Pick<StandingApproval, 'proposalId' | 'workflowApproval' | 'standingPermission' | 'ownerSaidSo'>
): RecordedCall {
  return {
    ...call,
    ...(meta.proposalId ? { approvedProposalId: meta.proposalId } : {}),
    ...(meta.workflowApproval ? { workflowApproval: meta.workflowApproval } : {}),
    ...(meta.standingPermission ? { standingPermission: meta.standingPermission } : {}),
    ...(meta.ownerSaidSo ? { ownerSaidSo: meta.ownerSaidSo } : {})
  }
}

/** The action with what is known of the installed tool it calls; as it is when that is not certain. */
export async function withInstalledTools(
  action: EmployeeAction,
  installed: (name: { server: string; tool: string }) => Promise<PelagoDirectMcpToolMeta | null>
): Promise<EmployeeAction> {
  if (action.kind === 'several') {
    return {
      ...action,
      actions: await Promise.all(action.actions.map((part) => withInstalledTools(part, installed)))
    }
  }
  if (action.kind !== 'tool' || action.isMaybeOther) {
    return action
  }
  const meta = await installed(action)
  return meta ? { ...action, installed: meta } : action
}

/** Where the company leaves a call to the chat's own question: a yes given before answers it too, to the whole
 *  matter, to the workflow plan, by a persistent standing permission, or by the workflow running tests itself. */
export async function wasGivenBefore(
  call: EmployeeToolCall,
  ctx: DirectToolDispatchContext,
  governancePolicy: PelagoGovernancePolicy
): Promise<StandingApproval | null> {
  const bridge = ctx.pelagoDirectCollab?.executionGovernance
  if (await isTestOfOwnWorkflow(call.tool, call.args, ctx)) {
    return { approved: true }
  }
  if (!bridge) {
    return null
  }
  const { matterScope, ownerSaidSoRequest, trialAlwaysAsk } = await resolveStandingCallScope({
    toolName: call.tool,
    args: call.args,
    ctx,
    bridge,
    governancePolicy,
    mcpMeta: call.mcpMeta
  })
  return standingApprovalOf({
    bridge,
    sessionId: ctx.sessionId,
    botId: ctx.botId ?? ctx.initialBotId ?? undefined,
    turnId: ctx.turnId,
    actsForOwner: ctx.actsForOwner,
    readOnlyMode: ctx.readOnlyMode,
    matterScope,
    ownerSaidSoRequest,
    mcpMeta: call.mcpMeta,
    governancePolicy,
    isTrialRun: isActiveAutomationTrialSession(ctx.sessionId),
    trialAlwaysAsk
  })
}
