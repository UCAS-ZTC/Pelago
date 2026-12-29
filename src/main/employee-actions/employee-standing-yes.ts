// Whether the owner has said yes to a call of another engine before: to the whole matter, or to the workflow plan
// that lists it. The same keys as on Pelago Direct decide, so the installed tool is looked up first.
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import { matterScopeForRequest } from '../pelago-direct/pelago-direct-matter-scope'
import type { PelagoDirectMcpToolMeta } from '../pelago-direct/pelago-direct-mcp-schema'
import { standingApprovalOf } from '../pelago-direct/pelago-direct-standing-approval'
import type { DirectToolDispatchContext } from '../pelago-direct/pelago-direct-tool-dispatch-helpers'
import { isTestOfOwnWorkflow } from '../pelago-direct/pelago-direct-workflow-tests'
import type { EmployeeAction } from './employee-action'
import type { EmployeeToolCall } from './employee-action-rules'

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
 *  matter, to the workflow plan, or by the workflow running the same tests itself. */
export async function wasGivenBefore(
  call: EmployeeToolCall,
  ctx: DirectToolDispatchContext,
  governancePolicy: PelagoGovernancePolicy
): Promise<boolean> {
  const bridge = ctx.pelagoDirectCollab?.executionGovernance
  if (await isTestOfOwnWorkflow(call.tool, call.args, ctx)) {
    return true
  }
  if (!bridge || !call.mcpMeta) {
    return false
  }
  const matterScope = matterScopeForRequest({
    toolName: call.tool,
    action: 'exec.mcp_tool',
    command: '',
    mcpMeta: call.mcpMeta,
    filePath: null,
    fileIrreversible: false,
    scope: ctx
  })
  return (
    (await standingApprovalOf({
      bridge,
      sessionId: ctx.sessionId,
      matterScope,
      mcpMeta: call.mcpMeta,
      governancePolicy
    })) !== null
  )
}
