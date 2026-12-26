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
import { imExternalCliCopy } from './im-bridge-external-cli-i18n'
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
  const locale = deps.getLocale?.()
  const copy = imCopy(locale)
  const cliCopy = imExternalCliCopy(locale)
  if (!selector) {
    return { handled: true, replyText: cliCopy.slashUsage(cmd.name) }
  }
  const selectorIsScreenAskId = selector.startsWith(SCREEN_ASK_ID_PREFIX)

  const externalAsks = deps.listPendingExternalCliAsks
    ? await deps.listPendingExternalCliAsks().catch(() => [])
    : []
  const matchedAsk = externalAsks.find((ask) =>
    selectorIsScreenAskId
      ? ask.screenAskId === selector
      : ask.askId === selector || ask.askId.startsWith(selector)
  )
  if (matchedAsk) {
    if (!deps.resolveExternalCliAsk) {
      return { handled: true, replyText: cliCopy.cliAskResolverInactive }
    }
    if (decision === 'allow' && !selectorIsScreenAskId && !explicitScreenAskId) {
      const preview = sanitizeImInlineText(
        `${matchedAsk.toolName}${matchedAsk.command ? `: ${matchedAsk.command}` : ''}`,
        140
      )
      return {
        handled: true,
        markdown: true,
        replyText: cliCopy.slashRequireScreenAskId(
          cmd.name,
          matchedAsk.askId,
          matchedAsk.screenAskId,
          preview
        )
      }
    }
    const expectedScreenAskId =
      explicitScreenAskId ?? (selectorIsScreenAskId ? selector : undefined)
    try {
      await deps.resolveExternalCliAsk({
        askId: matchedAsk.askId,
        decision,
        ...(expectedScreenAskId ? { expectedScreenAskId } : {}),
        resolvedBy: `im-bridge:${channel}`
      })
      const toolLabel = sanitizeImInlineText(matchedAsk.toolName, 64)
      return {
        handled: true,
        markdown: true,
        replyText:
          decision === 'allow'
            ? cliCopy.slashAllowedCli(toolLabel, matchedAsk.screenAskId)
            : cliCopy.slashDeniedCli(toolLabel, matchedAsk.screenAskId)
      }
    } catch (error) {
      if (isScreenAskConflictError(error)) {
        return { handled: true, replyText: `${copy.stalePromptConflict409} (409)` }
      }
      return {
        handled: true,
        replyText: error instanceof Error ? error.message : cliCopy.slashApprovalFailed
      }
    }
  }

  const proposals = await deps.listPendingProposals().catch(() => [])
  const matchedProposal = proposals.find((p) =>
    selectorIsScreenAskId
      ? computeScreenAskIdForProposal(p) === selector
      : p.proposalId === selector || p.proposalId.startsWith(selector)
  )
  if (matchedProposal && deps.decideProposal) {
    const liveScreenAskId = computeScreenAskIdForProposal(matchedProposal)
    if (decision === 'allow' && !selectorIsScreenAskId && !explicitScreenAskId) {
      const preview = sanitizeImInlineText(
        `${matchedProposal.action}: ${matchedProposal.summary}`,
        140
      )
      return {
        handled: true,
        markdown: true,
        replyText: cliCopy.slashRequireScreenAskId(
          cmd.name,
          matchedProposal.proposalId.slice(0, 8),
          liveScreenAskId,
          preview
        )
      }
    }
    const expectedScreenAskId =
      explicitScreenAskId ?? (selectorIsScreenAskId ? selector : undefined)
    const outcome = await deps.decideProposal({
      proposalId: matchedProposal.proposalId,
      decision: decision === 'allow' ? 'approved' : 'rejected',
      note: `Decided via /${cmd.name} on ${channel}`,
      ...(expectedScreenAskId ? { expectedScreenAskId } : {})
    })
    if (!outcome.ok) {
      if (outcome.code === 'screen_ask_conflict') {
        return { handled: true, replyText: `${copy.stalePromptConflict409} (409)` }
      }
      return { handled: true, replyText: outcome.message }
    }
    const shortId = matchedProposal.proposalId.slice(0, 8)
    return {
      handled: true,
      markdown: true,
      replyText:
        decision === 'allow'
          ? cliCopy.slashApprovedProposal(shortId)
          : cliCopy.slashRejectedProposal(shortId)
    }
  }

  if (explicitScreenAskId || selectorIsScreenAskId) {
    return { handled: true, replyText: `${copy.stalePromptConflict409} (409)` }
  }
  return {
    handled: true,
    replyText: cliCopy.slashNoMatchingApproval(sanitizeImInlineText(selector, 64))
  }
}
