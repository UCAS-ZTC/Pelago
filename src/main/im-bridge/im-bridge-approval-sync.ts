// Bidirectional real-time sync for Governance Proposals, Pipeline Gates & Interactive IM Q&A.
import { randomUUID } from 'node:crypto'
import { BoundedMap } from '../../shared/collections/bounded-map'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import type { ImBridgeChannelId, ImBridgeOwnerBinding } from '../../shared/im-bridge/im-bridge-schemas'
import type { PelagoGovernanceProposalRecord } from '../../shared/ztc-bots/pelago-governance-contract'
import type { ExternalCliAskLifecycleEvent, UnifiedApprovalAsk } from '../../shared/approvals/unified-approval-ask'
import type { PelagoProposalLifecycleEvent } from '../bots/pelago-org/pelago-org-host'
import { readZtcSharedDefaults } from '../bots/ztc-shared/ztc-shared-defaults-and-skills'
import { getStructuredAgentSessionHost, onStructuredAgentSessionHostChanged } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { collectActiveModelFabricVaultSecrets } from '../pelago-direct/pelago-direct-model-catalog'
import { collectPendingInlineApprovals, type ImApprovalSyncHost, type ImCallbackTapOutcome, type ImMarkResolvedOptions } from './im-bridge-approval-executor'
import {
  createImApprovalPersistenceController, formatProposalDecidedBanner, reconcileHydratedGovernanceCards,
  reconcileSessionPendingPrompts, repushPendingApprovalsForChannel, resolveClosedSessionApprovalCards,
  subscribeImApprovalHost, type ImApprovalPersistenceController
} from './im-bridge-approval-persistence'
import { approvalNoticeInWords, approvalOutcomeInWords } from './im-bridge-approval-notices'
import { formatExternalCliAskClosedBanner, publishExternalCliAskCards } from './im-bridge-external-cli-ask-cards'
import { publishGovernanceProposalCards, publishInlinePromptCards } from './im-bridge-approval-publisher'
import {
  dropTrackedChannelMessages, handleImApprovalCallbackTap, recordTrackedApprovalMessage, resolveTrackedApprovalCards,
  type ImApprovalDeliveryMessage, type ImApprovalSyncDeps, type TrackedImApprovalRecord
} from './im-bridge-approval-tracking'
import { ImBridgeCallbackRegistry } from './im-bridge-callback-registry'
import type { ImPendingInlineApprovalSummary } from './im-bridge-command-router'
import { dispatchApprovalCallbackEntry } from './im-bridge-governance-cards'
import type { ImInboundMessage } from './im-bridge-inbound-types'
import { ImInteractivePromptStore } from './im-bridge-interactive-store'
import { consumeOwnerInteractiveTextReply, type ImTextReplyConsumeResult } from './im-bridge-interactive-text'
import type { ImRenderedCardPayload } from './im-bridge-prompt-cards'

export type { ImApprovalSyncHost, ImCallbackTapOutcome } from './im-bridge-approval-executor'
export type { ImApprovalDeliveryMessage, ImApprovalSyncDeps } from './im-bridge-approval-tracking'

const govTargetKey = (proposalId: string): string => `gov:${proposalId}`
const cliAskTargetKey = (askId: string): string => `cli-ask:${askId}`
const promptTargetKey = (sessionId: string, itemId: string): string =>
  `prompt:${sessionId}:${itemId}`

export class ImBridgeApprovalSync {
  readonly callbacks = new ImBridgeCallbackRegistry()
  readonly interactivePrompts: ImInteractivePromptStore
  private readonly tracked = new Map<string, TrackedImApprovalRecord>()
  private readonly knownPendingBySession = new Map<string, Set<string>>()
  private readonly resolvingFromIm = new Set<string>()
  private readonly targetQueues = new Map<string, Promise<void>>()
  private readonly decidedGovKeys = new BoundedMap<string, true>({ maxEntries: 512 })
  private readonly liveCliAskIds = new Set<string>()
  private readonly channelGen: Record<ImBridgeChannelId, number> = { feishu: 0, telegram: 0 }
  private readonly subscriberId = `pelago-im-approvals:${randomUUID()}`
  private attachedHost: ImApprovalSyncHost | null = null
  private stopProposals: (() => void) | null = null
  private stopCliAsks: (() => void) | null = null
  private stopCompletions: (() => void) | null = null
  private stopHostWatch: (() => void) | null = null
  private readonly persistence: ImApprovalPersistenceController
  private disposed = false

  constructor(private readonly deps: ImApprovalSyncDeps) {
    this.interactivePrompts = new ImInteractivePromptStore(deps.db)
    this.persistence = createImApprovalPersistenceController({
      stateStore: deps.stateStore,
      callbacks: this.callbacks,
      tracked: this.tracked,
      isDisposed: () => this.disposed
    })
    this.callbacks.setOnChange(() => this.persistence.enqueuePersist())
  }

  flushPersistence = (): Promise<void> => this.persistence.flushPersistence()
  isSessionAwaitingPrompt = (sessionId: string): boolean =>
    (this.knownPendingBySession.get(sessionId)?.size ?? 0) > 0
  getPendingPromptCounts = (): Record<ImBridgeChannelId, number> =>
    this.interactivePrompts.getPendingCounts()

  start(): void {
    if (this.disposed) {
      return
    }
    void Promise.all([this.persistence.ensureHydrated(), this.interactivePrompts.ensureHydrated()])
      .then(() =>
        this.disposed
          ? undefined
          : reconcileHydratedGovernanceCards({
              tracked: this.tracked,
              listPendingProposals: this.deps.listPendingProposals,
              markResolved: (k, b) => this.markResolved(k, b)
            })
      )
      .catch(() => undefined)
    this.stopProposals ??= this.deps.onProposalEvent((ev) => { void this.handleProposalLifecycle(ev).catch(() => undefined) })
    this.stopCliAsks ??= this.deps.onExternalCliAskEvent?.((ev) => { void this.handleExternalCliAskLifecycle(ev).catch(() => undefined) }) ?? null
    const getHost = this.deps.getHost ?? getStructuredAgentSessionHost
    this.attachHost(getHost())
    const watch = this.deps.onHostChanged ?? onStructuredAgentSessionHostChanged
    this.stopHostWatch ??= watch(() => {
      if (!this.disposed) {
        this.attachHost(getHost())
      }
    })
  }

  dispose(): void {
    void this.persistence.flushPersistence()
    this.disposed = true
    this.channelGen.feishu += 1
    this.channelGen.telegram += 1
    this.stopProposals?.()
    this.stopCliAsks?.()
    this.stopHostWatch?.()
    this.stopCompletions?.()
    this.stopProposals = this.stopCliAsks = this.stopHostWatch = this.stopCompletions = this.attachedHost = null
    this.callbacks.clear(); this.interactivePrompts.clear(); this.tracked.clear(); this.liveCliAskIds.clear()
    this.knownPendingBySession.clear(); this.resolvingFromIm.clear(); this.decidedGovKeys.clear()
  }

  invalidateChannel(channel: ImBridgeChannelId): void {
    this.channelGen[channel] += 1
    this.callbacks.invalidateChannel(channel)
    this.interactivePrompts.invalidateChannel(channel)
    dropTrackedChannelMessages(this.tracked, channel)
    this.persistence.enqueuePersist()
    this.deps.onPendingChanged?.()
  }

  private attachHost(host: ImApprovalSyncHost | null): void {
    if (this.disposed || (host && this.attachedHost === host && this.stopCompletions)) {
      return
    }
    this.stopCompletions?.()
    this.stopCompletions = null
    this.attachedHost = host
    if (!host) {
      return
    }
    this.stopCompletions = subscribeImApprovalHost({
      host,
      subscriberId: this.subscriberId,
      onPrompt: (sid, pid) => void this.onPromptRaised(host, sid, pid).catch(() => undefined),
      onState: (sid, ids) => void this.reconcileSessionPrompts(host, sid, ids).catch(() => undefined),
      onClosed: (sid) =>
        resolveClosedSessionApprovalCards(sid, this.knownPendingBySession, this.tracked, this.markResolved),
      onEnded: () => {
        if (this.attachedHost === host) {
          this.stopCompletions = this.attachedHost = null
        }
      }
    })
  }

  private getSecrets = (): Promise<string[]> =>
    (this.deps.collectSecrets ?? collectActiveModelFabricVaultSecrets)().catch(() => [])

  private async handleProposalLifecycle(ev: PelagoProposalLifecycleEvent): Promise<void> {
    if (this.disposed) {
      return
    }
    const key = govTargetKey(ev.proposal.proposalId)
    if (ev.kind === 'decided') {
      this.decidedGovKeys.set(key, true)
      if (!this.resolvingFromIm.has(key)) {
        await this.markResolved(key, formatProposalDecidedBanner(ev.proposal, await this.getSecrets()))
      }
      return
    }
    this.decidedGovKeys.delete(key)
    if (!ev.silentImPush) {
      await this.pushGovernanceProposal(ev.proposal)
    }
  }

  private currentHost = (): ImApprovalSyncHost | null =>
    this.attachedHost ?? (this.deps.getHost ?? getStructuredAgentSessionHost)()

  private commonPublishDeps(
    key: string,
    startGen: Record<ImBridgeChannelId, number>,
    isTargetStillLive: () => boolean
  ) {
    return {
      targetKey: key,
      callbacks: this.callbacks,
      sendApprovalCard: this.deps.sendApprovalCard,
      updateApprovalCard: this.deps.updateApprovalCard,
      isChannelStillValid: (ch: ImBridgeChannelId) => !this.disposed && this.channelGen[ch] === startGen[ch],
      isTargetStillLive,
      onDelivered: (card: ImRenderedCardPayload, msg: ImApprovalDeliveryMessage) => {
        recordTrackedApprovalMessage(this.tracked, key, card, msg)
        this.persistence.enqueuePersist()
      }
    }
  }

  async pushGovernanceProposal(
    proposal: PelagoGovernanceProposalRecord,
    onlyChannel?: ImBridgeChannelId
  ): Promise<number> {
    const startGen = { ...this.channelGen }
    const [config, secrets] = await Promise.all([this.deps.readConfig(), this.getSecrets()])
    const key = govTargetKey(proposal.proposalId)
    return publishGovernanceProposalCards({
      proposal, config, onlyChannel, secrets, locale: this.deps.getLocale?.(),
      ...this.commonPublishDeps(key, startGen, () => !this.disposed && !this.decidedGovKeys.has(key))
    })
  }

  private async handleExternalCliAskLifecycle(ev: ExternalCliAskLifecycleEvent): Promise<void> {
    if (this.disposed) { return }
    const key = cliAskTargetKey(ev.ask.askId)
    if (ev.kind === 'opened') { this.liveCliAskIds.add(ev.ask.askId); await this.pushExternalCliAsk(ev.ask); return }
    this.liveCliAskIds.delete(ev.ask.askId)
    if (!this.resolvingFromIm.has(key)) { await this.markResolved(key, formatExternalCliAskClosedBanner(ev, this.deps.getLocale?.())) }
  }

  async pushExternalCliAsk(ask: UnifiedApprovalAsk, onlyChannel?: ImBridgeChannelId): Promise<number> {
    const [config, secrets] = await Promise.all([this.deps.readConfig(), this.getSecrets()])
    const key = cliAskTargetKey(ask.askId)
    return publishExternalCliAskCards({
      ask, config, onlyChannel, secrets, locale: this.deps.getLocale?.(),
      ...this.commonPublishDeps(key, { ...this.channelGen }, () => !this.disposed && this.liveCliAskIds.has(ask.askId))
    })
  }

  private async onPromptRaised(host: ImApprovalSyncHost, sid: string, id: string): Promise<void> {
    const set = this.knownPendingBySession.get(sid) ?? new Set<string>()
    this.knownPendingBySession.set(sid, set)
    if (!set.has(id)) {
      set.add(id)
      await this.pushInlinePrompt(host, sid, id)
    }
  }

  private reconcileSessionPrompts(host: ImApprovalSyncHost, sid: string, pendingIds: readonly string[]): Promise<void> {
    return reconcileSessionPendingPrompts({
      sessionId: sid, pendingIds, knownPendingBySession: this.knownPendingBySession,
      resolvingFromIm: this.resolvingFromIm, promptTargetKey,
      markResolved: (key, banner) => this.markResolved(key, banner),
      pushInlinePrompt: (itemId) => this.pushInlinePrompt(host, sid, itemId)
    })
  }

  private async pushInlinePrompt(
    host: ImApprovalSyncHost, sessionId: string, itemId: string, onlyChannel?: ImBridgeChannelId
  ): Promise<number> {
    const startGen = { ...this.channelGen }
    const botName = this.deps.botNameForSession(sessionId)
    const [config, secrets, sharedDefaults] = await Promise.all([
      this.deps.readConfig(), this.getSecrets(),
      botName ? readZtcSharedDefaults().catch(() => null) : Promise.resolve(null)
    ])
    const key = promptTargetKey(sessionId, itemId)
    const sent = await publishInlinePromptCards({
      host, sessionId, itemId, config, onlyChannel, secrets, botName,
      suppressAlwaysAllow: Boolean(botName && sharedDefaults?.governancePolicy === 'approval'),
      interactivePrompts: this.interactivePrompts, locale: this.deps.getLocale?.(),
      ...this.commonPublishDeps(key, startGen, () => !this.disposed && Boolean(this.knownPendingBySession.get(sessionId)?.has(itemId)))
    })
    if (sent > 0) {
      this.deps.onPendingChanged?.()
    }
    return sent
  }

  markResolved = async (targetKey: string, banner: string, options?: ImMarkResolvedOptions): Promise<ImRenderedCardPayload | undefined> => {
    await this.persistence.ensureHydrated()
    await this.interactivePrompts.deleteTarget(targetKey)
    const result = await resolveTrackedApprovalCards({
      targetKey, banner: approvalNoticeInWords(banner, this.deps.getLocale?.()), callbacks: this.callbacks, tracked: this.tracked,
      updateApprovalCard: this.deps.updateApprovalCard, options
    })
    this.persistence.enqueuePersist()
    this.deps.onPendingChanged?.()
    return result
  }

  listPendingInlineApprovals = (): Promise<ImPendingInlineApprovalSummary[]> =>
    collectPendingInlineApprovals(this.currentHost(), this.knownPendingBySession, this.deps.botNameForSession)

  private withTargetLock = <T>(targetKey: string, fn: () => Promise<T>): Promise<T> =>
    runKeyedSerializedOperation(this.targetQueues, targetKey, fn)

  tryHandleOwnerTextReply = (msg: ImInboundMessage, owner: ImBridgeOwnerBinding): Promise<ImTextReplyConsumeResult> =>
    consumeOwnerInteractiveTextReply({
      msg, owner, prompts: this.interactivePrompts, callbacks: this.callbacks, getHost: this.currentHost,
      getSecrets: this.getSecrets, updateApprovalCard: this.deps.updateApprovalCard,
      markResolved: this.markResolved, withTargetLock: this.withTargetLock,
      retryPipelineGateWithNote: this.deps.retryPipelineGateWithNote, locale: this.deps.getLocale?.()
    })

  async handleCallbackTap(input: {
    channel: ImBridgeChannelId; senderUserId: string; chatId?: string; messageId?: string; token: string
  }): Promise<ImCallbackTapOutcome> {
    await Promise.all([this.persistence.ensureHydrated(), this.interactivePrompts.ensureHydrated()])
    const locale = this.deps.getLocale?.()
    return handleImApprovalCallbackTap({
      tap: input, readConfig: this.deps.readConfig, getSecrets: this.getSecrets,
      listPendingProposals: this.deps.listPendingProposals, callbacks: this.callbacks, tracked: this.tracked,
      resolvingFromIm: this.resolvingFromIm, knownPendingBySession: this.knownPendingBySession,
      updateApprovalCard: this.deps.updateApprovalCard, markResolved: (key, banner) => this.markResolved(key, banner),
      withTargetLock: this.withTargetLock, locale,
      runCallback: async (entry, originMessageId, refreshGovernanceAfterError) =>
        dispatchApprovalCallbackEntry({
          entry, originMessageId, dmChatId: input.chatId ?? '', secrets: await this.getSecrets(),
          callbacks: this.callbacks, prompts: this.interactivePrompts,
          listPendingProposals: this.deps.listPendingProposals, decideProposal: this.deps.decideProposal,
          resolveExternalCliAsk: this.deps.resolveExternalCliAsk,
          refreshGovernanceAfterError, getHost: this.currentHost, markResolved: this.markResolved,
          onInteractiveUpdated: () => this.persistence.enqueuePersist(), locale
        })
    }).then((outcome) => approvalOutcomeInWords(outcome, locale))
  }

  repushPendingForChannel(channel: ImBridgeChannelId): Promise<number> {
    return repushPendingApprovalsForChannel({
      channel,
      listPendingProposals: this.deps.listPendingProposals,
      pushGovernanceProposal: (p, ch) => this.pushGovernanceProposal(p, ch),
      listPendingExternalCliAsks: this.deps.listPendingExternalCliAsks,
      pushExternalCliAsk: (ask, ch) => { this.liveCliAskIds.add(ask.askId); return this.pushExternalCliAsk(ask, ch) },
      host: this.currentHost(),
      knownPendingBySession: this.knownPendingBySession,
      pushInlinePrompt: (host, sid, itemId, ch) => this.pushInlinePrompt(host, sid, itemId, ch)
    })
  }
}
