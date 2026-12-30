// Shared matter-scope & standing-approval helpers used by Pelago Direct (balanced + autonomous) and other engines.
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import { inferExternalReadGrantForShellCommand } from '../bots/owner-named-places/external-read-grant-infer'
import { extractBrowserActionProposalFields } from './pelago-direct-browser-governance'
import type { PelagoDirectA2aPrecheckSuccess } from './pelago-direct-collab-a2a-ops'
import type { PelagoDirectExecutionGovernanceBridge } from './pelago-direct-exec-governance-helpers'
import { isDirectFileChangeTool } from './pelago-direct-file-write-tools'
import type { ExecutionGovernanceDecision } from './pelago-direct-governance-policy'
import { matterScopeForRequest, type MatterScope } from './pelago-direct-matter-scope'
import type { PelagoDirectMcpToolMeta } from './pelago-direct-mcp-schema'
import type { ServerCall } from './pelago-direct-server-check'
import { serverMatterKey } from './pelago-direct-server-governance'
import {
  standingApprovalOf,
  standingOfferGrantForRequest,
  vaultMatterKeyOf,
  type StandingApproval
} from './pelago-direct-standing-approval'
import type { PendingDirectToolCall } from './pelago-direct-stream-iteration'
import {
  resolveAuthorizedSharedDeliverableFlags,
  type DirectToolDispatchContext
} from './pelago-direct-tool-dispatch-helpers'
import {
  buildPreApprovalFileDiffPreview,
  readDirectArgStr,
  resolveFileTargetForAudit
} from './pelago-direct-tool-exec-audit'
import {
  buildExecutionApprovalRequest,
  requestExecutionApprovalWithNotices
} from './pelago-direct-tool-exec-proposal'
import type { VaultProxyPrecheckSuccess } from './pelago-direct-vault-precheck'
import { extractWebAccessProposalFields } from './pelago-direct-web-governance'

/** Resolves the matter scope of a tool call for standing-approval checks (shared across Pelago Direct & other engines).
 *  Unifies `isExternalSharedMutation` across engines by resolving shared-deliverable flags when the caller did not precompute them. */
export async function resolveStandingCallMatterScope(input: {
  toolName: string
  args: Record<string, unknown>
  ctx: DirectToolDispatchContext
  bridge: PelagoDirectExecutionGovernanceBridge
  mcpMeta?: PelagoDirectMcpToolMeta
  cwd?: string
  isAuthorizedSharedDeliverableMutation?: boolean
}): Promise<MatterScope | null> {
  const { toolName, args, ctx, bridge, mcpMeta } = input
  const action = mcpMeta
    ? 'exec.mcp_tool'
    : toolName === 'run_shell'
      ? 'exec.shell'
      : toolName === 'delete_file'
        ? 'exec.file_delete'
        : isDirectFileChangeTool(toolName)
          ? 'exec.file_write'
          : null
  if (!action) {
    return null
  }
  let filePath: string | null = null
  let fileIrreversible = false
  if (isDirectFileChangeTool(toolName)) {
    const isSharedMutation =
      input.isAuthorizedSharedDeliverableMutation ??
      (await resolveAuthorizedSharedDeliverableFlags(toolName, args, ctx))
        .isAuthorizedSharedDeliverableMutation
    const resolved = await resolveFileTargetForAudit(toolName, args, ctx)
    if (!resolved.ok) {
      return null
    }
    const snap = await bridge.capturePreFileSnapshot({
      absPath: resolved.absPath,
      displayPath: resolved.displayPath,
      isExternalSharedMutation: isSharedMutation,
      isBotHomeSession: ctx.isBotHomeSession === true,
      worktreeId: ctx.worktreeId,
      readOnlyHashOnly: toolName !== 'delete_file'
    })
    filePath =
      isSharedMutation && ctx.isBotHomeSession !== true
        ? resolved.absPath
        : resolved.displayPath
    fileIrreversible = snap === null || snap.irreversible === true
  }
  const command = toolName === 'run_shell' ? readDirectArgStr(args, 'command') : ''
  const cwd =
    input.cwd ?? (toolName === 'run_shell' ? readDirectArgStr(args, 'cwd') || undefined : undefined)
  return matterScopeForRequest({
    toolName,
    action,
    command,
    cwd,
    mcpMeta,
    filePath,
    fileIrreversible,
    scope: ctx
  })
}

/** In `autonomous` mode, when direct tool policy would prompt in chat, checks whether a prior grant covers the call. */
export async function autonomousStandingApprovalOf(input: {
  call: PendingDirectToolCall
  parsedArgs: Record<string, unknown>
  ctx: DirectToolDispatchContext
  actorBotId: string | undefined
  bridge: PelagoDirectExecutionGovernanceBridge
  mcpMeta: PelagoDirectMcpToolMeta | undefined
  shellCwd: string | undefined
  isAuthorizedSharedDeliverableMutation: boolean
}): Promise<StandingApproval | null> {
  const matterScope = await resolveStandingCallMatterScope({
    toolName: input.call.name,
    args: input.parsedArgs,
    ctx: input.ctx,
    bridge: input.bridge,
    mcpMeta: input.mcpMeta,
    cwd: input.shellCwd,
    isAuthorizedSharedDeliverableMutation: input.isAuthorizedSharedDeliverableMutation
  })
  return standingApprovalOf({
    bridge: input.bridge,
    sessionId: input.ctx.sessionId,
    botId: input.actorBotId,
    turnId: input.ctx.turnId,
    actsForOwner: input.ctx.actsForOwner,
    matterScope,
    mcpMeta: input.mcpMeta,
    governancePolicy: 'autonomous'
  })
}

/** Computes matter scope, standing approval, and sheet offer, requesting approval when no prior grant applies. */
export async function resolveOrRequestExecutionApproval(input: {
  call: PendingDirectToolCall
  parsedArgs: Record<string, unknown>
  ctx: DirectToolDispatchContext
  actorBotId: string | undefined
  bridge: PelagoDirectExecutionGovernanceBridge
  decision: Extract<ExecutionGovernanceDecision, { mode: 'governance_proposal' }>
  governancePolicy: PelagoGovernancePolicy
  mcpMeta: PelagoDirectMcpToolMeta | undefined
  resolvedFile: { ok: true; absPath: string; displayPath: string } | null
  preApprovalSnap: Awaited<ReturnType<PelagoDirectExecutionGovernanceBridge['capturePreFileSnapshot']>> | null
  preGitCheck: Awaited<ReturnType<PelagoDirectExecutionGovernanceBridge['capturePreGitCommit']>>
  precheckedVault: VaultProxyPrecheckSuccess | null
  server: ServerCall | null
  precheckedA2a: PelagoDirectA2aPrecheckSuccess | null
  filePath: string | null
  shellCwd: string | undefined
}) {
  const { call, parsedArgs, ctx, actorBotId, bridge, decision, governancePolicy, mcpMeta } = input
  const shellCmd = readDirectArgStr(parsedArgs, 'command')
  const externalReadGrant =
    call.name === 'run_shell' && decision.action === 'exec.shell' && ctx.actsForOwner === true
      ? await inferExternalReadGrantForShellCommand(shellCmd, input.shellCwd, ctx).catch(() => null)
      : null
  const matterScope = externalReadGrant
    ? null
    : matterScopeForRequest({
        toolName: call.name,
        action: decision.action,
        command: shellCmd,
        cwd: input.shellCwd,
        domain: extractWebAccessProposalFields(call.name, parsedArgs).domain,
        mcpMeta,
        vaultMatterKey: vaultMatterKeyOf(input.precheckedVault, governancePolicy),
        serverMatterKey: serverMatterKey(input.server, governancePolicy),
        filePath: input.filePath,
        fileIrreversible: input.preApprovalSnap === null || input.preApprovalSnap.irreversible === true,
        scope: ctx
      })
  const standing = await standingApprovalOf({
    bridge,
    sessionId: ctx.sessionId,
    botId: actorBotId,
    turnId: ctx.turnId,
    actsForOwner: ctx.actsForOwner,
    matterScope,
    mcpMeta,
    governancePolicy,
    vault: input.precheckedVault
  })
  const standingOffer = standingOfferGrantForRequest({
    matterScope,
    mcpMeta,
    governancePolicy,
    actsForOwner: ctx.actsForOwner
  })
  const diffPreview = input.resolvedFile
    ? await buildPreApprovalFileDiffPreview(
        call.name,
        parsedArgs,
        input.resolvedFile.absPath,
        input.resolvedFile.displayPath
      )
    : undefined
  const browserFields = extractBrowserActionProposalFields(call.name, parsedArgs, ctx.sessionId)
  const { waitNotice, request } = buildExecutionApprovalRequest({
    call,
    parsedArgs,
    ctx,
    actorBotId,
    decision,
    governancePolicy,
    mcpMeta,
    resolvedFile: input.resolvedFile,
    preApprovalSnap: input.preApprovalSnap,
    preGitCheck: input.preGitCheck,
    precheckedVault: input.precheckedVault,
    server: input.server,
    precheckedA2a: input.precheckedA2a,
    browserFields,
    diffPreview,
    matterScope,
    standingOffer,
    externalReadGrant
  })
  const approval =
    standing ??
    (await requestExecutionApprovalWithNotices({
      bridge,
      ctx,
      decision,
      waitNotice,
      request,
      precheckedA2a: input.precheckedA2a
    }))
  return { standing, approval, browserFields }
}

/** Handles the `decision.mode === 'pass'` path in `autonomous` mode when direct tool policy would prompt in chat. */
export async function resolveAutonomousPassGate(input: {
  call: PendingDirectToolCall
  parsedArgs: Record<string, unknown>
  ctx: DirectToolDispatchContext
  actorBotId: string | undefined
  bridge: PelagoDirectExecutionGovernanceBridge | undefined
  mcpMeta: PelagoDirectMcpToolMeta | undefined
  shellCwd: string | undefined
  isAuthorizedSharedDeliverableMutation: boolean
  governancePolicy: PelagoGovernancePolicy
  directPolicyDecision?: 'allow' | 'ask'
}): Promise<
  | { kind: 'pass'; governancePolicy: PelagoGovernancePolicy }
  | {
      kind: 'approved'
      approvedProposalId?: string
      workflowApproval?: StandingApproval['workflowApproval']
      standingPermission?: StandingApproval['standingPermission']
      governancePolicy: PelagoGovernancePolicy
    }
> {
  if (
    input.governancePolicy === 'autonomous' &&
    input.directPolicyDecision === 'ask' &&
    input.bridge &&
    input.ctx.actsForOwner === true &&
    input.ctx.permissionMode !== 'full-access'
  ) {
    const auto = await autonomousStandingApprovalOf({
      call: input.call,
      parsedArgs: input.parsedArgs,
      ctx: input.ctx,
      actorBotId: input.actorBotId,
      bridge: input.bridge,
      mcpMeta: input.mcpMeta,
      shellCwd: input.shellCwd,
      isAuthorizedSharedDeliverableMutation: input.isAuthorizedSharedDeliverableMutation
    })
    if (auto) {
      return {
        kind: 'approved',
        approvedProposalId: auto.proposalId,
        ...(auto.workflowApproval ? { workflowApproval: auto.workflowApproval } : {}),
        ...(auto.standingPermission ? { standingPermission: auto.standingPermission } : {}),
        governancePolicy: input.governancePolicy
      }
    }
  }
  return { kind: 'pass', governancePolicy: input.governancePolicy }
}
