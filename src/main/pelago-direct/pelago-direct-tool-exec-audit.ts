// Pre/post execution audit snapshot capture and diff preview helpers for Pelago Direct tools.
import { basename } from 'node:path'
import type {
  PelagoExecFileBeforeSnapshot,
  PelagoExecGitBeforeSnapshot
} from '../../shared/ztc-bots/pelago-governance-contract'
import {
  recordA2aDelegatePostAudit,
  type PelagoA2aAuditMeta
} from './pelago-direct-a2a-governance'
import {
  recordBrowserActionPostAudit,
  type PelagoBrowserAuditMeta
} from './pelago-direct-browser-governance'
import type { OwnerSaidSoApproval } from '../bots/pelago-org/pelago-owner-said-so'
import type { WorkflowCallApproval } from '../bots/pelago-pipelines/pelago-workflow-tool-approval'
import type { StandingPermissionApproval } from './pelago-direct-standing-approval'
import { directFileAuditOp, isDirectFileChangeTool } from './pelago-direct-file-write-tools'
import {
  normalizeExecutionAuditGrant,
  recordMcpToolPostAudit,
  type ExecutionAuditApprovalGrant
} from './pelago-direct-mcp-meta'
import type { PendingDirectToolCall } from './pelago-direct-stream-iteration'
import type { DirectToolDispatchContext } from './pelago-direct-tool-dispatch'
import {
  buildPreApprovalFileDiffPreview,
  isAuditSkippedShellCommand,
  isCompanyBotContext,
  readDirectArgStr,
  resolveFileTargetForAudit
} from './pelago-direct-tool-exec-audit-preview'
import { recordSharedFiles, sharedFilesBefore, type SharedFileBefore } from './pelago-direct-shared-shell-gate'
import { watchSharedFolders, type SharedOutcome, type SharedWatch } from './pelago-direct-shared-watch'
import { recordServerPostAudit } from './pelago-direct-server-governance'
import {
  recordVaultProxyPostAudit,
  type PelagoVaultProxyAuditMeta
} from './pelago-direct-vault-governance'
import {
  recordWebAccessPostAudit,
  type PelagoWebAuditMeta
} from './pelago-direct-web-governance'
import {
  captureWorkspaceFingerprint,
  diffWorkspaceFingerprints,
  type WorkspaceFingerprintSnapshot
} from './pelago-direct-workspace-fingerprint'

export {
  buildPreApprovalFileDiffPreview,
  isCompanyBotContext,
  readDirectArgStr,
  resolveFileTargetForAudit
}

export type PreExecutionAuditState = {
  approvedProposalId?: string
  fileTarget?: {
    absPath: string
    displayPath: string
    before: PelagoExecFileBeforeSnapshot | null
    movePeerPath?: string
  }
  gitBefore?: PelagoExecGitBeforeSnapshot | null
  workspaceBefore?: WorkspaceFingerprintSnapshot | null
  sharedFiles?: SharedFileBefore[]
  sharedWatch?: SharedWatch
  sharedOutcome?: SharedOutcome
  /** The workflow plan whose confirmation covered this call. */
  workflowApproval?: WorkflowCallApproval
  /** The standing permission that let this call run without asking. */
  standingPermission?: StandingPermissionApproval
  /** The owner's verified words that explicitly approved this boundary action. */
  ownerSaidSo?: OwnerSaidSoApproval
}

/** Captures pre-mutation file snapshot or git HEAD anchor right before running a company bot tool call. */
export async function capturePreExecutionAuditState(
  call: PendingDirectToolCall,
  parsedArgs: Record<string, unknown>,
  ctx: DirectToolDispatchContext,
  isAuthorizedSharedDeliverableMutation: boolean,
  approvedProposalIdOrGrant?: string | ExecutionAuditApprovalGrant,
  workflowApprovalArg?: WorkflowCallApproval,
  standingPermissionArg?: StandingPermissionApproval,
  ownerSaidSoArg?: OwnerSaidSoApproval
): Promise<PreExecutionAuditState> {
  const { approvedProposalId, workflowApproval, standingPermission, ownerSaidSo } =
    normalizeExecutionAuditGrant(
      approvedProposalIdOrGrant,
      workflowApprovalArg,
      standingPermissionArg,
      ownerSaidSoArg
    )
  const isCompanyBot = isCompanyBotContext(ctx)
  const bridge = ctx.pelagoDirectCollab?.executionGovernance
  const standing = {
    ...(standingPermission ? { standingPermission } : {}),
    ...(ownerSaidSo ? { ownerSaidSo } : {})
  }
  if (!isCompanyBot || !bridge) {
    return { approvedProposalId, ...standing }
  }

  if (
    isDirectFileChangeTool(call.name)
  ) {
    const resolvedFile = await resolveFileTargetForAudit(call.name, parsedArgs, ctx)
    if (!resolvedFile.ok) {
      return { approvedProposalId, ...standing }
    }
    const before = await bridge.capturePreFileSnapshot({
      absPath: resolvedFile.absPath,
      displayPath: resolvedFile.displayPath,
      isExternalSharedMutation: isAuthorizedSharedDeliverableMutation,
      ...(resolvedFile.isExternalOwnerPlace ? { isExternalOwnerPlace: true } : {}),
      isBotHomeSession: ctx.isBotHomeSession === true,
      worktreeId: ctx.worktreeId
    })
    return { approvedProposalId, ...standing, fileTarget: { ...resolvedFile, before } }
  }

  if (call.name === 'run_shell') {
    const command = readDirectArgStr(parsedArgs, 'command')
    const cwd = readDirectArgStr(parsedArgs, 'cwd') || undefined
    const gitBefore = await bridge.capturePreGitCommit({ command, worktreeId: ctx.worktreeId, cwd })
    const isLook = isAuditSkippedShellCommand(command, ctx, cwd)
    const workspaceBefore = isLook ? null : await captureWorkspaceFingerprint(ctx.launchDirectory).catch(() => null)
    const sharedFiles = await sharedFilesBefore(command, cwd, ctx).catch(() => [])
    const sharedWatch = isLook ? null : await watchSharedFolders(command, cwd, ctx, sharedFiles).catch(() => null)
    return {
      approvedProposalId, ...standing, gitBefore, workspaceBefore, sharedFiles,
      ...(sharedWatch ? { sharedWatch } : {})
    }
  }

  return { approvedProposalId, ...(workflowApproval ? { workflowApproval } : {}), ...standing }
}

/** Records reversible file/git snapshots or irreversible shell/MCP audit logs (always auditing irreversible attempts). */
export async function recordPostExecutionAudit(
  call: PendingDirectToolCall,
  parsedArgs: Record<string, unknown>,
  ctx: DirectToolDispatchContext,
  pre: PreExecutionAuditState,
  outcome: {
    isError: boolean
    interrupted?: boolean
    diffPatch?: string
    webAuditMeta?: PelagoWebAuditMeta
    vaultAuditMeta?: PelagoVaultProxyAuditMeta
    browserAuditMeta?: PelagoBrowserAuditMeta
    a2aAuditMeta?: PelagoA2aAuditMeta
  }
): Promise<void> {
  const isCompanyBot = isCompanyBotContext(ctx)
  const bridge = ctx.pelagoDirectCollab?.executionGovernance
  if (!isCompanyBot || !bridge) {
    return
  }
  const botId = ctx.botId ?? ctx.initialBotId ?? undefined

  if (
    !outcome.isError &&
    !outcome.interrupted &&
    isDirectFileChangeTool(call.name) &&
    pre.fileTarget
  ) {
    const action = call.name === 'delete_file' ? 'exec.file_delete' : 'exec.file_write'
    const op = directFileAuditOp(call.name, Boolean(pre.fileTarget.before?.existed))
    await bridge.recordFileAudit({
      sessionId: ctx.sessionId,
      ...(ctx.turnId ? { turnId: ctx.turnId } : {}),
      callId: call.callId,
      ...(pre.fileTarget.movePeerPath ? { movePeerPath: pre.fileTarget.movePeerPath } : {}),
      botId,
      action,
      op,
      absPath: pre.fileTarget.absPath,
      displayPath: pre.fileTarget.displayPath,
      before: pre.fileTarget.before,
      diffPreview: outcome.diffPatch,
      approvedProposalId: pre.approvedProposalId,
      standingPermission: pre.standingPermission,
      ownerSaidSo: pre.ownerSaidSo,
      extraSecrets: ctx.secrets
    })
    return
  }

  const commonAudit = {
    bridge,
    sessionId: ctx.sessionId,
    botId,
    toolName: call.name,
    args: parsedArgs,
    approvedProposalId: pre.approvedProposalId,
    ownerSaidSo: pre.ownerSaidSo,
    secrets: ctx.secrets,
    outcome
  }
  if (await recordWebAccessPostAudit(commonAudit)) {
    return
  }
  if ((await recordVaultProxyPostAudit(commonAudit)) || (await recordServerPostAudit(commonAudit))) {
    return
  }
  if (await recordBrowserActionPostAudit(commonAudit)) {
    return
  }
  if (await recordA2aDelegatePostAudit({ ...commonAudit, a2aMeta: outcome.a2aAuditMeta })) {
    return
  }

  if (call.name === 'code_task_start') {
    const repo = readDirectArgStr(parsedArgs, 'repo') || 'repo'
    const baseBranch = readDirectArgStr(parsedArgs, 'baseBranch') || undefined
    const title = readDirectArgStr(parsedArgs, 'title') || undefined
    await bridge.recordIrreversibleAudit({
      sessionId: ctx.sessionId,
      botId,
      action: 'exec.shell',
      targetId: `code_task_start:${repo}`.slice(0, 120),
      summary: `Started isolated coding task in "${repo}"`,
      details: {
        tool: 'code_task_start',
        repo,
        ...(baseBranch ? { baseBranch } : {}),
        ...(title ? { title } : {}),
        isError: outcome.isError,
        ...(outcome.interrupted ? { interrupted: true } : {})
      },
      approvedProposalId: pre.approvedProposalId,
      standingPermission: pre.standingPermission,
      ownerSaidSo: pre.ownerSaidSo,
      extraSecrets: ctx.secrets
    })
    return
  }

  if (call.name === 'im_send_file') {
    const fileBase = basename(readDirectArgStr(parsedArgs, 'path')) || 'file'
    await bridge.recordIrreversibleAudit({
      sessionId: ctx.sessionId,
      botId,
      action: 'exec.mcp_tool',
      targetId: `im_send_file:${fileBase}`.slice(0, 120),
      summary: `Sent file "${fileBase}" via IM Bridge`,
      details: {
        server: 'im_bridge',
        tool: 'im_send_file',
        fileName: fileBase,
        channel: readDirectArgStr(parsedArgs, 'channel') || 'auto',
        isError: outcome.isError,
        ...(outcome.interrupted ? { interrupted: true } : {})
      },
      approvedProposalId: pre.approvedProposalId,
      ownerSaidSo: pre.ownerSaidSo,
      extraSecrets: ctx.secrets
    })
    return
  }

  const mcpMeta = ctx.mcpToolMeta?.get(call.name)
  if (mcpMeta) {
    await recordMcpToolPostAudit({
      ...commonAudit, mcpMeta, workflowApproval: pre.workflowApproval,
      standingPermission: pre.standingPermission, ownerSaidSo: pre.ownerSaidSo
    })
    return
  }

  if (call.name === 'run_shell') {
    await recordSharedFiles(pre.sharedFiles ?? [], ctx, {
      callId: call.callId, approvedProposalId: pre.approvedProposalId, ownerSaidSo: pre.ownerSaidSo
    })
    const command = readDirectArgStr(parsedArgs, 'command')
    if (!outcome.isError && !outcome.interrupted && pre.gitBefore) {
      const recordedGit = await bridge.recordGitCommitAudit({
        sessionId: ctx.sessionId, botId, before: pre.gitBefore, command,
        approvedProposalId: pre.approvedProposalId, standingPermission: pre.standingPermission, extraSecrets: ctx.secrets
      })
      if (recordedGit) {
        return
      }
    }
    if (isAuditSkippedShellCommand(command, ctx, readDirectArgStr(parsedArgs, 'cwd') || undefined)) {
      return
    }
    const workspaceAfter = pre.workspaceBefore
      ? await captureWorkspaceFingerprint(ctx.launchDirectory).catch(() => null)
      : null
    const workspaceChanges =
      pre.workspaceBefore && workspaceAfter
        ? diffWorkspaceFingerprints(pre.workspaceBefore, workspaceAfter, ctx.secrets)
        : undefined
    await bridge.recordIrreversibleAudit({
      sessionId: ctx.sessionId, botId, action: 'exec.shell',
      targetId: command.slice(0, 120), summary: `Ran terminal command: ${command.slice(0, 96)}`,
      details: {
        command, cwd: readDirectArgStr(parsedArgs, 'cwd') || undefined, isError: outcome.isError,
        ...(outcome.interrupted ? { interrupted: true } : {}),
        ...(workspaceChanges ? { workspaceChanges } : {}),
        ...(pre.sharedOutcome ? { sharedFolderWhileItRan: pre.sharedOutcome } : {})
      },
      approvedProposalId: pre.approvedProposalId, standingPermission: pre.standingPermission,
      ownerSaidSo: pre.ownerSaidSo, extraSecrets: ctx.secrets
    })
  }
}
