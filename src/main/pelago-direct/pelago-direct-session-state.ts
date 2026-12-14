// Live in-process session state for one acquired Pelago Direct structured chat.
import { randomUUID } from 'node:crypto'
import type { AgentChatPermissionChoice } from '../../shared/agent-launch/permissions/agent-chat-permission-mode'
import { agentJournalItemKey } from '../../shared/agent-session/journal/agent-session-journal-item-key'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { AgentSessionPromptResponse } from '../../shared/agent-session/requests/prompts/agent-session-question-answer'
import type { Bot } from '../../shared/bot-types'
import type { ModelFabricSelectionRef } from '../../shared/model-fabric/model-fabric-identifiers'
import type {
  PelagoModelBudget,
  PelagoRoutableTier
} from '../../shared/ztc-bots/pelago-model-registry-schema'
import type { PelagoVerifiedArtifact } from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import type { ReadOnlySessionMode } from '../bots/bot-look-around-policy'
import { getHostModelFabricService } from '../model-fabric/model-fabric-runtime-service'
import type { AgentSessionJournalReads } from '../native-chat/agent-session-journal/journal-reads'
import type { StructuredAgentSessionEventSink } from '../native-chat/agent-session-wire/journal-ingress/structured-agent-session-event-sink'
import type {
  AgentSessionDispatchOutcome,
  StructuredAgentSessionAdapter,
  StructuredAgentSessionLifecycleEvent
} from '../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import { AgentSessionPromptUnavailableError } from '../native-chat/agent-session-wire/providers/structured-agent-session-adapter-errors'
import type { StructuredAgentSessionProviderOpenResult } from '../native-chat/agent-session-wire/startup/structured-agent-session-provider-open-contract'
import { hasDirectDispatchContent } from './pelago-direct-attachments'
import { buildDirectJournalIdentity } from './pelago-direct-journal-input'
import { PelagoDirectMcpBridge } from './pelago-direct-mcp-bridge'
import {
  formatPelagoDirectModelOptionId,
  resolvePelagoDirectSelection
} from './pelago-direct-model-catalog'
import { PelagoDirectPromptRegistry } from './pelago-direct-prompt-registry'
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
import type { PelagoDirectInteractionMode } from './pelago-direct-tool-definitions'

type DirectDispatchInput = Parameters<StructuredAgentSessionAdapter['dispatch']>[0]
type ActiveDirectTurn = { turnId: string; controller: AbortController; done: Promise<void> }

export type PelagoDirectSessionDeps = {
  sessionId: string
  fence: number
  spawnToken: string
  generation: string
  launchDirectory: string
  sink: StructuredAgentSessionEventSink
  reads: () => Pick<AgentSessionJournalReads, 'contextFloor' | 'visitItems' | 'cursor'>
  readRecord: () => AgentSessionRecord | null
  readBot: () => Bot | null
  readGlobalDefaultModelFabric?: () => ModelFabricSelectionRef | null
  initialBotId?: string | null
  botToolsToken?: string
  readActsForOwner?: () => boolean
  resolveBotBudget?: (bot: Bot) => Promise<PelagoModelBudget | undefined>
  resolveBotAllowedTiers?: (bot: Bot) => Promise<readonly PelagoRoutableTier[]>
  saveVerifiedArtifact?: (artifact: PelagoVerifiedArtifact) => Promise<PelagoVerifiedArtifact>
  readOnlyMode: ReadOnlySessionMode | null
  standingInstructions: string | null
  initialOptions: Readonly<Record<string, string>>
  initialPermissionMode?: AgentChatPermissionChoice
  onLifecycle: (event: StructuredAgentSessionLifecycleEvent) => void
}

export class PelagoDirectSession {
  readonly prompts = new PelagoDirectPromptRegistry()
  readonly alwaysAllowed = new Set<string>()
  readonly selected = new Map<string, string>()
  readonly heldSends = new Set<string>()
  readonly mcpBridge: PelagoDirectMcpBridge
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
    const trimmed = value.trim()
    if (trimmed) {
      this.selected.set(key, trimmed)
    } else {
      this.selected.delete(key)
    }
    return Object.fromEntries(this.selected)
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

  private async runAuthorizedDispatch(
    input: DirectDispatchInput,
    text: string
  ): Promise<AgentSessionDispatchOutcome> {
    const bot = this.deps.readBot()
    const resolved = await resolvePelagoDirectSelection({
      turnModelOption: input.executionOptions?.model,
      explicitUserModelOption: this.userPickedModel ? this.selected.get('model') : undefined,
      recordModelFabric: this.deps.readRecord()?.modelFabric,
      botModelFabric: bot?.modelFabric,
      savedModelOption: this.selected.get('model'),
      globalDefaultModelFabric: this.deps.readGlobalDefaultModelFabric?.() ?? null
    })
    if (!resolved) {
      return rejectDirectDispatch('modelNotSelected')
    }
    const interactionMode: PelagoDirectInteractionMode =
      input.executionOptions?.interactionMode ??
      (this.selected.get('interactionMode') === 'plan' ? 'plan' : 'default')
    const modelId = formatPelagoDirectModelOptionId(
      resolved.selection.providerId,
      resolved.selection.modelId
    )
    this.selected.set('model', modelId)
    this.selected.set('interactionMode', interactionMode)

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

      const controller = new AbortController()
      const done = executePelagoDirectSessionTurn({
        ...this.deps,
        prompts: this.prompts,
        alwaysAllowed: this.alwaysAllowed,
        permissionChoice: this.permissionChoice,
        getPermissionChoice: () => this.permissionChoice,
        turnId,
        turnIdentity,
        turnScope,
        userItemId,
        startedAt,
        requestedAt,
        text,
        userBlocks: input.body.blocks,
        selection: resolved.selection,
        explicit: resolved.explicit,
        interactionMode,
        skipIds: new Set([userItemId]),
        bot,
        worktreeId: this.deps.readRecord()?.location.workspaceId ?? null,
        mcpBridge: this.mcpBridge,
        shouldEmitCompactionNotice: this.shouldEmitCompactionNotice,
        isEnded: () => this.endedEmitted,
        controller,
        onDone: () => {
          if (this.activeTurn?.turnId === turnId) {
            this.activeTurn = null
          }
        }
      })
      this.activeTurn = { turnId, controller, done }
      return {
        state: 'accepted',
        providerIdentity: userIdentity,
        ranOptions: Object.fromEntries(this.selected)
      }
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
    this.prompts.cancelAll()
    this.activeTurn?.controller.abort('session-closed')
    await this.awaitTurnEnd(2_000)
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
