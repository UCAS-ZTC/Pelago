// Executes and settles one Pelago Direct turn row (`running` -> `completed` | `interrupted`).
import type { AgentSessionContextUsage } from '../../shared/agent-session/conversation-context/agent-session-context-usage'
import type { AgentSessionFailureFact } from '../../shared/agent-session/failures/agent-session-failure'
import type { NativeChatBlock } from '../../shared/native-chat/native-chat-types'
import { getHostModelFabricService } from '../model-fabric/model-fabric-runtime-service'
import { MAX_DIRECT_IMAGES_PER_TURN } from './pelago-direct-attachments'
import { sanitizeMcpSingleLineLabel } from './pelago-direct-mcp-schema'
import { collectActiveModelFabricVaultSecrets } from './pelago-direct-model-catalog'
import {
  enforcePelagoDirectModelPolicy,
  resolveCompanyAllowedTiers
} from './pelago-direct-model-policy'
import { withDirectBotTokenSecret } from './pelago-direct-bot-token'
import {
  createDirectTurnNoticeEmitter,
  resolveTurnReadonlyAttachedFiles,
  settlePelagoDirectTurn
} from './pelago-direct-local-commands'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'
import {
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
import { announceModelFallback } from './pelago-direct-model-fallback-notice'
import type { RunPelagoDirectSessionTurnParams } from './pelago-direct-session-types'
import { resolveDirectTurnAccessSnapshot } from './pelago-direct-turn-prompts'
import {
  buildPelagoDirectTurnLoopParams,
  buildPelagoDirectTurnSecurityCallbacks,
  collectPelagoDirectTurnPrepInputs,
  replayAndScrubDirectTurnHistory
} from './pelago-direct-session-turn-loop-params'
import { getSessionCalibrationState, invalidateMeasuredAnchorAfterL1Clearing, setSessionCalibrationState } from './pelago-direct-context-usage'
import { endMcpBridgeTurnSafely } from './pelago-direct-background-promotion-dispatch'
import { runPelagoDirectTurnLoop } from './pelago-direct-turn-loop'
import { resolveDirectTurnSupportsVisionWithProbe } from './pelago-direct-turn-vision-probe'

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
    const {
      sessionBotToken,
      liveBot,
      isBotHomeSession,
      hasBoundPersona,
      personaUnavailable,
      isStructuredWorkerSession
    } = resolveTurnIdentityAndAuthority(args)
    vaultSecrets = withDirectBotTokenSecret(
      await collectActiveModelFabricVaultSecrets(),
      sessionBotToken
    )
    const conversationActsForOwner = args.readActsForOwner
      ? args.readActsForOwner()
      : !isBotHomeSession && liveBot === null
    const turnActsForOwner =
      conversationActsForOwner && isBotHomeSession && args.pelagoDirectCollab?.isOwnerActingTurn
        ? await args.pelagoDirectCollab.isOwnerActingTurn(args.sessionId, args.turnId).catch(() => false)
        : conversationActsForOwner
    const actsForOwner = conversationActsForOwner && turnActsForOwner
    const readEffectiveActsForOwner = () =>
      actsForOwner && (args.readActsForOwner ? args.readActsForOwner() : true)
    const blocks: readonly NativeChatBlock[] = args.userBlocks ?? [
      { type: 'text', text: args.text }
    ]
    const replayImageLimit = Math.min(
      2,
      Math.max(0, MAX_DIRECT_IMAGES_PER_TURN - blocks.filter((b) => b.type === 'image-ref').length)
    )
    const imageOpts = {
      launchDirectory: args.launchDirectory,
      actsForOwner,
      attachmentStoreRoot: args.attachmentStoreRoot,
      isUploadClaimed: args.isAttachmentUploadClaimed,
      signal: args.controller.signal
    }
    const {
      resolvedInput,
      effectiveBudget,
      companyPolicy,
      botAllowedTiers,
      deptSnap,
      mcpSnap,
      refreshedStanding
    } = await collectPelagoDirectTurnPrepInputs({
      args,
      blocks,
      imageOpts,
      liveBot,
      isBotHomeSession,
      actsForOwner,
      readEffectiveActsForOwner,
      vaultSecrets,
      onMcpPrepared: () => {
        mcpPrepared = true
      }
    })
    const allowedTiers = botAllowedTiers ?? resolveCompanyAllowedTiers(companyPolicy)
    const {
      liveStandingInstructions,
      liveReadonlyAllowedDirs,
      liveSubordinateHomes,
      liveWritableAllowedDirs,
      liveReadonlyAllowedWorkspaces
    } = resolveDirectTurnAccessSnapshot({
      refreshedStanding,
      standingInstructions: args.standingInstructions,
      readonlyAllowedDirs: args.readonlyAllowedDirs,
      readonlyAllowedWorkspaces: args.readonlyAllowedWorkspaces,
      writableAllowedDirs: args.writableAllowedDirs,
      hasRefreshStandingInstructions: Boolean(args.refreshStandingInstructions),
      isBotHomeSession,
      actsForOwner,
      liveBot,
      personaUnavailable
    })
    if (mcpSnap.extraSecrets.length > 0) {
      vaultSecrets = [...vaultSecrets, ...mcpSnap.extraSecrets]
    }
    const emitNotice = createDirectTurnNoticeEmitter({
      sessionId: args.sessionId,
      turnScope: args.turnScope,
      sink: args.sink,
      isEnded: args.isEnded,
      getSecrets: () => vaultSecrets
    })
    if (personaUnavailable) {
      emitNotice(
        'The bound company employee is currently paused or unavailable; running in manual approval mode without employee persona.'
      )
    }
    if (resolvedInput.warnings.length > 0) {
      emitNotice(resolvedInput.warnings.join(' '))
    }
    if (resolvedInput.parts.length === 0) {
      throw new Error('No readable text or image attachments in message.')
    }
    if (mcpSnap.failedServers.length > 0) {
      emitNotice(
        `Host MCP server(s) unavailable for this turn: ${mcpSnap.failedServers.map((n) => sanitizeMcpSingleLineLabel(n, 64)).join(', ')}`
      )
    }
    const modelFabricService = getHostModelFabricService()
    const baseAccessors = createTurnLiveAccessors({
      args,
      liveBot,
      isBotHomeSession,
      hasBoundPersona,
      personaUnavailable,
      isStructuredWorkerSession,
      actsForOwner,
      governancePolicy: 'approval',
      sessionBotToken
    })
    const [policyResult, governancePolicy, webAccessPolicy] = await Promise.all([
      enforcePelagoDirectModelPolicy({ selection: args.selection, allowedTiers, companyPolicy }),
      args.pelagoDirectCollab
        ? args.pelagoDirectCollab.readGovernancePolicy().catch(() => 'approval' as const)
        : Promise.resolve('approval' as const),
      baseAccessors.readLiveWebAccessPolicy()
    ])
    if (!policyResult.ok) {
      throw new Error(policyResult.error)
    }
    announceModelFallback(args, emitNotice)
    if (policyResult.downgraded) {
      emitNotice(policyResult.notice)
    }
    await ensureUnsupportedToolsCacheLoaded()
    const accessors = createTurnLiveAccessors({
      args,
      liveBot,
      isBotHomeSession,
      hasBoundPersona,
      personaUnavailable,
      isStructuredWorkerSession,
      actsForOwner,
      governancePolicy,
      sessionBotToken
    })
    const assembled = await assembleTurnToolsAndBudget({
      args,
      selection: policyResult.selection,
      modelFabricService,
      mcpTools: mcpSnap.tools,
      webAccessPolicy,
      governancePolicy,
      liveBot,
      isBotHomeSession,
      hasBoundPersona,
      personaUnavailable,
      actsForOwner,
      liveStandingInstructions
    })
    const supportsVision = await resolveDirectTurnSupportsVisionWithProbe({ selection: policyResult.selection, modelFabricService, userParts: resolvedInput.parts, replayImageLimit, reads: args.reads, sessionId: args.sessionId, compactionStorageRoot: args.compactionStorageRoot, skipItemIds: args.steering?.trackedUserItemIds ?? args.skipIds, botId: liveBot && !personaUnavailable ? liveBot.id : undefined, signal: args.controller.signal, emitNotice })
    const { replay, floorKey, replayCompactedNoticeEmitted, scrubbedHistory } =
      await replayAndScrubDirectTurnHistory({
        args, contextBudget: assembled.contextBudget, replayImageLimit, supportsVision, imageOpts, vaultSecrets, emitNotice
      })
    const priorCal = getSessionCalibrationState(args.sessionId)
    if (priorCal.lastMeasuredTotalInputTokens > 0) {
      const inv = invalidateMeasuredAnchorAfterL1Clearing(priorCal, scrubbedHistory.length)
      const win = Math.max(1, assembled.contextProfile.contextWindowTokens)
      const pct = Math.max(50, Math.min(80, Math.round(((assembled.contextBudget.overheadTokens + assembled.contextBudget.liveTurnTokenBudget) / win) * 100)))
      const nextCal = priorCal.thrashPhase !== 'verify' ? inv : (priorCal.lastMeasuredTotalInputTokens / win) * 100 >= pct ? { ...inv, thrashPhase: 'suspended' as const, thrashSuspendedAtTokens: priorCal.lastMeasuredTotalInputTokens } : { ...inv, thrashPhase: 'idle' as const, thrashSuspendedAtTokens: 0 }
      setSessionCalibrationState(args.sessionId, nextCal)
    }
    const readonlyAllowedFiles = await resolveTurnReadonlyAttachedFiles({
      attachmentStoreRoot: args.attachmentStoreRoot,
      actsForOwner,
      isUploadClaimed: args.isAttachmentUploadClaimed,
      contextFloorKey: floorKey,
      blocks,
      replayedMessages: replay.messages,
      postFloorUserTexts: replay.postFloorUserTexts,
      sessionAttachedCache: args.sessionAttachedCache
    })
    const { resolveCallerVaultScope, checkBudgetHardLocked } =
      buildPelagoDirectTurnSecurityCallbacks({
        args,
        liveBot,
        isBotHomeSession,
        hasBoundPersona,
        isStructuredWorkerSession,
        personaUnavailable,
        readEffectiveActsForOwner: accessors.readEffectiveActsForOwner,
        effectiveBudget,
        companyPolicy,
        emitNotice,
        deptSnap
      })
    const res = await runPelagoDirectTurnLoop(
      buildPelagoDirectTurnLoopParams({
        args,
        liveBot,
        isBotHomeSession,
        hasBoundPersona,
        personaUnavailable,
        isStructuredWorkerSession,
        actsForOwner,
        selection: policyResult.selection,
        supportsVision,
        downgraded: policyResult.downgraded,
        accessors,
        assembled,
        scrubbedHistory,
        ...(replay.maxSequence && replay.maxSequence > 0 ? { replayCheckpointAnchor: { floorKey, epoch: replay.epoch ?? null, throughSequence: replay.maxSequence, priorCompactedMessages: replay.compactedMessages } } : {}),
        userParts: resolvedInput.parts,
        modelFabricService,
        replayCompactedNoticeEmitted,
        emitNotice,
        vaultSecrets,
        resolveCallerVaultScope,
        liveReadonlyAllowedDirs,
        liveSubordinateHomes,
        liveWritableAllowedDirs,
        liveReadonlyAllowedWorkspaces,
        readonlyAllowedFiles,
        allowedTiers,
        webAccessPolicy,
        checkBudgetHardLocked,
        mcpTools: mcpSnap.tools,
        imageOpts,
        readonlyAllowedFilesMutable: readonlyAllowedFiles
      })
    )
    outcome = res.outcome
    errorMessage = res.errorMessage
    failure = res.failure
    contextUsage = res.contextUsage
  } catch (error) {
    outcome = args.controller.signal.aborted ? 'interrupted' : 'failed'
    const raw = error instanceof Error ? error.message : 'Pelago Direct turn failed.'
    errorMessage = scrubDirectToolText(raw, vaultSecrets)
  } finally {
    args.steering?.seal()
    if (mcpPrepared) { endMcpBridgeTurnSafely(args.mcpBridge, args.backgroundJobs) }
    args.prompts.cancelAll()
    settlePelagoDirectTurn({ ...args, outcome, errorMessage, failure, contextUsage })
    args.onDone()
  }
}
