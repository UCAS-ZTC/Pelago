// Permission, read-only (`reply-only`/`look-around`) & plan policy classifier for Pelago Direct tools.
import {
  codexCommandShells,
  LOOK_AROUND_REFUSAL,
  lookAroundCommandRefusal,
  REPLY_ONLY_REFUSAL,
  type ReadOnlySessionMode
} from '../bots/bot-look-around-policy'
import type { ModelFabricIrTool } from '../model-fabric/model-fabric-ir-types'
import {
  isPelagoDirectToolName,
  PELAGO_DIRECT_TOOLS,
  type PelagoDirectInteractionMode,
  type PelagoDirectPermissionMode
} from './pelago-direct-tool-definitions'

const STRICT_READ_ONLY_TOOLS = new Set(['read_file', 'list_files', 'grep'])
const READ_ONLY_TOOLS = new Set(['read_file', 'list_files', 'grep', 'extract_grounded'])
const EDIT_TOOLS = new Set(['write_file', 'edit_file'])

export type DirectToolPolicyVerdict =
  | { decision: 'allow' }
  | { decision: 'deny'; reason: string }
  | { decision: 'ask'; approvalKey: string; title: string; detail: string; blockedPath?: string }

export function normalizeDirectPermissionMode(raw: string | undefined): PelagoDirectPermissionMode {
  if (raw === 'accept-edits' || raw === 'acceptEdits') {
    return 'accept-edits'
  }
  if (raw === 'full-access' || raw === 'bypassPermissions' || raw === 'fullAccess') {
    return 'full-access'
  }
  return 'ask'
}

export function toolsForDirectMode(
  readOnlyMode: ReadOnlySessionMode | null,
  interactionMode: PelagoDirectInteractionMode
): readonly ModelFabricIrTool[] {
  if (readOnlyMode === 'reply-only') {
    return []
  }
  if (readOnlyMode === 'look-around') {
    return PELAGO_DIRECT_TOOLS.filter(
      (t) => STRICT_READ_ONLY_TOOLS.has(t.name) || t.name === 'run_shell'
    )
  }
  if (interactionMode === 'plan') {
    return PELAGO_DIRECT_TOOLS.filter(
      (t) => READ_ONLY_TOOLS.has(t.name) || t.name === 'ask_user_question'
    )
  }
  return PELAGO_DIRECT_TOOLS
}

function readStr(args: Record<string, unknown>, key: string): string {
  const v = args[key]
  return typeof v === 'string' ? v.trim() : ''
}

function shellApprovalKey(command: string, cwd: string): string {
  // Exact `(cwd, command)` prevents `git status` approval from auto-approving `git status; rm -rf .`.
  return `run_shell:${cwd || '.'}\0${command.trim()}`
}

/** Evaluates read-only mode, plan mode, canonical permission mode & session `allow_always` keys. */
export function classifyDirectToolPolicy(
  toolName: string,
  args: Record<string, unknown>,
  ctx: {
    permissionMode: PelagoDirectPermissionMode
    interactionMode: PelagoDirectInteractionMode
    readOnlyMode: ReadOnlySessionMode | null
    alwaysAllowed: ReadonlySet<string>
    platform?: NodeJS.Platform
  }
): DirectToolPolicyVerdict {
  if (!isPelagoDirectToolName(toolName)) {
    return { decision: 'deny', reason: `Unknown tool "${toolName}".` }
  }
  if (ctx.readOnlyMode === 'reply-only') {
    return { decision: 'deny', reason: REPLY_ONLY_REFUSAL }
  }
  if (ctx.readOnlyMode === 'look-around') {
    if (STRICT_READ_ONLY_TOOLS.has(toolName)) {
      return { decision: 'allow' }
    }
    if (toolName === 'run_shell') {
      const cmd = readStr(args, 'command')
      if (!cmd) {
        return { decision: 'deny', reason: 'Shell command cannot be empty.' }
      }
      for (const shell of codexCommandShells(ctx.platform)) {
        const refusal = lookAroundCommandRefusal(cmd, shell)
        if (refusal !== null) {
          return { decision: 'deny', reason: `${LOOK_AROUND_REFUSAL} (${refusal})` }
        }
      }
      return { decision: 'allow' }
    }
    return { decision: 'deny', reason: LOOK_AROUND_REFUSAL }
  }
  if (READ_ONLY_TOOLS.has(toolName) || toolName === 'ask_user_question') {
    return { decision: 'allow' }
  }
  if (ctx.interactionMode === 'plan') {
    return {
      decision: 'deny',
      reason: `Tool "${toolName}" is disabled in Plan mode (read-only planning).`
    }
  }
  if (toolName === 'run_shell' && !readStr(args, 'command')) {
    return { decision: 'deny', reason: 'Shell command cannot be empty.' }
  }
  if (ctx.permissionMode === 'full-access') {
    return { decision: 'allow' }
  }
  if (ctx.permissionMode === 'accept-edits' && EDIT_TOOLS.has(toolName)) {
    return { decision: 'allow' }
  }
  const rawPath = readStr(args, 'path')
  const rawCmd = readStr(args, 'command')
  const rawCwd = readStr(args, 'cwd')
  const approvalKey =
    toolName === 'run_shell'
      ? shellApprovalKey(rawCmd, rawCwd)
      : toolName === 'delete_file'
        ? `delete_file:${rawPath}`
        : toolName
  if (ctx.alwaysAllowed.has(approvalKey)) {
    return { decision: 'allow' }
  }
  if (toolName === 'run_shell') {
    return {
      decision: 'ask',
      approvalKey,
      title: 'Run shell command',
      detail: rawCmd
    }
  }
  const verb =
    toolName === 'write_file'
      ? 'Write file'
      : toolName === 'edit_file'
        ? 'Edit file'
        : 'Delete file'
  return {
    decision: 'ask',
    approvalKey,
    title: rawPath ? `${verb}: ${rawPath}` : verb,
    detail: rawPath || '(no path)',
    ...(rawPath ? { blockedPath: rawPath } : {})
  }
}
