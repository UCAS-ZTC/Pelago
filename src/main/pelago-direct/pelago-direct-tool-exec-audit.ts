// Pre/post execution audit snapshot capture and diff preview helpers for Pelago Direct tools.
import { basename } from 'node:path'
import type {
  PelagoExecFileBeforeSnapshot,
  PelagoExecGitBeforeSnapshot
} from '../../shared/ztc-bots/pelago-governance-contract'
import {
  isSafeSingleGovernedBotCommand,
  isSafeSingleStructuredWorkerCommand
} from './pelago-direct-bot-report-command'
import { buildBoundedDirectDiff, readDirectPriorForWrite } from './pelago-direct-file-io'
import { isStrictReadOnlyShellCommand } from './pelago-direct-governance-policy'
import { sanitizeMcpSingleLineLabel } from './pelago-direct-mcp-schema'
import {
  PathSandboxError,
  resolveSandboxedDeletePath,
  resolveSandboxedWritePath
} from './pelago-direct-path-sandbox'
import type { PendingDirectToolCall } from './pelago-direct-stream-iteration'
import type { DirectToolDispatchContext } from './pelago-direct-tool-dispatch'
import {
  recordWebAccessPostAudit,
  type PelagoWebAuditMeta
} from './pelago-direct-web-governance'
import {
  captureWorkspaceFingerprint,
  diffWorkspaceFingerprints,
  type WorkspaceFingerprintSnapshot
} from './pelago-direct-workspace-fingerprint'
import {
  recordA2aDelegatePostAudit,
  type PelagoA2aAuditMeta
} from './pelago-direct-a2a-governance'
import {
  recordBrowserActionPostAudit,
  type PelagoBrowserAuditMeta
} from './pelago-direct-browser-governance'
import {
  recordVaultProxyPostAudit,
  type PelagoVaultProxyAuditMeta
} from './pelago-direct-vault-governance'

export type PreExecutionAuditState = {
  approvedProposalId?: string
  fileTarget?: {
    absPath: string
    displayPath: string
    before: PelagoExecFileBeforeSnapshot | null
  }
  gitBefore?: PelagoExecGitBeforeSnapshot | null
  workspaceBefore?: WorkspaceFingerprintSnapshot | null
}

export function readDirectArgStr(args: Record<string, unknown>, key: string): string {
  const v = args[key]
  return typeof v === 'string' ? v.trim() : ''
}

export function isCompanyBotContext(ctx: DirectToolDispatchContext): boolean {
  return (
    ctx.isBotHomeSession === true ||
    ctx.isStructuredWorkerSession === true ||
    Boolean(ctx.botId || ctx.initialBotId)
  )
}

export async function resolveFileTargetForAudit(
  toolName: string,
  args: Record<string, unknown>,
  ctx: DirectToolDispatchContext
): Promise<
  | { ok: true; absPath: string; displayPath: string }
  | { ok: false; sandboxError?: string }
> {
  const rawPath = readDirectArgStr(args, 'path')
  if (!rawPath) {
    return { ok: false }
  }
  const writeOpts = ctx.writableAllowedDirs?.length
    ? { writableAllowedDirs: ctx.writableAllowedDirs }
    : undefined
  try {
    const resolved =
      toolName === 'delete_file'
        ? await resolveSandboxedDeletePath(ctx.launchDirectory, rawPath, writeOpts)
        : await resolveSandboxedWritePath(ctx.launchDirectory, rawPath, writeOpts)
    return { ok: true, absPath: resolved.targetPath, displayPath: resolved.displayPath }
  } catch (err) {
    if (err instanceof PathSandboxError) {
      return { ok: false, sandboxError: err.message }
    }
    return { ok: false }
  }
}

export async function buildPreApprovalFileDiffPreview(
  toolName: string,
  args: Record<string, unknown>,
  absPath: string,
  displayPath: string
): Promise<string | undefined> {
  try {
    if (toolName === 'write_file' && typeof args.content === 'string') {
      const prior = await readDirectPriorForWrite(absPath, displayPath)
      if (prior.status === 'opaque') {
        return undefined
      }
      return buildBoundedDirectDiff(
        displayPath,
        prior.status === 'missing' ? '/dev/null' : `a/${displayPath}`,
        prior.status === 'text' ? prior.text : '',
        args.content
      )?.patch
    }
    if (
      toolName === 'edit_file' &&
      typeof args.old_text === 'string' &&
      typeof args.new_text === 'string' &&
      args.old_text.length > 0
    ) {
      const prior = await readDirectPriorForWrite(absPath, displayPath)
      if (prior.status !== 'text') {
        return undefined
      }
      const next =
        args.replace_all === true
          ? prior.text.split(args.old_text).join(args.new_text)
          : prior.text.replace(args.old_text, args.new_text)
      if (next === prior.text) {
        return undefined
      }
      return buildBoundedDirectDiff(displayPath, `a/${displayPath}`, prior.text, next)?.patch
    }
  } catch {
    return undefined
  }
  return undefined
}

/** Captures pre-mutation file snapshot or git HEAD anchor right before running a company bot tool call. */
export async function capturePreExecutionAuditState(
  call: PendingDirectToolCall,
  parsedArgs: Record<string, unknown>,
  ctx: DirectToolDispatchContext,
  isAuthorizedSharedDeliverableMutation: boolean,
  approvedProposalId?: string
): Promise<PreExecutionAuditState> {
  const isCompanyBot = isCompanyBotContext(ctx)
  const bridge = ctx.pelagoDirectCollab?.executionGovernance
  if (!isCompanyBot || !bridge) {
    return { approvedProposalId }
  }

  if (call.name === 'write_file' || call.name === 'edit_file' || call.name === 'delete_file') {
    const resolvedFile = await resolveFileTargetForAudit(call.name, parsedArgs, ctx)
    if (!resolvedFile.ok) {
      return { approvedProposalId }
    }
    const before = await bridge.capturePreFileSnapshot({
      absPath: resolvedFile.absPath,
      displayPath: resolvedFile.displayPath,
      isExternalSharedMutation: isAuthorizedSharedDeliverableMutation,
      isBotHomeSession: ctx.isBotHomeSession === true,
      worktreeId: ctx.worktreeId
    })
    return { approvedProposalId, fileTarget: { ...resolvedFile, before } }
  }

  if (call.name === 'run_shell') {
    const command = readDirectArgStr(parsedArgs, 'command')
    const cwd = readDirectArgStr(parsedArgs, 'cwd') || undefined
    const gitBefore = await bridge.capturePreGitCommit({ command, worktreeId: ctx.worktreeId, cwd })
    const skipFingerprint =
      !command ||
      isStrictReadOnlyShellCommand(command) ||
      isSafeSingleGovernedBotCommand(command) ||
      isSafeSingleStructuredWorkerCommand(command)
    const workspaceBefore = skipFingerprint
      ? null
      : await captureWorkspaceFingerprint(ctx.launchDirectory).catch(() => null)
    return { approvedProposalId, gitBefore, workspaceBefore }
  }

  return { approvedProposalId }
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
    (call.name === 'write_file' || call.name === 'edit_file' || call.name === 'delete_file') &&
    pre.fileTarget
  ) {
    const action = call.name === 'delete_file' ? 'exec.file_delete' : 'exec.file_write'
    const op =
      call.name === 'delete_file'
        ? 'delete'
        : call.name === 'edit_file'
          ? 'edit'
          : pre.fileTarget.before?.existed
            ? 'overwrite'
            : 'create'
    await bridge.recordFileAudit({
      sessionId: ctx.sessionId,
      botId,
      action,
      op,
      absPath: pre.fileTarget.absPath,
      displayPath: pre.fileTarget.displayPath,
      before: pre.fileTarget.before,
      diffPreview: outcome.diffPatch,
      approvedProposalId: pre.approvedProposalId,
      extraSecrets: ctx.secrets
    })
    return
  }

  const commonAudit = {
    bridge, sessionId: ctx.sessionId, botId, toolName: call.name, args: parsedArgs,
    approvedProposalId: pre.approvedProposalId, secrets: ctx.secrets, outcome
  }
  if (await recordWebAccessPostAudit(commonAudit)) { return }
  if (await recordVaultProxyPostAudit(commonAudit)) { return }
  if (await recordBrowserActionPostAudit(commonAudit)) { return }
  if (await recordA2aDelegatePostAudit({ ...commonAudit, a2aMeta: outcome.a2aAuditMeta })) { return }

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
      extraSecrets: ctx.secrets
    })
    return
  }

  if (call.name === 'im_send_file') {
    const fileBase = basename(readDirectArgStr(parsedArgs, 'path')) || 'file'
    await bridge.recordIrreversibleAudit({
      sessionId: ctx.sessionId, botId, action: 'exec.mcp_tool',
      targetId: `im_send_file:${fileBase}`.slice(0, 120),
      summary: `Sent file "${fileBase}" via IM Bridge`,
      details: { server: 'im_bridge', tool: 'im_send_file', fileName: fileBase, channel: readDirectArgStr(parsedArgs, 'channel') || 'auto', isError: outcome.isError, ...(outcome.interrupted ? { interrupted: true } : {}) },
      approvedProposalId: pre.approvedProposalId, extraSecrets: ctx.secrets
    })
    return
  }

  const mcpMeta = ctx.mcpToolMeta?.get(call.name)
  if (mcpMeta) {
    const safeServer = sanitizeMcpSingleLineLabel(mcpMeta.serverName, 64) || 'mcp'
    const label = `${safeServer}/${mcpMeta.displayToolName}`
    await bridge.recordIrreversibleAudit({
      sessionId: ctx.sessionId, botId, action: 'exec.mcp_tool', targetId: label,
      summary: `Executed MCP tool ${label}`,
      details: { server: safeServer, tool: mcpMeta.displayToolName, isError: outcome.isError, ...(outcome.interrupted ? { interrupted: true } : {}) },
      approvedProposalId: pre.approvedProposalId, extraSecrets: ctx.secrets
    })
    return
  }

  if (call.name === 'run_shell') {
    const command = readDirectArgStr(parsedArgs, 'command')
    if (!outcome.isError && !outcome.interrupted && pre.gitBefore) {
      const recordedGit = await bridge.recordGitCommitAudit({
        sessionId: ctx.sessionId, botId, before: pre.gitBefore, command,
        approvedProposalId: pre.approvedProposalId, extraSecrets: ctx.secrets
      })
      if (recordedGit) { return }
    }
    if (!command || isStrictReadOnlyShellCommand(command) || isSafeSingleGovernedBotCommand(command) || isSafeSingleStructuredWorkerCommand(command)) { return }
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
        ...(workspaceChanges ? { workspaceChanges } : {})
      },
      approvedProposalId: pre.approvedProposalId, extraSecrets: ctx.secrets
    })
  }
}
