// Standing-approval scope & owner-said-so resolver shared across Pelago Direct, Antigravity, and Codex.
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import type { OwnerSaidSoActionRequest } from '../bots/pelago-org/pelago-owner-said-so'
import { isActiveAutomationTrialSession } from '../automations/run-history/automation-run-result-registry'
import { inspectScriptsForSheet } from './pelago-direct-script-sheet'
import {
  classifyApprovalBoundary,
  isTrialAlwaysAskBoundary
} from './pelago-direct-approval-boundary'
import type { PelagoDirectExecutionGovernanceBridge } from './pelago-direct-exec-governance-helpers'
import { isDirectFileChangeTool } from './pelago-direct-file-write-tools'
import { resolveGitPushRepoContext } from './pelago-direct-git-push-context'
import type { MatterScope } from './pelago-direct-matter-scope'
import type { PelagoDirectMcpToolMeta } from './pelago-direct-mcp-schema'
import { standingApprovalOf, type StandingApproval } from './pelago-direct-standing-approval'
import type { PendingDirectToolCall } from './pelago-direct-stream-iteration'
import {
  resolveAuthorizedSharedDeliverableFlags,
  type DirectToolDispatchContext
} from './pelago-direct-tool-dispatch-helpers'
import { readDirectArgStr, resolveFileTargetForAudit } from './pelago-direct-tool-exec-audit'

/** Resolves the matter scope & owner-said-so request of a tool call for standing-approval checks. */
export async function resolveStandingCallScope(input: {
  toolName: string
  args: Record<string, unknown>
  ctx: DirectToolDispatchContext
  bridge: PelagoDirectExecutionGovernanceBridge
  governancePolicy?: PelagoGovernancePolicy
  mcpMeta?: PelagoDirectMcpToolMeta
  cwd?: string
  isAuthorizedSharedDeliverableMutation?: boolean
}): Promise<{
  matterScope: MatterScope | null
  ownerSaidSoRequest: OwnerSaidSoActionRequest | null
  trialAlwaysAsk: boolean
}> {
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
    return { matterScope: null, ownerSaidSoRequest: null, trialAlwaysAsk: false }
  }
  let filePath: string | null = null
  let displayPath: string | undefined
  let fileIrreversible = false
  if (isDirectFileChangeTool(toolName)) {
    const isSharedMutation =
      input.isAuthorizedSharedDeliverableMutation ??
      (await resolveAuthorizedSharedDeliverableFlags(toolName, args, ctx))
        .isAuthorizedSharedDeliverableMutation
    const resolved = await resolveFileTargetForAudit(toolName, args, ctx)
    if (!resolved.ok) {
      return { matterScope: null, ownerSaidSoRequest: null, trialAlwaysAsk: false }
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
    displayPath = resolved.displayPath
    fileIrreversible = snap === null || snap.irreversible === true
  }
  const command = toolName === 'run_shell' ? readDirectArgStr(args, 'command') : ''
  const cwd =
    input.cwd ?? (toolName === 'run_shell' ? readDirectArgStr(args, 'cwd') || undefined : undefined)
  const gitContext =
    toolName === 'run_shell' && /\b(?:git|gh|glab)\b/i.test(command)
      ? await resolveGitPushRepoContext(ctx.launchDirectory, cwd, {
          command,
          scope: ctx
        }).catch(() => null)
      : null
  const classified = classifyApprovalBoundary({
    inspectCommandScripts: inspectScriptsForSheet,
    toolName,
    action,
    args,
    command,
    cwd,
    mcpMeta,
    filePath,
    displayPath,
    fileIrreversible,
    governancePolicy: input.governancePolicy ?? 'balanced',
    scope: ctx,
    gitContext
  })
  return {
    matterScope: classified.matterScope,
    ownerSaidSoRequest: classified.ownerSaidSoRequest,
    trialAlwaysAsk: isTrialAlwaysAskBoundary(classified)
  }
}

export async function resolveStandingCallMatterScope(input: {
  toolName: string
  args: Record<string, unknown>
  ctx: DirectToolDispatchContext
  bridge: PelagoDirectExecutionGovernanceBridge
  governancePolicy?: PelagoGovernancePolicy
  mcpMeta?: PelagoDirectMcpToolMeta
  cwd?: string
  isAuthorizedSharedDeliverableMutation?: boolean
}): Promise<MatterScope | null> {
  return (await resolveStandingCallScope(input)).matterScope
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
  const { matterScope, trialAlwaysAsk } = await resolveStandingCallScope({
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
    governancePolicy: 'autonomous',
    isTrialRun: isActiveAutomationTrialSession(input.ctx.sessionId),
    trialAlwaysAsk
  })
}
