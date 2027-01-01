// Execution-layer governance approval gate & TOCTOU verifier for Pelago Direct.
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import {
  evaluateExternalAccessGovernanceGate,
  type ExecutionGateResult
} from './pelago-direct-external-access-gate'
import { isDirectFileChangeTool } from './pelago-direct-file-write-tools'
import { classifyExecutionGovernanceGate } from './pelago-direct-governance-policy'
import { shellSheet } from './pelago-direct-governance-shell-proposal'
import { judgeOwnPageLook } from './pelago-direct-own-page'
import { resolveSandboxedDirPath } from './pelago-direct-path-sandbox'
import { unrunnableDeleteReason } from './pelago-direct-powershell-delete'
import { pickDirectReadScope } from './pelago-direct-plain-read'
import { isRestorablePlainDelete } from './pelago-direct-matter-scope'
import {
  collectCommandScriptPins,
  ordinaryWorkScriptPinsForCommand,
  type OrdinaryWorkShellAssessment
} from './pelago-direct-ordinary-work'
import { PAUSED_EMPLOYEE_TOOL_REASON } from './pelago-direct-paused-employee'
import { precheckSharedFileCreationGate } from './pelago-direct-shared-file-guard'
import { isOwnSharedDelete, judgeSharedShellFiles } from './pelago-direct-shared-shell-gate'
import { readFailureReason } from './pelago-direct-read-precheck'
import type { PendingDirectToolCall } from './pelago-direct-stream-iteration'
import {
  hasDirectSessionFileWrites,
  type DirectToolDispatchContext
} from './pelago-direct-tool-dispatch'
import { resolveOwnAgentReadCheck } from './pelago-direct-tool-dispatch-helpers'
import {
  isCompanyBotContext,
  readDirectArgStr,
  resolveFileTargetForAudit
} from './pelago-direct-tool-exec-audit'
import { serverGate } from './pelago-direct-server-governance'
import { withApprovalBasis } from './pelago-direct-standing-approval'
import {
  resolveAutonomousPassGate,
  resolveOrRequestExecutionApproval
} from './pelago-direct-standing-call-scope'
import { precheckVaultAndPartner } from './pelago-direct-tool-exec-prechecks'
import { refusalMarks, refusalWords } from './pelago-direct-tool-exec-proposal'
import { verifyPostApprovalExecutionToctou } from './pelago-direct-tool-exec-toctou'
import { isTestOfOwnWorkflow } from './pelago-direct-workflow-tests'

export type { ExecutionGateResult }
export {
  capturePreExecutionAuditState,
  recordPostExecutionAudit,
  type PreExecutionAuditState
} from './pelago-direct-tool-exec-audit'

/** Evaluates Company Mode A/B/C execution governance and pauses for Founder Inbox / IM approval when required. */
export async function evaluateExecutionGovernanceGate(
  call: PendingDirectToolCall,
  parsedArgs: Record<string, unknown>,
  ctx: DirectToolDispatchContext,
  isAuthorizedSharedDeliverableMutation: boolean,
  options?: {
    directPolicyDecision?: 'allow' | 'ask'
    ordinaryWorkCache?: Map<string, OrdinaryWorkShellAssessment>
  }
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
  const ownPage =
    call.name === 'run_shell' && governancePolicy === 'balanced' && ctx.actsForOwner === true && ctx.readOnlyMode == null
      ? await judgeOwnPageLook(actorBotId ?? ctx.sessionId, readDirectArgStr(parsedArgs, 'command'))
      : null
  if (ownPage) {
    return ownPage.kind === 'runs' ? { kind: 'approved', governancePolicy } : { kind: 'deny', reason: ownPage.reason }
  }
  const mcpMeta = ctx.mcpToolMeta?.get(call.name)
  const bridge = ctx.pelagoDirectCollab.executionGovernance
  const externalGate = await evaluateExternalAccessGovernanceGate({
    call, parsedArgs, ctx, bridge, governancePolicy, actorBotId
  })
  if (externalGate) {
    return isActorPaused() ? { kind: 'deny', reason: PAUSED_EMPLOYEE_TOOL_REASON } : externalGate
  }
  const sharedFileGate = await precheckSharedFileCreationGate(call, parsedArgs, ctx, bridge)
  if (sharedFileGate) { return sharedFileGate }
  const shared =
    call.name === 'run_shell'
      ? await judgeSharedShellFiles(readDirectArgStr(parsedArgs, 'command'), readDirectArgStr(parsedArgs, 'cwd') || undefined, ctx)
      : null
  if (shared?.refusal) { return { kind: 'deny', reason: shared.refusal } }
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
  const ordinaryWorkCache = options?.ordinaryWorkCache ?? new Map<string, OrdinaryWorkShellAssessment>()
  const { server, onServer } = await serverGate(call.name, parsedArgs, ctx, governancePolicy)
  const classified = onServer ?? classifyExecutionGovernanceGate({
    ...pickDirectReadScope(ctx),
    toolName: call.name,
    args: parsedArgs,
    sessionId: ctx.sessionId, turnId: ctx.turnId, actorBotId,
    overflowBaseDir: ctx.overflowBaseDir,
    externalWriteScope: ctx.externalWriteScope,
    canReadOwnAgentSession: resolveOwnAgentReadCheck(ctx),
    governancePolicy,
    permissionMode: ctx.permissionMode,
    isCompanyBot,
    isStructuredWorkerSession: ctx.isStructuredWorkerSession === true,
    hasSessionFileWrites: hasDirectSessionFileWrites(ctx.sessionId),
    isIsolatedGitWorktree,
    actsForOwner: ctx.actsForOwner === true,
    allowAutonomousA2a: ctx.allowAutonomousA2a,
    isAuthorizedSharedDeliverableWrite: isAuthorizedSharedDeliverableMutation,
    mcpMeta,
    webAccessPolicy: ctx.webAccessPolicy,
    vaultSecrets: ctx.secrets,
    platform: ctx.platform,
    readOnlyMode: ctx.readOnlyMode,
    onOtherEngine: ctx.onOtherEngine,
    ordinaryWorkCache
  })
  const decision =
    classified.mode === 'pass' && shared && shared.others.length > 0 && governancePolicy === 'balanced' && ctx.permissionMode !== 'full-access'
      ? shellSheet(readDirectArgStr(parsedArgs, 'command'))
      : classified

  if (decision.mode === 'pass') {
    if (isActorPaused()) {
      return { kind: 'deny', reason: PAUSED_EMPLOYEE_TOOL_REASON }
    }
    const passGate = await resolveAutonomousPassGate({
      call,
      parsedArgs,
      ctx,
      actorBotId,
      bridge,
      mcpMeta,
      shellCwd,
      isAuthorizedSharedDeliverableMutation,
      governancePolicy,
      directPolicyDecision: options?.directPolicyDecision
    })
    const scriptPins =
      call.name === 'run_shell'
        ? ordinaryWorkScriptPinsForCommand(readDirectArgStr(parsedArgs, 'command'), {
            ...ctx,
            cwd: shellCwd,
            governancePolicy,
            isCompanyEmployee: isCompanyBot && ctx.isStructuredWorkerSession !== true,
            ordinaryWorkCache
          })
        : []
    return scriptPins.length > 0 ? { ...passGate, scriptPins } : passGate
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
    const unrunnable = unrunnableDeleteReason(readDirectArgStr(parsedArgs, 'command'), ctx.platform ?? process.platform)
    if (unrunnable) { return { kind: 'deny', reason: unrunnable } }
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

  const prechecked = await precheckVaultAndPartner(call.name, parsedArgs, ctx)
  if (!prechecked.ok) {
    return { kind: 'deny', reason: prechecked.reason }
  }
  const { precheckedVault, precheckedA2a } = prechecked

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
  // Keep own-home paths relative so a symlinked employee home still counts as their own,
  // while shared deliverables and external owner places always pass their full path so delete/boundary checks see they are outside own home.
  const filePath =
    (isAuthorizedSharedDeliverableMutation || resolvedFile?.isExternalOwnerPlace
      ? resolvedFile?.absPath
      : resolvedFile?.displayPath) ?? null
  const isOwnShared =
    isAuthorizedSharedDeliverableMutation && governancePolicy === 'balanced' &&
    (await isOwnSharedDelete(call.name, resolvedFile?.absPath, preApprovalSnap, ctx))
  if (isOwnShared || isRestorablePlainDelete({ toolName: call.name, governancePolicy, filePath, snapshot: preApprovalSnap, scope: ctx })) {
    return isActorPaused() ? { kind: 'deny', reason: PAUSED_EMPLOYEE_TOOL_REASON } : { kind: 'approved', governancePolicy }
  }
  const preApprovalScriptPins =
    call.name === 'run_shell' ? collectCommandScriptPins(readDirectArgStr(parsedArgs, 'command'), ctx, shellCwd) : []
  const { standing, approval, browserFields } = await resolveOrRequestExecutionApproval({
    call,
    parsedArgs,
    ctx,
    actorBotId,
    bridge,
    decision,
    governancePolicy,
    mcpMeta,
    resolvedFile,
    preApprovalSnap,
    preGitCheck,
    precheckedVault,
    server,
    precheckedA2a,
    filePath,
    shellCwd,
    shared
  })

  if (approval.interrupted || ctx.signal.aborted) {
    return {
      kind: 'interrupted',
      message: approval.note || 'Execution canceled while waiting for Founder approval.'
    }
  }
  if (!approval.approved) {
    return {
      kind: 'deny',
      reason: refusalWords(approval),
      ...refusalMarks(approval)
    }
  }

  const toctou = await verifyPostApprovalExecutionToctou({
    call,
    parsedArgs,
    ctx,
    collab: ctx.pelagoDirectCollab,
    bridge,
    actorBotId,
    decisionAction: decision.action,
    isAuthorizedSharedDeliverableMutation,
    browserFields,
    precheckedVault,
    server,
    precheckedA2a,
    resolvedFile,
    preApprovalSnap,
    preGitCheck,
    shellCwd, preApprovalScriptPins
  })
  if (!toctou.ok) {
    return { kind: 'deny', reason: toctou.reason }
  }

  return {
    kind: 'approved',
    approvedProposalId: approval.proposalId,
    ...(standing?.workflowApproval ? { workflowApproval: standing.workflowApproval } : {}),
    ...(standing?.standingPermission ? { standingPermission: standing.standingPermission } : {}),
    ...(standing?.ownerSaidSo ? { ownerSaidSo: standing.ownerSaidSo } : {}),
    governancePolicy,
    ...(preApprovalScriptPins.length > 0 ? { scriptPins: preApprovalScriptPins } : {}),
    ...(toctou.pinnedVaultApproval ? { pinnedVaultApproval: withApprovalBasis(toctou.pinnedVaultApproval, standing, approval.proposalId) } : {}),
    ...(browserFields.pinnedTarget ? { pinnedBrowserTarget: browserFields.pinnedTarget } : {}),
    ...(toctou.pinnedA2aAnchor ? { pinnedA2aAnchor: toctou.pinnedA2aAnchor } : {})
  }
}
