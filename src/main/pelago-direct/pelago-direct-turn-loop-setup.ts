// Turn-loop initialization (policy resolution, context profile, tool mode notices) for Pelago Direct.
import type { ModelFabricSelectionRef } from '../../shared/model-fabric/model-fabric-identifiers'
import type {
  ModelFabricIrRequest,
  ModelFabricIrTool
} from '../model-fabric/model-fabric-ir-types'
import { prependDirectReferencePointerCards } from './pelago-direct-reference-tool'
import { readRememberedTurnRouting } from '../native-chat/agent-session-wire/journal-ingress/pelago-turn-routing-cache'
import { hasMatterOutsideToolGrant } from '../bots/pelago-org/pelago-matter-request-grants'
import { withDirectBotTokenSecret } from './pelago-direct-bot-token'
import { isHostControlledBrowserAvailable } from './pelago-direct-browser-port'
import { PELAGO_DIRECT_BROWSER_TOOLS, PELAGO_DIRECT_WEB_TOOLS } from '../pelago-tools'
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
import { followJoinedTools } from './pelago-direct-joined-tools'
import type { PelagoDirectMcpToolMeta } from './pelago-direct-mcp-schema'
import { resolveDirectLoopPolicySelection } from './pelago-direct-model-policy'
import { sanitizePelagoDirectEffortForModel } from './pelago-direct-session-options'
import { toolsForDirectMode } from './pelago-direct-tool-policy'
import type { PelagoDirectTurnParams } from './pelago-direct-turn-loop-helpers'

const CHAT_ONLY_FALLBACK_SYSTEM_HINT =
  'Native tool calling is disabled for the active model (chat-only mode). Answer directly without emitting tool calls.'
const HASHLINE_COMPACT_LOCAL_HINT =
  'For reliable file edits, call read_file(path=..., hashline: true) for LINE#HASH| anchors and apply changes via edit_file(path=..., hashline_edits=[...]).'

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

export async function enrichDirectTurnUserParts(
  params: PelagoDirectTurnParams
): Promise<PelagoDirectTurnParams['userParts']> {
  const allowedWorkspaceRoots = [
    params.launchDirectory,
    ...(params.writableAllowedDirs ?? []),
    ...(params.readonlyAllowedDirs ?? []),
    ...(params.readonlyAllowedWorkspaces?.map((w) => w.rootPath) ?? [])
  ].filter(Boolean)
  return prependDirectReferencePointerCards({
    sessionId: params.sessionId,
    messageId: params.turnScope.kind === 'turn' ? params.turnScope.turnItemId : params.sessionId,
    userParts: params.userParts,
    ctx: {
      sessionId: params.sessionId,
      launchDirectory: params.launchDirectory,
      allowedWorkspaceRoots,
      workspaceId: params.worktreeId ?? null,
      callerBotId: params.botId ?? null,
      actsForOwner: params.actsForOwner === true,
      vaultSecrets: params.vaultSecrets ?? []
    }
  }).catch(() => params.userParts)
}

export async function prepareDirectTurnLoopState(
  params: PelagoDirectTurnParams
): Promise<{ ok: true; state: PreparedDirectTurnLoopState } | { ok: false; errorMessage: string }> {
  const rawMax = params.maxIterations
  const maxIterations =
    rawMax !== undefined && Number.isFinite(rawMax)
      ? Math.max(1, Math.floor(rawMax))
      : Number.POSITIVE_INFINITY
  const secrets = [
    ...withDirectBotTokenSecret(params.vaultSecrets, params.botToolsToken, params.getBotToolsToken?.())
  ]
  const mcpTools = params.mcpTools ?? []
  const mcpToolMeta = params.mcpTools ? new Map(mcpTools.map((meta) => [meta.qualifiedName, meta])) : undefined
  const webAccessEnabled =
    (params.webAccessPolicy?.enabled ?? true) && params.actsForOwner !== false
  const hasWebMatterGrant = () =>
    params.actsForOwner !== false &&
    params.readOnlyMode === null &&
    Boolean(hasMatterOutsideToolGrant({ actorBotId: params.botId, sessionId: params.sessionId, targetKind: 'tool_web' }))
  const hasBrowserMatterGrant = () =>
    params.actsForOwner !== false &&
    params.readOnlyMode === null &&
    isHostControlledBrowserAvailable() &&
    Boolean(hasMatterOutsideToolGrant({ actorBotId: params.botId, sessionId: params.sessionId, targetKind: 'tool_browser' }))
  const initialWebEnabled = webAccessEnabled || hasWebMatterGrant()
  const hasControlledBrowser =
    params.hasControlledBrowser ?? ((webAccessEnabled && isHostControlledBrowserAvailable()) || hasBrowserMatterGrant())
  const vaultProxyEnabled =
    params.vaultProxyEnabled ??
    (params.actsForOwner === true && Boolean(params.resolveCallerVaultScope))
  const allAuthorizedTools = [
    ...toolsForDirectMode(
      params.readOnlyMode,
      params.interactionMode,
      mcpTools,
      params.collabTools ?? [],
      initialWebEnabled,
      vaultProxyEnabled,
      hasControlledBrowser
    )
  ]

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

  const takeInJoined = followJoinedTools({
    mcpTools,
    mcpSecrets: params.mcpSecrets ?? [],
    metaByName: mcpToolMeta ?? new Map(),
    authorized: allAuthorizedTools,
    secrets,
    controller: compactToolController
  })
  const getActiveTools = (disabled: boolean): readonly ModelFabricIrTool[] => {
    if (disabled) {
      return []
    }
    takeInJoined()
    const base = compactToolController ? compactToolController.getActiveTools() : allAuthorizedTools
    const extra: ModelFabricIrTool[] = []
    if (!initialWebEnabled && hasWebMatterGrant()) {
      for (const t of PELAGO_DIRECT_WEB_TOOLS) {
        if (!base.some((b) => b.name === t.name)) { extra.push(t) }
      }
    }
    if (!hasControlledBrowser && hasBrowserMatterGrant()) {
      for (const t of PELAGO_DIRECT_BROWSER_TOOLS) {
        if (!base.some((b) => b.name === t.name)) { extra.push(t) }
      }
    }
    return extra.length > 0 ? [...base, ...extra] : base
  }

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
