// Host submission & cancellation helpers for structured IM question wizards.
import type { AgentSessionQuestionAnswer } from '../../shared/agent-session/requests/prompts/agent-session-question-answer'
import { structuredAgentSessionPayloadFingerprint } from '../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import type { ImBridgeChannelId } from '../../shared/im-bridge/im-bridge-schemas'
import { mintAgentSessionOperationId } from '../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import { readActionableImPrompt, type ImApprovalSyncHost } from './im-bridge-approval-executor'
import type { ImQuestionWizardState } from './im-bridge-interactive-store'

export function buildQuestionAnswersArray(state: ImQuestionWizardState): AgentSessionQuestionAnswer[] {
  return state.questions.map((q) => {
    const a = state.answers[q.id] ?? { optionIds: [] }
    return {
      questionId: q.id,
      optionIds: [...a.optionIds],
      ...(a.other?.trim() ? { other: a.other.trim() } : {})
    }
  })
}

export async function submitQuestionAnswersToHost(input: {
  host: ImApprovalSyncHost
  channel: ImBridgeChannelId
  sessionId: string
  itemId: string
  expectedScreenAskId?: string
  answers: AgentSessionQuestionAnswer[]
}): Promise<{ ok: true } | { ok: false; stale: boolean; conflict409?: boolean; message: string }> {
  const item = await readActionableImPrompt(input.host, input.sessionId, input.itemId)
  if (!item || item.body.kind !== 'question' || item.body.resolution.state !== 'pending') {
    return { ok: false, stale: true, message: 'Already resolved in Pelago Desktop.' }
  }
  const fence = input.host.deps.store.getConversation(input.sessionId)?.currentFence
  if (fence === undefined) {
    return { ok: false, stale: false, message: 'Session is no longer active.' }
  }
  const fields = { itemId: input.itemId, expectedRevision: item.revision, answers: input.answers }
  const res = await input.host.respondToPrompt(
    { callerKey: `pelago-im-owner:${input.channel}` },
    {
      kind: 'question',
      ...fields,
      ...(input.expectedScreenAskId ? { expectedScreenAskId: input.expectedScreenAskId } : {}),
      envelope: {
        sessionId: input.sessionId,
        clientOperationId: mintAgentSessionOperationId(Date.now()),
        expectedRuntimeFence: fence,
        payloadFingerprint: structuredAgentSessionPayloadFingerprint({
          method: 'agentSession.respondTo:question',
          sessionId: input.sessionId,
          fields
        })
      }
    }
  )
  if (res.ok) {
    return { ok: true }
  }
  const conflict409 =
    res.refusal.code === 'agent_session_item_revision_stale' &&
    res.refusal.details?.statusCode === 409
  const reason = typeof res.refusal.details?.reason === 'string' ? res.refusal.details.reason : ''
  const stale =
    conflict409 ||
    res.refusal.code === 'agent_session_item_revision_stale' ||
    res.refusal.code === 'agent_session_already_resolved' ||
    (res.refusal.code === 'agent_session_operation_invalid' &&
      (reason === 'promptGone' || reason === 'promptOwnerEnded'))
  return {
    ok: false,
    stale,
    ...(conflict409 ? { conflict409: true } : {}),
    message: conflict409
      ? res.refusal.message
      : stale
        ? 'Already resolved in Pelago Desktop.'
        : res.refusal.message
  }
}

export async function cancelQuestionPromptOnHost(input: {
  host: ImApprovalSyncHost
  channel: ImBridgeChannelId
  sessionId: string
  itemId: string
  expectedScreenAskId?: string
}): Promise<
  { ok: true; cancelled: boolean } | { ok: false; stale: boolean; conflict409?: boolean; message: string }
> {
  const item = await readActionableImPrompt(input.host, input.sessionId, input.itemId)
  if (
    !item ||
    (item.body.kind !== 'approval' && item.body.kind !== 'question') ||
    item.body.resolution.state !== 'pending'
  ) {
    return { ok: false, stale: true, message: 'Already resolved in Pelago Desktop.' }
  }
  const fence = input.host.deps.store.getConversation(input.sessionId)?.currentFence
  if (fence === undefined) {
    return { ok: false, stale: false, message: 'Session is no longer active.' }
  }
  const promptFingerprint = { itemId: input.itemId, expectedRevision: item.revision }
  const res = await input.host.cancel(
    { callerKey: `pelago-im-owner:${input.channel}` },
    {
      prompt: {
        ...promptFingerprint,
        ...(input.expectedScreenAskId ? { expectedScreenAskId: input.expectedScreenAskId } : {})
      },
      envelope: {
        sessionId: input.sessionId,
        clientOperationId: mintAgentSessionOperationId(Date.now()),
        expectedRuntimeFence: fence,
        payloadFingerprint: structuredAgentSessionPayloadFingerprint({
          method: 'agentSession.cancel',
          sessionId: input.sessionId,
          fields: { prompt: promptFingerprint }
        })
      }
    }
  )
  if (res.ok) {
    return { ok: true, cancelled: res.value.cancelled }
  }
  const conflict409 =
    res.refusal.code === 'agent_session_item_revision_stale' &&
    res.refusal.details?.statusCode === 409
  const stale =
    conflict409 ||
    res.refusal.code === 'agent_session_item_revision_stale' ||
    res.refusal.code === 'agent_session_already_resolved'
  return {
    ok: false,
    stale,
    ...(conflict409 ? { conflict409: true } : {}),
    message: conflict409
      ? res.refusal.message
      : stale
        ? 'Already resolved in Pelago Desktop.'
        : res.refusal.message
  }
}
