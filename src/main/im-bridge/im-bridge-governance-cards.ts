// Governance proposal card builder, in-place refresh & unified callback dispatcher (trilingual, channel-scoped).
import type {
  ImBridgeChannelId,
  ImBridgeConfigFile
} from '../../shared/im-bridge/im-bridge-schemas'
import type { PelagoGovernanceProposalRecord } from '../../shared/ztc-bots/pelago-governance-contract'
import { computeScreenAskIdForProposal } from '../../shared/approvals/screen-ask-id'
import {
  executeExternalCliAskCallback,
  type ExternalCliAskResolver
} from './im-bridge-external-cli-ask-cards'
import {
  isDesktopOnlyGovernanceProposalAction,
  type DecidePelagoProposalResult
} from '../bots/pelago-org/pelago-proposal-decision'
import {
  executeImApprovalCallback,
  type ImApprovalSyncHost,
  type ImCallbackTapOutcome,
  type ImMarkResolvedOptions
} from './im-bridge-approval-executor'
import type { ImApprovalCardUpdater, TrackedImApprovalRecord } from './im-bridge-approval-tracking'
import type { ImBridgeCallbackRegistry, StoredImCallbackEntry } from './im-bridge-callback-registry'
import { imCopy, type ImBridgeLocale } from './im-bridge-i18n'
import { executeInteractivePromptCallback } from './im-bridge-interactive-handlers'
import type { ImInteractivePromptStore } from './im-bridge-interactive-store'
import { buildGovernanceProposalCard, type ImRenderedCardPayload } from './im-bridge-prompt-cards'

function extractPipelineGateMeta(proposal: PelagoGovernanceProposalRecord): {
  runId: string
  expectedStepExecId?: string
  isHumanApproval: boolean
} | null {
  if (proposal.action !== 'pipeline.gate_approval') {
    return null
  }
  try {
    const raw: unknown = JSON.parse(proposal.payloadJson)
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      const rec = raw as Record<string, unknown>
      const runId = typeof rec.runId === 'string' ? rec.runId.trim() : ''
      if (runId) {
        const stepId =
          typeof rec.expectedStepExecId === 'string' && rec.expectedStepExecId.trim()
            ? rec.expectedStepExecId.trim()
            : undefined
        const isHumanApproval = rec.pausedReason !== 'gate_escalated'
        return { runId, ...(stepId ? { expectedStepExecId: stepId } : {}), isHumanApproval }
      }
    }
  } catch {
    return null
  }
  return null
}

export function makeGovernanceCardForOwner(input: {
  proposal: PelagoGovernanceProposalRecord
  channel: ImBridgeChannelId
  ownerUserId: string
  targetKey: string
  secrets: readonly string[]
  callbacks: ImBridgeCallbackRegistry
  awaitingRetryNote?: boolean
  locale?: ImBridgeLocale
}): ImRenderedCardPayload {
  const copy = imCopy(input.locale)
  if (isDesktopOnlyGovernanceProposalAction(input.proposal.action)) {
    return buildGovernanceProposalCard({
      proposal: input.proposal,
      secrets: input.secrets,
      desktopOnly: true,
      actions: [],
      locale: input.locale
    })
  }
  const screenAskId = computeScreenAskIdForProposal(input.proposal)
  const approveTok = input.callbacks.issue(input.channel, input.ownerUserId, {
    targetKind: 'governance',
    targetKey: input.targetKey,
    proposalId: input.proposal.proposalId,
    decision: 'approved',
    screenAskId
  })
  const rejectTok = input.callbacks.issue(input.channel, input.ownerUserId, {
    targetKind: 'governance',
    targetKey: input.targetKey,
    proposalId: input.proposal.proposalId,
    decision: 'rejected',
    screenAskId
  })
  const gate = extractPipelineGateMeta(input.proposal)
  const noteBtnLabel = input.awaitingRetryNote
    ? copy.cancelNoteBtn
    : gate?.isHumanApproval
      ? copy.approveWithNote
      : copy.retryWithNote
  const actions = [
    { id: 'approve', label: copy.approve, style: 'primary' as const, token: approveTok },
    ...(gate
      ? [
          {
            id: input.awaitingRetryNote ? 'cancel_note' : 'retry_note',
            label: noteBtnLabel,
            style: 'default' as const,
            token: input.callbacks.issue(
              input.channel,
              input.ownerUserId,
              input.awaitingRetryNote
                ? {
                    targetKind: 'governance_retry_note_cancel',
                    targetKey: input.targetKey,
                    proposalId: input.proposal.proposalId
                  }
                : {
                    targetKind: 'governance_retry_note',
                    targetKey: input.targetKey,
                    proposalId: input.proposal.proposalId,
                    runId: gate.runId,
                    screenAskId,
                    ...(gate.expectedStepExecId ? { expectedStepExecId: gate.expectedStepExecId } : {}),
                    isHumanApproval: gate.isHumanApproval
                  }
            )
          }
        ]
      : []),
    { id: 'reject', label: copy.reject, style: 'danger' as const, token: rejectTok }
  ]
  return buildGovernanceProposalCard({
    proposal: input.proposal,
    secrets: input.secrets,
    actions,
    awaitingRetryNote: input.awaitingRetryNote,
    isHumanApproval: gate?.isHumanApproval,
    locale: input.locale
  })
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
  locale?: ImBridgeLocale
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
      callbacks: input.callbacks,
      locale: input.locale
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

/** Dispatches either an interactive prompt/retry-note tap or a standard governance/inline approval tap. */
export async function dispatchApprovalCallbackEntry(input: {
  entry: StoredImCallbackEntry
  originMessageId?: string
  dmChatId: string
  secrets: readonly string[]
  callbacks: ImBridgeCallbackRegistry
  prompts: ImInteractivePromptStore
  listPendingProposals: () => Promise<readonly PelagoGovernanceProposalRecord[]>
  decideProposal: (args: {
    proposalId: string
    decision: 'approved' | 'rejected'
    note: string
    expectedScreenAskId?: string
  }) => Promise<DecidePelagoProposalResult>
  resolveExternalCliAsk?: ExternalCliAskResolver
  refreshGovernanceAfterError: (proposalId: string) => Promise<ImRenderedCardPayload | undefined>
  getHost: () => ImApprovalSyncHost | null
  markResolved: (
    targetKey: string,
    banner: string,
    opts?: ImMarkResolvedOptions
  ) => Promise<ImRenderedCardPayload | undefined>
  onInteractiveUpdated: () => void
  locale?: ImBridgeLocale
}): Promise<ImCallbackTapOutcome> {
  const interactive = await executeInteractivePromptCallback({
    entry: input.entry,
    originMessageId: input.originMessageId,
    dmChatId: input.dmChatId,
    secrets: input.secrets,
    callbacks: input.callbacks,
    prompts: input.prompts,
    getHost: input.getHost,
    markResolved: input.markResolved,
    locale: input.locale,
    buildRetryNoteCard: async (proposalId, awaitingRetryNote) => {
      const p = (await input.listPendingProposals().catch(() => [])).find(
        (item) => item.proposalId === proposalId
      )
      if (!p) {
        return undefined
      }
      input.callbacks.invalidateTargetChannel(input.entry.targetKey, input.entry.channel)
      return makeGovernanceCardForOwner({
        proposal: p,
        channel: input.entry.channel,
        ownerUserId: input.entry.ownerUserId,
        targetKey: input.entry.targetKey,
        secrets: input.secrets,
        callbacks: input.callbacks,
        awaitingRetryNote,
        locale: input.locale
      })
    }
  })
  if (interactive) {
    input.onInteractiveUpdated()
    return interactive
  }
  if (input.entry.targetKind === 'external_cli_ask') {
    return executeExternalCliAskCallback({
      entry: input.entry,
      originMessageId: input.originMessageId,
      resolveExternalCliAsk: input.resolveExternalCliAsk,
      markResolved: input.markResolved,
      locale: input.locale
    })
  }
  return executeImApprovalCallback({
    entry: input.entry,
    originMessageId: input.originMessageId,
    decideProposal: input.decideProposal,
    refreshGovernanceAfterError: input.refreshGovernanceAfterError,
    getHost: input.getHost,
    markResolved: input.markResolved,
    locale: input.locale
  })
}
