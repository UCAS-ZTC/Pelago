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
import { isSafeSingleStructuredWorkerCommand } from './pelago-direct-bot-report-command'
import { isGovernedBotCommand } from './pelago-direct-bot-text-file'
import {
  recordBrowserActionPostAudit,
  type PelagoBrowserAuditMeta
} from './pelago-direct-browser-governance'
import type { WorkflowCallApproval } from '../bots/pelago-pipelines/pelago-workflow-tool-approval'
import type { StandingPermissionApproval } from './pelago-direct-standing-approval'
import { isStrictReadOnlyShellCommand } from './pelago-direct-governance-policy'
import { directFileAuditOp, isDirectFileChangeTool } from './pelago-direct-file-write-tools'
import { isShortSleepCommand } from './pelago-cli-command-check'
import { isPureCalculation } from './pelago-direct-pure-calculation'
import { readOnlyPythonCommandOpens } from './pelago-direct-python-fs-check'
import { isOwnAgentRead, isOwnCliRead } from './pelago-direct-own-cli-read'
import {
  normalizeExecutionAuditGrant,
  recordMcpToolPostAudit,
  type ExecutionAuditApprovalGrant
} from './pelago-direct-mcp-meta'
import type { PendingDirectToolCall } from './pelago-direct-stream-iteration'
import type { DirectToolDispatchContext } from './pelago-direct-tool-dispatch'
import { resolveOwnAgentReadCheck } from './pelago-direct-tool-dispatch-helpers'
import {
  buildPreApprovalFileDiffPreview,
  isCompanyBotContext,
  readDirectArgStr,
  resolveFileTargetForAudit
} from './pelago-direct-tool-exec-audit-preview'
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
  /** The workflow plan whose confirmation covered this call. */
  workflowApproval?: WorkflowCallApproval
  /** The standing permission that let this call run without asking. */
  standingPermission?: StandingPermissionApproval
}

function isAuditSkippedShellCommand(command: string, ctx: DirectToolDispatchContext, cwd?: string): boolean {
  return (
    !command ||
    isStrictReadOnlyShellCommand(command, ctx) ||
    isOwnCliRead(command, ctx) ||
    isOwnAgentRead(command, { ...ctx, canReadOwnAgentSession: resolveOwnAgentReadCheck(ctx) }) ||
    isShortSleepCommand(command) ||
    isPureCalculation(command) ||
    readOnlyPythonCommandOpens(command, { ...ctx, cwd }) !== null ||
    isGovernedBotCommand(command, ctx) ||
    isSafeSingleStructuredWorkerCommand(command)
  )
}

/** Captures pre-mutation file snapshot or git HEAD anchor right before running a company bot tool call. */
export async function capturePreExecutionAuditState(
  call: PendingDirectToolCall,
  parsedArgs: Record<string, unknown>,
  ctx: DirectToolDispatchContext,
  isAuthorizedSharedDeliverableMutation: boolean,
  approvedProposalIdOrGrant?: string | ExecutionAuditApprovalGrant,
  workflowApprovalArg?: WorkflowCallApproval,
  standingPermissionArg?: StandingPermissionApproval
): Promise<PreExecutionAuditState> {
  const { approvedProposalId, workflowApproval, standingPermission } = normalizeExecutionAuditGrant(
    approvedProposalIdOrGrant,
    workflowApprovalArg,
    standingPermissionArg
  )
  const isCompanyBot = isCompanyBotContext(ctx)
  const bridge = ctx.pelagoDirectCollab?.executionGovernance
  const standing = standingPermission ? { standingPermission } : {}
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
    const workspaceBefore = isAuditSkippedShellCommand(command, ctx, cwd)
      ? null
      : await captureWorkspaceFingerprint(ctx.launchDirectory).catch(() => null)
    return { approvedProposalId, ...standing, gitBefore, workspaceBefore }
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
      extraSecrets: ctx.secrets
    })
    return
  }

  const mcpMeta = ctx.mcpToolMeta?.get(call.name)
  if (mcpMeta) {
    await recordMcpToolPostAudit({
      ...commonAudit,
      mcpMeta,
      workflowApproval: pre.workflowApproval,
      standingPermission: pre.standingPermission
    })
    return
  }

  if (call.name === 'run_shell') {
    const command = readDirectArgStr(parsedArgs, 'command')
    if (!outcome.isError && !outcome.interrupted && pre.gitBefore) {
      const recordedGit = await bridge.recordGitCommitAudit({
        sessionId: ctx.sessionId,
        botId,
        before: pre.gitBefore,
        command,
        approvedProposalId: pre.approvedProposalId,
        standingPermission: pre.standingPermission,
        extraSecrets: ctx.secrets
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
      sessionId: ctx.sessionId,
      botId,
      action: 'exec.shell',
      targetId: command.slice(0, 120),
      summary: `Ran terminal command: ${command.slice(0, 96)}`,
      details: {
        command,
        cwd: readDirectArgStr(parsedArgs, 'cwd') || undefined,
        isError: outcome.isError,
        ...(outcome.interrupted ? { interrupted: true } : {}),
        ...(workspaceChanges ? { workspaceChanges } : {})
      },
      approvedProposalId: pre.approvedProposalId,
      standingPermission: pre.standingPermission,
      extraSecrets: ctx.secrets
    })
  }
}
