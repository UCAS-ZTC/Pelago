// Bidirectional real-time sync for Company Governance Proposals & Inline Agent Tool Approvals/Questions.
import { randomUUID } from 'node:crypto'
import type { ImBridgeChannelId } from '../../shared/im-bridge/im-bridge-schemas'
import type { PelagoGovernanceProposalRecord } from '../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoProposalLifecycleEvent } from '../bots/pelago-org/pelago-org-host'
import {
  getStructuredAgentSessionHost,
  onStructuredAgentSessionHostChanged
} from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { collectActiveModelFabricVaultSecrets } from '../pelago-direct/pelago-direct-model-catalog'
import { scrubDirectToolText } from '../pelago-direct/pelago-direct-output-sanitizer'
import {
  collectPendingInlineApprovals,
  executeImApprovalCallback,
  type ImApprovalSyncHost,
  type ImCallbackTapOutcome,
  type ImMarkResolvedOptions
} from './im-bridge-approval-executor'
import {
  publishGovernanceProposalCards,
  publishInlinePromptCards
} from './im-bridge-approval-publisher'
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
import { sanitizeImInlineText } from './im-bridge-command-format'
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
  private disposed = false

  constructor(private readonly deps: ImApprovalSyncDeps) {}

  start(): void {
    if (this.disposed) {
      return
    }
    this.stopProposals ??= this.deps.onProposalEvent((ev) => {
      void this.handleProposalLifecycle(ev).catch(() => undefined)
    })
    this.attachHost((this.deps.getHost ?? getStructuredAgentSessionHost)())
    const watch = this.deps.onHostChanged ?? onStructuredAgentSessionHostChanged
    this.stopHostWatch ??= watch(() => {
      if (!this.disposed) {
        this.attachHost((this.deps.getHost ?? getStructuredAgentSessionHost)())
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
    this.stopCompletions = host.subscribeTurnCompletions({
      id: this.subscriberId,
      includePrompts: true,
      emit: (ev) => {
        if (ev.type === 'prompt') {
          void this.onPromptRaised(host, ev.prompt.sessionId, ev.prompt.promptId).catch(
            () => undefined
          )
        } else if (ev.type === 'end' && this.attachedHost === host) {
          this.stopCompletions = null
          this.attachedHost = null
        }
      },
      onState: (state) => {
        void this.reconcileSessionPrompts(host, state.sessionId, state.pendingPromptIds).catch(
          () => undefined
        )
      },
      onClosed: (sessionId) => {
        this.knownPendingBySession.delete(sessionId)
        const prefix = `prompt:${sessionId}:`
        for (const key of Array.from(this.tracked.keys())) {
          if (key.startsWith(prefix)) {
            void this.markResolved(key, 'Session closed.').catch(() => undefined)
          }
        }
      }
    })
  }

  private getSecrets(): Promise<string[]> {
    return (this.deps.collectSecrets ?? collectActiveModelFabricVaultSecrets)().catch(() => [])
  }

  private async handleProposalLifecycle(ev: PelagoProposalLifecycleEvent): Promise<void> {
    if (this.disposed) {
      return
    }
    const key = govTargetKey(ev.proposal.proposalId)
    if (ev.kind === 'decided') {
      this.decidedGovKeys.add(key)
      if (this.resolvingFromIm.has(key)) {
        return
      }
      const secrets = await this.getSecrets()
      const label = ev.proposal.status === 'approved' ? 'Approved' : 'Rejected'
      const rawNote = ev.proposal.decisionNote
        ? sanitizeImInlineText(scrubDirectToolText(ev.proposal.decisionNote, secrets), 120)
        : 'Desktop/IM'
      await this.markResolved(key, `${label} (${rawNote}).`)
      return
    }
    this.decidedGovKeys.delete(key)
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
      onDelivered: (card: ImRenderedCardPayload, msg: ImApprovalDeliveryMessage) =>
        recordTrackedApprovalMessage(this.tracked, key, card, msg)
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
  private async reconcileSessionPrompts(
    host: ImApprovalSyncHost,
    sid: string,
    pendingIds: readonly string[]
  ): Promise<void> {
    const next = new Set(pendingIds)
    const prev = this.knownPendingBySession.get(sid) ?? new Set<string>()
    this.knownPendingBySession.set(sid, next)
    for (const removed of prev) {
      const key = promptTargetKey(sid, removed)
      if (!next.has(removed) && !this.resolvingFromIm.has(key)) {
        await this.markResolved(key, 'Resolved in Pelago Desktop.')
      }
    }
    for (const added of next) {
      if (!prev.has(added) && this.knownPendingBySession.get(sid)?.has(added)) {
        await this.pushInlinePrompt(host, sid, added)
      }
    }
  }

  private async pushInlinePrompt(
    host: ImApprovalSyncHost,
    sessionId: string,
    itemId: string,
    onlyChannel?: ImBridgeChannelId
  ): Promise<number> {
    const startGen = { ...this.channelGen }
    const [config, secrets] = await Promise.all([this.deps.readConfig(), this.getSecrets()])
    const key = promptTargetKey(sessionId, itemId)
    return publishInlinePromptCards({
      host,
      sessionId,
      itemId,
      config,
      onlyChannel,
      secrets,
      botName: this.deps.botNameForSession(sessionId),
      ...this.commonPublishDeps(
        key,
        startGen,
        () => !this.disposed && Boolean(this.knownPendingBySession.get(sessionId)?.has(itemId))
      )
    })
  }

  /** Marks an approval resolved on Desktop or IM, invalidating tokens and disabling buttons everywhere. */
  markResolved = (
    targetKey: string,
    banner: string,
    options?: ImMarkResolvedOptions
  ): Promise<ImRenderedCardPayload | undefined> =>
    resolveTrackedApprovalCards({
      targetKey,
      banner,
      callbacks: this.callbacks,
      tracked: this.tracked,
      updateApprovalCard: this.deps.updateApprovalCard,
      options
    })

  listPendingInlineApprovals = (): Promise<ImPendingInlineApprovalSummary[]> =>
    collectPendingInlineApprovals(
      this.currentHost(),
      this.knownPendingBySession,
      this.deps.botNameForSession
    )

  /** Handles an owner button tap from Feishu `card.action.trigger` or Telegram `callback_query`. */
  handleCallbackTap(input: {
    channel: ImBridgeChannelId
    senderUserId: string
    chatId?: string
    messageId?: string
    token: string
  }): Promise<ImCallbackTapOutcome> {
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

  async repushPendingForChannel(channel: ImBridgeChannelId): Promise<number> {
    let count = 0
    for (const p of (await this.deps.listPendingProposals().catch(() => [])).slice(0, 5)) {
      count += await this.pushGovernanceProposal(p, channel)
    }
    const host = this.currentHost()
    for (const [sid, ids] of host ? this.knownPendingBySession.entries() : []) {
      for (const itemId of ids) {
        count += await this.pushInlinePrompt(host!, sid, itemId, channel)
      }
    }
    return count
  }
}
