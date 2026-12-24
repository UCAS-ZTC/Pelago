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
  sanitizeMcpSingleLineLabel,
  type PelagoDirectMcpToolMeta
} from './pelago-direct-mcp-schema'
import {
  isPelagoDirectCollabToolName,
  isPelagoDirectDevAndArtifactToolName,
  isReadOnlyDirectCollabToolName
} from './pelago-direct-collab-tool-defs'
import {
  isPelagoDirectToolName,
  PELAGO_DIRECT_TOOLS,
  type PelagoDirectInteractionMode,
  type PelagoDirectPermissionMode
} from './pelago-direct-tool-definitions'
import type { PelagoWebAccessPolicy } from '../../shared/ztc-bots/pelago-web-access-policy'
import {
  isSafeIsolatedWorkerCheckCommand,
  isSafeSingleGovernedBotCommand,
  isSafeSingleStructuredWorkerCommand
} from './pelago-direct-bot-report-command'
import { PELAGO_DIRECT_WEB_TOOLS } from './pelago-direct-web-tool-defs'
import { isPelagoControlledBrowserMutatingTool, PELAGO_DIRECT_BROWSER_TOOLS } from './pelago-direct-browser-tool-defs'
import { isHostControlledBrowserAvailable } from './pelago-direct-browser-port'
import { classifyBrowserDirectToolPolicy } from './pelago-direct-browser-policy'
import { PELAGO_DIRECT_VAULT_TOOLS, isPelagoDirectVaultToolName } from './pelago-direct-vault-tool-defs'
import { classifyWebAndVaultDirectToolPolicy } from './pelago-direct-vault-governance'

export {
  isSafeIsolatedWorkerCheckCommand,
  isSafeSingleBotReportCommand,
  isSafeSingleGovernedBotCommand,
  isSafeSingleStructuredWorkerCommand
} from './pelago-direct-bot-report-command'

const STRICT_READ_ONLY_TOOLS = new Set(['read_file', 'list_files', 'grep'])
const READ_ONLY_TOOLS = new Set(['read_file', 'list_files', 'grep', 'extract_grounded'])
const EDIT_TOOLS = new Set(['write_file', 'edit_file'])

export type DirectToolPolicyVerdict =
  | { decision: 'allow' }
  | { decision: 'deny'; reason: string }
  | { decision: 'ask'; approvalKey: string; title: string; detail: string; blockedPath?: string }

export function normalizeDirectPermissionMode(raw: string | undefined): PelagoDirectPermissionMode {
  if (raw === 'accept-edits' || raw === 'acceptEdits' || raw === 'auto') {
    return 'accept-edits'
  }
  if (raw === 'full-access' || raw === 'bypassPermissions' || raw === 'fullAccess') {
    return 'full-access'
  }
  return 'ask'
}

export function toolsForDirectMode(
  readOnlyMode: ReadOnlySessionMode | null,
  interactionMode: PelagoDirectInteractionMode,
  mcpTools: readonly PelagoDirectMcpToolMeta[] = [],
  collabTools: readonly ModelFabricIrTool[] = [],
  webAccessEnabled = true,
  vaultProxyEnabled = false,
  controlledBrowserEnabled = webAccessEnabled && isHostControlledBrowserAvailable()
): readonly ModelFabricIrTool[] {
  if (readOnlyMode === 'reply-only') { return [] }
  if (readOnlyMode === 'look-around') {
    return PELAGO_DIRECT_TOOLS.filter((t) => STRICT_READ_ONLY_TOOLS.has(t.name) || t.name === 'run_shell')
  }
  const webTools = webAccessEnabled ? PELAGO_DIRECT_WEB_TOOLS : []
  const browserTools = webAccessEnabled && controlledBrowserEnabled ? PELAGO_DIRECT_BROWSER_TOOLS : []
  const vaultTools = vaultProxyEnabled ? PELAGO_DIRECT_VAULT_TOOLS : []
  if (interactionMode === 'plan' || interactionMode === 'ask') {
    const base = PELAGO_DIRECT_TOOLS.filter(
      (t) => READ_ONLY_TOOLS.has(t.name) || (interactionMode === 'plan' && t.name === 'ask_user_question')
    )
    const roCollab = collabTools.filter((t) => isReadOnlyDirectCollabToolName(t.name))
    const roVault = interactionMode === 'plan' ? vaultTools.filter((t) => t.name === 'vault_list_credentials') : []
    const roBrowser = browserTools.filter((t) => !isPelagoControlledBrowserMutatingTool(t.name))
    return [...base, ...webTools, ...roBrowser, ...roVault, ...roCollab]
  }
  const extra: ModelFabricIrTool[] = [...webTools, ...browserTools, ...vaultTools, ...collabTools, ...mcpTools.map((t) => t.irTool)]
  return extra.length > 0 ? [...PELAGO_DIRECT_TOOLS, ...extra] : PELAGO_DIRECT_TOOLS
}

function readStr(args: Record<string, unknown>, key: string): string {
  const v = args[key]
  return typeof v === 'string' ? v.trim() : ''
}

function shellApprovalKey(command: string, cwd: string): string {
  // Exact `(cwd, command)` prevents `git status` approval from auto-approving `git status; rm -rf .`.
  return `run_shell:${cwd || '.'}\0${command.trim()}`
}

function serializeMcpArgs(args: Record<string, unknown>): string {
  try {
    return JSON.stringify(args)
  } catch {
    return '(unserializable arguments)'
  }
}

function readOnlyInteractionRefusal(mode: 'plan' | 'ask', subject: string): DirectToolPolicyVerdict {
  return {
    decision: 'deny',
    reason: mode === 'ask' ? `Read-only Ask mode: ${subject} is disabled.` : `${subject} is disabled in Plan mode (read-only planning).`
  }
}

/** Evaluates read-only mode, plan/ask mode, canonical permission mode & session `allow_always` keys. */
export function classifyDirectToolPolicy(
  toolName: string,
  args: Record<string, unknown>,
  ctx: {
    permissionMode: PelagoDirectPermissionMode
    interactionMode: PelagoDirectInteractionMode
    readOnlyMode: ReadOnlySessionMode | null
    alwaysAllowed: ReadonlySet<string>
    sessionId?: string
    secrets?: readonly string[]
    platform?: NodeJS.Platform
    mcpToolMeta?: ReadonlyMap<string, PelagoDirectMcpToolMeta>
    isBotSession?: boolean
    hasBoundPersona?: boolean
    isStructuredWorkerSession?: boolean
    actsForOwner?: boolean
    vaultProxyEnabled?: boolean
    hasCollabServices?: boolean
    isAuthorizedSharedDeliverableWrite?: boolean
    webAccessPolicy?: PelagoWebAccessPolicy
  }
): DirectToolPolicyVerdict {
  const mcpMeta = ctx.mcpToolMeta?.get(toolName)
  if (mcpMeta) {
    if (ctx.actsForOwner === false) {
      return { decision: 'deny', reason: `MCP tool "${mcpMeta.serverName}/${mcpMeta.displayToolName}" is blocked on external/untrusted triggers (requires verified owner provenance).` }
    }
    if (ctx.readOnlyMode === 'reply-only') { return { decision: 'deny', reason: REPLY_ONLY_REFUSAL } }
    if (ctx.readOnlyMode === 'look-around') { return { decision: 'deny', reason: LOOK_AROUND_REFUSAL } }
    if (ctx.interactionMode === 'plan' || ctx.interactionMode === 'ask') {
      return readOnlyInteractionRefusal(ctx.interactionMode, `MCP tool "${mcpMeta.serverName}/${mcpMeta.displayToolName}"`)
    }
    if (ctx.permissionMode === 'full-access') { return { decision: 'allow' } }
    const serializedArgs = serializeMcpArgs(args)
    // Pin server digest so editing a server's URL/command invalidates prior approvals; pin destructive tools to exact args.
    const approvalKey = mcpMeta.destructiveHint
      ? JSON.stringify(['mcp', mcpMeta.serverDigest, mcpMeta.serverName, mcpMeta.rawToolName, serializedArgs])
      : JSON.stringify(['mcp', mcpMeta.serverDigest, mcpMeta.serverName, mcpMeta.rawToolName])
    if (ctx.alwaysAllowed.has(approvalKey)) { return { decision: 'allow' } }
    const safeServer = sanitizeMcpSingleLineLabel(mcpMeta.serverName, 64) || 'mcp'
    // Returned unsliced so `dispatchDirectToolCall` scrubs vault/regex secrets BEFORE truncating.
    return { decision: 'ask', approvalKey, title: `MCP: ${safeServer} / ${mcpMeta.displayToolName}`, detail: serializedArgs }
  }
  if (isPelagoDirectCollabToolName(toolName)) {
    if (ctx.readOnlyMode === 'reply-only') { return { decision: 'deny', reason: REPLY_ONLY_REFUSAL } }
    if (ctx.readOnlyMode === 'look-around') { return { decision: 'deny', reason: LOOK_AROUND_REFUSAL } }
    const canUseInSession =
      ctx.isBotSession === true ||
      (ctx.hasBoundPersona === true && (isPelagoDirectDevAndArtifactToolName(toolName) || toolName === 'a2a_list_peers' || toolName === 'a2a_delegate'))
    if (!ctx.hasCollabServices || !canUseInSession || ctx.actsForOwner !== true) {
      return { decision: 'deny', reason: `Native collaboration tool "${toolName}" requires an owner-acting company employee home session.` }
    }
    if ((ctx.interactionMode === 'plan' || ctx.interactionMode === 'ask') && !isReadOnlyDirectCollabToolName(toolName)) {
      return readOnlyInteractionRefusal(ctx.interactionMode, `Tool "${toolName}"`)
    }
    // Native collaboration tools are server-governed (RBAC + Mode A/B/C proposals); never stall on Ask-mode shell prompts.
    return { decision: 'allow' }
  }
  if (!isPelagoDirectToolName(toolName)) { return { decision: 'deny', reason: `Unknown tool "${toolName}".` } }
  if (ctx.readOnlyMode === 'reply-only') { return { decision: 'deny', reason: REPLY_ONLY_REFUSAL } }
  if (ctx.readOnlyMode === 'look-around') {
    if (STRICT_READ_ONLY_TOOLS.has(toolName)) { return { decision: 'allow' } }
    if (toolName === 'run_shell') {
      const cmd = readStr(args, 'command')
      if (!cmd) { return { decision: 'deny', reason: 'Shell command cannot be empty.' } }
      for (const shell of codexCommandShells(ctx.platform)) {
        const refusal = lookAroundCommandRefusal(cmd, shell)
        if (refusal !== null) { return { decision: 'deny', reason: `${LOOK_AROUND_REFUSAL} (${refusal})` } }
      }
      return { decision: 'allow' }
    }
    return { decision: 'deny', reason: LOOK_AROUND_REFUSAL }
  }
  if (ctx.interactionMode === 'ask' && isPelagoDirectVaultToolName(toolName)) { return readOnlyInteractionRefusal('ask', `Tool "${toolName}"`) }
  const webOrVaultVerdict = classifyWebAndVaultDirectToolPolicy(toolName, args, ctx)
  if (webOrVaultVerdict) { return webOrVaultVerdict }
  if (ctx.interactionMode === 'ask' && isPelagoControlledBrowserMutatingTool(toolName)) { return readOnlyInteractionRefusal('ask', `Tool "${toolName}"`) }
  const browserVerdict = classifyBrowserDirectToolPolicy(toolName, args, ctx)
  if (browserVerdict) { return browserVerdict }
  if (READ_ONLY_TOOLS.has(toolName)) { return { decision: 'allow' } }
  if (toolName === 'ask_user_question') {
    return ctx.interactionMode === 'ask' ? readOnlyInteractionRefusal('ask', 'Tool "ask_user_question"') : { decision: 'allow' }
  }
  if (ctx.interactionMode === 'plan' || ctx.interactionMode === 'ask') {
    return readOnlyInteractionRefusal(ctx.interactionMode, `Tool "${toolName}"`)
  }
  if (toolName === 'run_shell' && !readStr(args, 'command')) { return { decision: 'deny', reason: 'Shell command cannot be empty.' } }
  if (ctx.permissionMode === 'full-access') { return { decision: 'allow' } }
  if (ctx.permissionMode === 'accept-edits' && EDIT_TOOLS.has(toolName)) { return { decision: 'allow' } }
  // Prevent delegated bots in default `ask` mode from deadlocking when writing deliverables
  // into their canonical, owner-authorized Shared Deliverable Workspaces (deletes still ask).
  if (
    EDIT_TOOLS.has(toolName) &&
    ctx.isBotSession === true &&
    ctx.actsForOwner === true &&
    ctx.isAuthorizedSharedDeliverableWrite === true
  ) {
    return { decision: 'allow' }
  }
  // Prevent isolated-worktree structured workers in default `ask` mode from deadlocking when editing
  // code inside their own sandboxed git worktree (path sandbox already confines writes to launchDirectory; deletes still ask).
  if (
    EDIT_TOOLS.has(toolName) &&
    ctx.isStructuredWorkerSession === true &&
    ctx.actsForOwner === true &&
    (ctx.permissionMode === 'accept-edits' || ctx.permissionMode === 'ask')
  ) {
    return { decision: 'allow' }
  }
  const rawPath = readStr(args, 'path')
  const rawCmd = readStr(args, 'command')
  const rawCwd = readStr(args, 'cwd')
  // Prevent delegated bots in `ask`/`accept-edits` mode from deadlocking on server-governed delegation/report/isolated-worker CLI calls.
  if (
    toolName === 'run_shell' &&
    ctx.isBotSession === true &&
    ctx.actsForOwner === true &&
    (ctx.permissionMode === 'accept-edits' || ctx.permissionMode === 'ask') &&
    isSafeSingleGovernedBotCommand(rawCmd)
  ) {
    return { decision: 'allow' }
  }
  // Prevent isolated-worktree structured workers from deadlocking on `worker_done`/status reporting or safe local verification commands.
  if (
    toolName === 'run_shell' &&
    ctx.isStructuredWorkerSession === true &&
    ctx.actsForOwner === true &&
    (ctx.permissionMode === 'accept-edits' || ctx.permissionMode === 'ask') &&
    (isSafeSingleStructuredWorkerCommand(rawCmd) || isSafeIsolatedWorkerCheckCommand(rawCmd))
  ) {
    return { decision: 'allow' }
  }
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
