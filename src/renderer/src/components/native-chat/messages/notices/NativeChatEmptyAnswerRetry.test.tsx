// @vitest-environment happy-dom
// UI test verifying the Retry button renders next to the empty-answer failure notice for all three
// employee engines (Antigravity, Codex, Pelago Direct) and clicking it resends the owner's original
// message rather than the internal continuation prompt.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentJournalRenderItem } from '../../../../../../shared/agent-session/journal/agent-session-journal-types'
import {
  buildEmptyAnswerErrorText,
  EMPTY_ANSWER_CONTINUATION_PROMPT
} from '../../../../../../shared/agent-session/lifecycle/empty-answer-guard'
import { structuredAgentSessionStatusBlock } from '../../../../../../shared/agent-session/view/structured-agent-session-status-block'
import type { AgentType } from '../../../../../../shared/agent-status/contracts/agent-status-types'
import type { NativeChatStructuredComposerTransport } from '../../composer/submit/native-chat-structured-composer-transport'
import { useNativeChatInterruptedContinuation } from '../../usage/NativeChatInterruptedContinue'
import { NativeChatOrcaStopContext } from './native-chat-orca-stop-context'
import { NativeChatNoticeRow } from './NativeChatNoticeRow'

vi.mock('@/components/native-chat/usage/use-native-chat-usage-limit-auto-continue', () => ({
  useNativeChatUsageLimitAutoContinue: () => ({
    auto: null,
    unavailable: false,
    continueAt: null,
    limitedAccount: null
  })
}))
vi.mock('@/runtime/native-chat/host-capabilities/structured-agent-session-host-capability', () => ({
  useStructuredAgentSessionHostCapabilityState: () => 'supported'
}))
vi.mock('@/components/native-chat/pane/ownership/use-structured-agent-session-host-label', () => ({
  useStructuredAgentSessionHostLabel: () => null
}))
vi.mock('@/components/native-chat-recovery/offers/native-chat-restart-runtimes', () => ({
  useNativeChatTargetRestartResuming: () => []
}))
vi.mock('@/components/native-chat-recovery/offers/native-chat-launch-resume-decision', () => ({
  useNativeChatLaunchResumePending: () => false
}))
vi.mock('@/components/native-chat/pane/ownership/native-chat-view-memory', () => ({
  useNativeChatViewGuard: <T,>(_key: string, initial: T) => [initial, vi.fn()] as const
}))

afterEach(() => {
  cleanup()
})

function buildFailedEmptyAnswerJournal(
  engine: 'antigravity' | 'codex' | 'pelago-direct',
  ownerPrompt: string
): { items: AgentJournalRenderItem[]; errorItem: AgentJournalRenderItem } {
  const userItemId = `submission:${engine}-msg-1`
  const turnItemId = `turn:${engine}-t-1`
  const errorItem: AgentJournalRenderItem = {
    itemId: `err:${engine}-empty-1`,
    revision: 1,
    sequence: 4,
    observedAt: 1_004,
    turnScope: { kind: 'turn', turnItemId },
    body: {
      kind: 'status',
      tone: 'error',
      text: buildEmptyAnswerErrorText(true)
    }
  }
  const items: AgentJournalRenderItem[] = [
    {
      itemId: userItemId,
      revision: 1,
      sequence: 1,
      observedAt: 1_000,
      body: {
        kind: 'message',
        role: 'user',
        state: 'completed',
        blocks: [{ type: 'text', text: ownerPrompt }]
      }
    },
    {
      itemId: `reasoning:${engine}-1`,
      revision: 1,
      sequence: 2,
      observedAt: 1_001,
      turnScope: { kind: 'turn', turnItemId },
      body: {
        kind: 'message',
        role: 'reasoning',
        state: 'completed',
        blocks: [{ type: 'text', text: 'Thinking through the question...' }]
      }
    },
    {
      itemId: turnItemId,
      revision: 2,
      sequence: 3,
      observedAt: 1_002,
      turnScope: { kind: 'turn', turnItemId },
      body: {
        kind: 'turn',
        turnId: `${engine}-t-1`,
        state: 'completed',
        outcome: 'failure',
        userItemId,
        startedAt: 1_000,
        completedAt: 1_005
      }
    },
    errorItem
  ]
  return { items, errorItem }
}

function EmptyAnswerRetryHarness({
  agent,
  agentLabel,
  items,
  errorItem,
  transport
}: {
  agent: AgentType
  agentLabel: string
  items: readonly AgentJournalRenderItem[]
  errorItem: AgentJournalRenderItem
  transport: NativeChatStructuredComposerTransport
}): React.JSX.Element {
  const continuation = useNativeChatInterruptedContinuation({
    target: { kind: 'local' },
    agent,
    sessionId: `sess-${agent}`,
    journalItems: items,
    submissions: [],
    isWorking: false,
    reportComposerError: () => {},
    focusComposer: () => {},
    transport,
    pending: []
  })
  const block =
    errorItem.body.kind === 'status'
      ? structuredAgentSessionStatusBlock(errorItem.body, errorItem.turnScope, errorItem.itemId)
      : { type: 'text' as const, text: '' }
  return (
    <NativeChatOrcaStopContext.Provider value={continuation.view}>
      <NativeChatNoticeRow
        messageId={errorItem.itemId}
        block={block}
        agentName={agentLabel}
      />
    </NativeChatOrcaStopContext.Provider>
  )
}

describe('NativeChat empty-answer Retry button across all three employee engines', () => {
  it.each([
    ['antigravity', 'Antigravity', '帮我把今天的会议纪要整理成三条结论。'],
    ['codex', 'Codex', '检查一下仓库里未提交的改动并总结风险。'],
    ['pelago-direct', 'Pelago Direct', '给我一份本周任务进度的简报。']
  ] as const)(
    '%s shows the Retry button next to the empty-answer notice and resends the owner original prompt on click',
    (agent, agentLabel, ownerPrompt) => {
      const { items, errorItem } = buildFailedEmptyAnswerJournal(agent, ownerPrompt)
      const sendSpy = vi.fn((_text: string) => true)
      const transport = {
        send: sendSpy,
        sendOut: false,
        onSubmitted: vi.fn()
      } as unknown as NativeChatStructuredComposerTransport

      render(
        <EmptyAnswerRetryHarness
          agent={agent}
          agentLabel={agentLabel}
          items={items}
          errorItem={errorItem}
          transport={transport}
        />
      )

      // Plain human copy is shown without leaking the internal diagnostic prefix.
      expect(screen.queryByText(/reasoning_only_empty_response:/)).toBeNull()
      expect(screen.getByText(/without writing an answer/i)).toBeTruthy()

      // Clicking the Retry button right beside the notice resends the owner's original message,
      // never the internal continuation prompt.
      const retryBtn = document.querySelector<HTMLButtonElement>('[data-native-chat-error-retry]')
      expect(retryBtn).not.toBeNull()
      fireEvent.click(retryBtn!)

      expect(sendSpy).toHaveBeenCalledTimes(1)
      expect(sendSpy.mock.calls[0]?.[0]).toBe(ownerPrompt)
      expect(sendSpy.mock.calls[0]?.[0]).not.toBe(EMPTY_ANSWER_CONTINUATION_PROMPT)
    }
  )
})
