// Turn-launch execution wiring extracted from PelagoDirectSession to keep session state concise.
import type { AgentChatPermissionChoice } from '../../shared/agent-launch/permissions/agent-chat-permission-mode'
import type { Bot } from '../../shared/bot-types'
import type { ModelFabricSelectionRef } from '../../shared/model-fabric/model-fabric-identifiers'
import type { NativeChatBlock } from '../../shared/native-chat/native-chat-types'
import { registerActivePelagoDirectTurn } from './pelago-direct-active-turns-registry'
import type { buildDirectJournalIdentity } from './pelago-direct-journal-input'
import type { PelagoDirectAttachedFilesCache } from './pelago-direct-local-commands'
import type { PelagoDirectMcpBridge } from './pelago-direct-mcp-bridge'
import { runPelagoDirectLocalPipelineTurn } from './pelago-direct-pipeline-command'
import type { PelagoDirectPromptRegistry } from './pelago-direct-prompt-registry'
import type { PelagoDirectInteractionMode } from './pelago-direct-tool-definitions'
import { executePelagoDirectSessionTurn } from './pelago-direct-session-turn'
import type { PelagoDirectSessionDeps } from './pelago-direct-session-types'

export type ActiveDirectTurn = {
  turnId: string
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
  resolved: { selection: ModelFabricSelectionRef; explicit: boolean } | null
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
    return { turnId, controller, done, releaseRegistry }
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
    ...(input.effort ? { reasoningEffort: input.effort } : {}),
    interactionMode: input.interactionMode,
    skipIds: new Set([input.userItemId]),
    bot,
    worktreeId: record?.location.workspaceId ?? null,
    mcpBridge: input.mcpBridge,
    shouldEmitCompactionNotice: input.shouldEmitCompactionNotice,
    isEnded: input.isEnded,
    controller,
    onDone
  }).finally(releaseRegistry)
  return { turnId, controller, done, releaseRegistry }
}
