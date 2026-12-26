// Zero-token IM slash commands `/approve` and `/deny` with ScreenAskID 409 anti-race verification.
import {
  computeScreenAskIdForProposal,
  isScreenAskConflictError,
  SCREEN_ASK_ID_PREFIX
} from '../../shared/approvals/screen-ask-id'
import type { UnifiedApprovalAsk } from '../../shared/approvals/unified-approval-ask'
import type { ImBridgeChannelId } from '../../shared/im-bridge/im-bridge-schemas'
import type { PelagoGovernanceProposalRecord } from '../../shared/ztc-bots/pelago-governance-contract'
import type { DecidePelagoProposalResult } from '../bots/pelago-org/pelago-proposal-decision'
import { sanitizeImInlineText } from './im-bridge-command-format'
import type { ExternalCliAskResolver } from './im-bridge-external-cli-ask-cards'
import { imCopy, type ImBridgeLocale } from './im-bridge-i18n'
import type { ImSlashCommand } from './im-bridge-inbound-types'

export type ImSlashApprovalDeps = {
  listPendingProposals: () => Promise<readonly PelagoGovernanceProposalRecord[]>
  listPendingExternalCliAsks?: () => Promise<readonly UnifiedApprovalAsk[]>
  decideProposal?: (args: {
    proposalId: string
    decision: 'approved' | 'rejected'
    note: string
    expectedScreenAskId?: string
  }) => Promise<DecidePelagoProposalResult>
  resolveExternalCliAsk?: ExternalCliAskResolver
  getLocale?: () => ImBridgeLocale
}

export async function handleImSlashApprovalCommand(
  deps: ImSlashApprovalDeps,
  cmd: ImSlashCommand,
  channel: ImBridgeChannelId
): Promise<{ handled: true; replyText: string; markdown?: boolean }> {
  const decision = cmd.name === 'approve' ? 'allow' : 'deny'
  const selector = cmd.args[0]?.trim() ?? ''
  const explicitScreenAskId = cmd.args[1]?.trim() || undefined
  const copy = imCopy(deps.getLocale?.())
  if (!selector) {
    return {
      handled: true,
      replyText: `Usage: /${cmd.name} <askId|proposalId|screenAskId> [expectedScreenAskId]`
    }
  }

  const externalAsks = deps.listPendingExternalCliAsks
    ? await deps.listPendingExternalCliAsks().catch(() => [])
    : []
  const matchedAsk = externalAsks.find(
    (ask) =>
      ask.askId === selector ||
      ask.askId.startsWith(selector) ||
      ask.screenAskId === selector ||
      ask.screenAskId.startsWith(selector)
  )
  if (matchedAsk) {
    if (!deps.resolveExternalCliAsk) {
      return { handled: true, replyText: 'External CLI gate resolver is unavailable.' }
    }
    const expectedScreenAskId =
      explicitScreenAskId ??
      (selector.startsWith(SCREEN_ASK_ID_PREFIX) ? selector : matchedAsk.screenAskId)
    try {
      await deps.resolveExternalCliAsk({
        askId: matchedAsk.askId,
        decision,
        expectedScreenAskId,
        resolvedBy: `im-bridge:${channel}`
      })
      return {
        handled: true,
        markdown: true,
        replyText: `${decision === 'allow' ? 'Allowed' : 'Denied'} **${sanitizeImInlineText(matchedAsk.toolName, 64)}** (\`${matchedAsk.screenAskId}\`).`
      }
    } catch (error) {
      if (isScreenAskConflictError(error)) {
        return { handled: true, replyText: `${copy.stalePromptConflict409} (409)` }
      }
      return {
        handled: true,
        replyText: error instanceof Error ? error.message : 'Approval resolution failed.'
      }
    }
  }

  const proposals = await deps.listPendingProposals().catch(() => [])
  const matchedProposal = proposals.find((p) => {
    if (p.proposalId === selector || p.proposalId.startsWith(selector)) {
      return true
    }
    return computeScreenAskIdForProposal(p) === selector
  })
  if (matchedProposal && deps.decideProposal) {
    const expectedScreenAskId =
      explicitScreenAskId ??
      (selector.startsWith(SCREEN_ASK_ID_PREFIX)
        ? selector
        : computeScreenAskIdForProposal(matchedProposal))
    const outcome = await deps.decideProposal({
      proposalId: matchedProposal.proposalId,
      decision: decision === 'allow' ? 'approved' : 'rejected',
      note: `Decided via /${cmd.name} on ${channel}`,
      expectedScreenAskId
    })
    if (!outcome.ok) {
      if (outcome.code === 'screen_ask_conflict') {
        return { handled: true, replyText: `${copy.stalePromptConflict409} (409)` }
      }
      return { handled: true, replyText: outcome.message }
    }
    return {
      handled: true,
      markdown: true,
      replyText: `${decision === 'allow' ? 'Approved' : 'Rejected'} governance proposal \`${matchedProposal.proposalId.slice(0, 8)}\`.`
    }
  }

  if (explicitScreenAskId || selector.startsWith(SCREEN_ASK_ID_PREFIX)) {
    return { handled: true, replyText: `${copy.stalePromptConflict409} (409)` }
  }
  return {
    handled: true,
    replyText: `No pending approval matching "${sanitizeImInlineText(selector, 64)}".`
  }
}
