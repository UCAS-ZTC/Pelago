// Pure turn/tool-assembly and live-accessor helpers extracted from `pelago-direct-session-turn.ts`.
import type { Bot } from '../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../shared/ztc-bots/pelago-department-schema'
import { effectiveBotAuthority } from '../../shared/ztc-bots/pelago-org-authority'
import { listSubtreeBotIds } from '../../shared/ztc-bots/pelago-org-tree'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import type { PelagoWebAccessPolicy } from '../../shared/ztc-bots/pelago-web-access-policy'
import { resolveEffectiveWebAccessPolicy } from '../../shared/ztc-bots/pelago-web-access-policy'
import { readZtcSharedDefaults } from '../bots/ztc-shared/ztc-shared-defaults-and-skills'
import { resolveBotPromptCapabilities } from '../bots/bot-prompt-capabilities'
import type { ModelFabricRuntimeService } from '../model-fabric/model-fabric-runtime-service'
import { resolveStructuredWorkerIdentityForSession } from '../runtime/orchestration/terminal-authority/structured-sessions/structured-worker-authority'
import { resolveLiveDirectBotToolsToken } from './pelago-direct-bot-token'
import { isHostControlledBrowserAvailable } from './pelago-direct-browser-port'
import { selectDirectCollabToolsForSession } from './pelago-direct-collab-tool-defs'
import { createCompactToolController } from './pelago-direct-compact-tools'
import { restoreLoadedTools } from './pelago-direct-loaded-tools-restore'
import {
  computeDirectContextBudget,
  resolveStandingInstructionsMaxBytes
} from './pelago-direct-context-budget'
import {
  COMPACT_TOOLS_CONTEXT_THRESHOLD_TOKENS,
  resolveDirectContextProfile,
  shouldEnableCompactToolsMode
} from './pelago-direct-context-usage'
import { isModelToolsKnownUnsupported } from './pelago-direct-error-recovery'
import { resolveLiveDirectPermissionMode } from './pelago-direct-local-commands'
import type { PelagoDirectMcpToolMeta } from './pelago-direct-mcp-schema'
import type { RunPelagoDirectSessionTurnParams } from './pelago-direct-session-types'
import { toolsForDirectMode } from './pelago-direct-tool-policy'
import { noteSessionTurn } from './pelago-direct-turn-external-reads'
import { buildDirectTurnSystemPrompts } from './pelago-direct-turn-prompts'

export function resolveTurnIdentityAndAuthority(args: RunPelagoDirectSessionTurnParams) {
  noteSessionTurn(args.sessionId, args.turnId)
  const sessionBotToken = args.botToolsToken?.trim() || undefined
  const liveBot = args.readBot ? args.readBot() : args.bot
  const isBotHomeSession = args.isBotHomeSession ?? (liveBot !== null && args.initialBotId !== null)
  const hasBoundPersona = Boolean(args.readRecord?.()?.personaBotId)
  const personaUnavailable =
    !isBotHomeSession && hasBoundPersona && (liveBot === null || liveBot.paused)
  const isStructuredWorkerSession =
    !personaUnavailable &&
    (args.isActiveStructuredWorkerSession
      ? args.isActiveStructuredWorkerSession(args.sessionId)
      : resolveStructuredWorkerIdentityForSession(args.sessionId, null) !== null)
  return {
    sessionBotToken,
    liveBot,
    isBotHomeSession,
    hasBoundPersona,
    personaUnavailable,
    isStructuredWorkerSession
  }
}

export function createTurnLiveAccessors(input: {
  args: RunPelagoDirectSessionTurnParams
  liveBot: Bot | null
  isBotHomeSession: boolean
  hasBoundPersona: boolean
  personaUnavailable: boolean
  isStructuredWorkerSession: boolean
  actsForOwner: boolean
  governancePolicy: PelagoGovernancePolicy
  sessionBotToken?: string
}) {
  const {
    args,
    liveBot,
    isBotHomeSession,
    hasBoundPersona,
    personaUnavailable,
    isStructuredWorkerSession,
    actsForOwner,
    governancePolicy,
    sessionBotToken
  } = input
  const readEffectiveActsForOwner = () =>
    actsForOwner && (args.readActsForOwner ? args.readActsForOwner() : true)
  const getBotToolsToken =
    sessionBotToken && isBotHomeSession
      ? () =>
          resolveLiveDirectBotToolsToken({
            sessionBotToken,
            initialBotId: args.initialBotId,
            readBot: args.readBot,
            fallbackBot: args.bot,
            readActsForOwner: readEffectiveActsForOwner
          })
      : undefined
  const computeAllowAutonomousA2a = (targetBot: Bot | null): boolean => {
    if (targetBot === null) {
      return !isBotHomeSession && !hasBoundPersona
    }
    if (targetBot.paused) {
      return false
    }
    const auth = effectiveBotAuthority(targetBot, governancePolicy)
    return auth.manageSubordinates || auth.manageSharedHub
  }
  const readLiveWebAccessPolicy = async (): Promise<PelagoWebAccessPolicy> => {
    const scopedBot = !personaUnavailable ? (args.readBot ? args.readBot() : args.bot) : null
    if (args.pelagoDirectCollab?.readWebAccessPolicy) {
      return args.pelagoDirectCollab
        .readWebAccessPolicy(scopedBot)
        .catch(() => ({ enabled: false, allowedDomains: [], blockedDomains: [] }))
    }
    return readZtcSharedDefaults()
      .then((defaults) => resolveEffectiveWebAccessPolicy(defaults, scopedBot))
      .catch(() => ({ enabled: false, allowedDomains: [], blockedDomains: [] }))
  }
  return {
    readEffectiveActsForOwner,
    getBotToolsToken,
    readLiveWebAccessPolicy,
    allowAutonomousA2a: computeAllowAutonomousA2a(liveBot),
    getAllowAutonomousA2a: () =>
      computeAllowAutonomousA2a(args.readBot ? args.readBot() : args.bot),
    getIsStructuredWorkerSession: () => {
      const currentBot = args.readBot ? args.readBot() : args.bot
      if (!isBotHomeSession && hasBoundPersona && (currentBot === null || currentBot.paused)) {
        return false
      }
      return args.isActiveStructuredWorkerSession
        ? args.isActiveStructuredWorkerSession(args.sessionId)
        : isStructuredWorkerSession
    },
    getActsForOwner: () => {
      if (!actsForOwner) {
        return false
      }
      const currentBot = args.readBot ? args.readBot() : args.bot
      if ((isBotHomeSession || hasBoundPersona) && currentBot === null) {
        return false
      }
      const liveOwner = args.readActsForOwner
        ? args.readActsForOwner()
        : !isBotHomeSession && currentBot === null
      return liveOwner && (!currentBot || !currentBot.paused)
    },
    permissionMode: personaUnavailable
      ? ('ask' as const)
      : resolveLiveDirectPermissionMode({
          permissionChoice: args.permissionChoice,
          readActsForOwner: () => actsForOwner,
          fallbackBot: isBotHomeSession ? liveBot : null
        }),
    getPermissionMode: () => {
      if (!isBotHomeSession && args.readRecord?.()?.personaBotId) {
        const curPersona = args.readBot ? args.readBot() : args.bot
        if (!curPersona || curPersona.paused) {
          return 'ask' as const
        }
      }
      return resolveLiveDirectPermissionMode({
        permissionChoice: args.permissionChoice,
        getPermissionChoice: args.getPermissionChoice,
        readActsForOwner: readEffectiveActsForOwner,
        readBot: isBotHomeSession ? args.readBot : undefined,
        fallbackBot: isBotHomeSession ? args.bot : null
      })
    }
  }
}

export async function assembleTurnToolsAndBudget(input: {
  args: RunPelagoDirectSessionTurnParams
  selection: { providerId: string; modelId: string }
  modelFabricService: ModelFabricRuntimeService
  mcpTools: readonly PelagoDirectMcpToolMeta[]
  /** Tool servers that are not there; one may join while the turn runs. */
  missingServers?: readonly string[]
  webAccessPolicy: PelagoWebAccessPolicy
  governancePolicy: PelagoGovernancePolicy
  liveBot: Bot | null
  isBotHomeSession: boolean
  hasBoundPersona: boolean
  personaUnavailable: boolean
  actsForOwner: boolean
  liveStandingInstructions: string | null
}) {
  const { args, selection, modelFabricService, mcpTools, webAccessPolicy, governancePolicy } = input
  const rawContextProfile = await resolveDirectContextProfile(
    selection.providerId,
    selection.modelId,
    modelFabricService.store
  )
  const narrowedWindow =
    args.effectiveWindowCapTokens &&
    args.effectiveWindowCapTokens < rawContextProfile.contextWindowTokens
      ? Math.max(2_048, Math.floor(args.effectiveWindowCapTokens))
      : rawContextProfile.contextWindowTokens
  const contextProfile =
    narrowedWindow < rawContextProfile.contextWindowTokens
      ? {
          ...rawContextProfile,
          contextWindowTokens: narrowedWindow,
          compactToolsMode:
            rawContextProfile.compactToolsMode ||
            narrowedWindow <= COMPACT_TOOLS_CONTEXT_THRESHOLD_TOKENS
        }
      : rawContextProfile
  const hasExposedMcp = args.interactionMode === 'default' && mcpTools.length + (input.missingServers?.length ?? 0) > 0
  const hasWebAccess = webAccessPolicy.enabled && args.readOnlyMode === null && input.actsForOwner
  const hasVaultProxy =
    args.readOnlyMode === null && input.actsForOwner && !input.personaUnavailable
  const hasControlledBrowser = hasWebAccess && isHostControlledBrowserAvailable()
  let hasSubordinates: boolean | undefined
  let departments: readonly PelagoDepartmentRecord[] = []
  if (input.liveBot && input.isBotHomeSession && args.listBots) {
    departments = (await args.listDepartments?.().catch(() => [])) ?? []
    hasSubordinates = listSubtreeBotIds(args.listBots(), input.liveBot.id, departments).length > 0
  }
  const promptCaps = input.liveBot
    ? await resolveBotPromptCapabilities({ bot: input.liveBot, departments }).catch(() => undefined)
    : undefined
  const isAutomationRunSession =
    args.pelagoDirectCollab?.isAutomationRunSession?.(args.sessionId) === true
  const collabTools = selectDirectCollabToolsForSession({
    bot: input.liveBot,
    isBotHomeSession: input.isBotHomeSession,
    hasBoundPersona: input.hasBoundPersona,
    actsForOwner: input.actsForOwner,
    hasCollabServices: Boolean(args.pelagoDirectCollab),
    policy: governancePolicy,
    readOnlyMode: args.readOnlyMode,
    interactionMode: args.interactionMode,
    // A record that can't be read must not take the tool away.
    hasChatApp: (await args.pelagoDirectCollab?.hasChatApp?.().catch(() => true)) ?? true,
    isAutomationRunSession,
    ...(hasSubordinates !== undefined ? { hasSubordinates } : {})
  })
  const allAuthorizedTools = toolsForDirectMode(
    args.readOnlyMode,
    args.interactionMode,
    hasExposedMcp ? mcpTools : [],
    collabTools,
    hasWebAccess,
    hasVaultProxy,
    hasControlledBrowser
  )
  const toolsDisabled =
    contextProfile.supportsTools === false ||
    (contextProfile.supportsTools !== true &&
      isModelToolsKnownUnsupported(selection.providerId, selection.modelId))
  const compactToolsActive =
    !toolsDisabled && shouldEnableCompactToolsMode(contextProfile, allAuthorizedTools.length)
  if (compactToolsActive) {
    await restoreLoadedTools(args.unlockedCompactTools, args.reads(), args.controller.signal)
  }
  const unlockedCompactTools = isAutomationRunSession
    ? new Set([...(args.unlockedCompactTools ?? []), 'run_result'])
    : args.unlockedCompactTools
  const compactToolController = compactToolsActive
    ? createCompactToolController(allAuthorizedTools, unlockedCompactTools, hasExposedMcp ? input.missingServers : [])
    : undefined
  const activeTurnTools = toolsDisabled
    ? []
    : compactToolController
      ? compactToolController.getActiveTools()
      : allAuthorizedTools
  const hasA2aCollab = allAuthorizedTools.some(
    (tool) => tool.name === 'a2a_list_peers' || tool.name === 'a2a_delegate'
  )
  const preferHashlineEditing =
    compactToolsActive ||
    contextProfile.compactToolsMode ||
    contextProfile.isLocalProvider ||
    contextProfile.isOllamaEndpoint
  const systemPrompts = buildDirectTurnSystemPrompts({
    hasExposedMcp,
    hasWebAccess,
    hasControlledBrowser,
    hasVaultProxy,
    hasSavedServices: promptCaps?.hasSavedServices,
    hasA2aCollab,
    hasA2aPeers: promptCaps?.hasA2aPeers,
    interactionMode: args.interactionMode,
    liveStandingInstructions: input.liveStandingInstructions,
    compactMode: compactToolsActive,
    preferHashlineEditing,
    // Keep deferred category list immutable across turns so Turn 2+ system prompt never busts Prompt Cache.
    deferredToolCategories: compactToolController?.getInitialDeferredCategories(),
    maxStandingBytes: resolveStandingInstructionsMaxBytes(contextProfile.contextWindowTokens),
    toolsDisabled
  })
  const contextBudget = computeDirectContextBudget({
    contextWindowTokens: contextProfile.contextWindowTokens,
    systemPrompts,
    tools: activeTurnTools
  })
  return {
    contextProfile,
    hasExposedMcp,
    hasControlledBrowser,
    hasVaultProxy,
    collabTools,
    toolsDisabled,
    compactToolController,
    systemPrompts,
    contextBudget
  }
}
