// Turn-loop initialization (policy resolution, context profile, tool mode notices) for Pelago Direct.
import type { ModelFabricSelectionRef } from '../../shared/model-fabric/model-fabric-identifiers'
import type {
  ModelFabricIrRequest,
  ModelFabricIrTool
} from '../model-fabric/model-fabric-ir-types'
import { readRememberedTurnRouting } from '../native-chat/agent-session-wire/journal-ingress/pelago-turn-routing-cache'
import { withDirectBotTokenSecret } from './pelago-direct-bot-token'
import { isHostControlledBrowserAvailable } from './pelago-direct-browser-port'
import {
  createCompactToolController,
  type PelagoDirectCompactToolController
} from './pelago-direct-compact-tools'
import {
  parseDirectReasoningEffort,
  resolveDirectContextProfile,
  shouldEnableCompactToolsMode,
  type DirectModelContextProfile
} from './pelago-direct-context-usage'
import {
  claimSessionModeNoticeOnce,
  isModelToolsKnownUnsupported
} from './pelago-direct-error-recovery'
import type { PelagoDirectMcpToolMeta } from './pelago-direct-mcp-schema'
import { resolveDirectLoopPolicySelection } from './pelago-direct-model-policy'
import { sanitizePelagoDirectEffortForModel } from './pelago-direct-session-options'
import { toolsForDirectMode } from './pelago-direct-tool-policy'
import type { PelagoDirectTurnParams } from './pelago-direct-turn-loop-helpers'

const CHAT_ONLY_FALLBACK_SYSTEM_HINT =
  'Native tool calling is disabled for the active model (chat-only mode). Answer directly without emitting tool calls.'
const HASHLINE_COMPACT_LOCAL_HINT =
  'For reliable file edits, call read_file(path=..., hashline: true) for LINE#HASH| anchors and apply changes via edit_file(path=..., hashline_edits=[...]).'

function formatCompactWindowLabel(tokens: number): string {
  if (tokens >= 1_000_000) {
    if (tokens % 1_000_000 === 0) {
      return `${tokens / 1_000_000}M`
    }
    return tokens % 1_048_576 === 0
      ? `${tokens / 1_048_576}M`
      : `${Math.round((tokens / 1_000_000) * 10) / 10}M`
  }
  if (tokens >= 1_000) {
    if (tokens % 1_000 === 0) {
      return `${tokens / 1_000}K`
    }
    return tokens % 1024 === 0 ? `${tokens / 1024}K` : `${Math.round(tokens / 1_000)}K`
  }
  return String(Math.floor(tokens))
}

export type PreparedDirectTurnLoopState = {
  maxIterations: number
  secrets: readonly string[]
  mcpToolMeta?: Map<string, PelagoDirectMcpToolMeta>
  activeSelection: ModelFabricSelectionRef
  activeExplicit?: boolean
  reasoningEffort: ModelFabricIrRequest['reasoningEffort']
  contextProfile: DirectModelContextProfile
  toolsDisabled: boolean
  compactToolController?: PelagoDirectCompactToolController
  rememberedRouting: ReturnType<typeof readRememberedTurnRouting>
  getActiveTools: (disabled: boolean) => readonly ModelFabricIrTool[]
  buildSystemForState: (disabled: boolean) => string[]
}

export async function prepareDirectTurnLoopState(
  params: PelagoDirectTurnParams,
  defaultMaxIterations: number
): Promise<{ ok: true; state: PreparedDirectTurnLoopState } | { ok: false; errorMessage: string }> {
  const rawMax = params.maxIterations
  const maxIterations =
    rawMax !== undefined && Number.isFinite(rawMax)
      ? Math.max(1, Math.floor(rawMax))
      : defaultMaxIterations
  const secrets = withDirectBotTokenSecret(
    params.vaultSecrets,
    params.botToolsToken,
    params.getBotToolsToken?.()
  )
  const mcpTools = params.mcpTools ?? []
  const mcpToolMeta =
    mcpTools.length > 0 ? new Map(mcpTools.map((meta) => [meta.qualifiedName, meta])) : undefined
  const webAccessEnabled =
    (params.webAccessPolicy?.enabled ?? true) && params.actsForOwner !== false
  const hasControlledBrowser =
    params.hasControlledBrowser ?? (webAccessEnabled && isHostControlledBrowserAvailable())
  const vaultProxyEnabled =
    params.vaultProxyEnabled ??
    (params.actsForOwner === true && Boolean(params.resolveCallerVaultScope))
  const allAuthorizedTools = toolsForDirectMode(
    params.readOnlyMode,
    params.interactionMode,
    mcpTools,
    params.collabTools ?? [],
    webAccessEnabled,
    vaultProxyEnabled,
    hasControlledBrowser
  )

  const policyCheck = await resolveDirectLoopPolicySelection(params, secrets)
  if (!policyCheck.ok) {
    return { ok: false, errorMessage: policyCheck.error }
  }
  const { selection: activeSelection, explicitSelection: activeExplicit } = policyCheck
  const effectiveEffortStr = sanitizePelagoDirectEffortForModel(
    activeSelection.modelId,
    params.reasoningEffort,
    activeSelection.providerId
  )
  const reasoningEffort = parseDirectReasoningEffort(effectiveEffortStr)

  const contextProfile =
    params.contextProfile ??
    (await resolveDirectContextProfile(
      activeSelection.providerId,
      activeSelection.modelId,
      params.modelFabricService.store
    ))
  const toolsDisabled =
    params.toolsDisabled === true ||
    contextProfile.supportsTools === false ||
    (contextProfile.supportsTools !== true &&
      isModelToolsKnownUnsupported(activeSelection.providerId, activeSelection.modelId))
  if (
    toolsDisabled &&
    allAuthorizedTools.length > 0 &&
    claimSessionModeNoticeOnce(
      params.sessionId,
      activeSelection.providerId,
      activeSelection.modelId,
      'chat-only'
    )
  ) {
    params.emitNotice?.(
      `Model "${activeSelection.modelId}" is configured or detected as chat-only (no native tool calling). Running without workspace/web tools.`
    )
  }

  const compactToolsActive =
    !toolsDisabled && shouldEnableCompactToolsMode(contextProfile, allAuthorizedTools.length)
  const compactToolController =
    params.compactToolController ??
    (compactToolsActive ? createCompactToolController(allAuthorizedTools) : undefined)
  if (
    compactToolController &&
    compactToolController.getDeferredCategories().length > 0 &&
    claimSessionModeNoticeOnce(
      params.sessionId,
      activeSelection.providerId,
      activeSelection.modelId,
      'compact-tools'
    )
  ) {
    const compactReason = contextProfile.compactToolsMode
      ? `${formatCompactWindowLabel(contextProfile.contextWindowTokens)} context`
      : `${compactToolController.totalAuthorizedToolCount} tools available`
    params.emitNotice?.(
      `Compact tool mode enabled for ${activeSelection.modelId} (${compactReason}): loaded ${compactToolController.initialToolCount} core tools with on-demand expansion.`
    )
  }

  const getActiveTools = (disabled: boolean): readonly ModelFabricIrTool[] =>
    disabled
      ? []
      : compactToolController
        ? compactToolController.getActiveTools()
        : allAuthorizedTools

  const preferHashlineGuidance =
    !toolsDisabled &&
    params.interactionMode === 'default' &&
    params.readOnlyMode === null &&
    (compactToolsActive ||
      contextProfile.compactToolsMode ||
      contextProfile.isLocalProvider ||
      contextProfile.isOllamaEndpoint)
  const buildSystemForState = (disabled: boolean): string[] => {
    if (disabled) {
      return params.systemPrompts.some((s) => s.includes('chat-only mode'))
        ? [...params.systemPrompts]
        : [...params.systemPrompts, CHAT_ONLY_FALLBACK_SYSTEM_HINT]
    }
    if (preferHashlineGuidance && !params.systemPrompts.some((s) => s.includes('hashline_edits'))) {
      return [...params.systemPrompts, HASHLINE_COMPACT_LOCAL_HINT]
    }
    return [...params.systemPrompts]
  }

  const rememberedRouting = readRememberedTurnRouting(
    params.sessionId,
    params.fence ?? 0,
    params.agent
  )

  return {
    ok: true,
    state: {
      maxIterations,
      secrets,
      mcpToolMeta,
      activeSelection,
      activeExplicit,
      reasoningEffort,
      contextProfile,
      toolsDisabled,
      compactToolController,
      rememberedRouting,
      getActiveTools,
      buildSystemForState
    }
  }
}
