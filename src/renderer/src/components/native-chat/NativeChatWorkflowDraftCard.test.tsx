// @vitest-environment happy-dom
// A proposed workflow and the report of a run in the chat, each from no more than what its line carries.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NativeChatTextBlock } from '../../../../shared/native-chat/native-chat-types'
import { ADA, BEN, draft } from '../pelago-workflows/workflow-plan.test-fixture'

const host = vi.hoisted(() => ({
  get: vi.fn<(params: unknown) => unknown>(),
  answer: {} as Record<string, unknown>,
  send: vi.fn(async (_text: string) => true)
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: async (_target: unknown, method: string, params: unknown) =>
    method === 'pelago.pipelines.drafts.get' ? host.get(params) : (host.answer[method] ?? {})
}))
vi.mock('@/lib/bot-catalog', () => ({
  useBots: () => [ADA, BEN],
  sendBotChatMessage: vi.fn(),
  openBotHomeTab: vi.fn()
}))
vi.mock('@/components/bots/bot-send-failure', () => ({
  stopSendWithoutModel: vi.fn(async () => false),
  toastBotSendFailure: vi.fn()
}))
vi.mock('@/store/index', () => ({
  useAppStore: { getState: () => ({ openZtcDashboardPage: vi.fn() }) }
}))
vi.mock('./native-chat-bot-kickoff-view', async () => {
  const { createContext } = await import('react')
  return { NativeChatBotKickoffContext: createContext({ send: host.send }) }
})

import { NativeChatWorkflowDraftCard } from './NativeChatWorkflowDraftCard'
import { NativeChatWorkflowReportCard } from './NativeChatWorkflowReportCard'
import { forgetWorkflowAnswersForTests } from '../pelago-workflows/use-workflow-draft-card'
import { workflowDraftNoticeOf } from './workflow-draft-notice'
import { workflowReportOf } from './workflow-report-notice'

const notice = { pipelineId: 'wf-news', revision: 1, name: 'Coffee news' }
const show = (): void => {
  render(<NativeChatWorkflowDraftCard notice={notice} timestamp={null} />)
}
const line = (extra: object): NativeChatTextBlock => ({ type: 'text', text: 'A plan', ...extra })

beforeEach(() => {
  vi.clearAllMocks()
  host.answer = {}
  forgetWorkflowAnswersForTests()
})
afterEach(cleanup)

describe('the line that carries it', () => {
  it('is read only when it names a workflow and a version of its plan', () => {
    expect(workflowDraftNoticeOf(line({ workflowDraft: notice }))).toEqual(notice)
    expect(
      workflowDraftNoticeOf(line({ workflowDraft: { pipelineId: 'x', revision: 2 } }))?.name
    ).toBe('A plan')
    expect(workflowDraftNoticeOf(line({ workflowDraft: { pipelineId: 'x' } }))).toBeNull()
    expect(workflowDraftNoticeOf(line({}))).toBeNull()
    expect(
      workflowReportOf(line({ workflowReport: { runId: 'r', outcome: 'completed' } }))
    ).toMatchObject({
      runId: 'r',
      files: [],
      toolsUsed: []
    })
    expect(workflowReportOf(line({ workflowReport: { runId: 'r' } }))).toBeNull()
    expect(workflowReportOf(line({}))).toBeNull()
  })
})

describe('a proposed workflow in the chat', () => {
  it('shows the plan and sends a wish for a change into this chat', async () => {
    host.get.mockResolvedValue({ draft: draft() })
    show()
    expect(screen.getByText('Reading the plan…')).toBeTruthy()
    fireEvent.click(await screen.findByRole('button', { name: 'Ask for changes' }))
    expect(host.get).toHaveBeenCalledWith({ pipelineId: 'wf-news' })
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'At 8' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send to Ada' }))
    await waitFor(() => expect(host.send).toHaveBeenCalled())
    expect(host.send.mock.calls[0]?.[0]).toMatch(/“Coffee news”[\s\S]+At 8$/)
  })

  it('becomes one quiet line once a newer plan is there', async () => {
    host.get.mockResolvedValue({ draft: draft({ revision: 2 }) })
    show()
    expect(await screen.findByText(/An earlier plan of “Coffee news”/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Confirm/ })).toBeNull()
  })

  it('says what was answered here, and only that it was answered otherwise', async () => {
    vi.useFakeTimers()
    try {
      host.get.mockResolvedValue({ draft: draft() })
      show()
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0)
      })
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_100)
      })
      const confirm = screen.getByRole('button', { name: 'Confirm and switch on' })
      host.get.mockResolvedValue({ draft: null })
      fireEvent.click(confirm)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0)
      })
      expect(screen.getByText(/You confirmed “Coffee news” at \d{2}:\d{2}/)).toBeTruthy()
      cleanup()
      forgetWorkflowAnswersForTests()
      show()
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0)
      })
      expect(screen.getByText('The plan “Coffee news” was already answered')).toBeTruthy()
    } finally {
      vi.useRealTimers()
    }
  })

  it('offers another try when the host does not answer', async () => {
    host.get.mockRejectedValueOnce(new Error('socket closed')).mockResolvedValue({ draft: draft() })
    show()
    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('Look up the news.')).toBeTruthy()
  })

  it('leaves the answer to the chat on an older host', async () => {
    host.get.mockRejectedValue(new Error('method_not_found'))
    show()
    expect(await screen.findByText(/answer the employee here in the chat/)).toBeTruthy()
  })
})

describe('the report of a run in the chat', () => {
  const report = {
    runId: 'r1',
    name: 'Orders',
    trial: false,
    outcome: 'completed' as const,
    result: '42 cups, 932 yuan',
    problem: null,
    files: ['/tmp/orders.xlsx'],
    toolsUsed: [
      { kind: 'mcp' as const, name: 'shop', operation: 'list_orders', calls: 2, failed: 0 },
      { kind: 'mcp' as const, name: 'shop', operation: 'add_record', calls: 1, failed: 1 }
    ]
  }

  it('says how it ended, what came out and what was used', () => {
    render(<NativeChatWorkflowReportCard report={report} timestamp={null} />)
    const card = screen.getByRole('region', { name: 'Report' })
    for (const part of ['Finished', '42 cups', 'orders.xlsx', 'shop 3 times', '1 of them failed']) {
      expect(card.textContent, part).toContain(part)
    }
    expect(screen.getByRole('button', { name: 'See every step' })).toBeTruthy()
  })

  it('says in plain words why a run did not finish', () => {
    render(
      <NativeChatWorkflowReportCard
        report={{
          ...report,
          outcome: 'failed',
          result: null,
          problem: 'Step timed out after 180000ms.'
        }}
        timestamp={null}
      />
    )
    expect(screen.getByRole('status').textContent).toBe(
      'Not finished: A step took longer than allowed and was stopped'
    )
  })
})
