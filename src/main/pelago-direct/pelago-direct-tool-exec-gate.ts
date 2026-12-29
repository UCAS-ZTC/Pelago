// Execution-layer governance approval gate & TOCTOU verifier for Pelago Direct.
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import type { WorkflowCallApproval } from '../bots/pelago-pipelines/pelago-workflow-tool-approval'
import { runA2aDelegatePrecheck } from './pelago-direct-a2a-governance'
import { extractBrowserActionProposalFields } from './pelago-direct-browser-governance'
import type { ControlledBrowserPinnedTargetExpectation } from './pelago-direct-browser-port'
import type { PelagoDirectA2aPrecheckSuccess } from './pelago-direct-collab-a2a-ops'
import { isDirectFileChangeTool } from './pelago-direct-file-write-tools'
import { classifyExecutionGovernanceGate } from './pelago-direct-governance-policy'
import { resolveSandboxedDirPath } from './pelago-direct-path-sandbox'
import { isRestorablePlainDelete, matterScopeForRequest } from './pelago-direct-matter-scope'
import { PAUSED_EMPLOYEE_TOOL_REASON } from './pelago-direct-paused-employee'
import { readFailureReason } from './pelago-direct-read-precheck'
import type { PendingDirectToolCall } from './pelago-direct-stream-iteration'
import {
  hasDirectSessionFileWrites,
  type DirectToolDispatchContext
} from './pelago-direct-tool-dispatch'
import { resolveOwnAgentReadCheck } from './pelago-direct-tool-dispatch-helpers'
import {
  buildPreApprovalFileDiffPreview,
  isCompanyBotContext,
  readDirectArgStr,
  resolveFileTargetForAudit
} from './pelago-direct-tool-exec-audit'
import { serverGate, serverMatterKey } from './pelago-direct-server-governance'
import {
  autonomousStandingApprovalOf,
  standingApprovalOf,
  standingOfferGrantForRequest,
  vaultMatterKeyOf,
  withApprovalBasis,
  type StandingPermissionApproval
} from './pelago-direct-standing-approval'
import {
  buildExecutionApprovalRequest,
  refusalWords,
  requestExecutionApprovalWithNotices
} from './pelago-direct-tool-exec-proposal'
import { verifyPostApprovalExecutionToctou } from './pelago-direct-tool-exec-toctou'
import { extractWebAccessProposalFields } from './pelago-direct-web-governance'
import {
  precheckAndAuditVaultProxy,
  type PinnedVaultApprovalState,
  type VaultProxyPrecheckSuccess
} from './pelago-direct-vault-precheck'
import { isPelagoDirectVaultProxyToolName } from './pelago-direct-vault-tool-defs'
import { isTestOfOwnWorkflow } from './pelago-direct-workflow-tests'

export {
  capturePreExecutionAuditState,
  recordPostExecutionAudit,
  type PreExecutionAuditState
} from './pelago-direct-tool-exec-audit'

export type ExecutionGateResult =
  | { kind: 'pass'; governancePolicy: PelagoGovernancePolicy }
  | {
      kind: 'approved'
      approvedProposalId?: string
      /** The owner's yes to a workflow plan covered this call; no sheet was asked for. */
      workflowApproval?: WorkflowCallApproval
      /** A persistent standing permission covered this call; no sheet was asked for. */
      standingPermission?: StandingPermissionApproval
      governancePolicy: PelagoGovernancePolicy
      pinnedVaultApproval?: PinnedVaultApprovalState | null
      pinnedBrowserTarget?: ControlledBrowserPinnedTargetExpectation | null
      pinnedA2aAnchor?: string | null
    }
  | { kind: 'deny'; reason: string }
  | { kind: 'interrupted'; message: string }

/** Evaluates Company Mode A/B/C execution governance and pauses for Founder Inbox / IM approval when required. */
export async function evaluateExecutionGovernanceGate(
  call: PendingDirectToolCall,
  parsedArgs: Record<string, unknown>,
  ctx: DirectToolDispatchContext,
  isAuthorizedSharedDeliverableMutation: boolean,
  options?: { directPolicyDecision?: 'allow' | 'ask' }
): Promise<ExecutionGateResult> {
  const isCompanyBot = isCompanyBotContext(ctx)
  if (!isCompanyBot) {
    return { kind: 'pass', governancePolicy: 'balanced' }
  }
  // Standalone unit tests without `pelagoDirectCollab` continue using standard `classifyDirectToolPolicy`;
  // once `pelagoDirectCollab` is attached, fail CLOSED if `executionGovernance` is missing when governance asks.
  if (!ctx.pelagoDirectCollab) {
    return { kind: 'pass', governancePolicy: 'balanced' }
  }

  const actorBotId = ctx.botId ?? ctx.initialBotId ?? undefined
  const isActorPaused = (): boolean => {
    const governance = ctx.pelagoDirectCollab?.executionGovernance
    return Boolean(actorBotId && governance?.isBotActive && !governance.isBotActive(actorBotId))
  }
  if (isActorPaused()) {
    return { kind: 'deny', reason: PAUSED_EMPLOYEE_TOOL_REASON }
  }

  const governancePolicy: PelagoGovernancePolicy = await ctx.pelagoDirectCollab
    .readGovernancePolicy()
    .catch(() => 'approval')
  const mcpMeta = ctx.mcpToolMeta?.get(call.name)
  const bridge = ctx.pelagoDirectCollab.executionGovernance
  let isIsolatedGitWorktree = false
  let preGitCheck: Awaited<ReturnType<NonNullable<typeof bridge>['capturePreGitCommit']>> = null
  const shellCwd =
    call.name === 'run_shell' ? readDirectArgStr(parsedArgs, 'cwd') || undefined : undefined
  if (call.name === 'run_shell' && ctx.worktreeId && bridge) {
    const rawCmd = readDirectArgStr(parsedArgs, 'command')
    if (rawCmd) {
      preGitCheck = await bridge
        .capturePreGitCommit({ command: rawCmd, worktreeId: ctx.worktreeId, cwd: shellCwd })
        .catch(() => null)
      isIsolatedGitWorktree = preGitCheck !== null
    }
  }
  const { server, onServer } = await serverGate(call.name, parsedArgs, ctx, governancePolicy)
  const decision = onServer ?? classifyExecutionGovernanceGate({
    toolName: call.name, args: parsedArgs, sessionId: ctx.sessionId, launchDirectory: ctx.launchDirectory,
    readonlyAllowedDirs: ctx.readonlyAllowedDirs, subordinateHomes: ctx.subordinateHomes,
    writableAllowedDirs: ctx.writableAllowedDirs, canReadOwnAgentSession: resolveOwnAgentReadCheck(ctx),
    governancePolicy, permissionMode: ctx.permissionMode, isCompanyBot,
    isStructuredWorkerSession: ctx.isStructuredWorkerSession === true,
    hasSessionFileWrites: hasDirectSessionFileWrites(ctx.sessionId), isIsolatedGitWorktree,
    actsForOwner: ctx.actsForOwner === true, allowAutonomousA2a: ctx.allowAutonomousA2a,
    isAuthorizedSharedDeliverableWrite: isAuthorizedSharedDeliverableMutation,
    mcpMeta, webAccessPolicy: ctx.webAccessPolicy, vaultSecrets: ctx.secrets,
    readOnlyMode: ctx.readOnlyMode, onOtherEngine: ctx.onOtherEngine
  })

  if (decision.mode === 'pass') {
    if (isActorPaused()) {
      return { kind: 'deny', reason: PAUSED_EMPLOYEE_TOOL_REASON }
    }
    if (governancePolicy === 'autonomous' && options?.directPolicyDecision === 'ask' && bridge && ctx.actsForOwner === true && ctx.permissionMode !== 'full-access') {
      const auto = await autonomousStandingApprovalOf({ call, parsedArgs, ctx, actorBotId, bridge, mcpMeta, shellCwd, isAuthorizedSharedDeliverableMutation })
      if (auto) {
        return { kind: 'approved', approvedProposalId: auto.proposalId, ...(auto.workflowApproval ? { workflowApproval: auto.workflowApproval } : {}), ...(auto.standingPermission ? { standingPermission: auto.standingPermission } : {}), governancePolicy }
      }
    }
    return { kind: 'pass', governancePolicy }
  }
  if (decision.mode === 'deny') {
    return { kind: 'deny', reason: decision.reason }
  }
  if (!bridge) {
    return {
      kind: 'deny',
      reason: 'Execution governance approval bridge is unavailable; refusing unapproved action.'
    }
  }

  if (governancePolicy !== 'approval' && (await isTestOfOwnWorkflow(call.name, parsedArgs, ctx))) {
    return { kind: 'approved', governancePolicy }
  }

  if (call.name === 'run_shell') {
    // A folder the command may not run in fails anyway, so say it before asking the owner.
    const folderError = await resolveSandboxedDirPath(ctx.launchDirectory, shellCwd).then(
      () => null,
      (error: unknown) => (error instanceof Error ? error.message : 'Invalid working folder.')
    )
    if (folderError) {
      return { kind: 'deny', reason: `Nothing was run. ${folderError}` }
    }
  }

  const readFailure = await readFailureReason(call.name, parsedArgs, ctx)
  if (readFailure) {
    return { kind: 'deny', reason: `Nothing was read. ${readFailure}` }
  }

  let precheckedVault: VaultProxyPrecheckSuccess | null = null
  if (isPelagoDirectVaultProxyToolName(call.name)) {
    const pre = await precheckAndAuditVaultProxy({
      args: parsedArgs,
      ctx: { ...ctx, vaultSecrets: ctx.secrets },
      baseSecrets: ctx.secrets,
      auditReason: 'precheck_denied',
      actorBotId: ctx.botId ?? ctx.initialBotId ?? undefined
    })
    if (!pre.ok) {
      return { kind: 'deny', reason: pre.reason }
    }
    precheckedVault = pre
  }
  let precheckedA2a: PelagoDirectA2aPrecheckSuccess | null = null
  if (call.name === 'a2a_delegate') {
    const pre = await runA2aDelegatePrecheck({
      collab: ctx.pelagoDirectCollab,
      sessionId: ctx.sessionId,
      parsedArgs,
      secrets: ctx.secrets
    })
    if (!pre.ok) {
      return { kind: 'deny', reason: pre.reason }
    }
    precheckedA2a = pre.pre
  }

  const resolvedResult = isDirectFileChangeTool(call.name)
    ? await resolveFileTargetForAudit(call.name, parsedArgs, ctx)
    : null
  if (resolvedResult && !resolvedResult.ok && resolvedResult.sandboxError) {
    // Reject sandbox-forbidden paths immediately without spamming Founder Inbox / IM!
    return { kind: 'deny', reason: resolvedResult.sandboxError }
  }
  const resolvedFile = resolvedResult?.ok ? resolvedResult : null
  const preApprovalSnap = resolvedFile
    ? await bridge.capturePreFileSnapshot({
        absPath: resolvedFile.absPath,
        displayPath: resolvedFile.displayPath,
        isExternalSharedMutation: isAuthorizedSharedDeliverableMutation,
        isBotHomeSession: ctx.isBotHomeSession === true,
        worktreeId: ctx.worktreeId,
        // A delete may run without asking only once its content is saved, so save it now.
        readOnlyHashOnly: call.name !== 'delete_file'
      })
    : null
  // Relative to the folder, so an employee home behind a link still counts as their own. In a coding session only
  // the full path shows that a file lies in a shared folder.
  const filePath =
    (isAuthorizedSharedDeliverableMutation && ctx.isBotHomeSession !== true
      ? resolvedFile?.absPath
      : resolvedFile?.displayPath) ?? null
  if (
    isRestorablePlainDelete({
      toolName: call.name,
      governancePolicy,
      filePath,
      snapshot: preApprovalSnap,
      scope: ctx
    })
  ) {
    return isActorPaused()
      ? { kind: 'deny', reason: PAUSED_EMPLOYEE_TOOL_REASON }
      : { kind: 'approved', governancePolicy }
  }
  const matterScope = matterScopeForRequest({
    toolName: call.name,
    action: decision.action,
    command: readDirectArgStr(parsedArgs, 'command'),
    cwd: shellCwd,
    domain: extractWebAccessProposalFields(call.name, parsedArgs).domain,
    mcpMeta,
    vaultMatterKey: vaultMatterKeyOf(precheckedVault, governancePolicy),
    serverMatterKey: serverMatterKey(server, governancePolicy),
    filePath,
    fileIrreversible: preApprovalSnap === null || preApprovalSnap.irreversible === true,
    scope: ctx
  })
  const standing = await standingApprovalOf({
    bridge, sessionId: ctx.sessionId, botId: actorBotId, turnId: ctx.turnId,
    actsForOwner: ctx.actsForOwner, matterScope, mcpMeta, governancePolicy, vault: precheckedVault
  })
  const standingOffer = standingOfferGrantForRequest({ matterScope, mcpMeta, governancePolicy, actsForOwner: ctx.actsForOwner })
  const diffPreview = resolvedFile ? await buildPreApprovalFileDiffPreview(call.name, parsedArgs, resolvedFile.absPath, resolvedFile.displayPath) : undefined
  const browserFields = extractBrowserActionProposalFields(call.name, parsedArgs, ctx.sessionId)
  const { waitNotice, request } = buildExecutionApprovalRequest({
    call, parsedArgs, ctx, actorBotId, decision, governancePolicy, mcpMeta, resolvedFile, preApprovalSnap,
    preGitCheck, precheckedVault, server, precheckedA2a, browserFields, diffPreview, matterScope, standingOffer
  })
  const approval = standing ?? (await requestExecutionApprovalWithNotices({ bridge, ctx, decision, waitNotice, request, precheckedA2a }))

  if (approval.interrupted || ctx.signal.aborted) {
    return { kind: 'interrupted', message: approval.note || 'Execution canceled while waiting for Founder approval.' }
  }
  if (!approval.approved) { return { kind: 'deny', reason: refusalWords(approval) } }

  const toctou = await verifyPostApprovalExecutionToctou({
    call, parsedArgs, ctx, collab: ctx.pelagoDirectCollab, bridge, actorBotId, decisionAction: decision.action,
    isAuthorizedSharedDeliverableMutation, browserFields, precheckedVault, server, precheckedA2a,
    resolvedFile, preApprovalSnap, preGitCheck, shellCwd
  })
  if (!toctou.ok) { return { kind: 'deny', reason: toctou.reason } }

  return {
    kind: 'approved',
    approvedProposalId: approval.proposalId,
    ...(standing?.workflowApproval ? { workflowApproval: standing.workflowApproval } : {}),
    ...(standing?.standingPermission ? { standingPermission: standing.standingPermission } : {}),
    governancePolicy,
    ...(toctou.pinnedVaultApproval ? { pinnedVaultApproval: withApprovalBasis(toctou.pinnedVaultApproval, standing, approval.proposalId) } : {}),
    ...(browserFields.pinnedTarget ? { pinnedBrowserTarget: browserFields.pinnedTarget } : {}),
    ...(toctou.pinnedA2aAnchor ? { pinnedA2aAnchor: toctou.pinnedA2aAnchor } : {})
  }
}
