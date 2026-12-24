// Executes and settles one Pelago Direct turn row (`running` -> `completed` | `interrupted`).
import type { AgentSessionContextUsage } from '../../shared/agent-session/conversation-context/agent-session-context-usage'
import type { AgentSessionFailureFact } from '../../shared/agent-session/failures/agent-session-failure'
import type { NativeChatBlock } from '../../shared/native-chat/native-chat-types'
import { resolveEffectiveWebAccessPolicy } from '../../shared/ztc-bots/pelago-web-access-policy'
import { effectiveBotAuthority } from '../../shared/ztc-bots/pelago-org-authority'
import { readCompanyModelPolicy } from '../bots/pelago-model-routing/pelago-model-registry-store'
import { readZtcSharedDefaults } from '../bots/ztc-shared/ztc-shared-defaults-and-skills'
import { getHostModelFabricService } from '../model-fabric/model-fabric-runtime-service'
import { isHostControlledBrowserAvailable } from './pelago-direct-browser-port'
import {
  MAX_DIRECT_IMAGES_PER_TURN,
  resolveDirectUserMessageParts
} from './pelago-direct-attachments'
import {
  replayJournalToIrMessagesWithMeta,
  scrubReplayedIrMessages
} from './pelago-direct-journal-replay'
import { sanitizeMcpSingleLineLabel } from './pelago-direct-mcp-schema'
import { createDirectTurnVaultScopeResolver } from './pelago-direct-mcp-vault-scope'
import { collectActiveModelFabricVaultSecrets } from './pelago-direct-model-catalog'
import {
  enforcePelagoDirectModelPolicy,
  resolveCompanyAllowedTiers
} from './pelago-direct-model-policy'
import { resolveLiveDirectBotToolsToken, withDirectBotTokenSecret } from './pelago-direct-bot-token'
import {
  createDirectTurnNoticeEmitter,
  resolveLiveDirectPermissionMode,
  resolveTurnDepartments,
  resolveTurnReadonlyAttachedFiles,
  settlePelagoDirectTurn
} from './pelago-direct-local-commands'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'
import {
  buildDirectBudgetCheck, buildDirectProviderHandleLink, extractDirectUserText, rejectDirectDispatch
} from './pelago-direct-session-turn-helpers'
import { resolveStructuredWorkerIdentityForSession } from '../runtime/orchestration/terminal-authority/structured-sessions/structured-worker-authority'
import { selectDirectCollabToolsForSession } from './pelago-direct-collab-tool-defs'
import { createCompactToolController } from './pelago-direct-compact-tools'
import {
  computeDirectContextBudget,
  resolveStandingInstructionsMaxBytes
} from './pelago-direct-context-budget'
import { resolveDirectContextProfile } from './pelago-direct-context-usage'
import {
  ensureUnsupportedToolsCacheLoaded,
  isModelToolsKnownUnsupported
} from './pelago-direct-error-recovery'
import { toolsForDirectMode } from './pelago-direct-tool-policy'
import type { RunPelagoDirectSessionTurnParams } from './pelago-direct-session-types'
import { buildDirectTurnSystemPrompts, resolveDirectTurnAccessSnapshot } from './pelago-direct-turn-prompts'
import { runPelagoDirectTurnLoop } from './pelago-direct-turn-loop'

export { buildDirectProviderHandleLink, extractDirectUserText, rejectDirectDispatch, type RunPelagoDirectSessionTurnParams }

/** Replays journal history, resolves attachments, enforces budgets & MCP diagnostics, runs the loop, and settles `turn`. */
export async function executePelagoDirectSessionTurn(
  args: RunPelagoDirectSessionTurnParams
): Promise<void> {
  let outcome: 'completed' | 'interrupted' | 'failed' = 'failed'
  let errorMessage: string | undefined
  let failure: AgentSessionFailureFact | undefined
  let contextUsage: AgentSessionContextUsage | undefined
  let vaultSecrets: readonly string[] = []
  let mcpPrepared = false
  try {
    const sessionBotToken = args.botToolsToken?.trim() || undefined
    vaultSecrets = withDirectBotTokenSecret(
      await collectActiveModelFabricVaultSecrets(),
      sessionBotToken
    )
    const liveBot = args.readBot ? args.readBot() : args.bot
    const isBotHomeSession =
      args.isBotHomeSession ?? (liveBot !== null && args.initialBotId !== null)
    const hasBoundPersona = Boolean(args.readRecord?.()?.personaBotId)
    const personaUnavailable =
      !isBotHomeSession && hasBoundPersona && (liveBot === null || liveBot.paused)
    const isStructuredWorkerSession =
      !personaUnavailable &&
      (args.isActiveStructuredWorkerSession
        ? args.isActiveStructuredWorkerSession(args.sessionId)
        : resolveStructuredWorkerIdentityForSession(args.sessionId, null) !== null)
    // Fail closed for bot-home sessions when readActsForOwner is not wired OR when turn-level botTurnFor is non-owner.
    const conversationActsForOwner = args.readActsForOwner
      ? args.readActsForOwner()
      : !isBotHomeSession && liveBot === null
    const turnActsForOwner =
      conversationActsForOwner && isBotHomeSession && args.pelagoDirectCollab?.isOwnerActingTurn
        ? await args.pelagoDirectCollab.isOwnerActingTurn(args.sessionId).catch(() => false)
        : conversationActsForOwner
    const actsForOwner = conversationActsForOwner && turnActsForOwner
    const readEffectiveActsForOwner = () =>
      actsForOwner && (args.readActsForOwner ? args.readActsForOwner() : true)
    const getBotToolsToken = sessionBotToken && isBotHomeSession
      ? () =>
          resolveLiveDirectBotToolsToken({
            sessionBotToken,
            initialBotId: args.initialBotId,
            readBot: args.readBot,
            fallbackBot: args.bot,
            readActsForOwner: readEffectiveActsForOwner
          })
      : undefined
    const blocks: readonly NativeChatBlock[] = args.userBlocks ?? [{ type: 'text', text: args.text }]
    const replayImageLimit = Math.min(2, Math.max(0, MAX_DIRECT_IMAGES_PER_TURN - blocks.filter((b) => b.type === 'image-ref').length))
    const imageOpts = {
      launchDirectory: args.launchDirectory, actsForOwner,
      attachmentStoreRoot: args.attachmentStoreRoot,
      isUploadClaimed: args.isAttachmentUploadClaimed, signal: args.controller.signal
    }
    const [resolvedInput, effectiveBudget, companyPolicy, botAllowedTiers, deptSnap, mcpSnap, refreshedStanding] =
      await Promise.all([
        resolveDirectUserMessageParts(blocks, imageOpts),
        liveBot ? (args.resolveBotBudget?.(liveBot) ?? Promise.resolve(liveBot.modelPolicy?.budget)) : Promise.resolve(undefined),
        readCompanyModelPolicy().catch(() => null),
        liveBot && args.resolveBotAllowedTiers ? args.resolveBotAllowedTiers(liveBot, actsForOwner).catch(() => ['economy'] as const) : Promise.resolve(undefined),
        resolveTurnDepartments(liveBot !== null, args.listDepartments),
        args.mcpBridge
          ? ((mcpPrepared = true), args.mcpBridge.prepareForTurn({
              bot: isBotHomeSession ? liveBot : null, readBot: isBotHomeSession ? args.readBot : undefined,
              readActsForOwner: readEffectiveActsForOwner, listDepartments: args.listDepartments,
              worktreeId: args.worktreeId ?? null,
              readOnlyMode: args.readOnlyMode, vaultSecrets, signal: args.controller.signal
            }))
          : Promise.resolve({ tools: [], metaByName: new Map(), failedServers: [], extraSecrets: [] }),
        args.refreshStandingInstructions ? args.refreshStandingInstructions(actsForOwner).catch(() => null) : Promise.resolve(null)
      ])
    const allowedTiers = botAllowedTiers ?? resolveCompanyAllowedTiers(companyPolicy)
    const { liveStandingInstructions, liveReadonlyAllowedDirs, liveWritableAllowedDirs, liveReadonlyAllowedWorkspaces } =
      resolveDirectTurnAccessSnapshot({
        refreshedStanding, standingInstructions: args.standingInstructions,
        readonlyAllowedDirs: args.readonlyAllowedDirs, readonlyAllowedWorkspaces: args.readonlyAllowedWorkspaces,
        writableAllowedDirs: args.writableAllowedDirs, hasRefreshStandingInstructions: Boolean(args.refreshStandingInstructions),
        isBotHomeSession, actsForOwner, liveBot, personaUnavailable
      })
    if (mcpSnap.extraSecrets.length > 0) { vaultSecrets = [...vaultSecrets, ...mcpSnap.extraSecrets] }
    const emitNotice = createDirectTurnNoticeEmitter({
      sessionId: args.sessionId, turnScope: args.turnScope, sink: args.sink, isEnded: args.isEnded, getSecrets: () => vaultSecrets
    })
    if (personaUnavailable) {
      emitNotice('The bound company employee is currently paused or unavailable; running in manual approval mode without employee persona.')
    }
    if (resolvedInput.warnings.length > 0) { emitNotice(resolvedInput.warnings.join(' ')) }
    if (resolvedInput.parts.length === 0) { throw new Error('No readable text or image attachments in message.') }
    if (mcpSnap.failedServers.length > 0) {
      emitNotice(`Host MCP server(s) unavailable for this turn: ${mcpSnap.failedServers.map((n) => sanitizeMcpSingleLineLabel(n, 64)).join(', ')}`)
    }
    const modelFabricService = getHostModelFabricService()
    const readLiveWebAccessPolicy = async () => {
      const scopedBot = !personaUnavailable ? (args.readBot ? args.readBot() : args.bot) : null
      if (args.pelagoDirectCollab?.readWebAccessPolicy) {
        return args.pelagoDirectCollab.readWebAccessPolicy(scopedBot).catch(() => ({ enabled: false, allowedDomains: [], blockedDomains: [] }))
      }
      return readZtcSharedDefaults()
        .then((defaults) => resolveEffectiveWebAccessPolicy(defaults, scopedBot))
        .catch(() => ({ enabled: false, allowedDomains: [], blockedDomains: [] }))
    }
    const [policyResult, governancePolicy, webAccessPolicy] = await Promise.all([
      enforcePelagoDirectModelPolicy({ selection: args.selection, allowedTiers, companyPolicy }),
      args.pelagoDirectCollab ? args.pelagoDirectCollab.readGovernancePolicy().catch(() => 'approval' as const) : Promise.resolve('approval' as const),
      readLiveWebAccessPolicy()
    ])
    if (!policyResult.ok) { throw new Error(policyResult.error) }
    if (policyResult.downgraded) { emitNotice(policyResult.notice) }
    await ensureUnsupportedToolsCacheLoaded()
    const rawContextProfile = await resolveDirectContextProfile(
      policyResult.selection.providerId,
      policyResult.selection.modelId,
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
            compactToolsMode: rawContextProfile.compactToolsMode || narrowedWindow <= 32_768
          }
        : rawContextProfile
    const hasExposedMcp = args.interactionMode !== 'plan' && mcpSnap.tools.length > 0
    const hasWebAccess = webAccessPolicy.enabled && args.readOnlyMode === null && actsForOwner
    const hasVaultProxy = args.readOnlyMode === null && actsForOwner && !personaUnavailable
    const hasControlledBrowser = hasWebAccess && isHostControlledBrowserAvailable()
    const collabTools = selectDirectCollabToolsForSession({
      bot: liveBot, isBotHomeSession, hasBoundPersona, actsForOwner,
      hasCollabServices: Boolean(args.pelagoDirectCollab),
      policy: governancePolicy, readOnlyMode: args.readOnlyMode, interactionMode: args.interactionMode
    })
    const allAuthorizedTools = toolsForDirectMode(
      args.readOnlyMode,
      args.interactionMode,
      hasExposedMcp ? mcpSnap.tools : [],
      collabTools,
      hasWebAccess,
      hasVaultProxy,
      hasControlledBrowser
    )
    const toolsDisabled =
      contextProfile.supportsTools === false ||
      (contextProfile.supportsTools !== true &&
        isModelToolsKnownUnsupported(policyResult.selection.providerId, policyResult.selection.modelId))
    const compactToolController =
      !toolsDisabled && contextProfile.compactToolsMode && allAuthorizedTools.length > 0
        ? createCompactToolController(allAuthorizedTools, args.unlockedCompactTools)
        : undefined
    const activeTurnTools = toolsDisabled
      ? []
      : compactToolController
        ? compactToolController.getActiveTools()
        : allAuthorizedTools
    const hasA2aCollab = allAuthorizedTools.some(
      (tool) => tool.name === 'a2a_list_peers' || tool.name === 'a2a_delegate'
    )
    const systemPrompts = buildDirectTurnSystemPrompts({
      hasExposedMcp,
      hasWebAccess,
      hasControlledBrowser,
      hasVaultProxy,
      hasA2aCollab,
      interactionMode: args.interactionMode,
      liveStandingInstructions,
      compactMode: contextProfile.compactToolsMode,
      deferredToolCategories: compactToolController?.getDeferredCategories(),
      maxStandingBytes: resolveStandingInstructionsMaxBytes(contextProfile.contextWindowTokens),
      toolsDisabled
    })
    const contextBudget = computeDirectContextBudget({
      contextWindowTokens: contextProfile.contextWindowTokens,
      systemPrompts,
      tools: activeTurnTools
    })
    const replay = await replayJournalToIrMessagesWithMeta(args.reads(), {
      signal: args.controller.signal,
      skipItemIds: args.skipIds,
      maxTokens: contextBudget.replayTokenBudget,
      maxBytes: contextBudget.replayMaxBytes,
      perMessageMaxBytes: contextBudget.perMessageReplayBytes,
      perToolMaxBytes: contextBudget.perToolReplayBytes,
      digestMaxBytes: contextBudget.digestMaxBytes,
      ...(replayImageLimit > 0 ? { imageReplay: { ...imageOpts, maxImages: replayImageLimit } } : {})
    })
    const floorKey = replay.floorKey ?? '0'
    const replayCompactedNoticeEmitted =
      replay.compactedMessages > 0 &&
      (args.shouldEmitCompactionNotice
        ? args.shouldEmitCompactionNotice(
            floorKey,
            replay.compactedMessages,
            replay.priorCompactionCount
          )
        : true)
    if (replayCompactedNoticeEmitted) {
      emitNotice(`Compacted ${replay.compactedMessages} earlier session message(s) into a concise context summary.`, 'compaction')
    }
    const readonlyAllowedFiles = await resolveTurnReadonlyAttachedFiles({
      attachmentStoreRoot: args.attachmentStoreRoot, actsForOwner, isUploadClaimed: args.isAttachmentUploadClaimed,
      contextFloorKey: floorKey, blocks, replayedMessages: replay.messages,
      postFloorUserTexts: replay.postFloorUserTexts, sessionAttachedCache: args.sessionAttachedCache
    })
    const scrubbedHistory = scrubReplayedIrMessages(replay.messages, vaultSecrets)
    const resolveCallerVaultScope = createDirectTurnVaultScopeResolver({
      readBot: args.readBot, fallbackBot: args.bot, initialBotId: args.initialBotId ?? null,
      isBotHomeSession, hasBoundPersona, isStructuredWorkerSession, personaUnavailable,
      readEffectiveActsForOwner, listDepartments: args.listDepartments
    })
    const checkBudgetHardLocked = buildDirectBudgetCheck(liveBot, effectiveBudget, companyPolicy, emitNotice, {
      departments: deptSnap.departments, departmentsUnavailable: deptSnap.unavailable, allBots: args.listBots?.()
    })
    const computeAllowAutonomousA2a = (targetBot: typeof liveBot): boolean => {
      if (targetBot === null) {
        return !isBotHomeSession && !hasBoundPersona
      }
      if (targetBot.paused) {
        return false
      }
      const auth = effectiveBotAuthority(targetBot, governancePolicy)
      return auth.manageSubordinates || auth.manageSharedHub
    }
    const allowAutonomousA2a = computeAllowAutonomousA2a(liveBot)
    const res = await runPelagoDirectTurnLoop({
      sessionId: args.sessionId,
      agent: 'pelago-direct',
      ...(liveBot && !personaUnavailable ? { botId: liveBot.id } : {}),
      initialBotId: args.initialBotId ?? null,
      isBotHomeSession,
      hasBoundPersona: hasBoundPersona && !personaUnavailable,
      allowAutonomousA2a,
      getAllowAutonomousA2a: () =>
        computeAllowAutonomousA2a(args.readBot ? args.readBot() : args.bot),
      ...(args.onEffectiveWindowNarrowed
        ? { onEffectiveWindowNarrowed: args.onEffectiveWindowNarrowed }
        : {}),
      isStructuredWorkerSession,
      getIsStructuredWorkerSession: () => {
        const currentBot = args.readBot ? args.readBot() : args.bot
        if (!isBotHomeSession && hasBoundPersona && (currentBot === null || currentBot.paused)) {
          return false
        }
        return args.isActiveStructuredWorkerSession
          ? args.isActiveStructuredWorkerSession(args.sessionId)
          : isStructuredWorkerSession
      },
      actsForOwner,
      ...(args.pelagoDirectCollab ? { pelagoDirectCollab: args.pelagoDirectCollab } : {}),
      ...(collabTools.length > 0 ? { collabTools } : {}),
      getActsForOwner: () => {
        if (!actsForOwner) { return false }
        const currentBot = args.readBot ? args.readBot() : args.bot
        if ((isBotHomeSession || hasBoundPersona) && currentBot === null) { return false }
        const liveOwner = args.readActsForOwner
          ? args.readActsForOwner()
          : !isBotHomeSession && currentBot === null
        return liveOwner && (!currentBot || !currentBot.paused)
      },
      worktreeId: args.worktreeId ?? null,
      fence: args.fence,
      spawnToken: args.spawnToken,
      launchDirectory: args.launchDirectory,
      turnScope: args.turnScope,
      selection: policyResult.selection,
      explicitSelection: policyResult.downgraded ? false : args.explicit,
      ...(args.reasoningEffort ? { reasoningEffort: args.reasoningEffort } : {}),
      policyVerified: true,
      systemPrompts,
      history: scrubbedHistory,
      userParts: resolvedInput.parts,
      permissionMode: personaUnavailable
        ? 'ask'
        : resolveLiveDirectPermissionMode({
            permissionChoice: args.permissionChoice,
            readActsForOwner: () => actsForOwner,
            fallbackBot: isBotHomeSession ? liveBot : null
          }),
      getPermissionMode: () => {
        if (!isBotHomeSession && args.readRecord?.()?.personaBotId) {
          const curPersona = args.readBot ? args.readBot() : args.bot
          if (!curPersona || curPersona.paused) {
            return 'ask'
          }
        }
        return resolveLiveDirectPermissionMode({
          permissionChoice: args.permissionChoice,
          getPermissionChoice: args.getPermissionChoice,
          readActsForOwner: readEffectiveActsForOwner,
          readBot: isBotHomeSession ? args.readBot : undefined,
          fallbackBot: isBotHomeSession ? args.bot : null
        })
      },
      interactionMode: args.interactionMode,
      readOnlyMode: args.readOnlyMode,
      alwaysAllowed: args.alwaysAllowed,
      prompts: args.prompts,
      sink: args.sink,
      modelFabricService,
      signal: args.controller.signal,
      contextProfile,
      contextBudget,
      ...(compactToolController ? { compactToolController } : {}),
      toolsDisabled,
      replayCompactedNoticeEmitted,
      maxToolResultBytes: contextBudget.perToolResultBytes,
      emitNotice,
      vaultSecrets,
      resolveCallerVaultScope,
      vaultProxyEnabled: hasVaultProxy,
      ...(liveReadonlyAllowedDirs?.length ? { readonlyAllowedDirs: liveReadonlyAllowedDirs } : {}),
      ...(liveWritableAllowedDirs?.length ? { writableAllowedDirs: liveWritableAllowedDirs } : {}),
      ...(liveReadonlyAllowedWorkspaces?.length ? { readonlyAllowedWorkspaces: liveReadonlyAllowedWorkspaces } : {}),
      ...(readonlyAllowedFiles.length > 0 ? { readonlyAllowedFiles } : {}),
      ...(getBotToolsToken ? { getBotToolsToken } : {}),
      ...(allowedTiers ? { allowedTiers } : {}),
      webAccessPolicy,
      getWebAccessPolicy: readLiveWebAccessPolicy,
      ...(checkBudgetHardLocked ? { checkBudgetHardLocked } : {}),
      ...(args.saveVerifiedArtifact ? { saveVerifiedArtifact: args.saveVerifiedArtifact } : {}),
      ...(args.loadVerifiedArtifact ? { loadVerifiedArtifact: args.loadVerifiedArtifact } : {}),
      ...(hasExposedMcp && args.mcpBridge
        ? {
            mcpTools: mcpSnap.tools,
            callMcpTool: (name, toolArgs, signal) =>
              args.mcpBridge!.callTool(name, toolArgs, signal)
          }
        : {})
    })
    outcome = res.outcome
    errorMessage = res.errorMessage
    failure = res.failure
    contextUsage = res.contextUsage
  } catch (error) {
    outcome = args.controller.signal.aborted ? 'interrupted' : 'failed'
    const raw = error instanceof Error ? error.message : 'Pelago Direct turn failed.'
    errorMessage = scrubDirectToolText(raw, vaultSecrets)
  } finally {
    if (mcpPrepared) {
      args.mcpBridge?.endTurn()
    }
    args.prompts.cancelAll()
    settlePelagoDirectTurn({ ...args, outcome, errorMessage, failure, contextUsage })
    args.onDone()
  }
}
