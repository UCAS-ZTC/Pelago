// Tracked IM approval message state, resolution patching, and rollback card refresh.
import type {
  ImBridgeChannelId,
  ImBridgeConfigFile
} from '../../shared/im-bridge/im-bridge-schemas'
import type { PelagoGovernanceProposalRecord } from '../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoProposalLifecycleEvent } from '../bots/pelago-org/pelago-org-host'
import type { DecidePelagoProposalResult } from '../bots/pelago-org/pelago-proposal-decision'
import type {
  ImApprovalSyncHost,
  ImCallbackTapOutcome,
  ImMarkResolvedOptions
} from './im-bridge-approval-executor'
import type { ImBridgeCallbackRegistry, StoredImCallbackEntry } from './im-bridge-callback-registry'
import { buildGovernanceProposalCard, type ImRenderedCardPayload } from './im-bridge-prompt-cards'
import type { ImBridgeApprovalStateStore } from './im-bridge-state-store'

export type ImApprovalDeliveryMessage = {
  channel: ImBridgeChannelId
  dmChatId: string
  messageId: string
}

export type TrackedImApprovalRecord = {
  targetKey: string
  snapshotCard: ImRenderedCardPayload
  messages: ImApprovalDeliveryMessage[]
}

export type ImApprovalCardSender = (input: {
  channel: ImBridgeChannelId
  dmChatId: string
  card: ImRenderedCardPayload
}) => Promise<string | null>

export type ImApprovalCardUpdater = (input: {
  channel: ImBridgeChannelId
  dmChatId: string
  messageId: string
  card: ImRenderedCardPayload
}) => Promise<void>

export type ImApprovalSyncDeps = {
  readConfig: () => Promise<ImBridgeConfigFile>
  onProposalEvent: (listener: (ev: PelagoProposalLifecycleEvent) => void) => () => void
  decideProposal: (input: {
    proposalId: string
    decision: 'approved' | 'rejected'
    note: string
  }) => Promise<DecidePelagoProposalResult>
  listPendingProposals: () => Promise<readonly PelagoGovernanceProposalRecord[]>
  botNameForSession: (sessionId: string) => string | undefined
  getHost?: () => ImApprovalSyncHost | null
  onHostChanged?: (listener: () => void) => () => void
  sendApprovalCard: ImApprovalCardSender
  updateApprovalCard: ImApprovalCardUpdater
  collectSecrets?: () => Promise<string[]>
  stateStore?: ImBridgeApprovalStateStore
}

export function buildResolvedApprovalCard(
  base: ImRenderedCardPayload,
  banner: string
): ImRenderedCardPayload {
  return {
    ...base,
    template: 'grey',
    footerNote: banner,
    markdown: `${base.markdown}\n\n**Status**: ${banner}`,
    actions: []
  }
}

export function makeGovernanceCardForOwner(input: {
  proposal: PelagoGovernanceProposalRecord
  channel: ImBridgeChannelId
  ownerUserId: string
  targetKey: string
  secrets: readonly string[]
  callbacks: ImBridgeCallbackRegistry
}): ImRenderedCardPayload {
  const approveTok = input.callbacks.issue(input.channel, input.ownerUserId, {
    targetKind: 'governance',
    targetKey: input.targetKey,
    proposalId: input.proposal.proposalId,
    decision: 'approved'
  })
  const rejectTok = input.callbacks.issue(input.channel, input.ownerUserId, {
    targetKind: 'governance',
    targetKey: input.targetKey,
    proposalId: input.proposal.proposalId,
    decision: 'rejected'
  })
  return buildGovernanceProposalCard({
    proposal: input.proposal,
    secrets: input.secrets,
    actions: [
      { id: 'approve', label: 'Approve', style: 'primary', token: approveTok },
      { id: 'reject', label: 'Reject', style: 'danger', token: rejectTok }
    ]
  })
}

export function recordTrackedApprovalMessage(
  tracked: Map<string, TrackedImApprovalRecord>,
  targetKey: string,
  card: ImRenderedCardPayload,
  msg: ImApprovalDeliveryMessage
): void {
  const existing = tracked.get(targetKey)
  if (existing) {
    existing.messages.push(msg)
    return
  }
  tracked.set(targetKey, { targetKey, snapshotCard: card, messages: [msg] })
}

export function dropTrackedChannelMessages(
  tracked: Map<string, TrackedImApprovalRecord>,
  channel: ImBridgeChannelId
): void {
  for (const [key, rec] of tracked.entries()) {
    rec.messages = rec.messages.filter((m) => m.channel !== channel)
    if (rec.messages.length === 0) {
      tracked.delete(key)
    }
  }
}

export async function resolveTrackedApprovalCards(input: {
  targetKey: string
  banner: string
  callbacks: ImBridgeCallbackRegistry
  tracked: Map<string, TrackedImApprovalRecord>
  updateApprovalCard: ImApprovalCardUpdater
  options?: ImMarkResolvedOptions
}): Promise<ImRenderedCardPayload | undefined> {
  input.callbacks.invalidateTarget(input.targetKey)
  const entry = input.tracked.get(input.targetKey)
  if (!entry) {
    return undefined
  }
  input.tracked.delete(input.targetKey)
  const updatedCard = buildResolvedApprovalCard(entry.snapshotCard, input.banner)
  const opts = input.options
  const toPatch = entry.messages.filter((msg) => {
    if (!opts?.originChannel || msg.channel !== opts.originChannel) {
      return true
    }
    return opts.originMessageId ? msg.messageId !== opts.originMessageId : false
  })
  const patchWork = Promise.allSettled(
    toPatch.map((msg) =>
      input.updateApprovalCard({
        channel: msg.channel,
        dmChatId: msg.dmChatId,
        messageId: msg.messageId,
        card: updatedCard
      })
    )
  )
  if (opts?.backgroundCrossChannel) {
    void patchWork
  } else {
    await patchWork
  }
  return updatedCard
}

export async function handleImApprovalCallbackTap(input: {
  tap: {
    channel: ImBridgeChannelId
    senderUserId: string
    chatId?: string
    messageId?: string
    token: string
  }
  readConfig: () => Promise<ImBridgeConfigFile>
  getSecrets: () => Promise<string[]>
  listPendingProposals: () => Promise<readonly PelagoGovernanceProposalRecord[]>
  callbacks: ImBridgeCallbackRegistry
  tracked: Map<string, TrackedImApprovalRecord>
  resolvingFromIm: Set<string>
  knownPendingBySession: ReadonlyMap<string, ReadonlySet<string>>
  updateApprovalCard: ImApprovalCardUpdater
  runCallback: (
    entry: StoredImCallbackEntry,
    originMessageId: string | undefined,
    refreshGovernanceAfterError: (proposalId: string) => Promise<ImRenderedCardPayload | undefined>
  ) => Promise<ImCallbackTapOutcome>
  markResolved: (targetKey: string, banner: string) => Promise<ImRenderedCardPayload | undefined>
}): Promise<ImCallbackTapOutcome> {
  const config = await input.readConfig().catch(() => null)
  const chCfg = config?.[input.tap.channel]
  const paired = chCfg?.enabled ? chCfg.pairedOwner : null
  if (
    !paired ||
    paired.ownerUserId !== input.tap.senderUserId ||
    !input.tap.chatId ||
    input.tap.chatId !== paired.dmChatId
  ) {
    return { ok: false, toastType: 'warning', toastText: 'Unauthorized action.' }
  }
  const consumed = input.callbacks.consume(
    input.tap.token,
    input.tap.channel,
    input.tap.senderUserId
  )
  if (!consumed.ok) {
    return {
      ok: false,
      toastType: 'warning',
      toastText:
        consumed.reason === 'unauthorized'
          ? 'Unauthorized action.'
          : 'Approval already resolved or expired.'
    }
  }
  const { entry } = consumed
  input.resolvingFromIm.add(entry.targetKey)
  try {
    return await input.runCallback(entry, input.tap.messageId, async (proposalId) => {
      const pending = (await input.listPendingProposals().catch(() => [])).find(
        (p) => p.proposalId === proposalId
      )
      if (!pending) {
        return undefined
      }
      const [latestCfg, secrets] = await Promise.all([input.readConfig(), input.getSecrets()])
      return refreshGovernanceCardsInPlace({
        proposal: pending,
        targetKey: entry.targetKey,
        config: latestCfg,
        secrets,
        callbacks: input.callbacks,
        tracked: input.tracked,
        updateApprovalCard: input.updateApprovalCard,
        originChannel: entry.channel
      })
    })
  } finally {
    input.resolvingFromIm.delete(entry.targetKey)
    if (
      entry.targetKind !== 'governance' &&
      input.tracked.has(entry.targetKey) &&
      !input.knownPendingBySession.get(entry.sessionId)?.has(entry.itemId)
    ) {
      void input.markResolved(entry.targetKey, 'Resolved in Pelago Desktop.').catch(() => undefined)
    }
  }
}

/** Re-issues fresh callback tokens & refreshes tracked governance cards in place after apply rollback. */
export async function refreshGovernanceCardsInPlace(input: {
  proposal: PelagoGovernanceProposalRecord
  targetKey: string
  config: ImBridgeConfigFile
  secrets: readonly string[]
  callbacks: ImBridgeCallbackRegistry
  tracked: Map<string, TrackedImApprovalRecord>
  updateApprovalCard: ImApprovalCardUpdater
  originChannel?: ImBridgeChannelId
}): Promise<ImRenderedCardPayload | undefined> {
  const rec = input.tracked.get(input.targetKey)
  if (!rec) {
    return undefined
  }
  let originCard: ImRenderedCardPayload | undefined
  for (const msg of rec.messages) {
    const owner = input.config[msg.channel].pairedOwner
    if (!owner || owner.dmChatId !== msg.dmChatId) {
      continue
    }
    const freshCard = makeGovernanceCardForOwner({
      proposal: input.proposal,
      channel: msg.channel,
      ownerUserId: owner.ownerUserId,
      targetKey: input.targetKey,
      secrets: input.secrets,
      callbacks: input.callbacks
    })
    if (msg.channel === input.originChannel) {
      originCard = freshCard
    }
    await input
      .updateApprovalCard({
        channel: msg.channel,
        dmChatId: msg.dmChatId,
        messageId: msg.messageId,
        card: freshCard
      })
      .catch(() => undefined)
  }
  return originCard
}
