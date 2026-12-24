// Execution-layer Company Governance Mode (A/B/C) classifier & TOCTOU fingerprint helper for Pelago Direct.
import { createHash } from 'node:crypto'
import { basename } from 'node:path'
import type { PelagoExecutionGovernanceAction } from '../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import type { PelagoWebAccessPolicy } from '../../shared/ztc-bots/pelago-web-access-policy'
import { isGitCommitShellCommand } from '../bots/pelago-org/pelago-exec-git-rollback'
import { classifyA2aDelegateGovernanceGate } from './pelago-direct-a2a-governance'
import { classifyBrowserActionGovernanceGate } from './pelago-direct-browser-governance'
import { classifyVaultProxyGovernanceGate } from './pelago-direct-vault-governance'
import { classifyWebAccessGovernanceGate } from './pelago-direct-web-governance'
import {
  isSafeIsolatedWorkerCheckCommand,
  isSafeSingleGovernedBotCommand,
  isSafeSingleStructuredWorkerCommand
} from './pelago-direct-bot-report-command'
import { tokenizeStrictSingleCommand } from './pelago-direct-command-tokenizer'
import type { PelagoDirectMcpToolMeta } from './pelago-direct-mcp-schema'
import { sanitizeMcpSingleLineLabel } from './pelago-direct-mcp-schema'
import type { PelagoDirectPermissionMode } from './pelago-direct-tool-definitions'

const ZERO_ARG_READONLY_CMDS = new Set(['pwd', 'whoami', 'hostname'])
const SAFE_GIT_READONLY_SUBCMDS = new Set(['status', 'log', 'diff', 'show', 'rev-parse', 'branch'])
const FORBIDDEN_GIT_FLAGS = new Set([
  '-c',
  '-C',
  '--git-dir',
  '--work-tree',
  '--no-index',
  '--ext-diff',
  '--textconv',
  '--output',
  '-o',
  '-D',
  '-d',
  '-m',
  '-M',
  '-f',
  '--force',
  '--delete',
  '--move',
  '--copy',
  '--set-upstream-to',
  '--unset-upstream'
])
const MUTATING_FS_TOOLS = new Set(['write_file', 'edit_file', 'delete_file'])

function isUnsafeGitArg(arg: string): boolean {
  if (
    arg === '..' ||
    arg.startsWith('../') ||
    arg.startsWith('..\\') ||
    arg.includes('/..') ||
    arg.includes('\\..') ||
    arg.startsWith('/') ||
    arg.startsWith('\\') ||
    arg.startsWith('~') ||
    /^[a-zA-Z]:/.test(arg) ||
    /[|&;<>`$(){}\r\n]/.test(arg)
  ) {
    return true
  }
  const flagName = arg.includes('=') ? arg.slice(0, arg.indexOf('=')) : arg
  if (FORBIDDEN_GIT_FLAGS.has(flagName)) {
    return true
  }
  const lower = arg.replace(/\\/g, '/').toLowerCase()
  if (
    lower === '.orca' ||
    lower.startsWith('.orca/') ||
    lower.includes('/.orca/') ||
    lower === '.env' ||
    lower.startsWith('.env.') ||
    lower.includes('/.env')
  ) {
    return true
  }
  return false
}

/**
 * Strict positive allowlist for single read-only shell commands (no file-reading binaries like `cat`/`ls`
 * that bypass `resolveSandboxedReadPath`, no chaining, no redirects/subshells, no external API connectors).
 */
export function isStrictReadOnlyShellCommand(command: string): boolean {
  const trimmed = command.trim()
  if (!trimmed) {
    return false
  }
  const tokens = tokenizeStrictSingleCommand(trimmed)
  if (!tokens || tokens.length === 0) {
    return false
  }
  const cmd = tokens[0]?.text.toLowerCase() ?? ''
  if (ZERO_ARG_READONLY_CMDS.has(cmd)) {
    return tokens.length === 1
  }
  if (cmd !== 'git' && cmd !== 'git.exe') {
    return false
  }
  const sub = tokens[1]?.text ?? ''
  if (!SAFE_GIT_READONLY_SUBCMDS.has(sub)) {
    return false
  }
  const rest = tokens.slice(2).map((t) => t.text)
  if (sub === 'branch') {
    // Only allow `git branch`, `git branch --show-current`, or `git branch --list` (never create/delete branches).
    return rest.every((arg) => arg === '--show-current' || arg === '--list' || arg === '-a' || arg === '--all')
  }
  return rest.every((arg) => !isUnsafeGitArg(arg))
}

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
  governancePolicy: PelagoGovernancePolicy
  permissionMode: PelagoDirectPermissionMode
  isCompanyBot: boolean
  isStructuredWorkerSession: boolean
  isIsolatedGitWorktree?: boolean
  actsForOwner: boolean
  allowAutonomousA2a?: boolean
  isAuthorizedSharedDeliverableWrite: boolean
  mcpMeta?: PelagoDirectMcpToolMeta
  webAccessPolicy?: PelagoWebAccessPolicy
  vaultSecrets?: readonly string[]
  platform?: NodeJS.Platform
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

  const isMcp = Boolean(input.mcpMeta)
  const isMutatingFs = MUTATING_FS_TOOLS.has(input.toolName)
  const isShell = input.toolName === 'run_shell'
  const isImSendFile = input.toolName === 'im_send_file'
  const isCodeTaskStart = input.toolName === 'code_task_start'
  if (!isMcp && !isMutatingFs && !isShell && !isImSendFile && !isCodeTaskStart) {
    return { mode: 'pass' }
  }

  // Gate 0: Fail closed on external untrusted triggers (`!actsForOwner`) for all mutating execution tools.
  if (!input.actsForOwner) {
    if (isShell && isStrictReadOnlyShellCommand(readStr(input.args, 'command'))) {
      return { mode: 'pass' }
    }
    return {
      mode: 'deny',
      reason: `Execution tool "${input.toolName}" is blocked on external/untrusted triggers (requires verified owner provenance).`
    }
  }

  // Mode B (autonomous): respect per-bot permissionMode & existing sandbox redlines without blocking smooth flow.
  if (input.governancePolicy === 'autonomous') {
    return { mode: 'pass' }
  }

  if (isImSendFile) {
    if (input.governancePolicy !== 'approval') { return { mode: 'pass' } }
    const base = basename(readStr(input.args, 'path')) || 'file'
    const ch = readStr(input.args, 'channel') || 'auto'
    return {
      mode: 'governance_proposal',
      action: 'exec.mcp_tool',
      targetId: `im_send_file:${base}`.slice(0, 120),
      summary: `Send file "${base}" via IM (${ch})`,
      irreversible: true,
      impactSummary: 'Files delivered to Feishu/Telegram cannot be automatically recalled by Pelago.',
      preview: `${base} -> ${ch}`
    }
  }

  if (isCodeTaskStart) {
    if (input.governancePolicy !== 'approval') { return { mode: 'pass' } }
    const repo = readStr(input.args, 'repo') || 'repository'
    const baseBranch = readStr(input.args, 'base_branch')
    const title = readStr(input.args, 'title')
    const spec = readStr(input.args, 'spec').slice(0, 320)
    return {
      mode: 'governance_proposal',
      action: 'exec.shell',
      targetId: `code_task_start:${repo}`.slice(0, 120),
      summary: title
        ? `Start isolated code worker in "${repo}": ${title.slice(0, 80)}`
        : `Start isolated code worker in "${repo}"`,
      irreversible: true,
      impactSummary:
        'Spawns an isolated Git branch coding worker that edits files and runs tests in a child worktree (never touches main directly).',
      preview: [
        `repo: ${repo}`,
        ...(baseBranch ? [`base_branch: ${baseBranch}`] : []),
        ...(title ? [`title: ${title}`] : []),
        ...(spec ? [`spec: ${spec}`] : [])
      ].join('\n')
    }
  }

  // MCP / External tool calls: NEVER trust untrusted server `readOnlyHint` to bypass Mode C or Mode A!
  if (isMcp && input.mcpMeta) {
    const safeServer = sanitizeMcpSingleLineLabel(input.mcpMeta.serverName, 64) || 'mcp'
    const label = `${safeServer}/${input.mcpMeta.displayToolName}`
    if (input.governancePolicy === 'approval' || input.permissionMode !== 'full-access') {
      let argsText = ''
      try {
        argsText = JSON.stringify(input.args)
      } catch {
        argsText = '(unserializable arguments)'
      }
      return {
        mode: 'governance_proposal',
        action: 'exec.mcp_tool',
        targetId: label,
        summary: `Call external MCP tool ${label}`,
        irreversible: true,
        impactSummary:
          'External MCP/extension side effects cannot be automatically rolled back by Pelago.',
        preview: argsText
      }
    }
    return { mode: 'pass' }
  }

  // File writes, edits & deletes
  if (isMutatingFs) {
    const rawPath = readStr(input.args, 'path') || '(workspace file)'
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
    // Mode C (Strict): gate ALL write_file / edit_file mutations (overriding permissionMode & ask exemptions!).
    if (input.governancePolicy === 'approval') {
      const verb = input.toolName === 'write_file' ? 'Write' : 'Edit'
      return {
        mode: 'governance_proposal',
        action: 'exec.file_write',
        targetId: rawPath,
        summary: `${verb} file ${rawPath}`,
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
  if (!rawCmd || isStrictReadOnlyShellCommand(rawCmd)) { return { mode: 'pass' } }
  const isSafeLocalCommit = isGitCommitShellCommand(rawCmd)
  if (input.governancePolicy === 'approval') {
    if (isSafeLocalCommit && input.isIsolatedGitWorktree) {
      return {
        mode: 'governance_proposal', action: 'exec.git_commit', targetId: rawCmd.slice(0, 120),
        summary: 'Commit code changes in isolated branch', irreversible: false,
        impactSummary: 'Creates a local commit on the isolated branch (can be safely reverted via Audit Rollback; never pushes to main).',
        preview: rawCmd
      }
    }
    return {
      mode: 'governance_proposal', action: 'exec.shell', targetId: rawCmd.slice(0, 120),
      summary: `Run terminal command: ${rawCmd.slice(0, 96)}`, irreversible: true,
      impactSummary: 'Terminal commands may have arbitrary side effects and cannot be automatically rolled back.',
      preview: rawCmd
    }
  }
  if (
    isSafeSingleGovernedBotCommand(rawCmd) ||
    (input.isStructuredWorkerSession && (isSafeSingleStructuredWorkerCommand(rawCmd) || isSafeIsolatedWorkerCheckCommand(rawCmd))) ||
    input.permissionMode === 'full-access'
  ) { return { mode: 'pass' } }
  if (isSafeLocalCommit && input.isIsolatedGitWorktree) {
    return {
      mode: 'governance_proposal', action: 'exec.git_commit', targetId: rawCmd.slice(0, 120),
      summary: 'Commit code changes in isolated branch', irreversible: false,
      impactSummary: 'Creates a local commit on the isolated branch (can be safely reverted via Audit Rollback; never pushes to main).',
      preview: rawCmd
    }
  }
  return {
    mode: 'governance_proposal', action: 'exec.shell', targetId: rawCmd.slice(0, 120),
    summary: `Run terminal command: ${rawCmd.slice(0, 96)}`, irreversible: true,
    impactSummary: 'Terminal commands may have arbitrary side effects and cannot be automatically rolled back.',
    preview: rawCmd
  }
}
