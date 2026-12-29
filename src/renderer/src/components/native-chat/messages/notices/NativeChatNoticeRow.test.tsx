// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CODEX_BROWSER_COMPLETION_PRESENTATION } from '../../../../../../shared/agent-session/journal/codex-browser-completion'
import type { AgentJournalRenderItem } from '../../../../../../shared/agent-session/journal/agent-session-journal-types'
import { latestNativeChatFailedTurnRetry } from '../../../../../../shared/native-chat/transcript/continuation/native-chat-failed-turn-retry'
import { agentSessionWriteNoticeText } from './agent-session-write-notice-text'
import { NativeChatOrcaStopContext, type NativeChatOrcaStopView } from './native-chat-orca-stop-context'
import { NativeChatNoticeRow } from './NativeChatNoticeRow'
import {
  isPelagoDirectDiagnosticNotice,
  localizePelagoDirectTurnNotice
} from './pelago-direct-notice-i18n'

function makeRetryStopView(
  retryableErrorItemId: string | null,
  retryFailedTurn: () => void
): NativeChatOrcaStopView {
  return {
    hostLabel: null,
    remoteHost: false,
    continueAvailable: false,
    offeredTurnItemId: null,
    continueNow: () => {},
    retryableErrorItemId,
    retryFailedTurn,
    usageLimitTurnItemId: null,
    continueUsageLimit: () => {}
  }
}

afterEach(() => {
  cleanup()
})

it('renders a Codex browser completion as an activity row with its title', () => {
  render(
    <NativeChatNoticeRow
      block={{
        type: 'text',
        text: 'Checked the browser settings',
        presentation: CODEX_BROWSER_COMPLETION_PRESENTATION
      }}
    />
  )
  const title = screen.getByTitle('Checked the browser settings')
  expect(title.textContent).toBe('Checked the browser settings')
})

describe('[R2-12 & R2-26] Pelago Direct SSE/HTML/empty-body notice & error localization', () => {
  it('maps all 5 stable diagnostic prefixes to agreed i18n keys', () => {
    const calls: { key: string; opts?: Record<string, unknown> }[] = []
    const fakeT = ((key: string, defaultValue: string, opts?: Record<string, unknown>) => {
      calls.push({ key, opts })
      const zhMap: Record<string, string> = {
        'pelago.direct.upstreamStreamReset': '上游连接在流式输出途中意外中断（连接重置），请重试。',
        'pelago.direct.upstreamHtmlResponse': '上游返回了 HTML 网页而非 API JSON。',
        'pelago.direct.malformedSseWarning': `回复可能不完整：上游流包含 ${String(opts?.count ?? 0)} 个损坏帧。`,
        'pelago.direct.malformedSseError': `上游返回了 ${String(opts?.count ?? 0)} 个无法解析的损坏 SSE 数据帧，请重试。`,
        'pelago.direct.reasoningOnlyEmptyResponse': '模型仅输出了思考过程而未生成正文回复，请点击重试。'
      }
      return zhMap[key] ?? defaultValue
    }) as never

    expect(
      localizePelagoDirectTurnNotice('upstream_stream_reset: ECONNRESET', fakeT)
    ).toBe('上游连接在流式输出途中意外中断（连接重置），请重试。')
    expect(
      localizePelagoDirectTurnNotice('upstream_html_response: Upstream returned HTML', fakeT)
    ).toBe('上游返回了 HTML 网页而非 API JSON。')
    expect(
      localizePelagoDirectTurnNotice(
        'malformed_sse: Response may be incomplete — upstream stream contained 2 malformed data frame(s).',
        fakeT
      )
    ).toBe('回复可能不完整：上游流包含 2 个损坏帧。')
    expect(
      localizePelagoDirectTurnNotice(
        'malformed_sse: Upstream returned 3 malformed SSE data frame(s) that could not be parsed.',
        fakeT
      )
    ).toBe('上游返回了 3 个无法解析的损坏 SSE 数据帧，请重试。')
    expect(
      localizePelagoDirectTurnNotice(
        'reasoning_only_empty_response: The model produced only reasoning tokens.',
        fakeT
      )
    ).toBe('模型仅输出了思考过程而未生成正文回复，请点击重试。')

    expect(calls.map((c) => c.key)).toEqual([
      'pelago.direct.upstreamStreamReset',
      'pelago.direct.upstreamHtmlResponse',
      'pelago.direct.malformedSseWarning',
      'pelago.direct.malformedSseError',
      'pelago.direct.reasoningOnlyEmptyResponse'
    ])
    expect(isPelagoDirectDiagnosticNotice('upstream_html_response: 502')).toBe(true)
    expect(isPelagoDirectDiagnosticNotice('ordinary message')).toBe(false)
  })

  it('localizes both tone="error" and tone="notice" diagnostic rows in NativeChatNoticeRow and write-notice text', () => {
    const { rerender } = render(
      <NativeChatNoticeRow
        block={{
          type: 'text',
          text: 'upstream_html_response: Upstream returned HTML instead of JSON',
          tone: 'error'
        }}
      />
    )
    expect(screen.queryByText(/upstream_html_response:/)).toBeNull()
    expect(screen.getByText(/sent a web page instead of an answer/i)).toBeTruthy()

    rerender(
      <NativeChatNoticeRow
        block={{
          type: 'text',
          text: 'malformed_sse: Response may be incomplete — upstream stream contained 4 malformed data frame(s).',
          tone: 'notice'
        }}
      />
    )
    expect(screen.queryByText(/malformed_sse:/)).toBeNull()
    expect(screen.getByText(/4 parts from the AI service could not be read/i)).toBeTruthy()

    rerender(
      <NativeChatNoticeRow
        block={{
          type: 'text',
          text: 'reasoning_only_empty_response: No final reply',
          tone: 'error'
        }}
      />
    )
    expect(screen.queryByText(/reasoning_only_empty_response:/)).toBeNull()
    expect(screen.getByText(/thought about it but gave no answer/i)).toBeTruthy()

    const writeNotice = agentSessionWriteNoticeText([
      { text: 'upstream_html_response: Upstream returned HTML page' }
    ])
    expect(writeNotice).not.toContain('upstream_html_response:')
    expect(writeNotice).toMatch(/sent a web page instead of an answer/i)
  })

  it('wires a real Retry button for folded provider errors on failed turns and derives failed-turn prompts cleanly', () => {
    const items: AgentJournalRenderItem[] = [
      {
        itemId: 'user-1',
        revision: 1,
        sequence: 1,
        observedAt: 1000,
        body: {
          kind: 'message',
          role: 'user',
          state: 'completed',
          blocks: [{ type: 'text', text: 'Summarize the architecture.' }]
        }
      },
      {
        itemId: 'turn-1',
        revision: 1,
        sequence: 2,
        observedAt: 1001,
        turnScope: { kind: 'turn', turnItemId: 'turn-1' },
        body: {
          kind: 'turn',
          turnId: 't-1',
          state: 'completed',
          outcome: 'failure',
          userItemId: 'user-1',
          startedAt: 1000,
          completedAt: 2000
        }
      },
      {
        itemId: 'err-502',
        revision: 1,
        sequence: 3,
        observedAt: 1002,
        turnScope: { kind: 'turn', turnItemId: 'turn-1' },
        body: {
          kind: 'status',
          tone: 'error',
          text: 'HTTP 502 Bad Gateway\n<!DOCTYPE html><html><title>502 Bad Gateway</title></html>'
        }
      }
    ]

    const derived = latestNativeChatFailedTurnRetry(items, [])
    expect(derived).toEqual({
      turnItemId: 'turn-1',
      errorItemId: 'err-502',
      promptText: 'Summarize the architecture.',
      attachments: []
    })

    const retryFailedTurn = vi.fn()
    const stopView = makeRetryStopView(derived?.errorItemId ?? null, retryFailedTurn)
    render(
      <NativeChatOrcaStopContext.Provider value={stopView}>
        <NativeChatNoticeRow
          messageId="err-502"
          block={{
            type: 'text',
            tone: 'error',
            text: 'HTTP 502 Bad Gateway\n<!DOCTYPE html><html><title>502 Bad Gateway</title></html>'
          }}
        />
      </NativeChatOrcaStopContext.Provider>
    )

    const retryBtn = document.querySelector<HTMLButtonElement>('[data-native-chat-error-retry]')
    expect(retryBtn).not.toBeNull()
    fireEvent.click(retryBtn!)
    expect(retryFailedTurn).toHaveBeenCalledTimes(1)
  })

  it('renders an approval wait row as approved once its approvalNotice outcome is folded in', () => {
    render(
      <NativeChatNoticeRow
        block={{
          type: 'text',
          tone: 'notice',
          presentation: 'turn-notice',
          text: 'Waiting for Founder approval (exec.shell): Run terminal command: npm test.',
          approvalNotice: { proposalId: 'P-1234', state: 'approved', deciderName: 'Lead' }
        }}
      />
    )
    expect(document.body.textContent).toContain('Lead approved:')
    expect(document.body.textContent).not.toContain('needs your approval')
    expect(screen.queryByRole('button', { name: 'View command' })).toBeNull()
  })

  it('shows purpose instead of raw shell command and reveals the command only on hover or expand', () => {
    const rawCmd = 'python -c "import zipfile; print(1)"'
    const { rerender } = render(
      <NativeChatNoticeRow
        block={{
          type: 'text',
          tone: 'notice',
          presentation: 'turn-notice',
          text: `Waiting for Founder approval (exec.shell): Run terminal command: ${rawCmd}.`,
          approvalNotice: {
            proposalId: 'P-5678',
            state: 'waiting',
            purpose: 'Check that the totals in your table are right'
          }
        }}
      />
    )
    const headline = screen.getByTitle(rawCmd)
    expect(headline.textContent).toBe(
      'This step needs your approval: Check that the totals in your table are right.'
    )
    expect(document.body.textContent).not.toContain('zipfile')

    const toggle = screen.getByRole('button', { name: 'View command' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText(rawCmd)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Hide command' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Hide command' }))
    expect(document.body.textContent).not.toContain('zipfile')

    // Approved/rejected folded state keeps showing the purpose and hover/expand command.
    rerender(
      <NativeChatNoticeRow
        block={{
          type: 'text',
          tone: 'notice',
          presentation: 'turn-notice',
          text: `Waiting for Founder approval (exec.shell): Run terminal command: ${rawCmd}.`,
          approvalNotice: {
            proposalId: 'P-5678',
            state: 'rejected',
            purpose: 'Check that the totals in your table are right'
          }
        }}
      />
    )
    expect(screen.getByTitle(rawCmd).textContent).toBe(
      'Rejected: Check that the totals in your table are right.'
    )
  })
})
