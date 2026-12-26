import { describe, expect, it, vi } from 'vitest'
import {
  computeScreenAskIdForApprovalItem,
  computeScreenAskIdForQuestionItem
} from '../../../../../shared/approvals/screen-ask-id'
import type { StructuredPromptItem } from '../../../../../shared/agent-session/view/structured-agent-session-message-projection'
import type { StructuredAgentSessionAction } from '../session/structured/writes/use-structured-agent-session-mutate'

vi.mock('@/runtime/native-chat/host-capabilities/structured-agent-session-host-support', () => ({
  supportsStructuredAgentSessionQuestionAnswers: vi.fn(async () => true),
  supportsStructuredAgentSessionPromptCancel: vi.fn(async () => true)
}))

import {
  cancelStructuredAgentSessionPrompt,
  respondToStructuredAgentSessionPrompt
} from './structured-agent-session-prompt-response'
import { cancelStructuredPrompt } from '../session/structured/writes/native-chat-structured-stop-controls'

describe('structured-agent-session-prompt-response expectedScreenAskId forwarding (P1-17)', () => {
  it('computes and forwards expectedScreenAskId in extraParams (outside fingerprint fields) for approvals and questions', async () => {
    const mutate = vi.fn(async () => ({ applied: true }))
    const action: StructuredAgentSessionAction = {
      sessionId: 'sess-prompt-1',
      target: { kind: 'local' as const },
      write: vi.fn() as unknown as StructuredAgentSessionAction['write'],
      mutate: mutate as unknown as StructuredAgentSessionAction['mutate']
    }

    const approvalItem: StructuredPromptItem = {
      itemId: 'item-appr-1',
      revision: 2,
      sequence: 1,
      observedAt: 1000,
      body: {
        kind: 'approval',
        title: 'Run shell',
        toolName: 'Bash',
        detail: 'rm -rf build',
        options: [
          { id: 'allow', label: 'Allow', intent: 'allow_once' },
          { id: 'deny', label: 'Deny', intent: 'reject_once' }
        ],
        resolution: { state: 'pending', selectedOptionId: null, resolvedBy: null, resolvedAt: null }
      }
    }
    const expectedApprovalHash = computeScreenAskIdForApprovalItem(
      'sess-prompt-1',
      approvalItem.body as Extract<StructuredPromptItem['body'], { kind: 'approval' }>
    )

    await respondToStructuredAgentSessionPrompt({
      item: approvalItem,
      response: { kind: 'option', optionId: 'allow' },
      action
    })
    expect(mutate).toHaveBeenLastCalledWith(
      'agentSession.respondToApproval',
      'agentSession.respondTo:approval',
      { itemId: 'item-appr-1', expectedRevision: 2, optionId: 'allow' },
      undefined,
      { expectedScreenAskId: expectedApprovalHash }
    )

    const questionItem: StructuredPromptItem = {
      itemId: 'item-q-1',
      revision: 4,
      sequence: 2,
      observedAt: 2000,
      body: {
        kind: 'question',
        question: 'Choose target env',
        options: [
          { id: 'staging', label: 'Staging' },
          { id: 'prod', label: 'Production' }
        ],
        resolution: { state: 'pending', selectedOptionId: null, resolvedBy: null, resolvedAt: null }
      }
    }
    const expectedQuestionHash = computeScreenAskIdForQuestionItem(
      'sess-prompt-1',
      questionItem.body as Extract<StructuredPromptItem['body'], { kind: 'question' }>
    )

    await respondToStructuredAgentSessionPrompt({
      item: questionItem,
      response: { kind: 'answers', answers: [{ questionId: 'q1', optionIds: ['staging'] }] },
      action
    })
    expect(mutate).toHaveBeenLastCalledWith(
      'agentSession.respondToQuestion',
      'agentSession.respondTo:question',
      {
        itemId: 'item-q-1',
        expectedRevision: 4,
        answers: [{ questionId: 'q1', optionIds: ['staging'] }]
      },
      undefined,
      { expectedScreenAskId: expectedQuestionHash }
    )

    await cancelStructuredAgentSessionPrompt(action, 'turn-1', {
      itemId: 'item-appr-1',
      expectedRevision: 2,
      expectedScreenAskId: expectedApprovalHash
    })
    expect(mutate).toHaveBeenLastCalledWith(
      'agentSession.cancel',
      'agentSession.cancel',
      { turnId: 'turn-1', prompt: { itemId: 'item-appr-1', expectedRevision: 2 } },
      undefined,
      {
        prompt: {
          itemId: 'item-appr-1',
          expectedRevision: 2,
          expectedScreenAskId: expectedApprovalHash
        }
      }
    )

    // P2-2: Desktop prompt-card Cancel threads expectedScreenAskId via cancelStructuredPrompt for approvals & questions.
    const cancelSpy = vi.fn(async () => null)
    cancelStructuredPrompt({ cancel: cancelSpy, turnId: 'turn-1', sessionId: 'sess-prompt-1' }, approvalItem)
    expect(cancelSpy).toHaveBeenLastCalledWith('turn-1', {
      itemId: 'item-appr-1',
      expectedRevision: 2,
      expectedScreenAskId: expectedApprovalHash
    })
    cancelStructuredPrompt({ cancel: cancelSpy, turnId: 'turn-1', sessionId: 'sess-prompt-1' }, questionItem)
    expect(cancelSpy).toHaveBeenLastCalledWith('turn-1', {
      itemId: 'item-q-1',
      expectedRevision: 4,
      expectedScreenAskId: expectedQuestionHash
    })
    cancelStructuredPrompt({ cancel: cancelSpy, turnId: 'turn-1' }, approvalItem)
    expect(cancelSpy).toHaveBeenLastCalledWith('turn-1', {
      itemId: 'item-appr-1',
      expectedRevision: 2
    })
  })
})
