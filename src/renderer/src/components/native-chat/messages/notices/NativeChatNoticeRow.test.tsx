// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { CODEX_BROWSER_COMPLETION_PRESENTATION } from '../../../../../../shared/agent-session/journal/codex-browser-completion'
import { agentSessionWriteNoticeText } from './agent-session-write-notice-text'
import { NativeChatNoticeRow } from './NativeChatNoticeRow'
import {
  isPelagoDirectDiagnosticNotice,
  localizePelagoDirectTurnNotice
} from './pelago-direct-notice-i18n'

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
    expect(screen.getByText(/HTML page instead of API JSON/i)).toBeTruthy()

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
    expect(screen.getByText(/4 malformed data frame/i)).toBeTruthy()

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
    expect(screen.getByText(/only reasoning tokens without a final reply/i)).toBeTruthy()

    const writeNotice = agentSessionWriteNoticeText([
      { text: 'upstream_html_response: Upstream returned HTML page' }
    ])
    expect(writeNotice).not.toContain('upstream_html_response:')
    expect(writeNotice).toMatch(/HTML page instead of API JSON/i)
  })
})
