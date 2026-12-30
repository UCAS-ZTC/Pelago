// Assembles `PelagoDirectTurnParams` for `executePelagoDirectSessionTurn` cleanly under line budgets.
import type { Bot } from '../../shared/bot-types'
import type { NativeChatBlock } from '../../shared/native-chat/native-chat-types'
import type { ModelFabricSelectionRef } from '../../shared/model-fabric/model-fabric-identifiers'
import type {
  PelagoModelBudget,
  PelagoModelPolicy,
  PelagoRoutableTier
} from '../../shared/ztc-bots/pelago-model-registry-schema'
import type { PelagoWebAccessPolicy } from '../../shared/ztc-bots/pelago-web-access-policy'
import { readCompanyModelPolicy } from '../bots/pelago-model-routing/pelago-model-registry-store'
import { getHostModelLedgerRemote } from '../bots/pelago-model-routing/pelago-model-ledger-singleton'
import type { RegisteredReadableWorkspace } from '../bots/pelago-registered-workspaces'
import type { ExternalWriteScope } from '../bots/owner-named-places/owner-named-write-policy'
import type {
  ModelFabricIrMessage,
  ModelFabricIrPart,
  ModelFabricIrTool
} from '../model-fabric/model-fabric-ir-types'
import type { ModelFabricRuntimeService } from '../model-fabric/model-fabric-runtime-service'
import type { PelagoDirectMcpToolMeta } from './pelago-direct-mcp-schema'
import { createDirectTurnVaultScopeResolver } from './pelago-direct-mcp-vault-scope'
import { buildDirectBudgetCheck } from './pelago-direct-session-turn-helpers'
import type { PelagoDepartmentRecord } from '../../shared/ztc-bots/pelago-department-schema'
import {
  replayJournalToIrMessagesWithMeta,
  scrubReplayedIrMessages
} from './pelago-direct-journal-replay'
import { resolveDirectUserMessageParts } from './pelago-direct-attachments'
import type { DirectContextBudget } from './pelago-direct-context-budget'
import type { DirectModelContextProfile } from './pelago-direct-context-usage'
import type { PelagoDirectCompactToolController } from './pelago-direct-compact-tools'
import { resolveTurnDepartments } from './pelago-direct-local-commands'
import { createDirectSteerPartsResolver } from './pelago-direct-session-turn-launch'
import type { RunPelagoDirectSessionTurnParams } from './pelago-direct-session-types'
import type { PelagoDirectTurnParams } from './pelago-direct-turn-loop-helpers'
import type { PelagoDirectPermissionMode } from './pelago-direct-tool-definitions'

export async function collectPelagoDirectTurnPrepInputs(input: {
  args: RunPelagoDirectSessionTurnParams
  blocks: readonly NativeChatBlock[]
  imageOpts: Parameters<typeof resolveDirectUserMessageParts>[1]
  liveBot: Bot | null
  isBotHomeSession: boolean
  actsForOwner: boolean
  readEffectiveActsForOwner: () => boolean
  vaultSecrets: readonly string[]
  onMcpPrepared: () => void
}) {
  const { args, liveBot, isBotHomeSession, actsForOwner } = input
  const res = await Promise.all([
    resolveDirectUserMessageParts(input.blocks, input.imageOpts),
    liveBot
      ? (args.resolveBotBudget?.(liveBot) ?? Promise.resolve(liveBot.modelPolicy?.budget))
      : Promise.resolve(undefined),
    readCompanyModelPolicy().catch(() => null),
    liveBot && args.resolveBotAllowedTiers
      ? args.resolveBotAllowedTiers(liveBot, actsForOwner).catch(() => ['economy'] as const)
      : Promise.resolve(undefined),
    resolveTurnDepartments(liveBot !== null, args.listDepartments),
    args.mcpBridge
      ? (input.onMcpPrepared(),
        args.mcpBridge.prepareForTurn({
          sessionId: args.sessionId,
          bot: isBotHomeSession ? liveBot : null,
          readBot: isBotHomeSession ? args.readBot : undefined,
          readActsForOwner: input.readEffectiveActsForOwner,
          listDepartments: args.listDepartments,
          worktreeId: args.worktreeId ?? null,
          readOnlyMode: args.readOnlyMode,
          vaultSecrets: input.vaultSecrets,
          signal: args.controller.signal
        }))
      : Promise.resolve({
          tools: [],
          metaByName: new Map(),
          failedServers: [],
          extraSecrets: []
        }),
    args.refreshStandingInstructions
      ? args.refreshStandingInstructions(actsForOwner).catch(() => null)
      : Promise.resolve(null)
  ])
  return {
    resolvedInput: res[0], effectiveBudget: res[1], companyPolicy: res[2],
    botAllowedTiers: res[3], deptSnap: res[4], mcpSnap: res[5], refreshedStanding: res[6]
  }
}

export function buildPelagoDirectTurnSecurityCallbacks(input: {
  args: RunPelagoDirectSessionTurnParams
  liveBot: Bot | null
  isBotHomeSession: boolean
  hasBoundPersona: boolean
  isStructuredWorkerSession: boolean
  personaUnavailable: boolean
  readEffectiveActsForOwner: () => boolean
  effectiveBudget: PelagoModelBudget | undefined
  companyPolicy: PelagoModelPolicy | null
  emitNotice: NonNullable<PelagoDirectTurnParams['emitNotice']>
  deptSnap: { departments: readonly PelagoDepartmentRecord[]; unavailable: boolean }
}) {
  const { args } = input
  return {
    resolveCallerVaultScope: createDirectTurnVaultScopeResolver({
      readBot: args.readBot,
      fallbackBot: args.bot,
      initialBotId: args.initialBotId ?? null, sessionId: args.sessionId,
      isBotHomeSession: input.isBotHomeSession,
      hasBoundPersona: input.hasBoundPersona,
      isStructuredWorkerSession: input.isStructuredWorkerSession,
      personaUnavailable: input.personaUnavailable,
      readEffectiveActsForOwner: input.readEffectiveActsForOwner,
      listDepartments: args.listDepartments
    }),
    checkBudgetHardLocked: buildDirectBudgetCheck(
      input.liveBot,
      input.effectiveBudget,
      input.companyPolicy,
      input.emitNotice,
      {
        departments: input.deptSnap.departments,
        departmentsUnavailable: input.deptSnap.unavailable,
        allBots: args.listBots?.()
      }
    )
  }
}

export async function replayAndScrubDirectTurnHistory(input: {
  args: RunPelagoDirectSessionTurnParams
  contextBudget: DirectContextBudget
  replayImageLimit: number
  supportsVision: boolean
  imageOpts: Parameters<typeof resolveDirectUserMessageParts>[1]
  vaultSecrets: readonly string[]
  emitNotice: NonNullable<PelagoDirectTurnParams['emitNotice']>
}) {
  const { args, contextBudget, replayImageLimit, supportsVision, imageOpts, vaultSecrets, emitNotice } = input
  const shouldInspectHistoryImages = replayImageLimit > 0 || !supportsVision
  const imageReplay = shouldInspectHistoryImages
    ? { ...imageOpts, supportsVision, maxImages: supportsVision ? replayImageLimit : Math.max(1, replayImageLimit) }
    : undefined
  const replay = await replayJournalToIrMessagesWithMeta(args.reads(), {
    sessionId: args.sessionId,
    ...(args.compactionStorageRoot ? { compactionStorageRoot: args.compactionStorageRoot } : {}),
    signal: args.controller.signal,
    skipItemIds: args.steering?.trackedUserItemIds ?? args.skipIds,
    maxTokens: contextBudget.replayTokenBudget,
    maxBytes: contextBudget.replayMaxBytes,
    perMessageMaxBytes: contextBudget.perMessageReplayBytes,
    perToolMaxBytes: contextBudget.perToolReplayBytes,
    digestMaxBytes: contextBudget.digestMaxBytes,
    supportsVision,
    ...(imageReplay ? { imageReplay } : {})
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
  return {
    replay, floorKey, replayCompactedNoticeEmitted,
    scrubbedHistory: scrubReplayedIrMessages(replay.messages, vaultSecrets)
  }
}

export function buildPelagoDirectTurnLoopParams(input: {
  args: RunPelagoDirectSessionTurnParams
  liveBot: Bot | null
  isBotHomeSession: boolean
  hasBoundPersona: boolean
  personaUnavailable: boolean
  isStructuredWorkerSession: boolean
  actsForOwner: boolean
  selection: ModelFabricSelectionRef
  supportsVision: boolean
  downgraded: boolean
  accessors: {
    allowAutonomousA2a: boolean
    getAllowAutonomousA2a: () => boolean
    getIsStructuredWorkerSession: () => boolean
    getActsForOwner: () => boolean
    permissionMode: PelagoDirectPermissionMode
    getPermissionMode: () => PelagoDirectPermissionMode
    getBotToolsToken?: () => string | undefined
    readLiveWebAccessPolicy: () => Promise<PelagoWebAccessPolicy>
  }
  assembled: {
    collabTools: readonly ModelFabricIrTool[]
    systemPrompts: readonly string[]
    contextProfile: DirectModelContextProfile
    contextBudget: DirectContextBudget
    compactToolController?: PelagoDirectCompactToolController | null
    toolsDisabled: boolean
    hasControlledBrowser?: boolean
    hasVaultProxy: boolean
    hasExposedMcp: boolean
  }
  scrubbedHistory: readonly ModelFabricIrMessage[]
  replayCheckpointAnchor?: PelagoDirectTurnParams['replayCheckpointAnchor']
  userParts: readonly ModelFabricIrPart[]
  modelFabricService: ModelFabricRuntimeService
  replayCompactedNoticeEmitted: boolean
  emitNotice: NonNullable<PelagoDirectTurnParams['emitNotice']>
  vaultSecrets: readonly string[]
  resolveCallerVaultScope: PelagoDirectTurnParams['resolveCallerVaultScope']
  liveReadonlyAllowedDirs?: readonly string[]
  liveSubordinateHomes?: readonly string[]
  liveWritableAllowedDirs?: readonly string[]
  liveExternalWriteScope?: ExternalWriteScope
  liveReadonlyAllowedWorkspaces?: readonly RegisteredReadableWorkspace[]
  readonlyAllowedFiles: readonly string[]
  allowedTiers?: readonly PelagoRoutableTier[]
  webAccessPolicy: PelagoWebAccessPolicy
  checkBudgetHardLocked?: PelagoDirectTurnParams['checkBudgetHardLocked']
  mcpTools: readonly PelagoDirectMcpToolMeta[]
  imageOpts?: Parameters<typeof resolveDirectUserMessageParts>[1]
  readonlyAllowedFilesMutable?: string[]
}): PelagoDirectTurnParams {
  const { args, liveBot, personaUnavailable, accessors, assembled } = input
  const resolveSteerMessageParts = createDirectSteerPartsResolver({
    args, actsForOwner: input.actsForOwner, imageOpts: input.imageOpts,
    readonlyAllowedFilesMutable: input.readonlyAllowedFilesMutable
  })
  const liveReadonlyFiles = input.readonlyAllowedFilesMutable ?? input.readonlyAllowedFiles
  return {
    sessionId: args.sessionId,
    agent: 'pelago-direct',
    ...(liveBot && !personaUnavailable ? { botId: liveBot.id } : {}),
    initialBotId: args.initialBotId ?? null,
    isBotHomeSession: input.isBotHomeSession,
    hasBoundPersona: input.hasBoundPersona && !personaUnavailable,
    allowAutonomousA2a: accessors.allowAutonomousA2a,
    getAllowAutonomousA2a: accessors.getAllowAutonomousA2a,
    ...(args.onEffectiveWindowNarrowed ? { onEffectiveWindowNarrowed: args.onEffectiveWindowNarrowed } : {}),
    isStructuredWorkerSession: input.isStructuredWorkerSession,
    getIsStructuredWorkerSession: accessors.getIsStructuredWorkerSession,
    actsForOwner: input.actsForOwner,
    ...(args.pelagoDirectCollab ? { pelagoDirectCollab: args.pelagoDirectCollab } : {}),
    ...(assembled.collabTools.length > 0 ? { collabTools: assembled.collabTools } : {}),
    getActsForOwner: accessors.getActsForOwner,
    worktreeId: args.worktreeId ?? null,
    fence: args.fence,
    spawnToken: args.spawnToken,
    launchDirectory: args.launchDirectory,
    turnId: args.turnId,
    turnScope: args.turnScope,
    selection: input.selection,
    supportsVision: input.supportsVision,
    explicitSelection: input.downgraded ? false : args.explicit,
    ...(args.reasoningEffort ? { reasoningEffort: args.reasoningEffort } : {}),
    policyVerified: true,
    systemPrompts: assembled.systemPrompts,
    history: input.scrubbedHistory,
    userParts: input.userParts,
    permissionMode: accessors.permissionMode,
    getPermissionMode: accessors.getPermissionMode,
    interactionMode: args.interactionMode,
    readOnlyMode: args.readOnlyMode,
    alwaysAllowed: args.alwaysAllowed,
    prompts: args.prompts,
    sink: args.sink,
    modelFabricService: input.modelFabricService,
    signal: args.controller.signal,
    contextProfile: assembled.contextProfile,
    contextBudget: assembled.contextBudget,
    ...(assembled.compactToolController ? { compactToolController: assembled.compactToolController } : {}),
    toolsDisabled: assembled.toolsDisabled,
    replayCompactedNoticeEmitted: input.replayCompactedNoticeEmitted,
    ...(input.replayCheckpointAnchor ? { replayCheckpointAnchor: input.replayCheckpointAnchor } : {}),
    ...(args.compactionStorageRoot ? { compactionStorageRoot: args.compactionStorageRoot } : {}),
    ...(args.economyCompactionRunner !== undefined ? { economyCompactionRunner: args.economyCompactionRunner } : {}),
    maxToolResultBytes: assembled.contextBudget.perToolResultBytes,
    emitNotice: input.emitNotice,
    vaultSecrets: input.vaultSecrets,
    resolveCallerVaultScope: input.resolveCallerVaultScope,
    vaultProxyEnabled: assembled.hasVaultProxy,
    ...(assembled.hasControlledBrowser !== undefined ? { hasControlledBrowser: assembled.hasControlledBrowser } : {}),
    ...(input.liveReadonlyAllowedDirs?.length ? { readonlyAllowedDirs: input.liveReadonlyAllowedDirs } : {}),
    ...(input.liveSubordinateHomes?.length ? { subordinateHomes: input.liveSubordinateHomes } : {}),
    ...(input.liveWritableAllowedDirs?.length ? { writableAllowedDirs: input.liveWritableAllowedDirs } : {}),
    ...(input.liveExternalWriteScope ? { externalWriteScope: input.liveExternalWriteScope } : {}),
    ...(input.liveReadonlyAllowedWorkspaces?.length ? { readonlyAllowedWorkspaces: input.liveReadonlyAllowedWorkspaces } : {}), ...(args.listRegisteredWorkspaces ? { listRegisteredWorkspaces: args.listRegisteredWorkspaces } : {}),
    ...(liveReadonlyFiles.length > 0 || (args.steering && input.actsForOwner) ? { readonlyAllowedFiles: liveReadonlyFiles } : {}),
    ...(accessors.getBotToolsToken ? { getBotToolsToken: accessors.getBotToolsToken } : {}),
    ...(input.allowedTiers ? { allowedTiers: input.allowedTiers } : {}),
    webAccessPolicy: input.webAccessPolicy, getWebAccessPolicy: accessors.readLiveWebAccessPolicy,
    ...(input.checkBudgetHardLocked ? { checkBudgetHardLocked: input.checkBudgetHardLocked } : {}),
    ...(args.saveVerifiedArtifact ? { saveVerifiedArtifact: args.saveVerifiedArtifact } : {}),
    ...(args.loadVerifiedArtifact ? { loadVerifiedArtifact: args.loadVerifiedArtifact } : {}),
    ...(args.steering ? { steering: args.steering } : {}),
    ...(args.backgroundJobs ? { backgroundJobs: args.backgroundJobs } : {}),
    ...(resolveSteerMessageParts ? { resolveSteerMessageParts } : {}),
    isEnded: args.isEnded, rtkOutputCompression: args.rtkOutputCompression ?? true,
    rtkFinopsLedger: args.rtkFinopsLedger !== undefined ? args.rtkFinopsLedger : getHostModelLedgerRemote(),
    ...(assembled.hasExposedMcp && args.mcpBridge
      ? { mcpTools: input.mcpTools, callMcpTool: (name, toolArgs, signal) => args.mcpBridge!.callTool(name, toolArgs, signal) }
      : {})
  }
}
