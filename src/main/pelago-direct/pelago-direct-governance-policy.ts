// Execution-layer Company Governance Mode (A/B/C) classifier & TOCTOU fingerprint helper for Pelago Direct.
import { createHash } from 'node:crypto'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import type { PelagoWebAccessPolicy } from '../../shared/ztc-bots/pelago-web-access-policy'
import type { ReadOnlySessionMode } from '../bots/bot-look-around-policy'
import type { ExternalWriteScope } from '../bots/owner-named-places/owner-named-write-policy'
import { isActiveAutomationTrialSession } from '../automations/run-history/automation-run-result-registry'
import { isGitCommitShellCommand } from '../bots/pelago-org/pelago-exec-git-rollback'
import { classifyA2aDelegateGovernanceGate } from './pelago-direct-a2a-governance'
import { isSafeIsolatedWorkerCheckCommand, isSafeSingleStructuredWorkerCommand } from './pelago-direct-bot-report-command'
import { isGovernedBotCommand } from './pelago-direct-bot-text-file'
import { ownFileMove } from './pelago-direct-own-file-moves'
import { directBotShellPathRefusal } from './pelago-direct-engine-commands'
import { botCommandRewriteReason, companyToolCommandRedirect, workflowCommandRedirect } from './pelago-direct-bot-command-rewrite'
import { classifyBrowserActionGovernanceGate } from './pelago-direct-browser-governance'
import {
  buildShellGovernanceProposal,
  shellDirectToolRedirectReason,
  type ExecutionGovernanceDecision
} from './pelago-direct-governance-shell-proposal'
import { isOrdinaryWorkShellCommand, type OrdinaryWorkShellAssessment } from './pelago-direct-ordinary-work'
import { publicWebShellRedirectReason } from './pelago-direct-public-web-shell'
import type { PelagoDirectMcpToolMeta } from './pelago-direct-mcp-schema'
import { classifyMcpToolGovernanceGate } from './pelago-direct-mcp-readonly'
import { classifyAutonomousWorkerBuildGate, classifyDirectCollabGovernanceGate, classifySecretReadGovernanceGate } from './pelago-direct-governance-rules'
import { isStrictReadOnlyShellCommand } from './pelago-direct-readonly-shell'
import { isRegisteredProjectReadOnlyGitCommand } from './pelago-direct-registered-git'
import type { DirectReadScope } from './pelago-direct-plain-read'
import { directFileToolPath, directFileToolVerb, isDirectFileChangeTool } from './pelago-direct-file-write-tools'
import type { PelagoDirectPermissionMode } from './pelago-direct-tool-definitions'
import { hasDirectSessionFileWrites } from './pelago-direct-tool-registry'
import { isShortSleepCommand } from './pelago-cli-command-check'
import { isPelagoBotRunResultShellCommand } from './pelago-cli-host-command'
import { classifyPelagoBrowserCliWebGate } from './pelago-cli-browser-web-gate'
import { isFreeCalcOrReadOnlyPython } from './pelago-direct-python-fs-check'
import {
  isOwnAgentRead,
  isOwnCliRead,
  isRewritableOwnCliRead,
  OWN_CLI_READ_REWRITE_REASON,
  ownCliJsonRedirectToNewFile
} from './pelago-direct-own-cli-read'
import { classifyVaultProxyGovernanceGate } from './pelago-direct-vault-governance'
import { classifyWebAccessGovernanceGate } from './pelago-direct-web-governance'
import {
  isIsolatedWorkerTestExecutionCommand,
  isSensitiveWorkerBuildScriptPath
} from './pelago-direct-worker-checks'

export { buildShellGovernanceProposal, isStrictReadOnlyShellCommand, type ExecutionGovernanceDecision }

function readStr(args: Record<string, unknown>, key: string): string {
  const v = args[key]
  return typeof v === 'string' ? v.trim() : ''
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
export function classifyExecutionGovernanceGate(input: DirectReadScope & {
  toolName: string
  args: Record<string, unknown>
  sessionId?: string; actorBotId?: string
  turnId?: string
  overflowBaseDir?: string
  externalWriteScope?: ExternalWriteScope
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
  ordinaryWorkCache?: Map<string, OrdinaryWorkShellAssessment>
  /** True while running a pre-launch automation trial (outward/pay/irreversible actions always ask). */
  isAutomationTrial?: boolean
}): ExecutionGovernanceDecision {
  // Engineering Mode personal IDE chats are governed by standard user IDE controls, not Company bot governance.
  if (!input.isCompanyBot) {
    return { mode: 'pass' }
  }
  const isTrial = input.isAutomationTrial ?? isActiveAutomationTrialSession(input.sessionId)
  // During a trial, never let autonomous mode or allowAutonomousA2a skip outward/pay/delete approval gates.
  const effectiveInput =
    isTrial && (input.governancePolicy === 'autonomous' || input.allowAutonomousA2a)
      ? {
          ...input,
          governancePolicy:
            input.governancePolicy === 'autonomous' ? ('balanced' as const) : input.governancePolicy,
          allowAutonomousA2a: false
        }
      : input
  const webDecision = classifyWebAccessGovernanceGate(effectiveInput)
  if (webDecision) {
    return webDecision
  }
  const vaultDecision = classifyVaultProxyGovernanceGate(effectiveInput)
  if (vaultDecision) {
    return vaultDecision
  }
  const browserDecision = classifyBrowserActionGovernanceGate(effectiveInput)
  if (browserDecision) {
    return browserDecision
  }
  const a2aDecision = classifyA2aDelegateGovernanceGate(effectiveInput)
  if (a2aDecision) {
    return a2aDecision
  }

  const secretReadDecision = classifySecretReadGovernanceGate(effectiveInput)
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
  const isAutomationManageTool =
    input.toolName === 'automation_create' ||
    input.toolName === 'automation_edit' ||
    input.toolName === 'automation_trial_accept'
  // Reporting `run_result` is never a governed action: pass directly in every mode & trigger.
  if (
    !isMcp &&
    !isMutatingFs &&
    !isShell &&
    !isImSendFile &&
    !isCodeTaskStart &&
    !isAutomationManageTool
  ) {
    return { mode: 'pass' }
  }

  // Gate 0: Fail closed on external untrusted triggers (`!actsForOwner`) for all mutating execution tools.
  if (!input.actsForOwner) {
    const extCmd = isShell ? readStr(input.args, 'command') : ''
    if (
      isShell &&
      (isStrictReadOnlyShellCommand(extCmd, { actsForOwner: false }) ||
        isPelagoBotRunResultShellCommand(extCmd))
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
      directBotShellPathRefusal(shellCmd, readStr(input.args, 'cwd') || undefined, input))
  if (reason) {
    return { mode: 'deny', reason }
  }
  const browserCli = isShell ? classifyPelagoBrowserCliWebGate(shellCmd, { ...input, botId: input.actorBotId }) : null
  if (browserCli?.kind === 'deny') { return { mode: 'deny', reason: browserCli.reason } }

  // Mode B (autonomous): isolated workers editing build/test/hook scripts still require Gate 1 approval unless `full-access`.
  if (effectiveInput.governancePolicy === 'autonomous') {
    return classifyAutonomousWorkerBuildGate({
      isMutatingFs,
      isStructuredWorkerSession: input.isStructuredWorkerSession,
      permissionMode: input.permissionMode,
      toolName: input.toolName,
      args: input.args
    })
  }

  const collabDecision = classifyDirectCollabGovernanceGate({
    ...effectiveInput,
    isAutomationTrial: isTrial
  })
  if (collabDecision) {
    return collabDecision
  }

  // Owner-registered host tool servers run read-only queries directly in balanced/autonomous; strict & non-owner always ask/block.
  if (isMcp && input.mcpMeta) {
    return classifyMcpToolGovernanceGate({
      mcpMeta: input.mcpMeta,
      args: input.args,
      actsForOwner: input.actsForOwner,
      governancePolicy: effectiveInput.governancePolicy,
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
  const cliScope = { ...input, secrets: input.vaultSecrets }
  if (
    !rawCmd ||
    isStrictReadOnlyShellCommand(rawCmd, { ...input, cwd: rawCwd }) ||
    isRegisteredProjectReadOnlyGitCommand(rawCmd, { ...input, cwd: rawCwd }) ||
    isPelagoBotRunResultShellCommand(rawCmd) ||
    isOwnCliRead(rawCmd, cliScope) ||
    ownCliJsonRedirectToNewFile(rawCmd, rawCwd, cliScope) !== null ||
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
    (input.readOnlyMode == null && ownFileMove(rawCmd, readStr(input.args, 'cwd') || undefined, { ...input, isBotSession: input.isCompanyBot && !input.isStructuredWorkerSession }) !== null) ||
    (input.isStructuredWorkerSession && isSafeSingleStructuredWorkerCommand(rawCmd)) ||
    allowWorkerCheck ||
    (!isTrial && input.permissionMode === 'full-access')
  ) {
    return { mode: 'pass' }
  }
  const rewrite = input.onOtherEngine
    ? null
    : (botCommandRewriteReason(rawCmd, input) ??
      publicWebShellRedirectReason(rawCmd, { ...input, secrets: input.vaultSecrets }, false) ??
      shellDirectToolRedirectReason(rawCmd, input, rawCwd))
  if (rewrite) {
    return { mode: 'deny', reason: rewrite }
  }
  if (
    isOrdinaryWorkShellCommand(rawCmd, {
      ...input,
      cwd: rawCwd,
      isCompanyEmployee: input.isCompanyBot && !input.isStructuredWorkerSession
    })
  ) {
    return { mode: 'pass' }
  }
  return buildShellGovernanceProposal(rawCmd, isIsolatedCommit, input, rawCwd)
}
