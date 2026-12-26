// CAS callback executor for Governance & Inline Tool Approvals/Questions.
import type { AgentJournalRenderItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import {
  computeScreenAskIdForApprovalItem,
  computeScreenAskIdForQuestionItem
} from '../../shared/approvals/screen-ask-id'
import { structuredAgentSessionPayloadFingerprint } from '../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import { imCopy, type ImBridgeLocale } from './im-bridge-i18n'
import type { ImBridgeChannelId } from '../../shared/im-bridge/im-bridge-schemas'
import type { DecidePelagoProposalResult } from '../bots/pelago-org/pelago-proposal-decision'
import type { StructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-host'
import { mintAgentSessionOperationId } from '../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import type { StoredImCallbackEntry } from './im-bridge-callback-registry'
import type { ImPendingInlineApprovalSummary } from './im-bridge-command-router'
import type { ImRenderedCardPayload } from './im-bridge-prompt-cards'

export type ImApprovalSyncHost = Pick<
  StructuredAgentSessionHost,
  'subscribeTurnCompletions' | 'currentWork' | 'approvalPrompt' | 'respondToPrompt' | 'cancel'
> & {
  deps: {
    store: {
      getConversation: (sessionId: string) => { currentFence: number } | null | undefined
    }
  }
}

export type ImCallbackTapOutcome = {
  ok: boolean
  toastType: 'success' | 'info' | 'warning' | 'error'
  toastText: string
  updatedCard?: ImRenderedCardPayload
}

export type ImMarkResolvedOptions = {
  originChannel?: ImBridgeChannelId
  originMessageId?: string
  backgroundCrossChannel?: boolean
}

function isPromptAlreadyResolvedRefusal(refusal: {
  code: string
  details?: Record<string, unknown>
}): boolean {
  if (
    refusal.code === 'agent_session_item_revision_stale' ||
    refusal.code === 'agent_session_already_resolved'
  ) {
    return true
  }
  const reason = typeof refusal.details?.reason === 'string' ? refusal.details.reason : ''
  return (
    refusal.code === 'agent_session_operation_invalid' &&
    (reason === 'promptGone' || reason === 'promptOwnerEnded')
  )
}

export async function readActionableImPrompt(
  host: ImApprovalSyncHost,
  sessionId: string,
  itemId: string
): Promise<AgentJournalRenderItem | null> {
  const work = await host.currentWork(sessionId).catch(() => null)
  if (work !== null) {
    return work.actionablePrompts().find((it) => it.itemId === itemId) ?? null
  }
  return host.approvalPrompt(sessionId, itemId).catch(() => null)
}

export async function collectPendingInlineApprovals(
  host: ImApprovalSyncHost | null,
  knownPendingBySession: ReadonlyMap<string, ReadonlySet<string>>,
  botNameForSession: (sessionId: string) => string | undefined
): Promise<ImPendingInlineApprovalSummary[]> {
  if (!host) {
    return []
  }
  const out: ImPendingInlineApprovalSummary[] = []
  for (const [sessionId, ids] of knownPendingBySession.entries()) {
    const botName = botNameForSession(sessionId)
    for (const itemId of ids) {
      const item = await readActionableImPrompt(host, sessionId, itemId)
      if (
        !item ||
        (item.body.kind !== 'approval' && item.body.kind !== 'question') ||
        item.body.resolution.state !== 'pending'
      ) {
        continue
      }
      const title =
        item.body.kind === 'approval'
          ? (item.body.displayName ?? item.body.toolName ?? item.body.title)
          : item.body.question
      out.push({ sessionId, itemId, ...(botName ? { botName } : {}), title })
    }
  }
  return out
}

/** Executes a verified, single-use IM approval callback against Governance or Structured Session Host. */
export async function executeImApprovalCallback(input: {
  entry: StoredImCallbackEntry
  originMessageId?: string
  decideProposal: (args: {
    proposalId: string
    decision: 'approved' | 'rejected'
    note: string
    expectedScreenAskId?: string
  }) => Promise<DecidePelagoProposalResult>
  refreshGovernanceAfterError?: (proposalId: string) => Promise<ImRenderedCardPayload | undefined>
  getHost: () => ImApprovalSyncHost | null
  markResolved: (
    targetKey: string,
    banner: string,
    opts?: ImMarkResolvedOptions
  ) => Promise<ImRenderedCardPayload | undefined>
  locale?: ImBridgeLocale
}): Promise<ImCallbackTapOutcome> {
  const { entry, decideProposal, getHost, markResolved } = input
  const copy = imCopy(input.locale)
  const resolveOpts: ImMarkResolvedOptions = {
    originChannel: entry.channel,
    ...(input.originMessageId ? { originMessageId: input.originMessageId } : {}),
    backgroundCrossChannel: entry.channel === 'feishu'
  }

  if (entry.targetKind === 'governance') {
    try {
      const res = await decideProposal({
        proposalId: entry.proposalId,
        decision: entry.decision,
        note: `Decided remotely via ${entry.channel}`,
        ...(entry.screenAskId ? { expectedScreenAskId: entry.screenAskId } : {})
      })
      if (!res.ok) {
        const conflict = res.code === 'screen_ask_conflict'
        const msg = conflict ? copy.stalePromptConflict409 : res.message
        const updated = await markResolved(entry.targetKey, msg, resolveOpts)
        return {
          ok: false,
          toastType: conflict ? 'warning' : 'info',
          toastText: msg,
          updatedCard: updated
        }
      }
      const banner = `${entry.decision === 'approved' ? 'Approved' : 'Rejected'} via ${entry.channel}.`
      const updated = await markResolved(entry.targetKey, banner, resolveOpts)
      return { ok: true, toastType: 'success', toastText: banner, updatedCard: updated }
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Proposal apply failed.'
      const refreshed = await input
        .refreshGovernanceAfterError?.(entry.proposalId)
        .catch(() => undefined)
      return {
        ok: false,
        toastType: 'error',
        toastText: msg.slice(0, 140),
        ...(refreshed ? { updatedCard: refreshed } : {})
      }
    }
  }

  if (entry.targetKind !== 'inline_approval' && entry.targetKind !== 'inline_question') {
    return { ok: false, toastType: 'warning', toastText: 'Unsupported action.' }
  }
  const host = getHost()
  if (!host) {
    return { ok: false, toastType: 'error', toastText: 'Session host is not active.' }
  }
  const item = await readActionableImPrompt(host, entry.sessionId, entry.itemId)
  if (
    !item ||
    (item.body.kind !== 'approval' && item.body.kind !== 'question') ||
    item.body.resolution.state !== 'pending'
  ) {
    const updated = await markResolved(
      entry.targetKey,
      'Already resolved in Pelago Desktop.',
      resolveOpts
    )
    return {
      ok: false,
      toastType: 'info',
      toastText: 'Already resolved in Pelago Desktop.',
      updatedCard: updated
    }
  }
  if (entry.screenAskId) {
    const liveScreenAskId =
      item.body.kind === 'approval'
        ? computeScreenAskIdForApprovalItem(entry.sessionId, item.body)
        : computeScreenAskIdForQuestionItem(entry.sessionId, item.body)
    if (liveScreenAskId !== entry.screenAskId) {
      const updated = await markResolved(entry.targetKey, copy.stalePromptConflict409, resolveOpts)
      return {
        ok: false,
        toastType: 'warning',
        toastText: copy.stalePromptConflict409,
        updatedCard: updated
      }
    }
  }
  const fence = host.deps.store.getConversation(entry.sessionId)?.currentFence
  if (fence === undefined) {
    return { ok: false, toastType: 'error', toastText: 'Session is no longer active.' }
  }
  const callerKey = `pelago-im-owner:${entry.channel}`

  if (entry.targetKind === 'inline_approval' && entry.fallbackCancel) {
    const promptFingerprint = { itemId: entry.itemId, expectedRevision: item.revision }
    const result = await host.cancel(
      { callerKey },
      {
        prompt: {
          ...promptFingerprint,
          ...(entry.screenAskId ? { expectedScreenAskId: entry.screenAskId } : {})
        },
        envelope: {
          sessionId: entry.sessionId,
          clientOperationId: mintAgentSessionOperationId(Date.now()),
          expectedRuntimeFence: fence,
          payloadFingerprint: structuredAgentSessionPayloadFingerprint({
            method: 'agentSession.cancel',
            sessionId: entry.sessionId,
            fields: { prompt: promptFingerprint }
          })
        }
      }
    )
    if (!result.ok) {
      const isConflict409 =
        result.refusal.code === 'agent_session_item_revision_stale' &&
        result.refusal.details?.statusCode === 409
      const stale = isConflict409 || isPromptAlreadyResolvedRefusal(result.refusal)
      const msg = isConflict409
        ? copy.stalePromptConflict409
        : stale
          ? 'Already resolved in Pelago Desktop.'
          : result.refusal.message
      const updated = stale ? await markResolved(entry.targetKey, msg, resolveOpts) : undefined
      return {
        ok: false,
        toastType: isConflict409 ? 'warning' : stale ? 'info' : 'error',
        toastText: msg,
        updatedCard: updated
      }
    }
    const banner = result.value.cancelled ? `Denied via ${entry.channel}.` : 'Already resolved.'
    const updated = await markResolved(entry.targetKey, banner, resolveOpts)
    return {
      ok: result.value.cancelled,
      toastType: result.value.cancelled ? 'success' : 'info',
      toastText: banner,
      updatedCard: updated
    }
  }

  // `promptPlan` hashes ONLY `{ itemId, expectedRevision, optionId | answers }` (WITHOUT `kind`).
  const kind =
    entry.targetKind === 'inline_approval' ? ('approval' as const) : ('question' as const)
  const fields =
    entry.targetKind === 'inline_approval'
      ? { itemId: entry.itemId, expectedRevision: item.revision, optionId: entry.optionId ?? '' }
      : {
          itemId: entry.itemId,
          expectedRevision: item.revision,
          answers: [{ questionId: entry.questionId, optionIds: [entry.optionId] }]
        }
  const result = await host.respondToPrompt(
    { callerKey },
    {
      kind,
      ...fields,
      ...(entry.screenAskId ? { expectedScreenAskId: entry.screenAskId } : {}),
      envelope: {
        sessionId: entry.sessionId,
        clientOperationId: mintAgentSessionOperationId(Date.now()),
        expectedRuntimeFence: fence,
        payloadFingerprint: structuredAgentSessionPayloadFingerprint({
          method: `agentSession.respondTo:${kind}`,
          sessionId: entry.sessionId,
          fields
        })
      }
    }
  )
  if (!result.ok) {
    const isConflict409 =
      result.refusal.code === 'agent_session_item_revision_stale' &&
      result.refusal.details?.statusCode === 409
    const stale = isConflict409 || isPromptAlreadyResolvedRefusal(result.refusal)
    const msg = isConflict409
      ? copy.stalePromptConflict409
      : stale
        ? 'Already resolved in Pelago Desktop.'
        : result.refusal.message
    const updated = stale ? await markResolved(entry.targetKey, msg, resolveOpts) : undefined
    return {
      ok: false,
      toastType: isConflict409 ? 'warning' : stale ? 'info' : 'error',
      toastText: msg,
      updatedCard: updated
    }
  }
  const banner = `${entry.actionLabel} via ${entry.channel}.`
  const updated = await markResolved(entry.targetKey, banner, resolveOpts)
  return { ok: true, toastType: 'success', toastText: banner, updatedCard: updated }
}
