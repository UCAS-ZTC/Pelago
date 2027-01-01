// Shared types and shared-deliverable path authorization helpers for Pelago Direct tool dispatch.
import type { AgentJournalTurnScope } from '../../shared/agent-session/journal/agent-session-journal-turn-scope'
import type { PelagoApprovalNotice } from '../../shared/agent-session/journal/pelago-approval-notice'
import type { BotAgent } from '../../shared/bot-types'
import type { ModelFabricSelectionRef } from '../../shared/model-fabric/model-fabric-identifiers'
import type { PelagoRoutableTier } from '../../shared/ztc-bots/pelago-model-registry-schema'
import type { PelagoVerifiedArtifact } from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import type { PelagoWebAccessPolicy } from '../../shared/ztc-bots/pelago-web-access-policy'
import type { ReadOnlySessionMode } from '../bots/bot-look-around-policy'
import type { RegisteredReadableWorkspace } from '../bots/pelago-registered-workspaces'
import type { VaultProxyCallerScope } from '../bots/pelago-vault/pelago-credential-vault-store'
import { untrustedContent } from '../../shared/quoted-text-fence'
import type {
  ModelFabricIrImagePart,
  ModelFabricIrPart
} from '../model-fabric/model-fabric-ir-types'
import type { ModelFabricRuntimeService } from '../model-fabric/model-fabric-runtime-service'
import type { PelagoDirectBackgroundJobRegistry } from './pelago-direct-background-promotion'
import type { PelagoDirectCollabServices } from './pelago-direct-collab-types'
import type { PelagoDirectCompactToolController } from './pelago-direct-compact-tools'
import { directFileToolPath, isDirectFileChangeTool } from './pelago-direct-file-write-tools'
import type { PelagoDirectMcpToolMeta } from './pelago-direct-mcp-schema'
import type { DirectMissingTools } from './pelago-direct-missing-tools'
import {
  boundUtf8HeadTail,
  buildDirectLlmToolText,
  DIRECT_LLM_RESULT_BYTES,
  scrubDirectToolText
} from './pelago-direct-output-sanitizer'
import { buildScrubbedLlmToolTextWithOverflow } from './pelago-direct-overflow-store'
import { gateToolResultImagesForVision } from './pelago-direct-vision-gate'
import type {
  DirectReadSandboxOptions,
  DirectWriteSandboxOptions
} from './pelago-direct-path-sandbox'
import type { PelagoDirectPromptRegistry } from './pelago-direct-prompt-registry'
import type { PelagoDirectSteeringQueue } from './pelago-direct-steering'
import type {
  PelagoDirectEventSink,
  PendingDirectToolCall
} from './pelago-direct-stream-iteration'
import type {
  PelagoDirectInteractionMode,
  PelagoDirectPermissionMode
} from './pelago-direct-tool-definitions'
import type { RtkFinopsRecorderTarget } from './pelago-direct-rtk-output-filter'
import { isAutoRunOrExecutableWriteTargetAsync } from '../bots/owner-named-places/owner-named-write-policy'
import {
  applyGrantedExternalAccess,
  resolveAllowedExternalOwnerWritePath
} from './pelago-direct-external-write-sandbox'
import {
  resolveAllowedExternalDeletePath,
  resolveAllowedExternalWritePath
} from './pelago-direct-writable-allowlist'

export { applyGrantedExternalAccess }

export type DirectToolDispatchContext = DirectReadSandboxOptions &
  DirectWriteSandboxOptions & {
    sessionId: string
    agent: BotAgent
    botId?: string
    initialBotId?: string | null
    isBotHomeSession?: boolean
    hasBoundPersona?: boolean
    isStructuredWorkerSession?: boolean
    /** Judged for an employee on another engine, which runs the action itself. */
    onOtherEngine?: boolean
    platform?: NodeJS.Platform
    actsForOwner?: boolean
    allowAutonomousA2a?: boolean
    sessionTempDirs?: readonly string[]
    canReadOwnAgentSession?: (targetSessionId: string) => boolean
    emitApprovalWaitNotice?: (message: string, approvalNotice?: PelagoApprovalNotice) => void
    pelagoDirectCollab?: PelagoDirectCollabServices
    worktreeId?: string | null
    spawnToken?: string
    botToolsToken?: string
    getBotToolsToken?: () => string | undefined
    launchDirectory: string
    turnId?: string
    turnScope: AgentJournalTurnScope
    permissionMode: PelagoDirectPermissionMode
    interactionMode: PelagoDirectInteractionMode
    readOnlyMode: ReadOnlySessionMode | null
    alwaysAllowed: Set<string>
    prompts: PelagoDirectPromptRegistry
    sink: PelagoDirectEventSink
    signal: AbortSignal
    secrets: readonly string[]
    resolveCallerVaultScope?: () => Promise<VaultProxyCallerScope>
    vaultProxyEnabled?: boolean
    allowedTiers?: readonly PelagoRoutableTier[]
    activeSelection?: ModelFabricSelectionRef
    supportsVision?: boolean
    imageOutputMode?: 'inline' | 'text-only-cli'
    invokedViaEmployeeCli?: boolean
    overflowBaseDir?: string
    webAccessPolicy?: PelagoWebAccessPolicy
    getWebAccessPolicy?: () => Promise<PelagoWebAccessPolicy>
    readonlyAllowedWorkspaces?: readonly RegisteredReadableWorkspace[]
    /** Host-provided local owner-registered project & worktree folders for read-only git/listing/search. */
    registeredProjectDirs?: readonly string[]
    baseEnv?: Readonly<Record<string, string | undefined>>
    modelFabricService?: Pick<ModelFabricRuntimeService, 'streamIr' | 'completeIrText' | 'store'>
    checkBudgetHardLocked?: () => Promise<string | null> | string | null
    saveVerifiedArtifact?: (artifact: PelagoVerifiedArtifact) => Promise<PelagoVerifiedArtifact>
    loadVerifiedArtifact?: (
      artifactId: string,
      caller: {
        botId?: string | null
        sessionId: string
        actsForOwner?: boolean
        isStructuredWorkerSession?: boolean
      }
    ) => Promise<PelagoVerifiedArtifact | null>
    mcpToolMeta?: ReadonlyMap<string, PelagoDirectMcpToolMeta>
    compactToolController?: PelagoDirectCompactToolController
    maxToolResultBytes?: number
    ptcNestingDepth?: number
    rtkOutputCompression?: boolean
    rtkFinopsLedger?: RtkFinopsRecorderTarget | null
    steering?: PelagoDirectSteeringQueue
    backgroundJobs?: PelagoDirectBackgroundJobRegistry
    isEnded?: () => boolean
    emitNotice?: (
      text: string,
      presentation?: 'turn-notice' | 'compaction',
      approvalNotice?: PelagoApprovalNotice
    ) => void
    /** The employee's tool servers that are not there, and trying one again. */
    missingTools?: DirectMissingTools
    callMcpTool?: (
      qualifiedName: string,
      args: Record<string, unknown>,
      signal: AbortSignal
    ) => Promise<{ text: string; isError: boolean }>
  }

export type DirectToolDispatchOutcome =
  | { kind: 'result'; part: ModelFabricIrPart }
  | { kind: 'interrupted' }

/** Resolves the host-backed predicate authorizing read-only `pelago agent read <id>` for this session. */
export function resolveOwnAgentReadCheck(
  ctx: Pick<
    DirectToolDispatchContext,
    'sessionId' | 'botId' | 'initialBotId' | 'canReadOwnAgentSession' | 'pelagoDirectCollab'
  >
): ((targetSessionId: string) => boolean) | undefined {
  if (ctx.canReadOwnAgentSession) {
    return ctx.canReadOwnAgentSession
  }
  const check = ctx.pelagoDirectCollab?.executionGovernance?.canReadOwnAgentSession
  if (!check) {
    return undefined
  }
  const callerBotId = ctx.botId ?? ctx.initialBotId ?? undefined
  return (targetSessionId) => check({ callerSessionId: ctx.sessionId, callerBotId, targetSessionId })
}

export async function resolveAuthorizedSharedDeliverableFlags(
  toolName: string,
  args: Record<string, unknown>,
  ctx: DirectToolDispatchContext
): Promise<{
  isAuthorizedSharedDeliverableWrite: boolean
  isAuthorizedSharedDeliverableMutation: boolean
  isAuthorizedExternalWrite: boolean
}> {
  const targetPath = directFileToolPath(toolName, args)
  if (!isDirectFileChangeTool(toolName) || ctx.isBotHomeSession !== true || ctx.actsForOwner !== true || targetPath.length === 0) {
    return { isAuthorizedSharedDeliverableWrite: false, isAuthorizedSharedDeliverableMutation: false, isAuthorizedExternalWrite: false }
  }
  const resolvedShared = ctx.writableAllowedDirs?.length
    ? toolName === 'delete_file'
      ? await resolveAllowedExternalDeletePath(targetPath, { writableAllowedDirs: ctx.writableAllowedDirs }).catch(() => null)
      : await resolveAllowedExternalWritePath(targetPath, { writableAllowedDirs: ctx.writableAllowedDirs }).catch(() => null)
    : null
  const isAuthorizedSharedDeliverableMutation = resolvedShared !== null
  const isAuthorizedExternalWrite =
    !isAuthorizedSharedDeliverableMutation &&
    toolName !== 'delete_file' &&
    Boolean(ctx.externalWriteScope) &&
    !(await isAutoRunOrExecutableWriteTargetAsync(targetPath)) &&
    (await resolveAllowedExternalOwnerWritePath(targetPath, ctx.externalWriteScope).catch(() => null)) !== null
  return {
    isAuthorizedSharedDeliverableMutation,
    isAuthorizedSharedDeliverableWrite: toolName !== 'delete_file' && isAuthorizedSharedDeliverableMutation,
    isAuthorizedExternalWrite
  }
}

export function makeDirectToolResult(
  call: PendingDirectToolCall,
  text: string,
  isError: boolean,
  secrets: readonly string[],
  images?: readonly ModelFabricIrImagePart[],
  maxBytes?: number
): Extract<DirectToolDispatchOutcome, { kind: 'result' }> {
  return {
    kind: 'result',
    part: {
      kind: 'tool_result',
      callId: call.callId,
      name: call.name,
      callKind: 'function',
      text: buildDirectLlmToolText(text, secrets, maxBytes),
      isError,
      ...(images?.length ? { images: [...images] } : {})
    }
  }
}

export async function makeDirectToolResultWithOverflow(
  call: PendingDirectToolCall,
  text: string,
  isError: boolean,
  ctx: Pick<DirectToolDispatchContext, 'sessionId' | 'secrets' | 'maxToolResultBytes' | 'supportsVision' | 'overflowBaseDir'>,
  images?: readonly ModelFabricIrImagePart[]
): Promise<DirectToolDispatchOutcome> {
  const gated =
    images?.length && ctx.supportsVision !== true
      ? gateToolResultImagesForVision({ text, images }, ctx.supportsVision, call.name)
      : { text, images }
  const overflowed = await buildScrubbedLlmToolTextWithOverflow({
    sessionId: ctx.sessionId,
    callId: call.callId,
    rawText: gated.text,
    vaultSecrets: ctx.secrets,
    maxBytes: ctx.maxToolResultBytes,
    overflowBaseDir: ctx.overflowBaseDir
  })
  return {
    kind: 'result',
    part: {
      kind: 'tool_result',
      callId: call.callId,
      name: call.name,
      callKind: 'function',
      text: overflowed.text,
      isError,
      ...(gated.images?.length ? { images: [...gated.images] } : {})
    }
  }
}

export function makeFencedUntrustedToolResult(
  call: PendingDirectToolCall,
  untrustedSourceLabel: string,
  rawText: string,
  isError: boolean,
  secrets: readonly string[],
  maxToolResultBytes?: number,
  images?: readonly ModelFabricIrImagePart[]
): DirectToolDispatchOutcome {
  // Scrub, collapse pathological `>` runs, and cap BEFORE wrapping so post-wrap clamping never breaks the fence.
  const scrubbed = scrubDirectToolText(rawText, secrets).replace(/>{32,}/g, '>>>')
  const resultCap = maxToolResultBytes ?? DIRECT_LLM_RESULT_BYTES
  const preCapped = boundUtf8HeadTail(scrubbed, Math.max(1_536, resultCap - 768)).text
  const fenced = untrustedContent(untrustedSourceLabel, preCapped)
  return {
    kind: 'result',
    part: {
      kind: 'tool_result',
      callId: call.callId,
      name: call.name,
      callKind: 'function',
      text: fenced,
      isError,
      ...(images?.length ? { images: [...images] } : {})
    }
  }
}

export async function makeFencedUntrustedToolResultWithOverflow(
  call: PendingDirectToolCall,
  untrustedSourceLabel: string,
  rawText: string,
  isError: boolean,
  ctx: Pick<DirectToolDispatchContext, 'sessionId' | 'secrets' | 'maxToolResultBytes' | 'supportsVision' | 'overflowBaseDir'>,
  images?: readonly ModelFabricIrImagePart[]
): Promise<DirectToolDispatchOutcome> {
  const gated =
    images?.length && ctx.supportsVision !== true
      ? gateToolResultImagesForVision({ text: rawText, images }, ctx.supportsVision, call.name)
      : { text: rawText, images }
  const scrubbed = scrubDirectToolText(gated.text, ctx.secrets).replace(/>{32,}/g, '>>>')
  const resultCap = ctx.maxToolResultBytes ?? DIRECT_LLM_RESULT_BYTES
  const overflowed = await buildScrubbedLlmToolTextWithOverflow({
    sessionId: ctx.sessionId,
    callId: call.callId,
    rawText: scrubbed,
    vaultSecrets: ctx.secrets,
    maxBytes: Math.max(1_536, resultCap - 768),
    overflowBaseDir: ctx.overflowBaseDir,
    untrustedSourceLabel
  })
  return {
    kind: 'result',
    part: {
      kind: 'tool_result',
      callId: call.callId,
      name: call.name,
      callKind: 'function',
      text: untrustedContent(untrustedSourceLabel, overflowed.text),
      isError,
      ...(gated.images?.length ? { images: [...gated.images] } : {})
    }
  }
}
