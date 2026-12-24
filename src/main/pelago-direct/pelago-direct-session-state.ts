// Live in-process session state for one acquired Pelago Direct structured chat.
import { randomUUID } from 'node:crypto'
import type { AgentChatPermissionChoice } from '../../shared/agent-launch/permissions/agent-chat-permission-mode'
import { agentJournalItemKey } from '../../shared/agent-session/journal/agent-session-journal-item-key'
import type { AgentSessionPromptResponse } from '../../shared/agent-session/requests/prompts/agent-session-question-answer'
import type { Bot } from '../../shared/bot-types'
import { getHostModelFabricService } from '../model-fabric/model-fabric-runtime-service'
import { cancelExecutionApprovalsForSession } from '../bots/pelago-org/pelago-exec-approval-registry'
import { closeControlledBrowserSession } from './pelago-direct-browser-port'
import type {
  AgentSessionDispatchOutcome,
  StructuredAgentSessionAdapter
} from '../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import { AgentSessionPromptUnavailableError } from '../native-chat/agent-session-wire/providers/structured-agent-session-adapter-errors'
import type { StructuredAgentSessionProviderOpenResult } from '../native-chat/agent-session-wire/startup/structured-agent-session-provider-open-contract'
import { hasDirectDispatchContent } from './pelago-direct-attachments'
import { buildDirectJournalIdentity } from './pelago-direct-journal-input'
import {
  emitPelagoDirectLocalHelpTurn,
  isPelagoDirectHelpCommand,
  type PelagoDirectAttachedFilesCache
} from './pelago-direct-local-commands'
import {
  isPelagoDirectPipelineCommand,
  runPelagoDirectLocalPipelineTurn
} from './pelago-direct-pipeline-command'
import { PelagoDirectMcpBridge } from './pelago-direct-mcp-bridge'
import { resolvePelagoDirectSelection } from './pelago-direct-model-catalog'
import { PelagoDirectPromptRegistry } from './pelago-direct-prompt-registry'
import {
  applyPelagoDirectOption,
  resolveAndSyncDirectDispatchOptions,
  syncPelagoDirectSelectedEffort
} from './pelago-direct-session-options'
import {
  buildDirectProviderHandleLink,
  executePelagoDirectSessionTurn,
  extractDirectUserText,
  rejectDirectDispatch
} from './pelago-direct-session-turn'
import {
  buildDirectEndedLifecycleEvent,
  createCompactionNoticeGate,
  loadPelagoDirectOpenCatalog,
  raceWithUnrefTimeout
} from './pelago-direct-session-turn-helpers'
import type { PelagoDirectSessionDeps } from './pelago-direct-session-types'

export type { PelagoDirectSessionDeps }

type DirectDispatchInput = Parameters<StructuredAgentSessionAdapter['dispatch']>[0]
type ActiveDirectTurn = { turnId: string; controller: AbortController; done: Promise<void> }

export class PelagoDirectSession {
  readonly prompts = new PelagoDirectPromptRegistry()
  readonly alwaysAllowed = new Set<string>()
  readonly unlockedCompactTools = new Set<string>()
  readonly attachedFilesCache: PelagoDirectAttachedFilesCache = { floorKey: null, files: new Set() }
  readonly selected = new Map<string, string>()
  readonly heldSends = new Set<string>()
  readonly mcpBridge: PelagoDirectMcpBridge
  private readonly effectiveWindowCapByModel = new Map<string, number>()
  private userPickedModel = false
  private dispatching = false
  permissionChoice: AgentChatPermissionChoice
  activeTurn: ActiveDirectTurn | null = null
  opened = false
  closed = false
  private endedEmitted = false
  private readonly shouldEmitCompactionNotice = createCompactionNoticeGate()

  constructor(readonly deps: PelagoDirectSessionDeps) {
    this.mcpBridge = new PelagoDirectMcpBridge({ initialBotId: deps.initialBotId ?? null })
    for (const [k, v] of Object.entries(deps.initialOptions)) {
      if (v) {
        this.selected.set(k, v)
      }
    }
    this.permissionChoice = deps.initialPermissionMode ?? 'ask'
  }

  get liveTurnId(): string | null {
    return this.activeTurn?.turnId ?? null
  }
  get holdsDispatch(): boolean {
    return this.activeTurn !== null || this.heldSends.size > 0
  }

  async open(): Promise<StructuredAgentSessionProviderOpenResult> {
    if (this.closed) {
      throw new Error('Pelago Direct session closed before open.')
    }
    const record = this.deps.readRecord()
    const { models, defaultModelId, nextModel } = await loadPelagoDirectOpenCatalog({
      explicitUserModelOption: this.userPickedModel ? this.selected.get('model') : undefined,
      recordModelFabric: record?.modelFabric,
      botModelFabric: this.deps.readBot()?.modelFabric,
      savedModelOption: this.selected.get('model'),
      globalDefaultModelFabric: this.deps.readGlobalDefaultModelFabric?.() ?? null
    })
    if (nextModel) {
      this.selected.set('model', nextModel)
      syncPelagoDirectSelectedEffort(this.selected, nextModel)
    }
    this.opened = true
    return {
      ...buildDirectProviderHandleLink(this.deps.sessionId, this.deps.fence, record),
      reportedOptions: Object.fromEntries(this.selected),
      catalogListing: {
        models,
        ...(defaultModelId ? { configuredDefault: { modelId: defaultModelId } } : {})
      }
    }
  }

  setOption(key: string, value: string): Readonly<Record<string, string>> {
    if (key === 'model') {
      this.userPickedModel = true
    }
    return applyPelagoDirectOption(this.selected, key, value)
  }

  async dispatch(input: DirectDispatchInput): Promise<AgentSessionDispatchOutcome> {
    if (this.closed || (input.isCurrent && !input.isCurrent())) {
      return rejectDirectDispatch('providerExited')
    }
    if (this.activeTurn || this.dispatching) {
      return rejectDirectDispatch('queueFull')
    }
    const text = extractDirectUserText(input.body)
    if (!text && !hasDirectDispatchContent(input.body.blocks)) {
      return rejectDirectDispatch('attachmentUnreadable')
    }
    input.signal?.throwIfAborted()
    input.onInputPreparation?.()
    this.dispatching = true
    try {
      return await this.runAuthorizedDispatch(input, text)
    } finally {
      this.dispatching = false
    }
  }

  private async resolveDispatchTarget(
    input: DirectDispatchInput,
    bot: Bot | null,
    isLocalCommand: boolean
  ) {
    if (isLocalCommand) {
      return null
    }
    return resolvePelagoDirectSelection({
      turnModelOption: input.executionOptions?.model,
      explicitUserModelOption: this.userPickedModel ? this.selected.get('model') : undefined,
      recordModelFabric: this.deps.readRecord()?.modelFabric,
      botModelFabric: bot?.modelFabric,
      savedModelOption: this.selected.get('model'),
      globalDefaultModelFabric: this.deps.readGlobalDefaultModelFabric?.() ?? null
    })
  }

  private async runAuthorizedDispatch(
    input: DirectDispatchInput,
    text: string
  ): Promise<AgentSessionDispatchOutcome> {
    const isLocalHelp = isPelagoDirectHelpCommand(text, input.body.blocks)
    const isLocalPipeline =
      !isLocalHelp &&
      this.deps.pelagoDirectCollab?.hasActivePipelineSession?.(this.deps.sessionId) !== true &&
      isPelagoDirectPipelineCommand(text, input.body)
    const bot = this.deps.readBot()
    const resolved = await this.resolveDispatchTarget(input, bot, isLocalHelp || isLocalPipeline)
    if (!isLocalHelp && !isLocalPipeline && !resolved) {
      return rejectDirectDispatch('modelNotSelected')
    }
    const { interactionMode, effort } = resolveAndSyncDirectDispatchOptions(
      this.selected,
      resolved?.selection ?? null,
      input.executionOptions
    )

    this.heldSends.add(input.clientMessageId)
    try {
      await input.beforeDispatch?.()
      input.onExecutionSnapshot?.()
      input.signal?.throwIfAborted()
      if (this.closed || (input.isCurrent && !input.isCurrent())) {
        return rejectDirectDispatch('providerExited')
      }
      if (this.activeTurn) {
        return rejectDirectDispatch('queueFull')
      }
      const turnId = `pd-turn-${randomUUID()}`
      const startedAt = Date.now()
      const requestedAt = input.requestedAt ?? startedAt
      const turnIdentity = buildDirectJournalIdentity('pelago-direct', this.deps.sessionId, turnId)
      const turnScope = { kind: 'turn' as const, turnItemId: agentJournalItemKey(turnIdentity) }
      // Reuse the client submission identity directly so handover decorations never duplicate user bubbles.
      const userIdentity = { provider: 'orca' as const, clientMessageId: input.clientMessageId }
      const userItemId = agentJournalItemKey(userIdentity)
      this.deps.sink.appendItem(
        turnIdentity,
        { kind: 'turn', turnId, state: 'running', userItemId, startedAt, requestedAt },
        { turnScope }
      )
      this.deps.sink.publish()

      if (isLocalHelp) {
        emitPelagoDirectLocalHelpTurn({
          sessionId: this.deps.sessionId, turnId, turnIdentity, turnScope, userItemId, startedAt, requestedAt, sink: this.deps.sink
        })
        return { state: 'accepted', providerIdentity: userIdentity, ranOptions: Object.fromEntries(this.selected) }
      }
      if (isLocalPipeline || !resolved) {
        const controller = new AbortController()
        const done = runPelagoDirectLocalPipelineTurn({
          sessionId: this.deps.sessionId,
          workspaceId: this.deps.readRecord()?.location.workspaceId ?? null,
          turnId, turnIdentity, turnScope, userItemId, startedAt, requestedAt, text,
          botToolsToken: this.deps.botToolsToken, signal: controller.signal,
          sink: this.deps.sink, readActsForOwner: this.deps.readActsForOwner,
          pelagoDirectCollab: this.deps.pelagoDirectCollab, isEnded: () => this.endedEmitted,
          onDone: () => {
            if (this.activeTurn?.turnId === turnId) {
              this.activeTurn = null
            }
          }
        })
        this.activeTurn = { turnId, controller, done }
        return { state: 'accepted', providerIdentity: userIdentity, ranOptions: Object.fromEntries(this.selected) }
      }
      const controller = new AbortController()
      const modelCapKey = `${resolved.selection.providerId}::${resolved.selection.modelId}`
      const effectiveWindowCapTokens = this.effectiveWindowCapByModel.get(modelCapKey)
      const done = executePelagoDirectSessionTurn({
        ...this.deps, prompts: this.prompts, alwaysAllowed: this.alwaysAllowed,
        unlockedCompactTools: this.unlockedCompactTools,
        ...(effectiveWindowCapTokens ? { effectiveWindowCapTokens } : {}),
        onEffectiveWindowNarrowed: (capTokens) => {
          const prev = this.effectiveWindowCapByModel.get(modelCapKey)
          if (!prev || capTokens < prev) {
            this.effectiveWindowCapByModel.set(modelCapKey, capTokens)
          }
        },
        sessionAttachedCache: this.attachedFilesCache, permissionChoice: this.permissionChoice,
        getPermissionChoice: () => this.permissionChoice,
        turnId, turnIdentity, turnScope, userItemId, startedAt, requestedAt, text,
        userBlocks: input.body.blocks, selection: resolved.selection, explicit: resolved.explicit,
        ...(effort ? { reasoningEffort: effort } : {}),
        interactionMode, skipIds: new Set([userItemId]), bot,
        worktreeId: this.deps.readRecord()?.location.workspaceId ?? null,
        mcpBridge: this.mcpBridge, shouldEmitCompactionNotice: this.shouldEmitCompactionNotice,
        isEnded: () => this.endedEmitted, controller,
        onDone: () => {
          if (this.activeTurn?.turnId === turnId) {
            this.activeTurn = null
          }
        }
      })
      this.activeTurn = { turnId, controller, done }
      return { state: 'accepted', providerIdentity: userIdentity, ranOptions: Object.fromEntries(this.selected) }
    } finally {
      this.heldSends.delete(input.clientMessageId)
    }
  }

  async answerPrompt(
    itemId: string,
    response: AgentSessionPromptResponse,
    commit: () => Promise<void>
  ): Promise<void> {
    const status = await this.prompts.resolveByItemId(itemId, response, () =>
      commit().then(() => true)
    )
    if (status === 'not-found' || status === 'already-claimed' || status === 'invalid-response') {
      throw new AgentSessionPromptUnavailableError(`Prompt "${itemId}" unavailable (${status}).`)
    }
  }

  async dismissPrompt(itemId: string, commit: () => Promise<void>, answer = true): Promise<void> {
    const status = await this.prompts.dismissByItemId(
      itemId,
      () => commit().then(() => true),
      answer
    )
    if (status === 'not-found' || status === 'already-claimed') {
      throw new AgentSessionPromptUnavailableError(`Prompt "${itemId}" unavailable (${status}).`)
    }
  }

  interruptActiveTurn(turnId?: string): { cancelled: boolean; turnId?: string } {
    const active = this.activeTurn
    if (!active || (turnId !== undefined && active.turnId !== turnId)) {
      return { cancelled: false }
    }
    this.prompts.cancelAll()
    cancelExecutionApprovalsForSession(this.deps.sessionId, 'Turn interrupted before approval.')
    active.controller.abort('turn-cancelled')
    return { cancelled: true, turnId: active.turnId }
  }

  async awaitTurnEnd(timeoutMs = 2_000): Promise<void> {
    if (this.activeTurn) {
      await raceWithUnrefTimeout(this.activeTurn.done, timeoutMs)
    }
  }

  async close(requested: boolean, reason = 'Pelago Direct session closed'): Promise<boolean> {
    this.closed = true
    this.attachedFilesCache.files.clear()
    this.unlockedCompactTools.clear()
    this.effectiveWindowCapByModel.clear()
    this.prompts.cancelAll()
    cancelExecutionApprovalsForSession(this.deps.sessionId, 'Session closed before approval.')
    this.activeTurn?.controller.abort('session-closed')
    await this.awaitTurnEnd(2_000)
    await closeControlledBrowserSession(this.deps.sessionId)
    await this.mcpBridge.close()
    getHostModelFabricService().revokeSessionByFence(this.deps.sessionId, this.deps.fence)
    if (!this.endedEmitted) {
      this.endedEmitted = true
      const { sessionId, fence, generation } = this.deps
      this.deps.onLifecycle(
        buildDirectEndedLifecycleEvent({ sessionId, fence, generation, requested, reason })
      )
    }
    return true
  }
}
