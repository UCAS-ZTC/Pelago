// Permission, read-only (`reply-only`/`look-around`) & plan policy classifier for Pelago Direct tools.
import {
  codexCommandShells,
  LOOK_AROUND_REFUSAL,
  lookAroundCommandRefusal,
  REPLY_ONLY_REFUSAL,
  runsOnlyOwnCliOrGh,
  type ReadOnlySessionMode
} from '../bots/bot-look-around-policy'
import type { ModelFabricIrTool } from '../model-fabric/model-fabric-ir-types'
import type { PelagoDirectMcpToolMeta } from './pelago-direct-mcp-schema'
import { classifyMcpDirectToolPolicy } from './pelago-direct-mcp-meta'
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
import { directFileToolPath, directFileToolVerb } from './pelago-direct-file-write-tools'
import type { ExternalWriteScope } from '../bots/owner-named-places/owner-named-write-policy'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import type { PelagoWebAccessPolicy } from '../../shared/ztc-bots/pelago-web-access-policy'
import { isOrdinaryWorkShellCommand, type OrdinaryWorkShellAssessment } from './pelago-direct-ordinary-work'
import { isSafeIsolatedWorkerCheckCommand, isSafeSingleStructuredWorkerCommand } from './pelago-direct-bot-report-command'
import { isGovernedBotCommand } from './pelago-direct-bot-text-file'
import { ownFileMove } from './pelago-direct-own-file-moves'
import { employeeToolCommandPathRefusal } from './pelago-direct-engine-commands'
import { isShortSleepCommand } from './pelago-cli-command-check'
import { isPelagoBotRunResultShellCommand } from './pelago-cli-host-command'
import { classifyPelagoBrowserCliWebGate } from './pelago-cli-browser-web-gate'
import { isFreeCalcOrReadOnlyPython } from './pelago-direct-python-fs-check'
import { isOwnAgentRead, isOwnCliRead, ownCliJsonRedirectToNewFile } from './pelago-direct-own-cli-read'
import { plainLookRedirectReason } from './pelago-direct-file-read-command'
import { type DirectReadScope, isOwnFreeWrite, isOwnWorkingFile, isProtectedDirectRead, readableFolders } from './pelago-direct-plain-read'
import { publicWebShellRedirectReason } from './pelago-direct-public-web-shell'
import { isStrictReadOnlyShellCommand } from './pelago-direct-readonly-shell'
import { isRegisteredProjectReadOnlyGitCommand } from './pelago-direct-registered-git'
import {
  defaultDirectToolRegistry,
  hasDirectSessionFileWrites,
  normalizeDirectPolicyPath
} from './pelago-direct-tool-registry'
import {
  isIsolatedWorkerTestExecutionCommand,
  isSensitiveWorkerBuildScriptPath
} from './pelago-direct-worker-checks'
import { isPelagoControlledBrowserMutatingTool } from '../../shared/ztc-bots/pelago-controlled-browser-contract'
import { PELAGO_DIRECT_BROWSER_TOOLS, PELAGO_DIRECT_WEB_TOOLS } from '../pelago-tools'
import { isHostControlledBrowserAvailable } from './pelago-direct-browser-port'
import { classifyBrowserDirectToolPolicy } from './pelago-direct-browser-policy'
import { PELAGO_DIRECT_VAULT_TOOLS, isPelagoDirectVaultToolName } from './pelago-direct-vault-tool-defs'
import { classifyWebAndVaultDirectToolPolicy } from './pelago-direct-vault-governance'
import { classifyUndoFileDirectToolPolicy } from './pelago-direct-undo-tool-def'

export {
  isSafeIsolatedWorkerCheckCommand,
  isSafeSingleBotReportCommand,
  isSafeSingleGovernedBotCommand,
  isSafeSingleStructuredWorkerCommand
} from './pelago-direct-bot-report-command'

const STRICT_READ_ONLY_TOOLS = defaultDirectToolRegistry.namesByPredicate(
  (d) => d.accessKind === 'strict_read_only'
)
const READ_ONLY_TOOLS = defaultDirectToolRegistry.namesByPredicate(
  (d) => d.accessKind === 'strict_read_only' || d.accessKind === 'read_only'
)
const EDIT_TOOLS = defaultDirectToolRegistry.namesByPredicate((d) => d.accessKind === 'edit')
const ORCHESTRATION_MSG_SHELL_RE =
  /^(?:["']?(?:[^\s"']+[\\/])?(?:pelago|orca|orca-dev)(?:\.cmd|\.exe)?["']?|["']?\$\{ORCA_CLI_COMMAND:-orca\}["']?)\s+orchestration\s+(?:send|reply)\b/i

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
      (t) =>
        READ_ONLY_TOOLS.has(t.name) ||
        t.name === 'run_batch_script' ||
        (interactionMode === 'plan' && t.name === 'ask_user_question')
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
  ctx: DirectReadScope & {
    permissionMode: PelagoDirectPermissionMode
    interactionMode: PelagoDirectInteractionMode
    readOnlyMode: ReadOnlySessionMode | null
    alwaysAllowed: ReadonlySet<string>
    sessionId?: string; botId?: string; turnId?: string; externalWriteScope?: ExternalWriteScope; canReadOwnAgentSession?: (targetSessionId: string) => boolean
    governancePolicy?: PelagoGovernancePolicy
    onOtherEngine?: boolean
    ordinaryWorkCache?: Map<string, OrdinaryWorkShellAssessment>
    secrets?: readonly string[]
    platform?: NodeJS.Platform
    mcpToolMeta?: ReadonlyMap<string, PelagoDirectMcpToolMeta>
    isBotSession?: boolean
    hasBoundPersona?: boolean
    isStructuredWorkerSession?: boolean
    hasSessionFileWrites?: boolean
    vaultProxyEnabled?: boolean
    hasCollabServices?: boolean
    isAuthorizedSharedDeliverableWrite?: boolean
    isAuthorizedExternalWrite?: boolean
    webAccessPolicy?: PelagoWebAccessPolicy
  }
): DirectToolPolicyVerdict {
  const mcpMeta = ctx.mcpToolMeta?.get(toolName)
  if (mcpMeta) {
    return classifyMcpDirectToolPolicy(args, mcpMeta, ctx)
  }
  if (isPelagoDirectCollabToolName(toolName)) {
    if (ctx.readOnlyMode === 'reply-only') { return { decision: 'deny', reason: REPLY_ONLY_REFUSAL } }
    if (ctx.readOnlyMode === 'look-around' && toolName !== 'company_overview' && toolName !== 'run_history') { return { decision: 'deny', reason: LOOK_AROUND_REFUSAL } }
    const canUseInSession =
      ctx.isBotSession === true ||
      (ctx.hasBoundPersona === true && (isPelagoDirectDevAndArtifactToolName(toolName) || toolName === 'a2a_list_peers' || toolName === 'a2a_delegate' || toolName === 'approval_request' || toolName === 'model_runs' || toolName === 'model_stop'))
    if (!ctx.hasCollabServices || !canUseInSession || (toolName !== 'run_result' && ctx.actsForOwner !== true)) {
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
    if (STRICT_READ_ONLY_TOOLS.has(toolName)) {
      const readPath = toolName === 'read_file' ? readStr(args, 'path') : ''
      if (readPath && isProtectedDirectRead(readPath, ctx)) {
        return { decision: 'deny', reason: `Refusing to read sensitive credential file "${readPath}" in look-around mode.` }
      }
      return { decision: 'allow' }
    }
    if (toolName === 'run_shell') {
      const cmd = readStr(args, 'command')
      if (!cmd) { return { decision: 'deny', reason: 'Shell command cannot be empty.' } }
      // Git stays with the stricter rules; the CLI and gh are held to the look's own allow-list below.
      if (!isStrictReadOnlyShellCommand(cmd, { actsForOwner: ctx.actsForOwner !== false }) && !(ctx.actsForOwner !== false && runsOnlyOwnCliOrGh(cmd))) {
        return { decision: 'deny', reason: `${LOOK_AROUND_REFUSAL} (command is not an allowed read-only shell command)` }
      }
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
  if (READ_ONLY_TOOLS.has(toolName)) {
    if (ctx.isBotSession === true && ctx.actsForOwner === false && (toolName === 'extract_grounded' || toolName === 'verify_presentation' || toolName === 'resolve_reference')) {
      return { decision: 'deny', reason: `Tool "${toolName}" requires an employee turn acting for the owner.` }
    }
    const readPath =
      toolName === 'read_file' || toolName === 'verify_presentation'
        ? readStr(args, 'path')
        : toolName === 'extract_grounded'
          ? readStr(args, 'file_path')
          : ''
    if (readPath && isProtectedDirectRead(readPath, ctx)) {
      if (ctx.actsForOwner === false) {
        return { decision: 'deny', reason: `Refusing to read sensitive credential file "${readPath}" on an external/untrusted trigger.` }
      }
      const normalizedReadPath = normalizeDirectPolicyPath(readPath) || readPath
      const secretKey = `read_secret:${normalizedReadPath}`
      return ctx.alwaysAllowed.has(secretKey)
        ? { decision: 'allow' }
        : { decision: 'ask', approvalKey: secretKey, title: `Read sensitive credential file: ${normalizedReadPath}`, detail: normalizedReadPath, blockedPath: normalizedReadPath }
    }
    return { decision: 'allow' }
  }
  if (toolName === 'run_batch_script') {
    // Pure Worker/VM orchestrator: has zero direct host privileges; every inner pelagoTool() call goes through full policy & governance.
    return { decision: 'allow' }
  }
  if (toolName === 'ask_user_question') {
    return ctx.interactionMode === 'ask' ? readOnlyInteractionRefusal('ask', 'Tool "ask_user_question"') : { decision: 'allow' }
  }
  if (ctx.interactionMode === 'plan' || ctx.interactionMode === 'ask') {
    return readOnlyInteractionRefusal(ctx.interactionMode, `Tool "${toolName}"`)
  }
  if (toolName === 'undo_file_change') { return classifyUndoFileDirectToolPolicy(args, ctx) }
  const rawPath = directFileToolPath(toolName, args)
  const rawCmd = readStr(args, 'command')
  const rawCwd = readStr(args, 'cwd')
  if (toolName === 'run_shell' && !rawCmd) { return { decision: 'deny', reason: 'Shell command cannot be empty.' } }
  if (toolName === 'run_shell' && isPelagoBotRunResultShellCommand(rawCmd)) { return { decision: 'allow' } }
  // R1-08 / R2-04: Never let Pelago Direct company employees shell out to `orchestration send|reply` (causes exec.shell approval deadlock).
  if (toolName === 'run_shell' && ctx.isBotSession === true && !ctx.isStructuredWorkerSession && ORCHESTRATION_MSG_SHELL_RE.test(rawCmd)) {
    return {
      decision: 'deny',
      reason: 'Do not run "orchestration send" or "orchestration reply" via run_shell in Pelago Direct. Use the native teammate_send tool (for peers/colleagues), teammate_reply({ message_id, body }) (to reply to incoming teammate messages), or delegation_dispatch tool (for subordinates) instead.'
    }
  }
  if (toolName === 'run_shell' && ctx.isBotSession === true && ctx.actsForOwner === true) {
    const toolPathRefusal = employeeToolCommandPathRefusal(rawCmd, ctx)
    if (toolPathRefusal) { return { decision: 'deny', reason: toolPathRefusal } }
    const browserCli = classifyPelagoBrowserCliWebGate(rawCmd, ctx)
    if (browserCli?.kind === 'deny') { return { decision: 'deny', reason: browserCli.reason } }
  }
  if (ctx.permissionMode === 'full-access') { return { decision: 'allow' } }
  // R2-07: Sensitive build/test/hook scripts ALWAYS require explicit approval before `accept-edits` auto-approval.
  // An employee's own working folder is not a repository, so a script there is an ordinary file.
  if (EDIT_TOOLS.has(toolName) && rawPath && !isOwnWorkingFile(rawPath, ctx) && ctx.isAuthorizedExternalWrite !== true && isSensitiveWorkerBuildScriptPath(rawPath)) {
    const normalizedBuildPath = normalizeDirectPolicyPath(rawPath) || rawPath
    const buildApprovalKey = `edit_build_script:${toolName}:${normalizedBuildPath}`
    if (ctx.alwaysAllowed.has(buildApprovalKey)) { return { decision: 'allow' } }
    return { decision: 'ask', approvalKey: buildApprovalKey, title: `${directFileToolVerb(toolName)} file: ${normalizedBuildPath}`, detail: normalizedBuildPath, blockedPath: normalizedBuildPath }
  }
  if (ctx.permissionMode === 'accept-edits' && EDIT_TOOLS.has(toolName)) { return { decision: 'allow' } }
  if (EDIT_TOOLS.has(toolName) && ctx.isBotSession === true && ctx.actsForOwner === true && (ctx.isAuthorizedSharedDeliverableWrite === true || ctx.isAuthorizedExternalWrite === true || isOwnFreeWrite(rawPath, ctx))) {
    return { decision: 'allow' }
  }
  if (
    EDIT_TOOLS.has(toolName) && ctx.isStructuredWorkerSession === true && ctx.actsForOwner === true &&
    (ctx.permissionMode === 'accept-edits' || ctx.permissionMode === 'ask')
  ) {
    return { decision: 'allow' }
  }
  if (
    toolName === 'run_shell' && ctx.isBotSession === true && ctx.actsForOwner === true &&
    (ctx.permissionMode === 'accept-edits' || ctx.permissionMode === 'ask') &&
    (isGovernedBotCommand(rawCmd, ctx) || ownFileMove(rawCmd, rawCwd || undefined, ctx) !== null)
  ) {
    return { decision: 'allow' }
  }
  // Company rules let these through too: the clock, short waits, pure calculations, read-only python scripts, and git's own views of the project.
  if (toolName === 'run_shell' && ctx.actsForOwner === true && (isOwnCliRead(rawCmd, ctx) || ownCliJsonRedirectToNewFile(rawCmd, rawCwd || undefined, ctx) !== null || isOwnAgentRead(rawCmd, ctx) || isShortSleepCommand(rawCmd) || isFreeCalcOrReadOnlyPython(rawCmd, { ...ctx, cwd: rawCwd || undefined }) || isStrictReadOnlyShellCommand(rawCmd, { ...ctx, cwd: rawCwd || undefined }) || isRegisteredProjectReadOnlyGitCommand(rawCmd, { ...ctx, cwd: rawCwd || undefined }))) { return { decision: 'allow' } }
  const sessionHasFileWrites =
    ctx.hasSessionFileWrites === true ||
    (ctx.hasSessionFileWrites !== false && Boolean(ctx.sessionId) && hasDirectSessionFileWrites(ctx.sessionId!))
  if (
    toolName === 'run_shell' && ctx.isStructuredWorkerSession === true && ctx.actsForOwner === true &&
    (ctx.permissionMode === 'accept-edits' || ctx.permissionMode === 'ask') &&
    (isSafeSingleStructuredWorkerCommand(rawCmd) ||
      (isSafeIsolatedWorkerCheckCommand(rawCmd) &&
        (!isIsolatedWorkerTestExecutionCommand(rawCmd) ||
          (ctx.permissionMode === 'accept-edits' && !sessionHasFileWrites))))
  ) {
    return { decision: 'allow' }
  }
  const approvalKey =
    toolName === 'run_shell' ? shellApprovalKey(rawCmd, rawCwd) : toolName === 'delete_file' ? `delete_file:${rawPath}` : toolName
  if (ctx.alwaysAllowed.has(approvalKey)) { return { decision: 'allow' } }
  // In a project chat too: a look at files is never put before the owner.
  const look = toolName === 'run_shell' && !ctx.onOtherEngine && ctx.actsForOwner !== false ? (plainLookRedirectReason(rawCmd, { ...ctx, folders: readableFolders(ctx) }) ?? publicWebShellRedirectReason(rawCmd, ctx, false)) : null
  if (look) { return { decision: 'deny', reason: look } }
  if (toolName === 'run_shell' && isOrdinaryWorkShellCommand(rawCmd, { ...ctx, cwd: rawCwd || undefined, isCompanyEmployee: ctx.isBotSession === true && !ctx.isStructuredWorkerSession })) { return { decision: 'allow' } }
  if (toolName === 'run_shell') { return { decision: 'ask', approvalKey, title: 'Run shell command', detail: rawCmd } }
  const verb = `${directFileToolVerb(toolName)} file`
  return { decision: 'ask', approvalKey, title: rawPath ? `${verb}: ${rawPath}` : verb, detail: rawPath || '(no path)', ...(rawPath ? { blockedPath: rawPath } : {}) }
}
