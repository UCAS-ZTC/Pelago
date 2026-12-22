// Execution-layer governance approval gate, TOCTOU check, and pre/post audit snapshot orchestrator for Pelago Direct.
import type {
  PelagoExecFileBeforeSnapshot,
  PelagoExecGitBeforeSnapshot
} from '../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import {
  isSafeSingleGovernedBotCommand,
  isSafeSingleStructuredWorkerCommand
} from './pelago-direct-bot-report-command'
import {
  buildBoundedDirectDiff,
  readDirectPriorForWrite
} from './pelago-direct-file-io'
import {
  classifyExecutionGovernanceGate,
  computeExecutionApprovalFingerprint,
  isStrictReadOnlyShellCommand
} from './pelago-direct-governance-policy'
import { sanitizeMcpSingleLineLabel } from './pelago-direct-mcp-schema'
import {
  PathSandboxError,
  resolveSandboxedDeletePath,
  resolveSandboxedWritePath
} from './pelago-direct-path-sandbox'
import type { DirectToolDispatchContext } from './pelago-direct-tool-dispatch'
import type { PendingDirectToolCall } from './pelago-direct-stream-iteration'

export type PreExecutionAuditState = {
  approvedProposalId?: string
  fileTarget?: {
    absPath: string
    displayPath: string
    before: PelagoExecFileBeforeSnapshot | null
  }
  gitBefore?: PelagoExecGitBeforeSnapshot | null
}

export type ExecutionGateResult =
  | { kind: 'pass'; governancePolicy: PelagoGovernancePolicy }
  | { kind: 'approved'; approvedProposalId?: string; governancePolicy: PelagoGovernancePolicy }
  | { kind: 'deny'; reason: string }
  | { kind: 'interrupted'; message: string }

function readStr(args: Record<string, unknown>, key: string): string {
  const v = args[key]
  return typeof v === 'string' ? v.trim() : ''
}

function isCompanyBotContext(ctx: DirectToolDispatchContext): boolean {
  return (
    ctx.isBotHomeSession === true ||
    ctx.isStructuredWorkerSession === true ||
    Boolean(ctx.botId || ctx.initialBotId)
  )
}

async function resolveFileTargetForAudit(
  toolName: string,
  args: Record<string, unknown>,
  ctx: DirectToolDispatchContext
): Promise<
  | { ok: true; absPath: string; displayPath: string }
  | { ok: false; sandboxError?: string }
> {
  const rawPath = readStr(args, 'path')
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

async function buildPreApprovalFileDiffPreview(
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

/** Evaluates Company Mode A/B/C execution governance and pauses for Founder Inbox / IM approval when required. */
export async function evaluateExecutionGovernanceGate(
  call: PendingDirectToolCall,
  parsedArgs: Record<string, unknown>,
  ctx: DirectToolDispatchContext,
  isAuthorizedSharedDeliverableMutation: boolean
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

  const governancePolicy: PelagoGovernancePolicy = await ctx.pelagoDirectCollab
    .readGovernancePolicy()
    .catch(() => 'approval')
  const mcpMeta = ctx.mcpToolMeta?.get(call.name)
  const bridge = ctx.pelagoDirectCollab.executionGovernance
  let isIsolatedGitWorktree = false
  let preGitCheck: Awaited<ReturnType<NonNullable<typeof bridge>['capturePreGitCommit']>> = null
  const shellCwd = call.name === 'run_shell' ? readStr(parsedArgs, 'cwd') || undefined : undefined
  if (call.name === 'run_shell' && ctx.worktreeId && bridge) {
    const rawCmd = readStr(parsedArgs, 'command')
    if (rawCmd) {
      preGitCheck = await bridge
        .capturePreGitCommit({ command: rawCmd, worktreeId: ctx.worktreeId, cwd: shellCwd })
        .catch(() => null)
      isIsolatedGitWorktree = preGitCheck !== null
    }
  }
  const decision = classifyExecutionGovernanceGate({
    toolName: call.name,
    args: parsedArgs,
    governancePolicy,
    permissionMode: ctx.permissionMode,
    isCompanyBot,
    isStructuredWorkerSession: ctx.isStructuredWorkerSession === true,
    isIsolatedGitWorktree,
    actsForOwner: ctx.actsForOwner === true,
    isAuthorizedSharedDeliverableWrite: isAuthorizedSharedDeliverableMutation,
    mcpMeta
  })

  if (decision.mode === 'pass') {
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

  const isFsMutation =
    call.name === 'write_file' || call.name === 'edit_file' || call.name === 'delete_file'
  const resolvedResult = isFsMutation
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
        readOnlyHashOnly: true
      })
    : null
  const diffPreview = resolvedFile
    ? await buildPreApprovalFileDiffPreview(
        call.name,
        parsedArgs,
        resolvedFile.absPath,
        resolvedFile.displayPath
      )
    : undefined

  const gitPriorAnchor =
    decision.action === 'exec.git_commit' && preGitCheck
      ? `${preGitCheck.branch}@${preGitCheck.beforeHeadOid}`
      : null
  const fingerprint = computeExecutionApprovalFingerprint({
    sessionId: ctx.sessionId,
    toolName: call.name,
    targetPath: resolvedFile?.absPath ?? decision.targetId,
    argsJson: call.argsJson,
    priorSha256: preApprovalSnap?.sha256 ?? gitPriorAnchor
  })

  const actorBotId = ctx.botId ?? ctx.initialBotId ?? undefined
  const approval = await bridge.requestApproval({
    sessionId: ctx.sessionId,
    botId: actorBotId,
    action: decision.action,
    toolName: call.name,
    targetId: resolvedFile?.displayPath ?? decision.targetId,
    summary: decision.summary,
    impactSummary: decision.impactSummary,
    irreversible: decision.irreversible || preApprovalSnap?.irreversible === true,
    ...(resolvedFile
      ? { targetPath: resolvedFile.absPath, displayPath: resolvedFile.displayPath }
      : {}),
    ...(call.name === 'run_shell'
      ? { command: readStr(parsedArgs, 'command'), cwd: readStr(parsedArgs, 'cwd') || undefined }
      : {}),
    ...(mcpMeta
      ? {
          mcpServer: sanitizeMcpSingleLineLabel(mcpMeta.serverName, 64) || 'mcp',
          mcpTool: mcpMeta.displayToolName
        }
      : {}),
    argsPreview: decision.preview,
    ...(diffPreview ? { diffPreview } : {}),
    fingerprint,
    priorSha256: preApprovalSnap?.sha256 ?? null,
    governancePolicy,
    extraSecrets: ctx.secrets,
    signal: ctx.signal
  })

  if (approval.interrupted || ctx.signal.aborted) {
    return {
      kind: 'interrupted',
      message: approval.note || 'Execution canceled while waiting for Founder approval.'
    }
  }
  if (!approval.approved) {
    const noteSuffix = approval.note ? `: ${approval.note}` : ''
    return {
      kind: 'deny',
      reason: `Founder rejected execution request${approval.proposalId ? ` (${approval.proposalId})` : ''}${noteSuffix}.`
    }
  }

  // Re-verify live bot active status after approval wait (paused/deleted bot must never resume execution).
  if (actorBotId && bridge.isBotActive && !bridge.isBotActive(actorBotId)) {
    return {
      kind: 'deny',
      reason: 'Employee was paused or removed while awaiting approval; refusing to execute.'
    }
  }

  // Fail-closed TOCTOU verification: re-resolve path & confirm file identity did not drift during wait.
  if (resolvedFile && preApprovalSnap) {
    const reResolved = await resolveFileTargetForAudit(call.name, parsedArgs, ctx)
    if (!reResolved.ok || reResolved.absPath !== resolvedFile.absPath) {
      return {
        kind: 'deny',
        reason: `Target path "${resolvedFile.displayPath}" changed while awaiting Founder approval; refusing stale operation.`
      }
    }
    const liveSnap = await bridge.capturePreFileSnapshot({
      absPath: reResolved.absPath,
      displayPath: reResolved.displayPath,
      isExternalSharedMutation: isAuthorizedSharedDeliverableMutation,
      isBotHomeSession: ctx.isBotHomeSession === true,
      worktreeId: ctx.worktreeId,
      readOnlyHashOnly: true
    })
    if (
      !liveSnap ||
      liveSnap.existed !== preApprovalSnap.existed ||
      liveSnap.sha256 !== preApprovalSnap.sha256 ||
      liveSnap.byteLength !== preApprovalSnap.byteLength
    ) {
      return {
        kind: 'deny',
        reason: `File "${resolvedFile.displayPath}" changed while awaiting Founder approval; refusing stale write. Please re-read and retry.`
      }
    }
  }

  if (decision.action === 'exec.git_commit') {
    const rawCmd = readStr(parsedArgs, 'command')
    const liveGitCheck =
      preGitCheck && rawCmd && ctx.worktreeId
        ? await bridge
            .capturePreGitCommit({ command: rawCmd, worktreeId: ctx.worktreeId, cwd: shellCwd })
            .catch(() => null)
        : null
    if (
      !preGitCheck ||
      !liveGitCheck ||
      liveGitCheck.branch !== preGitCheck.branch ||
      liveGitCheck.beforeHeadOid !== preGitCheck.beforeHeadOid
    ) {
      return {
        kind: 'deny',
        reason:
          'Isolated git branch or HEAD commit changed while awaiting Founder approval; refusing stale commit.'
      }
    }
  }

  return {
    kind: 'approved',
    approvedProposalId: approval.proposalId,
    governancePolicy
  }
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
    const command = readStr(parsedArgs, 'command')
    const cwd = readStr(parsedArgs, 'cwd') || undefined
    const gitBefore = await bridge.capturePreGitCommit({
      command,
      worktreeId: ctx.worktreeId,
      cwd
    })
    return { approvedProposalId, gitBefore }
  }

  return { approvedProposalId }
}

/** Records reversible file/git snapshots or irreversible shell/MCP audit logs (always auditing irreversible attempts). */
export async function recordPostExecutionAudit(
  call: PendingDirectToolCall,
  parsedArgs: Record<string, unknown>,
  ctx: DirectToolDispatchContext,
  pre: PreExecutionAuditState,
  outcome: { isError: boolean; interrupted?: boolean; diffPatch?: string }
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

  const mcpMeta = ctx.mcpToolMeta?.get(call.name)
  if (mcpMeta) {
    const safeServer = sanitizeMcpSingleLineLabel(mcpMeta.serverName, 64) || 'mcp'
    const label = `${safeServer}/${mcpMeta.displayToolName}`
    await bridge.recordIrreversibleAudit({
      sessionId: ctx.sessionId,
      botId,
      action: 'exec.mcp_tool',
      targetId: label,
      summary: `Executed MCP tool ${label}`,
      details: {
        server: safeServer,
        tool: mcpMeta.displayToolName,
        isError: outcome.isError,
        ...(outcome.interrupted ? { interrupted: true } : {})
      },
      approvedProposalId: pre.approvedProposalId,
      extraSecrets: ctx.secrets
    })
    return
  }

  if (call.name === 'run_shell') {
    const command = readStr(parsedArgs, 'command')
    if (!outcome.isError && !outcome.interrupted && pre.gitBefore) {
      const recordedGit = await bridge.recordGitCommitAudit({
        sessionId: ctx.sessionId,
        botId,
        before: pre.gitBefore,
        command,
        approvedProposalId: pre.approvedProposalId,
        extraSecrets: ctx.secrets
      })
      if (recordedGit) {
        return
      }
    }
    if (
      !command ||
      isStrictReadOnlyShellCommand(command) ||
      isSafeSingleGovernedBotCommand(command) ||
      isSafeSingleStructuredWorkerCommand(command)
    ) {
      return
    }
    await bridge.recordIrreversibleAudit({
      sessionId: ctx.sessionId,
      botId,
      action: 'exec.shell',
      targetId: command.slice(0, 120),
      summary: `Ran terminal command: ${command.slice(0, 96)}`,
      details: {
        command,
        cwd: readStr(parsedArgs, 'cwd') || undefined,
        isError: outcome.isError,
        ...(outcome.interrupted ? { interrupted: true } : {})
      },
      approvedProposalId: pre.approvedProposalId,
      extraSecrets: ctx.secrets
    })
  }
}
