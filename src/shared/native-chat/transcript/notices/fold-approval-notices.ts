// Append-only journal records never rewrite an earlier "waiting for approval" status row; when a
// later outcome row carries the same proposalId, display projection merges the decision onto the
// waiting row and drops the duplicate outcome row.
import type { PelagoApprovalNotice } from '../../../agent-session/journal/pelago-approval-notice'
import type { NativeChatMessage, NativeChatTextBlock } from '../../native-chat-types'

type ApprovalOutcome = Pick<
  PelagoApprovalNotice,
  'state' | 'deciderName' | 'purpose' | 'boundary' | 'boundaryTarget' | 'boundaryDetail'
>

function approvalNoticeBlock(message: NativeChatMessage): NativeChatTextBlock | undefined {
  if (message.role !== 'system') {
    return undefined
  }
  return message.blocks.find(
    (block): block is NativeChatTextBlock =>
      block.type === 'text' && block.approvalNotice !== undefined
  )
}

/** True when a row participates in waiting/outcome approval folding. */
export function joinsApprovalNoticeFold(message: NativeChatMessage): boolean {
  return approvalNoticeBlock(message) !== undefined
}

const resolvedWaitingRows = new WeakMap<NativeChatMessage, NativeChatMessage>()

function applyOutcome(
  message: NativeChatMessage,
  proposalId: string,
  outcome: ApprovalOutcome
): NativeChatMessage {
  const existing = approvalNoticeBlock(message)?.approvalNotice
  const purpose = outcome.purpose ?? existing?.purpose
  const boundary = outcome.boundary ?? existing?.boundary
  const boundaryTarget = outcome.boundaryTarget ?? existing?.boundaryTarget
  const boundaryDetail = outcome.boundaryDetail ?? existing?.boundaryDetail
  const cached = resolvedWaitingRows.get(message)
  const cachedNotice = cached ? approvalNoticeBlock(cached)?.approvalNotice : undefined
  if (
    cached &&
    cachedNotice?.proposalId === proposalId &&
    cachedNotice.state === outcome.state &&
    cachedNotice.deciderName === outcome.deciderName &&
    cachedNotice.purpose === purpose &&
    cachedNotice.boundary === boundary &&
    cachedNotice.boundaryTarget === boundaryTarget &&
    cachedNotice.boundaryDetail === boundaryDetail
  ) {
    return cached
  }
  const nextNotice: PelagoApprovalNotice = {
    proposalId,
    state: outcome.state,
    ...(outcome.deciderName ? { deciderName: outcome.deciderName } : {}),
    ...(purpose ? { purpose } : {}),
    ...(boundary ? { boundary } : {}),
    ...(boundaryTarget ? { boundaryTarget } : {}),
    ...(boundaryDetail ? { boundaryDetail } : {})
  }
  const next: NativeChatMessage = {
    ...message,
    blocks: message.blocks.map((block) =>
      block.type === 'text' && block.approvalNotice?.proposalId === proposalId
        ? { ...block, approvalNotice: nextNotice }
        : block
    )
  }
  resolvedWaitingRows.set(message, next)
  return next
}

/** Merges decided approval status rows into their matching waiting rows by proposalId. */
export function foldApprovalNotices(messages: NativeChatMessage[]): NativeChatMessage[] {
  const outcomes = new Map<string, ApprovalOutcome>()
  const waitingIds = new Set<string>()
  for (const message of messages) {
    const notice = approvalNoticeBlock(message)?.approvalNotice
    if (!notice) {
      continue
    }
    if (notice.state === 'waiting') {
      waitingIds.add(notice.proposalId)
    } else {
      outcomes.set(notice.proposalId, {
        state: notice.state,
        ...(notice.deciderName ? { deciderName: notice.deciderName } : {}),
        ...(notice.purpose ? { purpose: notice.purpose } : {}),
        ...(notice.boundary ? { boundary: notice.boundary } : {}),
        ...(notice.boundaryTarget ? { boundaryTarget: notice.boundaryTarget } : {}),
        ...(notice.boundaryDetail ? { boundaryDetail: notice.boundaryDetail } : {})
      })
    }
  }
  if (outcomes.size === 0 || waitingIds.size === 0) {
    return messages
  }
  let changed = false
  const folded: NativeChatMessage[] = []
  for (const message of messages) {
    const notice = approvalNoticeBlock(message)?.approvalNotice
    if (!notice) {
      folded.push(message)
      continue
    }
    if (notice.state === 'waiting') {
      const outcome = outcomes.get(notice.proposalId)
      if (outcome) {
        changed = true
        folded.push(applyOutcome(message, notice.proposalId, outcome))
      } else {
        folded.push(message)
      }
      continue
    }
    // Outcome row whose waiting row is present in this transcript is folded into that row.
    if (waitingIds.has(notice.proposalId) && message.blocks.length === 1) {
      changed = true
      continue
    }
    folded.push(message)
  }
  return changed ? folded : messages
}
