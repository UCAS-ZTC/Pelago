// Live in-process session state for one acquired Pelago Direct structured chat.
import { randomUUID } from 'node:crypto'
import type { AgentChatPermissionChoice } from '../../shared/agent-launch/permissions/agent-chat-permission-mode'
import { agentJournalItemKey } from '../../shared/agent-session/journal/agent-session-journal-item-key'
import type { AgentSessionPromptResponse } from '../../shared/agent-session/requests/prompts/agent-session-question-answer'
import type { Bot } from '../../shared/bot-types'
import { cancelExecutionApprovalsForSession } from '../bots/pelago-org/pelago-exec-approval-registry'
import {
  clearSessionBlindReviewMode,
  isSessionBlindReviewMode,
  setSessionBlindReviewMode
} from '../plugins/hooks/blind-review-isolation'
import { getHostModelFabricService } from '../model-fabric/model-fabric-runtime-service'
import type {
  AgentSessionDispatchOutcome,
  StructuredAgentSessionAdapter
} from '../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import { AgentSessionPromptUnavailableError } from '../native-chat/agent-session-wire/providers/structured-agent-session-adapter-errors'
import type { StructuredAgentSessionProviderOpenResult } from '../native-chat/agent-session-wire/startup/structured-agent-session-provider-open-contract'
import {
  isPelagoDirectTurnInterruptedByUpdate,
  markPelagoDirectTurnManuallyAborted
} from './pelago-direct-active-turns-registry'
import { hasDirectDispatchContent } from './pelago-direct-attachments'
import { PelagoDirectBackgroundJobRegistry } from './pelago-direct-background-promotion'
import { closeControlledBrowserSession } from './pelago-direct-browser-port'
import { clearSessionCalibrationState } from './pelago-direct-context-usage'
import { buildDirectJournalIdentity } from './pelago-direct-journal-input'
import { clearSessionToolClearingWatermark } from './pelago-direct-tool-clearing'
import {
  emitPelagoDirectLocalHelpTurn,
  isPelagoDirectHelpCommand,
  type PelagoDirectAttachedFilesCache
} from './pelago-direct-local-commands'
import { PelagoDirectMcpBridge } from './pelago-direct-mcp-bridge'
import { resolvePelagoDirectSelection } from './pelago-direct-model-catalog'
import { isPelagoDirectPipelineCommand } from './pelago-direct-pipeline-command'
import { PelagoDirectPromptRegistry } from './pelago-direct-prompt-registry'
import {
  applyPelagoDirectOption,
  normalizePelagoDirectInteractionMode,
  resolveAndSyncDirectDispatchOptions,
  syncPelagoDirectSelectedEffort
} from './pelago-direct-session-options'
import {
  buildDirectProviderHandleLink,
  extractDirectUserText,
  rejectDirectDispatch
} from './pelago-direct-session-turn'
import {
  buildDirectEndedLifecycleEvent,
  createCompactionNoticeGate,
  loadPelagoDirectOpenCatalog,
  raceWithUnrefTimeout
} from './pelago-direct-session-turn-helpers'
import {
  startPelagoDirectActiveTurn,
  steerActivePelagoDirectTurn,
  type ActiveDirectTurn
} from './pelago-direct-session-turn-launch'
import type { PelagoDirectSessionDeps } from './pelago-direct-session-types'

export type { PelagoDirectSessionDeps }

type DirectDispatchInput = Parameters<StructuredAgentSessionAdapter['dispatch']>[0]

export class PelagoDirectSession {
  readonly prompts = new PelagoDirectPromptRegistry()
  readonly alwaysAllowed = new Set<string>()
  readonly unlockedCompactTools = new Set<string>()
  readonly attachedFilesCache: PelagoDirectAttachedFilesCache = { floorKey: null, files: new Set() }
  readonly selected = new Map<string, string>()
  readonly heldSends = new Set<string>()
  readonly mcpBridge: PelagoDirectMcpBridge
  readonly backgroundJobs: PelagoDirectBackgroundJobRegistry
  private readonly effectiveWindowCapByModel = new Map<string, number>()
  private userPickedModel = false
  private dispatchLaunchPromise: Promise<void> | null = null
  permissionChoice: AgentChatPermissionChoice
  activeTurn: ActiveDirectTurn | null = null
  opened = false
  closed = false
  private endedEmitted = false
  private readonly shouldEmitCompactionNotice = createCompactionNoticeGate()

  constructor(readonly deps: PelagoDirectSessionDeps) {
    this.mcpBridge = new PelagoDirectMcpBridge({ initialBotId: deps.initialBotId ?? null })
    this.backgroundJobs = new PelagoDirectBackgroundJobRegistry(deps.sessionId)
    for (const [k, v] of Object.entries(deps.initialOptions)) {
      if (v) {
        this.selected.set(k, k === 'interactionMode' ? normalizePelagoDirectInteractionMode(v) : v)
      }
    }
    if (this.selected.get('blindReviewMode') === 'true') {
      setSessionBlindReviewMode(deps.sessionId, true)
    }
    this.permissionChoice = deps.initialPermissionMode ?? 'ask'
  }

  get liveTurnId(): string | null { return this.activeTurn?.turnId ?? null }
  get steeringMode(): 'inject' | 'queue' { return this.activeTurn?.isLocalPipeline ? 'queue' : 'inject' }
  get holdsDispatch(): boolean { return this.activeTurn !== null || this.heldSends.size > 0 }
  listBackgroundJobs = () => this.backgroundJobs.listJobs()
  getBackgroundJob = (jobId: string) => this.backgroundJobs.getJob(jobId)
  waitForBackgroundJob = (jobId: string, timeoutMs?: number) => this.backgroundJobs.waitForJob(jobId, timeoutMs)
  cancelBackgroundJob = (jobId: string, reason?: string) => this.backgroundJobs.cancelJob(jobId, reason)

  async open(): Promise<StructuredAgentSessionProviderOpenResult> {
    if (this.closed) { throw new Error('Pelago Direct session closed before open.') }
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
      catalogListing: { models, ...(defaultModelId ? { configuredDefault: { modelId: defaultModelId } } : {}) }
    }
  }

  setOption(key: string, value: string): Readonly<Record<string, string>> {
    if (key === 'model') { this.userPickedModel = true }
    if (key === 'blindReviewMode') {
      setSessionBlindReviewMode(this.deps.sessionId, value === 'true')
    }
    return applyPelagoDirectOption(this.selected, key, value)
  }

  async dispatch(input: DirectDispatchInput): Promise<AgentSessionDispatchOutcome> {
    const exited = () => this.closed || (input.isCurrent ? !input.isCurrent() : false)
    if (exited()) { return rejectDirectDispatch('providerExited') }
    const text = extractDirectUserText(input.body)
    if (!text && !hasDirectDispatchContent(input.body.blocks)) { return rejectDirectDispatch('attachmentUnreadable') }
    input.signal?.throwIfAborted()
    let alreadyPrepared = false
    for (let attempt = 0; attempt < 4; attempt += 1) {
      if (this.dispatchLaunchPromise) {
        await raceWithUnrefTimeout(this.dispatchLaunchPromise, 5_000)
        input.signal?.throwIfAborted()
        if (exited()) { return rejectDirectDispatch('providerExited') }
      }
      if (!this.activeTurn) { break }
      const steerRes = await steerActivePelagoDirectTurn({
        dispatch: input, text, active: this.activeTurn, sink: this.deps.sink,
        heldSends: this.heldSends, selected: this.selected, isClosed: () => this.closed, alreadyPrepared
      })
      if (steerRes.outcome) { return steerRes.outcome }
      alreadyPrepared = alreadyPrepared || steerRes.prepared
      if (!this.activeTurn && !this.dispatchLaunchPromise) { break }
    }
    if (this.activeTurn || this.dispatchLaunchPromise) { return rejectDirectDispatch('queueFull') }
    if (!alreadyPrepared) { input.onInputPreparation?.() }
    let releaseLaunch!: () => void
    this.dispatchLaunchPromise = new Promise<void>((r) => { releaseLaunch = r })
    try {
      return await this.runAuthorizedDispatch(input, text, alreadyPrepared)
    } finally {
      this.dispatchLaunchPromise = null
      releaseLaunch()
    }
  }

  private async resolveDispatchTarget(input: DirectDispatchInput, bot: Bot | null, isLocalCommand: boolean) {
    if (isLocalCommand) { return null }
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
    text: string,
    alreadyPrepared = false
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
      input.executionOptions,
      this.deps.readRecord()?.options?.interactionMode
    )
    const persistedBlindReview =
      this.selected.get('blindReviewMode') ?? this.deps.readRecord()?.options?.blindReviewMode
    if (persistedBlindReview === 'true' || persistedBlindReview === 'false') {
      setSessionBlindReviewMode(this.deps.sessionId, persistedBlindReview === 'true')
    } else if (isSessionBlindReviewMode(this.deps.sessionId)) {
      this.selected.set('blindReviewMode', 'true')
    }

    this.heldSends.add(input.clientMessageId)
    try {
      if (!alreadyPrepared) {
        await input.beforeDispatch?.()
        input.onExecutionSnapshot?.()
      }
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
      this.activeTurn = startPelagoDirectActiveTurn({
        deps: this.deps, prompts: this.prompts, alwaysAllowed: this.alwaysAllowed,
        unlockedCompactTools: this.unlockedCompactTools, attachedFilesCache: this.attachedFilesCache,
        effectiveWindowCapByModel: this.effectiveWindowCapByModel, mcpBridge: this.mcpBridge,
        backgroundJobs: this.backgroundJobs,
        shouldEmitCompactionNotice: this.shouldEmitCompactionNotice,
        getPermissionChoice: () => this.permissionChoice, isEnded: () => this.endedEmitted,
        clearActiveIfCurrent: (id) => { if (this.activeTurn?.turnId === id) { this.activeTurn = null } },
        isLocalPipeline, turnId, turnIdentity, turnScope, userItemId, startedAt, requestedAt, text,
        userBlocks: input.body.blocks, resolved, ...(effort ? { effort } : {}), interactionMode, bot
      })
      return { state: 'accepted', providerIdentity: userIdentity, ranOptions: Object.fromEntries(this.selected) }
    } finally {
      this.heldSends.delete(input.clientMessageId)
    }
  }

  async answerPrompt(itemId: string, response: AgentSessionPromptResponse, commit: () => Promise<void>): Promise<void> {
    const status = await this.prompts.resolveByItemId(itemId, response, () => commit().then(() => true))
    if (status === 'not-found' || status === 'already-claimed' || status === 'invalid-response') {
      throw new AgentSessionPromptUnavailableError(`Prompt "${itemId}" unavailable (${status}).`)
    }
  }

  async dismissPrompt(itemId: string, commit: () => Promise<void>, answer = true): Promise<void> {
    const status = await this.prompts.dismissByItemId(itemId, () => commit().then(() => true), answer)
    if (status === 'not-found' || status === 'already-claimed') {
      throw new AgentSessionPromptUnavailableError(`Prompt "${itemId}" unavailable (${status}).`)
    }
  }

  revokeToolPermissions(): number {
    const count = this.alwaysAllowed.size
    this.alwaysAllowed.clear()
    return count
  }

  interruptActiveTurn(turnId?: string): { cancelled: boolean; turnId?: string } {
    const active = this.activeTurn
    if (!active || (turnId !== undefined && active.turnId !== turnId)) {
      return { cancelled: false }
    }
    markPelagoDirectTurnManuallyAborted(this.deps.sessionId, active.turnId)
    active.steering?.cancelAll('user-cancelled')
    this.prompts.cancelAll()
    cancelExecutionApprovalsForSession(this.deps.sessionId, 'Turn interrupted before approval.')
    active.controller.abort('user-cancelled')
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
    clearSessionCalibrationState(this.deps.sessionId)
    clearSessionBlindReviewMode(this.deps.sessionId)
    void clearSessionToolClearingWatermark(this.deps.sessionId).catch(() => undefined)
    this.prompts.cancelAll()
    cancelExecutionApprovalsForSession(this.deps.sessionId, 'Session closed before approval.')
    const active = this.activeTurn
    if (active) {
      const abortReason = isPelagoDirectTurnInterruptedByUpdate(this.deps.sessionId, active.turnId)
        ? 'update-quit'
        : 'session-closed'
      active.steering?.cancelAll(abortReason)
      active.controller.abort(abortReason)
    }
    this.backgroundJobs.disposeAll('session-closed')
    await this.awaitTurnEnd(2_000)
    await this.backgroundJobs.awaitSettled(1_500)
    active?.releaseRegistry()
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
