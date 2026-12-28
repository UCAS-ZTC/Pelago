// Turn-launch execution wiring extracted from PelagoDirectSession to keep session state concise.
import type { AgentChatPermissionChoice } from '../../shared/agent-launch/permissions/agent-chat-permission-mode'
import type { Bot } from '../../shared/bot-types'
import type { PelagoDirectResolvedSelection } from './pelago-direct-model-catalog'
import type { NativeChatBlock } from '../../shared/native-chat/native-chat-types'
import { registerActivePelagoDirectTurn } from './pelago-direct-active-turns-registry'
import { collectPelagoDirectSessionAttachmentFiles } from './pelago-direct-attachment-files'
import { resolveDirectUserMessageParts } from './pelago-direct-attachments'
import type { PelagoDirectBackgroundJobRegistry } from './pelago-direct-background-promotion'
import type { buildDirectJournalIdentity } from './pelago-direct-journal-input'
import type { PelagoDirectAttachedFilesCache } from './pelago-direct-local-commands'
import type { PelagoDirectMcpBridge } from './pelago-direct-mcp-bridge'
import { runPelagoDirectLocalPipelineTurn } from './pelago-direct-pipeline-command'
import type { PelagoDirectPromptRegistry } from './pelago-direct-prompt-registry'
import {
  acceptDirectSteerDispatch,
  PelagoDirectSteeringQueue,
  type DirectSteerResolver
} from './pelago-direct-steering'
import type { PelagoDirectInteractionMode } from './pelago-direct-tool-definitions'
import { executePelagoDirectSessionTurn } from './pelago-direct-session-turn'
import { raceWithUnrefTimeout, rejectDirectDispatch } from './pelago-direct-session-turn-helpers'
import type {
  PelagoDirectSessionDeps,
  RunPelagoDirectSessionTurnParams
} from './pelago-direct-session-types'
import type {
  AgentSessionDispatchOutcome,
  StructuredAgentSessionAdapter
} from '../native-chat/agent-session-wire/providers/structured-agent-session-adapter'

export type ActiveDirectTurn = {
  turnId: string
  turnIdentity?: ReturnType<typeof buildDirectJournalIdentity>
  turnScope?: { kind: 'turn'; turnItemId: string }
  isLocalPipeline?: boolean
  steering?: PelagoDirectSteeringQueue
  controller: AbortController
  done: Promise<void>
  releaseRegistry: () => void
}

export function startPelagoDirectActiveTurn(input: {
  deps: PelagoDirectSessionDeps
  prompts: PelagoDirectPromptRegistry
  alwaysAllowed: Set<string>
  unlockedCompactTools: Set<string>
  attachedFilesCache: PelagoDirectAttachedFilesCache
  effectiveWindowCapByModel: Map<string, number>
  mcpBridge: PelagoDirectMcpBridge
  backgroundJobs: PelagoDirectBackgroundJobRegistry
  shouldEmitCompactionNotice: (
    floorKey: string,
    count: number,
    priorJournalCompactedCount?: number
  ) => boolean
  getPermissionChoice: () => AgentChatPermissionChoice
  isEnded: () => boolean
  clearActiveIfCurrent: (turnId: string) => void
  isLocalPipeline: boolean
  turnId: string
  turnIdentity: ReturnType<typeof buildDirectJournalIdentity>
  turnScope: { kind: 'turn'; turnItemId: string }
  userItemId: string
  startedAt: number
  requestedAt: number
  text: string
  userBlocks: readonly NativeChatBlock[]
  resolved: PelagoDirectResolvedSelection | null
  effort?: string
  interactionMode: PelagoDirectInteractionMode
  bot: Bot | null
}): ActiveDirectTurn {
  const { deps, turnId, startedAt, requestedAt, text, resolved, bot } = input
  const record = deps.readRecord()
  const controller = new AbortController()
  const releaseRegistry = registerActivePelagoDirectTurn({
    sessionId: deps.sessionId,
    turnId,
    workspaceId: record?.location.workspaceId ?? null,
    title: record?.conversationName ?? null,
    promptText: text,
    botId: bot?.id ?? null,
    startedAt
  })
  const onDone = (): void => {
    releaseRegistry()
    input.clearActiveIfCurrent(turnId)
  }
  if (input.isLocalPipeline || !resolved) {
    const done = runPelagoDirectLocalPipelineTurn({
      sessionId: deps.sessionId,
      workspaceId: record?.location.workspaceId ?? null,
      turnId,
      turnIdentity: input.turnIdentity,
      turnScope: input.turnScope,
      userItemId: input.userItemId,
      startedAt,
      requestedAt,
      text,
      botToolsToken: deps.botToolsToken,
      signal: controller.signal,
      sink: deps.sink,
      readActsForOwner: deps.readActsForOwner,
      pelagoDirectCollab: deps.pelagoDirectCollab,
      isEnded: input.isEnded,
      onDone
    }).finally(releaseRegistry)
    return {
      turnId,
      turnIdentity: input.turnIdentity,
      turnScope: input.turnScope,
      isLocalPipeline: true,
      controller,
      done,
      releaseRegistry
    }
  }
  const steering = new PelagoDirectSteeringQueue(deps.sessionId, input.userItemId)
  const unsubscribeSteer = steering.onQueued(() => {
    input.backgroundJobs.promoteAllForeground('steer')
  })
  const cleanupTurn = (): void => {
    unsubscribeSteer()
    steering.seal()
    releaseRegistry()
  }
  const modelCapKey = `${resolved.selection.providerId}::${resolved.selection.modelId}`
  const effectiveWindowCapTokens = input.effectiveWindowCapByModel.get(modelCapKey)
  const done = executePelagoDirectSessionTurn({
    ...deps,
    prompts: input.prompts,
    alwaysAllowed: input.alwaysAllowed,
    unlockedCompactTools: input.unlockedCompactTools,
    ...(effectiveWindowCapTokens ? { effectiveWindowCapTokens } : {}),
    onEffectiveWindowNarrowed: (capTokens) => {
      const prev = input.effectiveWindowCapByModel.get(modelCapKey)
      if (!prev || capTokens < prev) {
        input.effectiveWindowCapByModel.set(modelCapKey, capTokens)
      }
    },
    sessionAttachedCache: input.attachedFilesCache,
    permissionChoice: input.getPermissionChoice(),
    getPermissionChoice: input.getPermissionChoice,
    turnId,
    turnIdentity: input.turnIdentity,
    turnScope: input.turnScope,
    userItemId: input.userItemId,
    startedAt,
    requestedAt,
    text,
    userBlocks: input.userBlocks,
    selection: resolved.selection,
    explicit: resolved.explicit,
    passedOverSelection: resolved.passedOver,
    ...(input.effort ? { reasoningEffort: input.effort } : {}),
    interactionMode: input.interactionMode,
    skipIds: new Set([input.userItemId]),
    bot,
    worktreeId: record?.location.workspaceId ?? null,
    mcpBridge: input.mcpBridge,
    steering,
    backgroundJobs: input.backgroundJobs,
    shouldEmitCompactionNotice: input.shouldEmitCompactionNotice,
    isEnded: input.isEnded,
    controller,
    onDone
  }).finally(cleanupTurn)
  return {
    turnId,
    turnIdentity: input.turnIdentity,
    turnScope: input.turnScope,
    isLocalPipeline: false,
    steering,
    controller,
    done,
    releaseRegistry
  }
}

/** Attempts to inject a dispatch as a mid-step steer into a live turn; falls back cleanly if sealed. */
export async function steerActivePelagoDirectTurn(input: {
  dispatch: Parameters<StructuredAgentSessionAdapter['dispatch']>[0]
  text: string
  active: ActiveDirectTurn
  sink: PelagoDirectSessionDeps['sink']
  heldSends: Set<string>
  selected: ReadonlyMap<string, string>
  isClosed: () => boolean
  alreadyPrepared?: boolean
}): Promise<{ outcome: AgentSessionDispatchOutcome | null; prepared: boolean }> {
  const { dispatch, text, active } = input
  const alreadyPrepared = input.alreadyPrepared === true
  if (active.isLocalPipeline || !active.steering || !active.turnIdentity || !active.turnScope) {
    return { outcome: rejectDirectDispatch('queueFull'), prepared: alreadyPrepared }
  }
  const exited = () => input.isClosed() || (dispatch.isCurrent ? !dispatch.isCurrent() : false)
  if (active.steering.isSealed()) {
    await raceWithUnrefTimeout(active.done, 2_000)
    dispatch.signal?.throwIfAborted()
    return exited()
      ? { outcome: rejectDirectDispatch('providerExited'), prepared: alreadyPrepared }
      : { outcome: null, prepared: alreadyPrepared }
  }
  if (!alreadyPrepared) {
    dispatch.onInputPreparation?.()
  }
  input.heldSends.add(dispatch.clientMessageId)
  try {
    if (!alreadyPrepared) {
      await dispatch.beforeDispatch?.()
      dispatch.onExecutionSnapshot?.()
    }
    dispatch.signal?.throwIfAborted()
    if (exited()) {
      return { outcome: rejectDirectDispatch('providerExited'), prepared: true }
    }
    const res = acceptDirectSteerDispatch({
      steering: active.steering,
      sink: input.sink,
      turnIdentity: active.turnIdentity,
      turnScope: active.turnScope,
      clientMessageId: dispatch.clientMessageId,
      text,
      body: dispatch.body,
      requestedAt: dispatch.requestedAt ?? Date.now(),
      ranOptions: Object.fromEntries(input.selected)
    })
    if (res.kind === 'accepted') {
      return { outcome: res.outcome, prepared: true }
    }
    await raceWithUnrefTimeout(active.done, 2_000)
    dispatch.signal?.throwIfAborted()
    return exited()
      ? { outcome: rejectDirectDispatch('providerExited'), prepared: true }
      : { outcome: null, prepared: true }
  } finally {
    input.heldSends.delete(dispatch.clientMessageId)
  }
}

/** Builds the attachment-aware IR parts resolver for mid-turn steering messages. */
export function createDirectSteerPartsResolver(input: {
  args: RunPelagoDirectSessionTurnParams
  actsForOwner: boolean
  imageOpts?: Parameters<typeof resolveDirectUserMessageParts>[1]
  readonlyAllowedFilesMutable?: string[]
}): DirectSteerResolver | undefined {
  const { args, actsForOwner, imageOpts, readonlyAllowedFilesMutable } = input
  if (!args.steering || !imageOpts) {
    return undefined
  }
  return async (steer) => {
    const resolved = await resolveDirectUserMessageParts(steer.blocks, imageOpts)
    if (actsForOwner && readonlyAllowedFilesMutable) {
      const extraFiles = await collectPelagoDirectSessionAttachmentFiles({
        attachmentStoreRoot: args.attachmentStoreRoot,
        blocks: steer.blocks,
        historyUserTexts: steer.text ? [steer.text] : [],
        actsForOwner: true,
        isUploadClaimed: args.isAttachmentUploadClaimed
      }).catch(() => [])
      for (const filePath of extraFiles) {
        if (!readonlyAllowedFilesMutable.includes(filePath)) {
          readonlyAllowedFilesMutable.push(filePath)
        }
        args.sessionAttachedCache?.files.add(filePath)
      }
    }
    return resolved
  }
}
