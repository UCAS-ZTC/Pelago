// Bidirectional real-time sync for Company Governance Proposals & Inline Agent Tool Approvals/Questions.
import { randomUUID } from 'node:crypto'
import type { ImBridgeChannelId } from '../../shared/im-bridge/im-bridge-schemas'
import type { PelagoGovernanceProposalRecord } from '../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoProposalLifecycleEvent } from '../bots/pelago-org/pelago-org-host'
import { readZtcSharedDefaults } from '../bots/ztc-shared/ztc-shared-defaults-and-skills'
import {
  getStructuredAgentSessionHost,
  onStructuredAgentSessionHostChanged
} from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { collectActiveModelFabricVaultSecrets } from '../pelago-direct/pelago-direct-model-catalog'
import {
  collectPendingInlineApprovals,
  executeImApprovalCallback,
  type ImApprovalSyncHost,
  type ImCallbackTapOutcome,
  type ImMarkResolvedOptions
} from './im-bridge-approval-executor'
import {
  createImApprovalPersistenceController,
  formatProposalDecidedBanner,
  reconcileSessionPendingPrompts,
  repushPendingApprovalsForChannel,
  resolveClosedSessionApprovalCards,
  subscribeImApprovalHost,
  type ImApprovalPersistenceController
} from './im-bridge-approval-persistence'
import { publishGovernanceProposalCards, publishInlinePromptCards } from './im-bridge-approval-publisher'
import {
  dropTrackedChannelMessages,
  handleImApprovalCallbackTap,
  recordTrackedApprovalMessage,
  resolveTrackedApprovalCards,
  type ImApprovalDeliveryMessage,
  type ImApprovalSyncDeps,
  type TrackedImApprovalRecord
} from './im-bridge-approval-tracking'
import { ImBridgeCallbackRegistry } from './im-bridge-callback-registry'
import type { ImPendingInlineApprovalSummary } from './im-bridge-command-router'
import type { ImRenderedCardPayload } from './im-bridge-prompt-cards'

export type { ImApprovalSyncHost, ImCallbackTapOutcome } from './im-bridge-approval-executor'
export type { ImApprovalDeliveryMessage, ImApprovalSyncDeps } from './im-bridge-approval-tracking'

const govTargetKey = (proposalId: string): string => `gov:${proposalId}`
const promptTargetKey = (sessionId: string, itemId: string): string =>
  `prompt:${sessionId}:${itemId}`

export class ImBridgeApprovalSync {
  readonly callbacks = new ImBridgeCallbackRegistry()
  private readonly tracked = new Map<string, TrackedImApprovalRecord>()
  private readonly knownPendingBySession = new Map<string, Set<string>>()
  private readonly resolvingFromIm = new Set<string>()
  private readonly decidedGovKeys = new Set<string>()
  private readonly channelGen: Record<ImBridgeChannelId, number> = { feishu: 0, telegram: 0 }
  private readonly subscriberId = `pelago-im-approvals:${randomUUID()}`
  private attachedHost: ImApprovalSyncHost | null = null
  private stopProposals: (() => void) | null = null
  private stopCompletions: (() => void) | null = null
  private stopHostWatch: (() => void) | null = null
  private readonly persistence: ImApprovalPersistenceController
  private disposed = false

  constructor(private readonly deps: ImApprovalSyncDeps) {
    this.persistence = createImApprovalPersistenceController({
      stateStore: deps.stateStore,
      callbacks: this.callbacks,
      tracked: this.tracked,
      isDisposed: () => this.disposed
    })
    this.callbacks.setOnChange(() => this.persistence.enqueuePersist())
  }

  flushPersistence = (): Promise<void> => this.persistence.flushPersistence()

  start(): void {
    if (this.disposed) {
      return
    }
    void this.persistence.ensureHydrated()
    this.stopProposals ??= this.deps.onProposalEvent((ev) => {
      void this.handleProposalLifecycle(ev).catch(() => undefined)
    })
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
    this.disposed = true
    this.channelGen.feishu += 1
    this.channelGen.telegram += 1
    this.stopProposals?.()
    this.stopHostWatch?.()
    this.stopCompletions?.()
    this.stopProposals = this.stopHostWatch = this.stopCompletions = this.attachedHost = null
    this.callbacks.clear()
    this.tracked.clear()
    this.knownPendingBySession.clear()
    this.resolvingFromIm.clear()
    this.decidedGovKeys.clear()
  }

  /** Revokes all pending callback tokens & tracked card handles for a channel (e.g. on unpair). */
  invalidateChannel(channel: ImBridgeChannelId): void {
    this.channelGen[channel] += 1
    this.callbacks.invalidateChannel(channel)
    dropTrackedChannelMessages(this.tracked, channel)
    this.persistence.enqueuePersist()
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
      this.decidedGovKeys.add(key)
      if (!this.resolvingFromIm.has(key)) {
        await this.markResolved(key, formatProposalDecidedBanner(ev.proposal, await this.getSecrets()))
      }
      return
    }
    this.decidedGovKeys.delete(key)
    if (ev.silentImPush) {
      return
    }
    await this.pushGovernanceProposal(ev.proposal)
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
      isChannelStillValid: (ch: ImBridgeChannelId) =>
        !this.disposed && this.channelGen[ch] === startGen[ch],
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
    const live = () => !this.disposed && !this.decidedGovKeys.has(key)
    return publishGovernanceProposalCards({
      proposal,
      config,
      onlyChannel,
      secrets,
      ...this.commonPublishDeps(key, startGen, live)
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
  private reconcileSessionPrompts(
    host: ImApprovalSyncHost,
    sid: string,
    pendingIds: readonly string[]
  ): Promise<void> {
    return reconcileSessionPendingPrompts({
      sessionId: sid,
      pendingIds,
      knownPendingBySession: this.knownPendingBySession,
      resolvingFromIm: this.resolvingFromIm,
      promptTargetKey,
      markResolved: (key, banner) => this.markResolved(key, banner),
      pushInlinePrompt: (itemId) => this.pushInlinePrompt(host, sid, itemId)
    })
  }

  private async pushInlinePrompt(
    host: ImApprovalSyncHost,
    sessionId: string,
    itemId: string,
    onlyChannel?: ImBridgeChannelId
  ): Promise<number> {
    const startGen = { ...this.channelGen }
    const botName = this.deps.botNameForSession(sessionId)
    const [config, secrets, sharedDefaults] = await Promise.all([
      this.deps.readConfig(),
      this.getSecrets(),
      botName ? readZtcSharedDefaults().catch(() => null) : Promise.resolve(null)
    ])
    const key = promptTargetKey(sessionId, itemId)
    return publishInlinePromptCards({
      host,
      sessionId,
      itemId,
      config,
      onlyChannel,
      secrets,
      botName,
      suppressAlwaysAllow: Boolean(botName && sharedDefaults?.governancePolicy === 'approval'),
      ...this.commonPublishDeps(
        key,
        startGen,
        () => !this.disposed && Boolean(this.knownPendingBySession.get(sessionId)?.has(itemId))
      )
    })
  }

  /** Marks an approval resolved on Desktop or IM, invalidating tokens and disabling buttons everywhere. */
  markResolved = async (
    targetKey: string,
    banner: string,
    options?: ImMarkResolvedOptions
  ): Promise<ImRenderedCardPayload | undefined> => {
    await this.persistence.ensureHydrated()
    const result = await resolveTrackedApprovalCards({
      targetKey,
      banner,
      callbacks: this.callbacks,
      tracked: this.tracked,
      updateApprovalCard: this.deps.updateApprovalCard,
      options
    })
    this.persistence.enqueuePersist()
    return result
  }

  listPendingInlineApprovals = (): Promise<ImPendingInlineApprovalSummary[]> =>
    collectPendingInlineApprovals(
      this.currentHost(),
      this.knownPendingBySession,
      this.deps.botNameForSession
    )

  /** Handles an owner button tap from Feishu `card.action.trigger` or Telegram `callback_query`. */
  async handleCallbackTap(input: {
    channel: ImBridgeChannelId
    senderUserId: string
    chatId?: string
    messageId?: string
    token: string
  }): Promise<ImCallbackTapOutcome> {
    await this.persistence.ensureHydrated()
    return handleImApprovalCallbackTap({
      tap: input,
      readConfig: this.deps.readConfig,
      getSecrets: () => this.getSecrets(),
      listPendingProposals: this.deps.listPendingProposals,
      callbacks: this.callbacks,
      tracked: this.tracked,
      resolvingFromIm: this.resolvingFromIm,
      knownPendingBySession: this.knownPendingBySession,
      updateApprovalCard: this.deps.updateApprovalCard,
      markResolved: (key, banner) => this.markResolved(key, banner),
      runCallback: (entry, originMessageId, refreshGovernanceAfterError) =>
        executeImApprovalCallback({
          entry,
          originMessageId,
          decideProposal: this.deps.decideProposal,
          refreshGovernanceAfterError,
          getHost: this.currentHost,
          markResolved: this.markResolved
        })
    })
  }

  repushPendingForChannel(channel: ImBridgeChannelId): Promise<number> {
    return repushPendingApprovalsForChannel({
      channel,
      listPendingProposals: this.deps.listPendingProposals,
      pushGovernanceProposal: (p, ch) => this.pushGovernanceProposal(p, ch),
      host: this.currentHost(),
      knownPendingBySession: this.knownPendingBySession,
      pushInlinePrompt: (host, sid, itemId, ch) => this.pushInlinePrompt(host, sid, itemId, ch)
    })
  }
}
