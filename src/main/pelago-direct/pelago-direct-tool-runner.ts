// Sandboxed executors for Pelago Direct file, search & shell tools (zero Electron / raw child_process).
import { unlink } from 'node:fs/promises'
import { writeFileDurable } from '../filesystem/durable-file-write'
import { assertLocalWriteTargetIsRegularFile } from '../filesystem/local-file-io/local-regular-file-read'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import {
  buildBoundedDirectDiff, buildDirectTmpWritePath, MAX_DIRECT_WRITE_FILE_BYTES,
  readDirectPriorForWrite, readDirectRegularTextFile, verifyDirectTargetBeforeMutate, type DirectToolDiff
} from './pelago-direct-file-io'
import { execDirectReadFile } from './pelago-direct-read-doc'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'
import { withDirectBotTokenSecret } from './pelago-direct-bot-token'
import { isSafeSingleStructuredWorkerCommand } from './pelago-direct-bot-report-command'
import { ensureSandboxedParentDir, resolveSandboxedDeletePath, resolveSandboxedWritePath } from './pelago-direct-path-sandbox'
import type { ModelFabricSelectionRef } from '../../shared/model-fabric/model-fabric-identifiers'
import type { NativeChatWebSearchResult } from '../../shared/native-chat/tools/native-chat-tool-identity'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import type { PelagoRoutableTier } from '../../shared/ztc-bots/pelago-model-registry-schema'
import type { PelagoVerifiedArtifact } from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import type { PelagoWebAccessPolicy } from '../../shared/ztc-bots/pelago-web-access-policy'
import type { RegisteredReadableWorkspace } from '../bots/pelago-registered-workspaces'
import type { ReadOnlySessionMode } from '../bots/bot-look-around-policy'
import type { ModelFabricRuntimeService } from '../model-fabric/model-fabric-runtime-service'
import type { ModelFabricIrImagePart } from '../model-fabric/model-fabric-ir-types'
import { execDirectControlledBrowserTool } from './pelago-direct-browser-executor'
import type { PelagoBrowserAuditMeta } from './pelago-direct-browser-governance'
import type { ControlledBrowserPinnedTargetExpectation } from './pelago-direct-browser-port'
import { execDirectExtractGrounded } from './pelago-direct-extract-tool'
import { execDirectGrep, execDirectListFiles } from './pelago-direct-search-tools'
import { runDirectSandboxedShell } from './pelago-direct-shell-runner'
import type { PelagoDirectToolName } from './pelago-direct-tool-definitions'
import { execDirectWebFetch, execDirectWebSearch } from './pelago-direct-web-executor'
import type { PelagoWebAuditMeta } from './pelago-direct-web-governance'
import {
  execDirectVaultHttpRequest,
  execDirectVaultListCredentials
} from './pelago-direct-vault-executor'
import type { PelagoVaultProxyAuditMeta } from './pelago-direct-vault-governance'
import type { PinnedVaultApprovalState } from './pelago-direct-vault-precheck'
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
  botId?: string
  actsForOwner?: boolean
  readOnlyMode?: ReadOnlySessionMode | null
  isStructuredWorkerSession?: boolean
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
  resolveCallerVaultScope?: () => Promise<VaultProxyCallerScope>
  readonlyAllowedDirs?: readonly string[]
  readonlyAllowedFiles?: readonly string[]
  writableAllowedDirs?: readonly string[]
  readonlyAllowedWorkspaces?: readonly RegisteredReadableWorkspace[]
  allowedTiers?: readonly PelagoRoutableTier[]
  activeSelection?: ModelFabricSelectionRef
  webAccessPolicy?: PelagoWebAccessPolicy
  modelFabricService?: Pick<ModelFabricRuntimeService, 'streamIr' | 'completeIrText' | 'store'>
  checkBudgetHardLocked?: () => Promise<string | null> | string | null
  saveVerifiedArtifact?: (artifact: PelagoVerifiedArtifact) => Promise<PelagoVerifiedArtifact>
  loadVerifiedArtifact?: (
    artifactId: string,
    caller: { botId?: string | null; sessionId: string; actsForOwner?: boolean; isStructuredWorkerSession?: boolean }
  ) => Promise<PelagoVerifiedArtifact | null>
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

async function execWriteFile(
  args: Record<string, unknown>,
  ctx: DirectToolRunContext
): Promise<DirectToolExecutionOutput> {
  const rawPath = requiredString(args, 'path')
  const content = requiredString(args, 'content')
  const byteLen = Buffer.byteLength(content, 'utf8')
  if (byteLen > MAX_DIRECT_WRITE_FILE_BYTES) {
    throw new Error(`write_file content exceeds ${MAX_DIRECT_WRITE_FILE_BYTES} bytes limit.`)
  }
  const { realRoot, targetPath, displayPath } = await resolveSandboxedWritePath(
    ctx.launchDirectory,
    rawPath,
    ctx.writableAllowedDirs?.length ? { writableAllowedDirs: ctx.writableAllowedDirs } : undefined
  )
  const fsTarget = windowsFsPath(targetPath)
  await ensureSandboxedParentDir(realRoot, fsTarget)
  await assertLocalWriteTargetIsRegularFile(fsTarget)
  const prior = await readDirectPriorForWrite(fsTarget, displayPath)
  ctx.signal?.throwIfAborted()
  await verifyDirectTargetBeforeMutate(realRoot, fsTarget)
  await writeFileDurable(buildDirectTmpWritePath(fsTarget), fsTarget, content)
  const diff =
    prior.status === 'opaque'
      ? undefined
      : buildBoundedDirectDiff(
          displayPath,
          prior.status === 'missing' ? '/dev/null' : `a/${displayPath}`,
          prior.status === 'text' ? prior.text : '',
          content
        )
  return {
    text: `${prior.status === 'missing' ? 'Created' : 'Wrote'} ${displayPath} (${byteLen} bytes).`,
    isError: false,
    ...(diff ? { diff } : {})
  }
}

async function execEditFile(
  args: Record<string, unknown>,
  ctx: DirectToolRunContext
): Promise<DirectToolExecutionOutput> {
  const rawPath = requiredString(args, 'path')
  const oldText = requiredString(args, 'old_text')
  const newText = requiredString(args, 'new_text')
  if (!oldText) {
    throw new Error('edit_file "old_text" must be non-empty.')
  }
  const replaceAll = args.replace_all === true
  const { realRoot, targetPath, displayPath } = await resolveSandboxedWritePath(
    ctx.launchDirectory,
    rawPath,
    ctx.writableAllowedDirs?.length ? { writableAllowedDirs: ctx.writableAllowedDirs } : undefined
  )
  const fsTarget = windowsFsPath(targetPath)
  const before = await readDirectRegularTextFile(fsTarget, displayPath)
  const firstIdx = before.indexOf(oldText)
  if (firstIdx === -1) {
    return { text: `edit_file failed: exact "old_text" not found in ${displayPath}.`, isError: true }
  }
  let count = 1
  let after: string
  if (replaceAll) {
    const parts = before.split(oldText)
    count = parts.length - 1
    after = parts.join(newText)
  } else {
    if (before.includes(oldText, firstIdx + oldText.length)) {
      return { text: `edit_file failed: "old_text" matched multiple locations in ${displayPath}; provide more context or set replace_all: true.`, isError: true }
    }
    after = `${before.slice(0, firstIdx)}${newText}${before.slice(firstIdx + oldText.length)}`
  }
  if (Buffer.byteLength(after, 'utf8') > MAX_DIRECT_WRITE_FILE_BYTES) {
    throw new Error(`edit_file result exceeds ${MAX_DIRECT_WRITE_FILE_BYTES} bytes limit.`)
  }
  ctx.signal?.throwIfAborted()
  await assertLocalWriteTargetIsRegularFile(fsTarget)
  await verifyDirectTargetBeforeMutate(realRoot, fsTarget)
  await writeFileDurable(buildDirectTmpWritePath(fsTarget), fsTarget, after)
  const diff = buildBoundedDirectDiff(displayPath, `a/${displayPath}`, before, after)
  return {
    text: `Edited ${displayPath} (${count} replacement${count === 1 ? '' : 's'}).`,
    isError: false,
    ...(diff ? { diff } : {})
  }
}

async function execDeleteFile(
  args: Record<string, unknown>,
  ctx: DirectToolRunContext
): Promise<DirectToolExecutionOutput> {
  const rawPath = requiredString(args, 'path')
  const { realRoot, targetPath, displayPath } = await resolveSandboxedDeletePath(
    ctx.launchDirectory,
    rawPath,
    ctx.writableAllowedDirs?.length ? { writableAllowedDirs: ctx.writableAllowedDirs } : undefined
  )
  const fsTarget = windowsFsPath(targetPath)
  ctx.signal?.throwIfAborted()
  await verifyDirectTargetBeforeMutate(realRoot, fsTarget)
  await unlink(fsTarget)
  return { text: `Deleted ${displayPath}.`, isError: false }
}

/** Dispatches a single sandboxed Pelago Direct non-question tool call safely. */
export async function executeDirectSandboxedTool(
  name: Exclude<PelagoDirectToolName, 'ask_user_question'>,
  args: Record<string, unknown>,
  ctx: DirectToolRunContext
): Promise<DirectToolExecutionOutput> {
  const liveBotToolsToken = ctx.getBotToolsToken ? ctx.getBotToolsToken() : ctx.botToolsToken
  const secrets = withDirectBotTokenSecret(ctx.vaultSecrets, ctx.botToolsToken, liveBotToolsToken)
  const scrubOut = (out: DirectToolExecutionOutput): DirectToolExecutionOutput => ({
    ...out,
    text: scrubDirectToolText(out.text, secrets),
    ...(out.untrustedSourceLabel
      ? { untrustedSourceLabel: scrubDirectToolText(out.untrustedSourceLabel, secrets) }
      : {}),
    ...(out.webSearchResults
      ? {
          webSearchResults: out.webSearchResults.map((r) => ({
            ...r,
            ...(r.title ? { title: scrubDirectToolText(r.title, secrets) } : {}),
            url: scrubDirectToolText(r.url, secrets)
          }))
        }
      : {}),
    ...(out.diff
      ? { diff: { path: scrubDirectToolText(out.diff.path, secrets), patch: scrubDirectToolText(out.diff.patch, secrets) } }
      : {})
  })
  try {
    if (ctx.signal?.aborted) {
      return { text: `Aborted (${name}).`, isError: true }
    }
    switch (name) {
      case 'read_file':
        return scrubOut(await execDirectReadFile(args, ctx))
      case 'list_files':
        return scrubOut(await execDirectListFiles(args, ctx))
      case 'grep':
        return scrubOut(await execDirectGrep(args, ctx))
      case 'write_file':
        return scrubOut(await execWriteFile(args, ctx))
      case 'edit_file':
        return scrubOut(await execEditFile(args, ctx))
      case 'delete_file':
        return scrubOut(await execDeleteFile(args, ctx))
      case 'extract_grounded':
        return scrubOut(await execDirectExtractGrounded(args, ctx))
      case 'web_search':
        return scrubOut(await execDirectWebSearch(args, ctx, secrets))
      case 'web_fetch':
        return scrubOut(await execDirectWebFetch(args, ctx, secrets))
      case 'vault_list_credentials':
        return scrubOut(await execDirectVaultListCredentials(ctx, secrets))
      case 'vault_http_request':
        return scrubOut(await execDirectVaultHttpRequest(args, ctx, secrets))
      case 'browser_open':
      case 'browser_snapshot':
      case 'browser_click':
      case 'browser_type':
      case 'browser_scroll':
      case 'browser_screenshot':
        return scrubOut(await execDirectControlledBrowserTool(name, args, ctx, secrets))
      case 'run_shell': {
        const command = requiredString(args, 'command')
        // Strip ambient Pelago RPC/CLI auth from non-orchestration shell commands inside isolated workers
        // so repo test/build scripts cannot read or abuse `orca_botcli_*` credentials.
        const stripAmbientOrcaAuth =
          ctx.isStructuredWorkerSession === true && !isSafeSingleStructuredWorkerCommand(command)
        const res = await runDirectSandboxedShell({
          launchDirectory: ctx.launchDirectory,
          sessionId: ctx.sessionId,
          spawnToken: ctx.spawnToken,
          botToolsToken: liveBotToolsToken,
          stripAmbientOrcaAuth,
          command,
          cwd: optionalString(args, 'cwd'),
          timeoutMs: optionalPositiveInt(args, 'timeout_ms'),
          signal: ctx.signal,
          baseEnv: ctx.baseEnv,
          vaultSecrets: secrets
        })
        return { text: res.combinedText, isError: res.isError }
      }
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    return scrubOut({ text: `Error (${name}): ${msg}`, isError: true })
  }
}
