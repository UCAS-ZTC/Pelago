// Execution-layer Company Governance Mode (A/B/C) classifier & TOCTOU fingerprint helper for Pelago Direct.
import { createHash } from 'node:crypto'
import type { PelagoExecutionGovernanceAction } from '../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import type { PelagoWebAccessPolicy } from '../../shared/ztc-bots/pelago-web-access-policy'
import type { ReadOnlySessionMode } from '../bots/bot-look-around-policy'
import { isGitCommitShellCommand } from '../bots/pelago-org/pelago-exec-git-rollback'
import { classifyA2aDelegateGovernanceGate } from './pelago-direct-a2a-governance'
import { isSafeIsolatedWorkerCheckCommand, isSafeSingleStructuredWorkerCommand } from './pelago-direct-bot-report-command'
import { isGovernedBotCommand } from './pelago-direct-bot-text-file'
import { ownFileMove } from './pelago-direct-own-file-moves'
import { employeeToolCommandPathRefusal } from './pelago-direct-engine-commands'
import { botCommandRewriteReason, companyToolCommandRedirect, workflowCommandRedirect } from './pelago-direct-bot-command-rewrite'
import { classifyBrowserActionGovernanceGate } from './pelago-direct-browser-governance'
import { ownFileDeleteRedirect } from './pelago-direct-file-delete-command'
import { plainLookRedirectReason, type PlainLookScope } from './pelago-direct-file-read-command'
import { isEmployeeHome, readableFolders } from './pelago-direct-plain-read'
import type { PelagoDirectMcpToolMeta } from './pelago-direct-mcp-schema'
import { classifyMcpToolGovernanceGate } from './pelago-direct-mcp-readonly'
import { classifyAutonomousWorkerBuildGate, classifyDirectCollabGovernanceGate, classifySecretReadGovernanceGate } from './pelago-direct-governance-rules'
import { isStrictReadOnlyShellCommand } from './pelago-direct-readonly-shell'
import { directFileToolPath, directFileToolVerb, isDirectFileChangeTool } from './pelago-direct-file-write-tools'
import type { PelagoDirectPermissionMode } from './pelago-direct-tool-definitions'
import { hasDirectSessionFileWrites } from './pelago-direct-tool-registry'
import { isShortSleepCommand } from './pelago-cli-command-check'
import { isFreeCalcOrReadOnlyPython } from './pelago-direct-python-fs-check'
import { isOwnAgentRead, isOwnCliRead, isRewritableOwnCliRead, OWN_CLI_READ_REWRITE_REASON } from './pelago-direct-own-cli-read'
import { classifyVaultProxyGovernanceGate } from './pelago-direct-vault-governance'
import { classifyWebAccessGovernanceGate } from './pelago-direct-web-governance'
import {
  isIsolatedWorkerTestExecutionCommand,
  isSensitiveWorkerBuildScriptPath
} from './pelago-direct-worker-checks'

export { isStrictReadOnlyShellCommand }

function readStr(args: Record<string, unknown>, key: string): string {
  const v = args[key]
  return typeof v === 'string' ? v.trim() : ''
}

export type ExecutionGovernanceDecision =
  | { mode: 'pass' }
  | { mode: 'deny'; reason: string }
  | {
      mode: 'governance_proposal'
      action: PelagoExecutionGovernanceAction
      targetId: string
      summary: string
      irreversible: boolean
      impactSummary: string
      preview: string
    }

export function buildShellGovernanceProposal(
  rawCmd: string,
  isIsolatedCommit: boolean,
  scope: Omit<PlainLookScope, 'folders'> & { onOtherEngine?: boolean; vaultSecrets?: readonly string[] },
  cwd?: string
): ExecutionGovernanceDecision {
  const redirect = scope.onOtherEngine
    ? null
    : plainLookRedirectReason(rawCmd, { ...scope, folders: readableFolders(scope), secrets: scope.vaultSecrets })
  if (redirect) {
    return { mode: 'deny', reason: redirect }
  }
  const ownDelete =
    scope.onOtherEngine || !isEmployeeHome(scope.launchDirectory) ? null : ownFileDeleteRedirect(rawCmd, cwd, scope)
  if (ownDelete) {
    return { mode: 'deny', reason: ownDelete }
  }
  if (isIsolatedCommit) {
    return {
      mode: 'governance_proposal',
      action: 'exec.git_commit',
      targetId: rawCmd.slice(0, 120),
      summary: 'Commit code changes in isolated branch',
      irreversible: false,
      impactSummary:
        'Creates a local commit on the isolated branch (can be safely reverted via Audit Rollback; never pushes to main).',
      preview: rawCmd
    }
  }
  return {
    mode: 'governance_proposal',
    action: 'exec.shell',
    targetId: rawCmd.slice(0, 120),
    summary: `Run terminal command: ${rawCmd.slice(0, 96)}`,
    irreversible: true,
    impactSummary:
      'Terminal commands may have arbitrary side effects and cannot be automatically rolled back.',
    preview: rawCmd
  }
}

/** Computes a deterministic SHA-256 fingerprint pinning tool call args, target path, and prior file hash. */
export function computeExecutionApprovalFingerprint(input: {
  sessionId: string
  toolName: string
  targetPath?: string | null
  argsJson: string
  priorSha256?: string | null
}): string {
  return createHash('sha256')
    .update(
      JSON.stringify([
        input.sessionId,
        input.toolName,
        input.targetPath ?? '',
        input.argsJson,
        input.priorSha256 ?? ''
      ])
    )
    .digest('hex')
}

/**
 * Evaluates Company Governance Mode (A=balanced, B=autonomous, C=approval/strict) for execution-layer tools.
 * Non-bot Engineering Mode sessions (`isCompanyBot === false`) always return `{ mode: 'pass' }`.
 */
export function classifyExecutionGovernanceGate(input: {
  toolName: string
  args: Record<string, unknown>
  sessionId?: string
  launchDirectory?: string
  readonlyAllowedDirs?: readonly string[]
  subordinateHomes?: readonly string[]
  writableAllowedDirs?: readonly string[]
  sessionTempDirs?: readonly string[]
  canReadOwnAgentSession?: (targetSessionId: string) => boolean
  governancePolicy: PelagoGovernancePolicy
  permissionMode: PelagoDirectPermissionMode
  isCompanyBot: boolean
  isStructuredWorkerSession: boolean
  hasSessionFileWrites?: boolean
  isIsolatedGitWorktree?: boolean
  actsForOwner: boolean
  allowAutonomousA2a?: boolean
  isAuthorizedSharedDeliverableWrite: boolean
  mcpMeta?: PelagoDirectMcpToolMeta
  webAccessPolicy?: PelagoWebAccessPolicy
  vaultSecrets?: readonly string[]
  platform?: NodeJS.Platform
  readOnlyMode?: ReadOnlySessionMode | null
  /** The employee runs on Antigravity or Codex: it has no native tools a refusal could send it to. */
  onOtherEngine?: boolean
}): ExecutionGovernanceDecision {
  // Engineering Mode personal IDE chats are governed by standard user IDE controls, not Company bot governance.
  if (!input.isCompanyBot) {
    return { mode: 'pass' }
  }
  const webDecision = classifyWebAccessGovernanceGate(input)
  if (webDecision) {
    return webDecision
  }
  const vaultDecision = classifyVaultProxyGovernanceGate(input)
  if (vaultDecision) {
    return vaultDecision
  }
  const browserDecision = classifyBrowserActionGovernanceGate(input)
  if (browserDecision) {
    return browserDecision
  }
  const a2aDecision = classifyA2aDelegateGovernanceGate(input)
  if (a2aDecision) {
    return a2aDecision
  }

  const secretReadDecision = classifySecretReadGovernanceGate(input)
  if (secretReadDecision) {
    return secretReadDecision
  }
  if (input.toolName === 'undo_file_change') {
    return input.actsForOwner
      ? { mode: 'pass' }
      : { mode: 'deny', reason: 'Execution tool "undo_file_change" is blocked on external/untrusted triggers (requires verified owner provenance).' }
  }

  const isMcp = Boolean(input.mcpMeta)
  const isMutatingFs = isDirectFileChangeTool(input.toolName)
  const isShell = input.toolName === 'run_shell'
  const isImSendFile = input.toolName === 'im_send_file'
  const isCodeTaskStart = input.toolName === 'code_task_start'
  if (!isMcp && !isMutatingFs && !isShell && !isImSendFile && !isCodeTaskStart) {
    return { mode: 'pass' }
  }

  // Gate 0: Fail closed on external untrusted triggers (`!actsForOwner`) for all mutating execution tools.
  if (!input.actsForOwner) {
    if (
      isShell &&
      isStrictReadOnlyShellCommand(readStr(input.args, 'command'), { actsForOwner: false })
    ) {
      return { mode: 'pass' }
    }
    return {
      mode: 'deny',
      reason: `Execution tool "${input.toolName}" is blocked on external/untrusted triggers (requires verified owner provenance).`
    }
  }

  // In every mode: what it would save could never work.
  const shellCmd = isShell ? readStr(input.args, 'command') : ''
  const reason =
    isShell &&
    (companyToolCommandRedirect(shellCmd, input.onOtherEngine === true) ??
      employeeToolCommandPathRefusal(shellCmd, input))
  if (reason) {
    return { mode: 'deny', reason }
  }

  // Mode B (autonomous): isolated workers editing build/test/hook scripts still require Gate 1 approval unless `full-access`.
  if (input.governancePolicy === 'autonomous') {
    return classifyAutonomousWorkerBuildGate({
      isMutatingFs,
      isStructuredWorkerSession: input.isStructuredWorkerSession,
      permissionMode: input.permissionMode,
      toolName: input.toolName,
      args: input.args
    })
  }

  const collabDecision = classifyDirectCollabGovernanceGate(input)
  if (collabDecision) {
    return collabDecision
  }

  // Owner-registered host tool servers run read-only queries directly in balanced/autonomous; strict & non-owner always ask/block.
  if (isMcp && input.mcpMeta) {
    return classifyMcpToolGovernanceGate({
      mcpMeta: input.mcpMeta,
      args: input.args,
      actsForOwner: input.actsForOwner,
      governancePolicy: input.governancePolicy,
      permissionMode: input.permissionMode
    })
  }

  // File writes, edits & deletes
  if (isMutatingFs) {
    const rawPath = directFileToolPath(input.toolName, input.args) || '(workspace file)'
    if (input.toolName === 'delete_file') {
      return {
        mode: 'governance_proposal',
        action: 'exec.file_delete',
        targetId: rawPath,
        summary: `Delete file ${rawPath}`,
        irreversible: false,
        impactSummary:
          'File deletion will be snapshotted prior to removal and can be rolled back if under 2 MB.',
        preview: rawPath
      }
    }
    // Mode C (Strict) or isolated worker modifying build/test/hook entrypoints in Mode A.
    if (
      input.governancePolicy === 'approval' ||
      (input.isStructuredWorkerSession && isSensitiveWorkerBuildScriptPath(rawPath))
    ) {
      return {
        mode: 'governance_proposal',
        action: 'exec.file_write',
        targetId: rawPath,
        summary: `${directFileToolVerb(input.toolName)} file ${rawPath}`,
        irreversible: false,
        impactSummary:
          'A pre-write snapshot will be captured so this file change can be rolled back in 1 click.',
        preview: rawPath
      }
    }
    return { mode: 'pass' }
  }

  // Shell commands (`run_shell`)
  const rawCmd = readStr(input.args, 'command')
  const rawCwd = readStr(input.args, 'cwd') || undefined
  if (
    !rawCmd ||
    isStrictReadOnlyShellCommand(rawCmd, { ...input, cwd: rawCwd }) ||
    isOwnCliRead(rawCmd, { ...input, secrets: input.vaultSecrets }) ||
    isOwnAgentRead(rawCmd, input) ||
    isShortSleepCommand(rawCmd) ||
    isFreeCalcOrReadOnlyPython(rawCmd, { ...input, cwd: rawCwd })
  ) {
    return { mode: 'pass' }
  }
  const redirect = input.onOtherEngine
    ? null
    : (workflowCommandRedirect(rawCmd, input.sessionId) ??
      (isRewritableOwnCliRead(rawCmd, input) ? OWN_CLI_READ_REWRITE_REASON : null))
  if (redirect) {
    return { mode: 'deny', reason: redirect }
  }
  const isIsolatedCommit =
    isGitCommitShellCommand(rawCmd) && Boolean(input.isIsolatedGitWorktree)
  if (input.governancePolicy === 'approval') {
    return buildShellGovernanceProposal(rawCmd, isIsolatedCommit, input, readStr(input.args, 'cwd') || undefined)
  }
  const sessionHasFileWrites =
    input.hasSessionFileWrites === true ||
    (input.hasSessionFileWrites !== false && Boolean(input.sessionId) && hasDirectSessionFileWrites(input.sessionId!))
  const allowWorkerCheck =
    input.isStructuredWorkerSession &&
    isSafeIsolatedWorkerCheckCommand(rawCmd) &&
    (!isIsolatedWorkerTestExecutionCommand(rawCmd) ||
      (input.permissionMode !== 'ask' && !sessionHasFileWrites))
  if (
    isGovernedBotCommand(rawCmd, input) ||
    ownFileMove(rawCmd, readStr(input.args, 'cwd') || undefined, { ...input, isBotSession: input.isCompanyBot && !input.isStructuredWorkerSession }) !== null ||
    (input.isStructuredWorkerSession && isSafeSingleStructuredWorkerCommand(rawCmd)) ||
    allowWorkerCheck ||
    input.permissionMode === 'full-access'
  ) {
    return { mode: 'pass' }
  }
  const rewrite = input.onOtherEngine ? null : botCommandRewriteReason(rawCmd, input)
  if (rewrite) {
    return { mode: 'deny', reason: rewrite }
  }
  return buildShellGovernanceProposal(rawCmd, isIsolatedCommit, input, readStr(input.args, 'cwd') || undefined)
}
