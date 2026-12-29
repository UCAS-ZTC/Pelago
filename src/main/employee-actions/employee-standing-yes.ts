// Whether the owner has said yes to a call of another engine before: to the whole matter, to the workflow plan
// that lists it, or via a persistent standing permission. The same keys as on Pelago Direct decide.
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import { isDirectFileChangeTool } from '../pelago-direct/pelago-direct-file-write-tools'
import { matterScopeForRequest } from '../pelago-direct/pelago-direct-matter-scope'
import type { PelagoDirectMcpToolMeta } from '../pelago-direct/pelago-direct-mcp-schema'
import {
  standingApprovalOf,
  type StandingApproval
} from '../pelago-direct/pelago-direct-standing-approval'
import type { DirectToolDispatchContext } from '../pelago-direct/pelago-direct-tool-dispatch-helpers'
import {
  readDirectArgStr,
  resolveFileTargetForAudit
} from '../pelago-direct/pelago-direct-tool-exec-audit'
import { isExternalWebReadCommand } from '../pelago-direct/pelago-direct-turn-external-reads'
import { isTestOfOwnWorkflow } from '../pelago-direct/pelago-direct-workflow-tests'
import { partsOf, type EmployeeAction } from './employee-action'
import type { RecordedCall } from './employee-action-record'
import type { EmployeeToolCall } from './employee-action-rules'

export function actionReadsExternalWeb(action: EmployeeAction): boolean {
  return partsOf(action).some(
    (part) =>
      part.kind === 'fetch' ||
      part.kind === 'search' ||
      (part.kind === 'command' && isExternalWebReadCommand(part.command))
  )
}

export function withApprovalMeta(
  call: EmployeeToolCall,
  meta: Pick<StandingApproval, 'proposalId' | 'workflowApproval' | 'standingPermission'>
): RecordedCall {
  return {
    ...call,
    ...(meta.proposalId ? { approvedProposalId: meta.proposalId } : {}),
    ...(meta.workflowApproval ? { workflowApproval: meta.workflowApproval } : {}),
    ...(meta.standingPermission ? { standingPermission: meta.standingPermission } : {})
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
  const action = call.mcpMeta
    ? 'exec.mcp_tool'
    : call.tool === 'run_shell'
      ? 'exec.shell'
      : call.tool === 'delete_file'
        ? 'exec.file_delete'
        : isDirectFileChangeTool(call.tool)
          ? 'exec.file_write'
          : null
  if (!action) {
    return null
  }
  let filePath: string | null = null
  let fileIrreversible = false
  if (isDirectFileChangeTool(call.tool)) {
    const resolved = await resolveFileTargetForAudit(call.tool, call.args, ctx)
    if (!resolved.ok) {
      return null
    }
    const snap = await bridge.capturePreFileSnapshot({
      absPath: resolved.absPath,
      displayPath: resolved.displayPath,
      isExternalSharedMutation: false,
      isBotHomeSession: ctx.isBotHomeSession === true,
      worktreeId: ctx.worktreeId,
      readOnlyHashOnly: call.tool !== 'delete_file'
    })
    filePath = resolved.displayPath
    fileIrreversible = snap === null || snap.irreversible === true
  }
  const matterScope = matterScopeForRequest({
    toolName: call.tool,
    action,
    command: call.tool === 'run_shell' ? readDirectArgStr(call.args, 'command') : '',
    cwd: call.tool === 'run_shell' ? readDirectArgStr(call.args, 'cwd') || undefined : undefined,
    mcpMeta: call.mcpMeta,
    filePath,
    fileIrreversible,
    scope: ctx
  })
  return standingApprovalOf({
    bridge,
    sessionId: ctx.sessionId,
    botId: ctx.botId ?? ctx.initialBotId ?? undefined,
    turnId: ctx.turnId,
    actsForOwner: ctx.actsForOwner,
    matterScope,
    mcpMeta: call.mcpMeta,
    governancePolicy
  })
}
