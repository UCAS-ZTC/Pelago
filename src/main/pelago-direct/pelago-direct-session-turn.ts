// Executes and settles one Pelago Direct turn row (`running` -> `completed` | `interrupted`).
import type { AgentSessionContextUsage } from '../../shared/agent-session/conversation-context/agent-session-context-usage'
import type { AgentSessionFailureFact } from '../../shared/agent-session/failures/agent-session-failure'
import type { NativeChatBlock } from '../../shared/native-chat/native-chat-types'
import { readCompanyModelPolicy } from '../bots/pelago-model-routing/pelago-model-registry-store'
import { getHostModelFabricService } from '../model-fabric/model-fabric-runtime-service'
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
import { withDirectBotTokenSecret } from './pelago-direct-bot-token'
import {
  createDirectTurnNoticeEmitter,
  resolveTurnDepartments,
  resolveTurnReadonlyAttachedFiles,
  settlePelagoDirectTurn
} from './pelago-direct-local-commands'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'
import {
  buildDirectBudgetCheck,
  buildDirectProviderHandleLink,
  extractDirectUserText,
  rejectDirectDispatch
} from './pelago-direct-session-turn-helpers'
import {
  assembleTurnToolsAndBudget,
  createTurnLiveAccessors,
  resolveTurnIdentityAndAuthority
} from './pelago-direct-session-turn-prep'
import { ensureUnsupportedToolsCacheLoaded } from './pelago-direct-error-recovery'
import type { RunPelagoDirectSessionTurnParams } from './pelago-direct-session-types'
import { resolveDirectTurnAccessSnapshot } from './pelago-direct-turn-prompts'
import { runPelagoDirectTurnLoop } from './pelago-direct-turn-loop'

export {
  buildDirectProviderHandleLink,
  extractDirectUserText,
  rejectDirectDispatch,
  type RunPelagoDirectSessionTurnParams
}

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
    const { sessionBotToken, liveBot, isBotHomeSession, hasBoundPersona, personaUnavailable, isStructuredWorkerSession } =
      resolveTurnIdentityAndAuthority(args)
    vaultSecrets = withDirectBotTokenSecret(await collectActiveModelFabricVaultSecrets(), sessionBotToken)
    const conversationActsForOwner = args.readActsForOwner ? args.readActsForOwner() : !isBotHomeSession && liveBot === null
    const turnActsForOwner =
      conversationActsForOwner && isBotHomeSession && args.pelagoDirectCollab?.isOwnerActingTurn
        ? await args.pelagoDirectCollab.isOwnerActingTurn(args.sessionId).catch(() => false)
        : conversationActsForOwner
    const actsForOwner = conversationActsForOwner && turnActsForOwner
    const readEffectiveActsForOwner = () => actsForOwner && (args.readActsForOwner ? args.readActsForOwner() : true)
    const blocks: readonly NativeChatBlock[] = args.userBlocks ?? [{ type: 'text', text: args.text }]
    const replayImageLimit = Math.min(2, Math.max(0, MAX_DIRECT_IMAGES_PER_TURN - blocks.filter((b) => b.type === 'image-ref').length))
    const imageOpts = {
      launchDirectory: args.launchDirectory, actsForOwner,
      attachmentStoreRoot: args.attachmentStoreRoot, isUploadClaimed: args.isAttachmentUploadClaimed, signal: args.controller.signal
    }
    const [resolvedInput, effectiveBudget, companyPolicy, botAllowedTiers, deptSnap, mcpSnap, refreshedStanding] =
      await Promise.all([
        resolveDirectUserMessageParts(blocks, imageOpts),
        liveBot ? (args.resolveBotBudget?.(liveBot) ?? Promise.resolve(liveBot.modelPolicy?.budget)) : Promise.resolve(undefined),
        readCompanyModelPolicy().catch(() => null),
        liveBot && args.resolveBotAllowedTiers ? args.resolveBotAllowedTiers(liveBot, actsForOwner).catch(() => ['economy'] as const) : Promise.resolve(undefined),
        resolveTurnDepartments(liveBot !== null, args.listDepartments),
        args.mcpBridge
          ? ((mcpPrepared = true),
            args.mcpBridge.prepareForTurn({
              bot: isBotHomeSession ? liveBot : null, readBot: isBotHomeSession ? args.readBot : undefined,
              readActsForOwner: readEffectiveActsForOwner, listDepartments: args.listDepartments,
              worktreeId: args.worktreeId ?? null, readOnlyMode: args.readOnlyMode, vaultSecrets, signal: args.controller.signal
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
    const baseAccessors = createTurnLiveAccessors({
      args, liveBot, isBotHomeSession, hasBoundPersona, personaUnavailable, isStructuredWorkerSession,
      actsForOwner, governancePolicy: 'approval', sessionBotToken
    })
    const [policyResult, governancePolicy, webAccessPolicy] = await Promise.all([
      enforcePelagoDirectModelPolicy({ selection: args.selection, allowedTiers, companyPolicy }),
      args.pelagoDirectCollab ? args.pelagoDirectCollab.readGovernancePolicy().catch(() => 'approval' as const) : Promise.resolve('approval' as const),
      baseAccessors.readLiveWebAccessPolicy()
    ])
    if (!policyResult.ok) { throw new Error(policyResult.error) }
    if (policyResult.downgraded) { emitNotice(policyResult.notice) }
    await ensureUnsupportedToolsCacheLoaded()
    const accessors = createTurnLiveAccessors({
      args, liveBot, isBotHomeSession, hasBoundPersona, personaUnavailable, isStructuredWorkerSession,
      actsForOwner, governancePolicy, sessionBotToken
    })
    const assembled = await assembleTurnToolsAndBudget({
      args, selection: policyResult.selection, modelFabricService, mcpTools: mcpSnap.tools,
      webAccessPolicy, governancePolicy, liveBot, isBotHomeSession, hasBoundPersona,
      personaUnavailable, actsForOwner, liveStandingInstructions
    })
    const replay = await replayJournalToIrMessagesWithMeta(args.reads(), {
      signal: args.controller.signal, skipItemIds: args.skipIds,
      maxTokens: assembled.contextBudget.replayTokenBudget, maxBytes: assembled.contextBudget.replayMaxBytes,
      perMessageMaxBytes: assembled.contextBudget.perMessageReplayBytes, perToolMaxBytes: assembled.contextBudget.perToolReplayBytes,
      digestMaxBytes: assembled.contextBudget.digestMaxBytes,
      ...(replayImageLimit > 0 ? { imageReplay: { ...imageOpts, maxImages: replayImageLimit } } : {})
    })
    const floorKey = replay.floorKey ?? '0'
    const replayCompactedNoticeEmitted =
      replay.compactedMessages > 0 &&
      (args.shouldEmitCompactionNotice
        ? args.shouldEmitCompactionNotice(floorKey, replay.compactedMessages, replay.priorCompactionCount)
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
      readEffectiveActsForOwner: accessors.readEffectiveActsForOwner, listDepartments: args.listDepartments
    })
    const checkBudgetHardLocked = buildDirectBudgetCheck(liveBot, effectiveBudget, companyPolicy, emitNotice, {
      departments: deptSnap.departments, departmentsUnavailable: deptSnap.unavailable, allBots: args.listBots?.()
    })
    const res = await runPelagoDirectTurnLoop({
      sessionId: args.sessionId, agent: 'pelago-direct',
      ...(liveBot && !personaUnavailable ? { botId: liveBot.id } : {}),
      initialBotId: args.initialBotId ?? null, isBotHomeSession, hasBoundPersona: hasBoundPersona && !personaUnavailable,
      allowAutonomousA2a: accessors.allowAutonomousA2a, getAllowAutonomousA2a: accessors.getAllowAutonomousA2a,
      ...(args.onEffectiveWindowNarrowed ? { onEffectiveWindowNarrowed: args.onEffectiveWindowNarrowed } : {}),
      isStructuredWorkerSession, getIsStructuredWorkerSession: accessors.getIsStructuredWorkerSession, actsForOwner,
      ...(args.pelagoDirectCollab ? { pelagoDirectCollab: args.pelagoDirectCollab } : {}),
      ...(assembled.collabTools.length > 0 ? { collabTools: assembled.collabTools } : {}),
      getActsForOwner: accessors.getActsForOwner, worktreeId: args.worktreeId ?? null,
      fence: args.fence, spawnToken: args.spawnToken, launchDirectory: args.launchDirectory, turnScope: args.turnScope,
      selection: policyResult.selection, explicitSelection: policyResult.downgraded ? false : args.explicit,
      ...(args.reasoningEffort ? { reasoningEffort: args.reasoningEffort } : {}),
      policyVerified: true, systemPrompts: assembled.systemPrompts, history: scrubbedHistory, userParts: resolvedInput.parts,
      permissionMode: accessors.permissionMode, getPermissionMode: accessors.getPermissionMode,
      interactionMode: args.interactionMode, readOnlyMode: args.readOnlyMode, alwaysAllowed: args.alwaysAllowed,
      prompts: args.prompts, sink: args.sink, modelFabricService, signal: args.controller.signal,
      contextProfile: assembled.contextProfile, contextBudget: assembled.contextBudget,
      ...(assembled.compactToolController ? { compactToolController: assembled.compactToolController } : {}),
      toolsDisabled: assembled.toolsDisabled, replayCompactedNoticeEmitted,
      maxToolResultBytes: assembled.contextBudget.perToolResultBytes, emitNotice, vaultSecrets, resolveCallerVaultScope,
      vaultProxyEnabled: assembled.hasVaultProxy,
      ...(liveReadonlyAllowedDirs?.length ? { readonlyAllowedDirs: liveReadonlyAllowedDirs } : {}),
      ...(liveWritableAllowedDirs?.length ? { writableAllowedDirs: liveWritableAllowedDirs } : {}),
      ...(liveReadonlyAllowedWorkspaces?.length ? { readonlyAllowedWorkspaces: liveReadonlyAllowedWorkspaces } : {}),
      ...(readonlyAllowedFiles.length > 0 ? { readonlyAllowedFiles } : {}),
      ...(accessors.getBotToolsToken ? { getBotToolsToken: accessors.getBotToolsToken } : {}),
      ...(allowedTiers ? { allowedTiers } : {}),
      webAccessPolicy, getWebAccessPolicy: accessors.readLiveWebAccessPolicy,
      ...(checkBudgetHardLocked ? { checkBudgetHardLocked } : {}),
      ...(args.saveVerifiedArtifact ? { saveVerifiedArtifact: args.saveVerifiedArtifact } : {}),
      ...(args.loadVerifiedArtifact ? { loadVerifiedArtifact: args.loadVerifiedArtifact } : {}),
      ...(assembled.hasExposedMcp && args.mcpBridge
        ? { mcpTools: mcpSnap.tools, callMcpTool: (name, toolArgs, signal) => args.mcpBridge!.callTool(name, toolArgs, signal) }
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
