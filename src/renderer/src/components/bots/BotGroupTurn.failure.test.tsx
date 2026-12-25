// @vitest-environment happy-dom
// Regression tests for R3-08: War-Room failed pelago-direct turn display without raw English or "尚未启动".
import { createRef } from 'react'
import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { i18n } from '@/i18n/i18n'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { BotGroupTurn as Turn } from '../../../../shared/bots/bot-group'
import type {
  AgentJournalItemBody,
  AgentJournalRenderItem
} from '../../../../shared/agent-session/journal/agent-session-journal-types'
import { BotGroupTurn } from './BotGroupTurn'
import { BotGroupTranscriptRows } from './bot-group-transcript-rows'

function row(itemId: string, sequence: number, body: AgentJournalItemBody): AgentJournalRenderItem {
  return {
    itemId,
    revision: 1,
    body,
    sequence,
    observedAt: 1_000 + sequence,
    turnScope: { kind: 'turn', turnItemId: 'turn-1' }
  }
}

function renderTurn(turn: Turn): HTMLElement {
  return render(
    <TooltipProvider>
      <BotGroupTurn
        hostId="local"
        turn={turn}
        files={null}
        roomLinks={{ onLinkClick: undefined, request: () => {}, rootRef: createRef() }}
        roomRows={new BotGroupTranscriptRows()}
        tabId="room-tab"
        isVisible
        onStop={() => {}}
        onReply={() => {}}
        scrollMessageToTop={() => {}}
      />
    </TooltipProvider>
  ).container
}

describe('R3-08 BotGroupTurn failed pelago-direct turn localization & header status', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
  })

  afterEach(async () => {
    cleanup()
    await i18n.changeLanguage('en')
  })

  it('shows localized failure header and single Chinese error notice (zero "尚未启动", zero "Agent pelago-direct failure.") when turn started and failed with transcript error', () => {
    const container = renderTurn({
      operationId: 'op-fail-1',
      botId: 'bot-1',
      botName: '经济档实流中止员',
      avatar: null,
      agent: 'pelago-direct',
      sessionId: 'bot-group-member-1',
      error: 'Agent pelago-direct failure.',
      frozenItems: [
        row('turn-1', 0, {
          kind: 'turn',
          turnId: 'provider-turn',
          state: 'completed',
          userItemId: 'u1',
          startedAt: 1_000,
          completedAt: 3_000,
          outcome: 'failure'
        }),
        row('u1', 1, {
          kind: 'message',
          role: 'user',
          blocks: [{ type: 'text', text: '请输出最终审批结论。' }]
        }),
        row('err-1', 2, {
          kind: 'status',
          tone: 'error',
          text: 'reasoning_only_empty_response: The model produced only reasoning tokens without a final reply.'
        })
      ]
    })

    const text = container.textContent ?? ''
    expect(text).toContain('2s 后失败')
    expect(text).toContain('模型仅输出了思考过程而未生成正文回复')
    expect(text).not.toContain('尚未启动')
    expect(text).not.toContain('Agent pelago-direct failure')
    expect(container.querySelector('p[role="alert"]')).toBeNull()
  })

  it('localizes legacy/structured turn failure banner when started turn failed without a transcript error notice', () => {
    const container = renderTurn({
      operationId: 'op-fail-2',
      botId: 'bot-1',
      botName: '经济档实流中止员',
      avatar: null,
      agent: 'pelago-direct',
      sessionId: 'bot-group-member-1',
      error: 'Agent pelago-direct failure.',
      frozenItems: [
        row('turn-1', 0, {
          kind: 'turn',
          turnId: 'provider-turn',
          state: 'completed',
          userItemId: 'u1',
          startedAt: 1_000,
          completedAt: 2_000,
          outcome: 'failure'
        })
      ]
    })

    const text = container.textContent ?? ''
    expect(text).toContain('1s 后失败')
    expect(text).not.toContain('尚未启动')
    expect(text).not.toContain('Agent pelago-direct failure')
    const alert = container.querySelector('p[role="alert"]')
    expect(alert?.textContent).toBe('本轮执行在完成前失败，请重试。')
  })

  it('keeps "尚未启动" header when turn was rejected before starting (lifecycle is null)', () => {
    const container = renderTurn({
      operationId: 'op-reject-1',
      botId: 'bot-1',
      botName: '经济档实流中止员',
      avatar: null,
      agent: 'pelago-direct',
      sessionId: 'bot-group-member-1',
      error: 'This bot is paused or unavailable. No other bot was substituted.',
      frozenItems: []
    })

    const text = container.textContent ?? ''
    expect(text).toContain('尚未启动')
    expect(container.querySelector('p[role="alert"]')?.textContent).toContain('paused or unavailable')
  })
})
