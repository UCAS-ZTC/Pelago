// Shared types and shared-deliverable path authorization helpers for Pelago Direct tool dispatch.
import type { AgentJournalTurnScope } from '../../shared/agent-session/journal/agent-session-journal-turn-scope'
import type { BotAgent } from '../../shared/bot-types'
import type { ModelFabricSelectionRef } from '../../shared/model-fabric/model-fabric-identifiers'
import type { PelagoRoutableTier } from '../../shared/ztc-bots/pelago-model-registry-schema'
import type { PelagoVerifiedArtifact } from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import type { PelagoWebAccessPolicy } from '../../shared/ztc-bots/pelago-web-access-policy'
import type { ReadOnlySessionMode } from '../bots/bot-look-around-policy'
import type { RegisteredReadableWorkspace } from '../bots/pelago-registered-workspaces'
import type { VaultProxyCallerScope } from '../bots/pelago-vault/pelago-credential-vault-store'
import type { ModelFabricIrPart } from '../model-fabric/model-fabric-ir-types'
import type { ModelFabricRuntimeService } from '../model-fabric/model-fabric-runtime-service'
import type { PelagoDirectCollabServices } from './pelago-direct-collab-types'
import type { PelagoDirectCompactToolController } from './pelago-direct-compact-tools'
import type { PelagoDirectMcpToolMeta } from './pelago-direct-mcp-schema'
import type {
  DirectReadSandboxOptions,
  DirectWriteSandboxOptions
} from './pelago-direct-path-sandbox'
import type { PelagoDirectPromptRegistry } from './pelago-direct-prompt-registry'
import type { PelagoDirectEventSink } from './pelago-direct-stream-iteration'
import type {
  PelagoDirectInteractionMode,
  PelagoDirectPermissionMode
} from './pelago-direct-tool-definitions'
import {
  resolveAllowedExternalDeletePath,
  resolveAllowedExternalWritePath
} from './pelago-direct-writable-allowlist'

export type DirectToolDispatchContext = DirectReadSandboxOptions &
  DirectWriteSandboxOptions & {
    sessionId: string
    agent: BotAgent
    botId?: string
    initialBotId?: string | null
    isBotHomeSession?: boolean
    hasBoundPersona?: boolean
    isStructuredWorkerSession?: boolean
    actsForOwner?: boolean
    allowAutonomousA2a?: boolean
    emitApprovalWaitNotice?: (message: string) => void
    pelagoDirectCollab?: PelagoDirectCollabServices
    worktreeId?: string | null
    spawnToken?: string
    botToolsToken?: string
    getBotToolsToken?: () => string | undefined
    launchDirectory: string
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
    webAccessPolicy?: PelagoWebAccessPolicy
    getWebAccessPolicy?: () => Promise<PelagoWebAccessPolicy>
    readonlyAllowedWorkspaces?: readonly RegisteredReadableWorkspace[]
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
    callMcpTool?: (
      qualifiedName: string,
      args: Record<string, unknown>,
      signal: AbortSignal
    ) => Promise<{ text: string; isError: boolean }>
  }

export type DirectToolDispatchOutcome =
  | { kind: 'result'; part: ModelFabricIrPart }
  | { kind: 'interrupted' }

export async function resolveAuthorizedSharedDeliverableFlags(
  toolName: string,
  args: Record<string, unknown>,
  ctx: DirectToolDispatchContext
): Promise<{
  isAuthorizedSharedDeliverableWrite: boolean
  isAuthorizedSharedDeliverableMutation: boolean
}> {
  if (
    (toolName !== 'write_file' && toolName !== 'edit_file' && toolName !== 'delete_file') ||
    ctx.isBotHomeSession !== true ||
    ctx.actsForOwner !== true ||
    !ctx.writableAllowedDirs?.length ||
    typeof args.path !== 'string' ||
    args.path.trim().length === 0
  ) {
    return {
      isAuthorizedSharedDeliverableWrite: false,
      isAuthorizedSharedDeliverableMutation: false
    }
  }
  const resolvedShared =
    toolName === 'delete_file'
      ? await resolveAllowedExternalDeletePath(args.path.trim(), {
          writableAllowedDirs: ctx.writableAllowedDirs
        }).catch(() => null)
      : await resolveAllowedExternalWritePath(args.path.trim(), {
          writableAllowedDirs: ctx.writableAllowedDirs
        }).catch(() => null)
  const isAuthorizedSharedDeliverableMutation = resolvedShared !== null
  return {
    isAuthorizedSharedDeliverableMutation,
    isAuthorizedSharedDeliverableWrite:
      toolName !== 'delete_file' && isAuthorizedSharedDeliverableMutation
  }
}
