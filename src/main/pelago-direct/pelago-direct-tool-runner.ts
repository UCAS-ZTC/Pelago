// Sandboxed executors for Pelago Direct file, search & shell tools (zero Electron / raw child_process).
import { precheckDirectRunShell } from './pelago-direct-python-fs-check'
import type { CommandLife } from './pelago-direct-command-life'
import { describeTextLength } from './pelago-direct-text-length'
import type { DirectToolDiff } from './pelago-direct-file-io'
import { execDirectReadFile } from './pelago-direct-read-doc'
import { scrubDirectToolOutput } from './pelago-direct-tool-output-scrub'
import { withDirectBotTokenSecret } from './pelago-direct-bot-token'
import { isSafeSingleStructuredWorkerCommand } from './pelago-direct-bot-report-command'
import { getSessionWorkspaceBridge } from './workspace-bridge/direct-workspace-bridge'
import { LocalWorkspaceBridge } from './workspace-bridge/local-workspace-bridge'
import type { ModelFabricSelectionRef } from '../../shared/model-fabric/model-fabric-identifiers'
import type { NativeChatWebSearchResult } from '../../shared/native-chat/tools/native-chat-tool-identity'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import type { PelagoRoutableTier } from '../../shared/ztc-bots/pelago-model-registry-schema'
import type { PelagoVerifiedArtifact } from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import type { PelagoWebAccessPolicy } from '../../shared/ztc-bots/pelago-web-access-policy'
import type { RegisteredReadableWorkspace } from '../bots/pelago-registered-workspaces'
import type { ExternalWriteScope } from '../bots/owner-named-places/owner-named-write-policy'
import type { ReadOnlySessionMode } from '../bots/bot-look-around-policy'
import { isBotGroupMemberSession } from '../../shared/bots/bot-group'
import type { StructuredChildCliAuthMode } from '../runtime/agent-session/environment/structured-session-child-env'
import type { ModelFabricRuntimeService } from '../model-fabric/model-fabric-runtime-service'
import type { ModelFabricIrImagePart } from '../model-fabric/model-fabric-ir-types'
import { execDirectControlledBrowserTool } from './pelago-direct-browser-executor'
import type { PelagoBrowserAuditMeta } from './pelago-direct-browser-governance'
import type { ControlledBrowserPinnedTargetExpectation } from './pelago-direct-browser-port'
import { execDirectExtractGrounded } from './pelago-direct-extract-tool'
import { execDirectResolveReference, type DirectReferenceResolverFn } from './pelago-direct-reference-tool'
import { execDirectGeneratePresentation, execDirectVerifyPresentation } from '../pelago-presentations/pelago-presentation-direct-tools'
import { execDirectEditPresentation } from '../pelago-presentations/pelago-pptx-edit-direct-tool'
import { OFFICE_TOOL_EXECUTORS } from '../pelago-office-files/pelago-office-direct-tools'
import type { PelagoDirectExecutionGovernanceBridge } from './pelago-direct-exec-governance-helpers'
import type { OrdinaryWorkScriptPin } from './pelago-direct-ordinary-work'
import { execDirectUndoFileChange } from './pelago-direct-undo-tool-def'
import { officeToolInsteadOfText } from './pelago-direct-file-write-tools'
import { memoryRewriteRefusal } from './pelago-direct-own-memory-guard'
import { runWithSharedFileCreationGuard } from './pelago-direct-shared-file-guard'
import { execDirectListFiles } from './pelago-direct-search-tools'
import { execDirectGrepAsMeant } from './pelago-direct-grep-as-meant'
import type { PelagoDirectToolName } from './pelago-direct-tool-definitions'
import { execDirectWebFetch, execDirectWebSearch } from './pelago-direct-web-executor'
import type { PelagoWebAuditMeta } from './pelago-direct-web-governance'
import { execDirectVaultHttpRequest, execDirectVaultListCredentials } from './pelago-direct-vault-executor'
import { execDirectServerTool } from './pelago-direct-server-executor'
import type { PelagoVaultProxyAuditMeta } from './pelago-direct-vault-governance'
import type { PinnedVaultApprovalState } from './pelago-direct-vault-precheck'
import type { RtkFinopsRecorderTarget } from './pelago-direct-rtk-output-filter'
import type { VaultProxyCallerScope } from '../bots/pelago-vault/pelago-credential-vault-store'

export type { DirectToolDiff }

export type DirectToolExecutionOutput = {
  text: string
  isError: boolean
  diff?: DirectToolDiff
  images?: ModelFabricIrImagePart[]
  webSearchResults?: NativeChatWebSearchResult[]
  untrustedSourceLabel?: string
  webAuditMeta?: PelagoWebAuditMeta
  vaultAuditMeta?: PelagoVaultProxyAuditMeta
  browserAuditMeta?: PelagoBrowserAuditMeta
}

export type DirectToolRunContext = {
  launchDirectory: string
  sessionId: string
  turnId?: string
  botId?: string
  initialBotId?: string | null
  undoFileChange?: PelagoDirectExecutionGovernanceBridge['undoFileChange']
  inspectSharedFileWrite?: PelagoDirectExecutionGovernanceBridge['inspectSharedFileWrite']
  /** Which chats besides its own a turn may read, by the host's records. */
  canReadOwnAgentSession?: (targetSessionId: string) => boolean
  readOwnerOrder?: () => Promise<readonly string[]>
  exclusiveCreate?: boolean
  /** The command is a server that stays: no time limit, it ends with its signal. */
  staysOpen?: boolean
  /** The command is not ended for its length: it runs on in the background. */
  life?: CommandLife
  actsForOwner?: boolean
  readOnlyMode?: ReadOnlySessionMode | null
  isStructuredWorkerSession?: boolean
  isBotHomeSession?: boolean
  isWorkspaceCliAuthEligible?: boolean
  hasBoundPersona?: boolean
  governancePolicy?: PelagoGovernancePolicy
  worktreeId?: string | null
  spawnToken?: string
  botToolsToken?: string
  getBotToolsToken?: () => string | undefined
  signal?: AbortSignal
  baseEnv?: Readonly<Record<string, string | undefined>>
  vaultSecrets?: readonly string[]
  pinnedVaultApproval?: PinnedVaultApprovalState | null
  pinnedBrowserTarget?: ControlledBrowserPinnedTargetExpectation | null
  scriptPins?: readonly OrdinaryWorkScriptPin[]
  resolveCallerVaultScope?: () => Promise<VaultProxyCallerScope>
  readonlyAllowedDirs?: readonly string[]
  registeredProjectDirs?: readonly string[]
  subordinateHomes?: readonly string[]
  readonlyAllowedFiles?: readonly string[]
  writableAllowedDirs?: readonly string[]
  externalWriteScope?: ExternalWriteScope
  readonlyAllowedWorkspaces?: readonly RegisteredReadableWorkspace[]
  allowedTiers?: readonly PelagoRoutableTier[]
  activeSelection?: ModelFabricSelectionRef
  supportsVision?: boolean
  imageOutputMode?: 'inline' | 'text-only-cli'
  invokedViaEmployeeCli?: boolean
  overflowBaseDir?: string
  webAccessPolicy?: PelagoWebAccessPolicy
  modelFabricService?: Pick<ModelFabricRuntimeService, 'streamIr' | 'completeIrText' | 'store'>
  checkBudgetHardLocked?: () => Promise<string | null> | string | null
  saveVerifiedArtifact?: (artifact: PelagoVerifiedArtifact) => Promise<PelagoVerifiedArtifact>
  loadVerifiedArtifact?: (
    artifactId: string,
    caller: { botId?: string | null; sessionId: string; actsForOwner?: boolean; isStructuredWorkerSession?: boolean }
  ) => Promise<PelagoVerifiedArtifact | null>
  resolveReference?: DirectReferenceResolverFn
  rtkOutputCompression?: boolean
  rtkFinopsLedger?: RtkFinopsRecorderTarget | null
}

function requiredString(args: Record<string, unknown>, key: string): string {
  const val = args[key]
  if (typeof val !== 'string') { throw new Error(`Missing or invalid string argument "${key}".`) }
  return val
}

function optionalString(args: Record<string, unknown>, key: string): string | undefined {
  const val = args[key]
  return typeof val === 'string' && val.trim().length > 0 ? val : undefined
}

function optionalPositiveInt(args: Record<string, unknown>, key: string): number | undefined {
  const val = args[key]
  if (val === undefined) { return undefined }
  if (typeof val !== 'number' || !Number.isFinite(val) || Math.floor(val) < 1) {
    throw new Error(`Argument "${key}" must be an integer >= 1.`)
  }
  return Math.floor(val)
}

function resolveSessionBridge(ctx: DirectToolRunContext) {
  return getSessionWorkspaceBridge(ctx.sessionId) ?? new LocalWorkspaceBridge(ctx.launchDirectory)
}

function bridgeWriteOpts(ctx: DirectToolRunContext) {
  return { signal: ctx.signal, writableAllowedDirs: ctx.writableAllowedDirs, externalWriteScope: ctx.externalWriteScope, exclusiveCreate: ctx.exclusiveCreate }
}

async function execWriteFile(
  args: Record<string, unknown>,
  ctx: DirectToolRunContext
): Promise<DirectToolExecutionOutput> {
  const rawPath = requiredString(args, 'path')
  const content = requiredString(args, 'content')
  const bridge = resolveSessionBridge(ctx)
  const refusal =
    officeToolInsteadOfText(rawPath) ??
    (await memoryRewriteRefusal({ ...ctx, path: rawPath, content, home: ctx.launchDirectory }, bridge))
  if (refusal) { return { text: refusal, isError: true } }
  const res = await bridge.writeTextFile(rawPath, content, bridgeWriteOpts(ctx))
  return {
    text: `${res.created ? 'Created' : 'Wrote'} ${res.displayPath} (${res.byteLength} bytes, ${describeTextLength(content)}).`,
    isError: false,
    ...(res.diff ? { diff: res.diff } : {})
  }
}

async function execEditFile(
  args: Record<string, unknown>,
  ctx: DirectToolRunContext
): Promise<DirectToolExecutionOutput> {
  const rawPath = requiredString(args, 'path')
  const bridge = resolveSessionBridge(ctx)
  if (Array.isArray(args.hashline_edits)) {
    const res = await bridge.editHashlineFile(rawPath, args.hashline_edits, bridgeWriteOpts(ctx))
    if ('errorText' in res) {
      return { text: res.errorText, isError: true }
    }
    const reanchorNote =
      res.reanchored.length > 0
        ? ` (re-anchored: ${res.reanchored.map((r) => `${r.from}->${r.to}`).join(', ')})`
        : ''
    return {
      text: `Edited ${res.displayPath} via hashline (${res.appliedCount} edit${res.appliedCount === 1 ? '' : 's'})${reanchorNote}. Now ${describeTextLength(res.after)}.`,
      isError: false,
      ...(res.diff ? { diff: res.diff } : {})
    }
  }
  const oldText = requiredString(args, 'old_text')
  const newText = requiredString(args, 'new_text')
  const replaceAll = args.replace_all === true
  const res = await bridge.editTextFile(rawPath, oldText, newText, replaceAll, bridgeWriteOpts(ctx))
  if ('errorText' in res) {
    return { text: res.errorText, isError: true }
  }
  return {
    text: `Edited ${res.displayPath} (${res.replacements} replacement${res.replacements === 1 ? '' : 's'}). Now ${describeTextLength(res.after)}.`,
    isError: false,
    ...(res.diff ? { diff: res.diff } : {})
  }
}

async function execDeleteFile(args: Record<string, unknown>, ctx: DirectToolRunContext): Promise<DirectToolExecutionOutput> {
  const rawPath = requiredString(args, 'path')
  const res = await resolveSessionBridge(ctx).deleteFile(rawPath, bridgeWriteOpts(ctx))
  return { text: `Deleted ${res.displayPath}.`, isError: false }
}

type DirectSandboxedToolExecutor = (
  args: Record<string, unknown>,
  ctx: DirectToolRunContext,
  secrets: readonly string[],
  liveBotToolsToken: string | undefined
) => Promise<DirectToolExecutionOutput>

async function execRunShell(
  args: Record<string, unknown>,
  ctx: DirectToolRunContext,
  secrets: readonly string[],
  liveBotToolsToken: string | undefined
): Promise<DirectToolExecutionOutput> {
  const command = requiredString(args, 'command')
  const cwd = optionalString(args, 'cwd')
  const pre = await precheckDirectRunShell(command, ctx, cwd)
  if (pre.refusal) { return { text: pre.refusal, isError: true } }
  // Strip ambient Pelago RPC/CLI auth from non-orchestration shell commands inside isolated workers
  // so repo test/build scripts cannot read or abuse `orca_botcli_*` credentials.
  const stripAmbientOrcaAuth =
    ctx.isStructuredWorkerSession === true && !isSafeSingleStructuredWorkerCommand(command)
  const cliAuthMode: StructuredChildCliAuthMode =
    !stripAmbientOrcaAuth &&
    ctx.isWorkspaceCliAuthEligible === true &&
    ctx.isBotHomeSession === false &&
    !ctx.botId &&
    !ctx.initialBotId &&
    ctx.hasBoundPersona !== true &&
    ctx.isStructuredWorkerSession !== true &&
    !ctx.readOnlyMode &&
    !liveBotToolsToken &&
    !isBotGroupMemberSession(ctx.sessionId)
      ? 'workspace'
      : 'bot'
  const res = await resolveSessionBridge(ctx).runCommand({
    sessionId: ctx.sessionId,
    spawnToken: ctx.spawnToken,
    botToolsToken: liveBotToolsToken,
    cliAuthMode,
    stripAmbientOrcaAuth,
    command,
    cwd,
    timeoutMs: ctx.staysOpen ? null : optionalPositiveInt(args, 'timeout_ms'), life: ctx.life,
    signal: ctx.signal,
    baseEnv: ctx.baseEnv,
    vaultSecrets: secrets,
    readonlyAllowedDirs: ctx.readonlyAllowedDirs, registeredProjectDirs: ctx.registeredProjectDirs, writableAllowedDirs: ctx.writableAllowedDirs, subordinateHomes: ctx.subordinateHomes, actsForOwner: ctx.actsForOwner,
    governancePolicy: ctx.governancePolicy, readOnlyMode: ctx.readOnlyMode, isStructuredWorkerSession: ctx.isStructuredWorkerSession,
    rtkOutputCompression: ctx.rtkOutputCompression,
    rtkFinopsLedger: ctx.rtkFinopsLedger,
    botId: ctx.botId
  })
  return { text: res.combinedText, isError: res.isError, ...(pre.untrustedSourceLabel ? { untrustedSourceLabel: pre.untrustedSourceLabel } : {}) }
}

const DIRECT_SANDBOXED_TOOL_EXECUTORS = {
  read_file: (args, ctx) => execDirectReadFile(args, ctx),
  list_files: (args, ctx) => execDirectListFiles(args, ctx),
  grep: (args, ctx) => execDirectGrepAsMeant(args, ctx),
  write_file: (args, ctx) => execWriteFile(args, ctx),
  edit_file: (args, ctx) => execEditFile(args, ctx),
  delete_file: (args, ctx) => execDeleteFile(args, ctx),
  undo_file_change: (args, ctx) => execDirectUndoFileChange(args, ctx),
  extract_grounded: (args, ctx) => execDirectExtractGrounded(args, ctx),
  resolve_reference: (args, ctx, secrets) => execDirectResolveReference(args, ctx, secrets),
  generate_presentation: (args, ctx) => execDirectGeneratePresentation(args, ctx),
  edit_presentation: (args, ctx) => execDirectEditPresentation(args, ctx),
  verify_presentation: (args, ctx) => execDirectVerifyPresentation(args, ctx),
  ...OFFICE_TOOL_EXECUTORS,
  web_search: (args, ctx, secrets) => execDirectWebSearch(args, ctx, secrets),
  web_fetch: (args, ctx, secrets) => execDirectWebFetch(args, ctx, secrets),
  vault_list_credentials: (_args, ctx, secrets) => execDirectVaultListCredentials(ctx, secrets),
  vault_http_request: (args, ctx, secrets) => execDirectVaultHttpRequest(args, ctx, secrets),
  server_run: (args, ctx, secrets) => execDirectServerTool('server_run', args, ctx, secrets),
  server_copy: (args, ctx, secrets) => execDirectServerTool('server_copy', args, ctx, secrets),
  browser_open: (args, ctx, secrets) => execDirectControlledBrowserTool('browser_open', args, ctx, secrets),
  browser_snapshot: (args, ctx, secrets) => execDirectControlledBrowserTool('browser_snapshot', args, ctx, secrets),
  browser_click: (args, ctx, secrets) => execDirectControlledBrowserTool('browser_click', args, ctx, secrets),
  browser_type: (args, ctx, secrets) => execDirectControlledBrowserTool('browser_type', args, ctx, secrets),
  browser_scroll: (args, ctx, secrets) => execDirectControlledBrowserTool('browser_scroll', args, ctx, secrets),
  browser_screenshot: (args, ctx, secrets) => execDirectControlledBrowserTool('browser_screenshot', args, ctx, secrets),
  run_shell: execRunShell
} as const satisfies Record<
  Exclude<PelagoDirectToolName, 'ask_user_question' | 'run_batch_script'>,
  DirectSandboxedToolExecutor
>

/** Dispatches a single sandboxed Pelago Direct non-question tool call safely via the declarative executor map. */
export async function executeDirectSandboxedTool(
  name: Exclude<PelagoDirectToolName, 'ask_user_question' | 'run_batch_script'>,
  args: Record<string, unknown>,
  ctx: DirectToolRunContext
): Promise<DirectToolExecutionOutput> {
  const liveBotToolsToken = ctx.getBotToolsToken ? ctx.getBotToolsToken() : ctx.botToolsToken
  const secrets = withDirectBotTokenSecret(ctx.vaultSecrets, ctx.botToolsToken, liveBotToolsToken)
  try {
    if (ctx.signal?.aborted) {
      return { text: `Aborted (${name}).`, isError: true }
    }
    const out = await runWithSharedFileCreationGuard(name, args, ctx, (guardedCtx) =>
      DIRECT_SANDBOXED_TOOL_EXECUTORS[name](args, guardedCtx, secrets, liveBotToolsToken)
    )
    return name === 'run_shell' ? out : scrubDirectToolOutput(out, secrets)
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    return scrubDirectToolOutput({ text: `Error (${name}): ${msg}`, isError: true }, secrets)
  }
}
