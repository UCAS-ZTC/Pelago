// @vitest-environment happy-dom
// UI tests for D3: 1s anti-misclick guard (mount, scroll, keyboard Enter/Space without HTML disabled)
// shared across workflow plan cards and approval sheets, plus confirmed HH:MM receipt & 10s Undo.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PelagoWorkflowDraft } from '../../../../shared/ztc-bots/pelago-workflow-plan'
import { PelagoApprovalRequestRow } from '../pelago-org/PelagoApprovalRequestRow'
import { sensitiveReadProposal } from '../pelago-org/pelago-approval-fixture'
import { NativeChatApprovalCard } from '../native-chat/prompts/NativeChatApprovalCard'
import { ADA, BEN, draft, savedDefinition } from './workflow-plan.test-fixture'

const host = vi.hoisted(() => ({
  answer: {} as Record<string, (params: unknown) => unknown>,
  calls: [] as { method: string; params: unknown }[],
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }
}))

vi.mock('sonner', () => ({ toast: host.toast }))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: async (_target: unknown, method: string, params: unknown) => {
    host.calls.push({ method, params })
    const fn = host.answer[method]
    return fn ? fn(params) : {}
  }
}))
vi.mock('@/lib/bot-catalog', () => ({
  useBots: () => [ADA, BEN],
  sendBotChatMessage: vi.fn(async () => 'sess'),
  openBotHomeTab: vi.fn(async () => true)
}))
vi.mock('@/components/bots/bot-send-failure', () => ({
  stopSendWithoutModel: vi.fn(async () => false),
  toastBotSendFailure: vi.fn()
}))
vi.mock('@/store/index', () => ({
  useAppStore: { getState: () => ({ openZtcDashboardPage: vi.fn() }) }
}))
vi.mock('../native-chat/native-chat-bot-kickoff-view', async () => {
  const { createContext } = await import('react')
  return { NativeChatBotKickoffContext: createContext({ send: vi.fn(async () => true) }) }
})

import { NativeChatWorkflowDraftCard } from '../native-chat/NativeChatWorkflowDraftCard'
import { PelagoWorkflowDraftsSection } from './PelagoWorkflowDraftsSection'
import { forgetWorkflowAnswersForTests } from './use-workflow-draft-card'

beforeEach(() => {
  vi.useFakeTimers()
  host.answer = { 'bots.shared.get': () => ({ defaults: {}, sharedSkills: [] }) }
  host.calls = []
  vi.clearAllMocks()
  forgetWorkflowAnswersForTests()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

async function flushMicrotasks(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0)
  })
}

describe('D3 workflow plan card 1s anti-misclick guard & 10s Undo', () => {
  it('blocks clicks & Enter/Space during first 1s and after scroll without disabling keyboard focus, then confirms with receipt and Undo', async () => {
    const planDraft: PelagoWorkflowDraft = draft()
    host.answer['pelago.pipelines.drafts.get'] = () => ({ draft: planDraft })
    host.answer['pelago.pipelines.drafts.confirm'] = () => ({
      pipeline: savedDefinition(),
      confirmedAt: Date.now(),
      undoDeadlineAt: Date.now() + 10_000
    })
    host.answer['pelago.pipelines.drafts.undoConfirm'] = () => ({
      undone: true,
      draft: planDraft
    })

    render(
      <div data-native-chat-scroll="true">
        <NativeChatWorkflowDraftCard
          notice={{ pipelineId: 'wf-news', revision: 1, name: 'Coffee news' }}
          timestamp={null}
        />
      </div>
    )
    await flushMicrotasks()

    const confirmBtn = screen.getByRole('button', { name: 'Confirm and switch on' })
    // Keyboard focusable (never HTML disabled) while guarded!
    expect(confirmBtn.hasAttribute('disabled')).toBe(false)
    expect(confirmBtn.getAttribute('aria-disabled')).toBe('true')

    // Click & Enter/Space during first 1s are blocked.
    fireEvent.click(confirmBtn)
    fireEvent.keyDown(confirmBtn, { key: 'Enter' })
    fireEvent.keyDown(confirmBtn, { key: ' ' })
    expect(host.calls.filter((c) => c.method === 'pelago.pipelines.drafts.confirm')).toHaveLength(0)

    // Advance 600ms -> scroll resets the 1s guard!
    await act(async () => { vi.advanceTimersByTime(600) })
    fireEvent.scroll(document.querySelector('[data-native-chat-scroll]')!)
    await act(async () => { vi.advanceTimersByTime(600) })
    fireEvent.click(confirmBtn)
    expect(host.calls.filter((c) => c.method === 'pelago.pipelines.drafts.confirm')).toHaveLength(0)

    // Advance past 1s after scroll -> guard clears and confirm succeeds with confirmSource: chat_card.
    await act(async () => { vi.advanceTimersByTime(500) })
    expect(confirmBtn.getAttribute('aria-disabled')).toBeNull()
    host.answer['pelago.pipelines.drafts.get'] = () => ({ draft: null })
    fireEvent.click(confirmBtn)
    await flushMicrotasks()

    expect(
      host.calls.filter((c) => c.method === 'pelago.pipelines.drafts.confirm').map((c) => c.params)
    ).toEqual([{ pipelineId: 'wf-news', revision: 1, confirmSource: 'chat_card' }])

    // Shows "You confirmed “Coffee news” at HH:MM" + 10s Undo button.
    expect(screen.getByText(/You confirmed “Coffee news” at \d{2}:\d{2}/)).toBeTruthy()
    const undoBtn = screen.getByRole('button', { name: /Undo \(\d+s\)/ })
    host.answer['pelago.pipelines.drafts.get'] = () => ({ draft: planDraft })
    fireEvent.click(undoBtn)
    await flushMicrotasks()
    expect(
      host.calls.filter((c) => c.method === 'pelago.pipelines.drafts.undoConfirm').map((c) => c.params)
    ).toEqual([{ pipelineId: 'wf-news', revision: 1 }])
  })

  it('hides the Undo button automatically once 10 seconds pass on automations page', async () => {
    const planDraft: PelagoWorkflowDraft = draft()
    host.answer['pelago.pipelines.drafts.list'] = () => ({ drafts: [planDraft] })
    host.answer['pelago.pipelines.drafts.confirm'] = () => ({
      pipeline: savedDefinition(),
      confirmedAt: Date.now(),
      undoDeadlineAt: Date.now() + 10_000
    })

    render(
      <PelagoWorkflowDraftsSection
        hostId="local"
        target={{ kind: 'local' }}
        bots={[ADA, BEN]}
        offline={false}
      />
    )
    await flushMicrotasks()
    await act(async () => { vi.advanceTimersByTime(1_050) })

    host.answer['pelago.pipelines.drafts.list'] = () => ({ drafts: [] })
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and switch on' }))
    await flushMicrotasks()

    expect(screen.getByRole('button', { name: /Undo \(\d+s\)/ })).toBeTruthy()
    await act(async () => { vi.advanceTimersByTime(10_500) })
    expect(screen.queryByRole('button', { name: /Undo/ })).toBeNull()
  })
})

describe('D3 shared 1s anti-misclick guard on approval sheets', () => {
  it('blocks clicks & Enter/Space on PelagoApprovalRequestRow for 1s without HTML disabled', async () => {
    const onDecide = vi.fn()
    render(
      <PelagoApprovalRequestRow
        item={sensitiveReadProposal()}
        taskTitle={null}
        canApproveMatter
        busyDecision={null}
        note=""
        onNoteChange={vi.fn()}
        onDecide={onDecide}
      />
    )
    const approveBtn = screen.getByRole('button', { name: 'Approve' })
    expect(approveBtn.hasAttribute('disabled')).toBe(false)
    expect(approveBtn.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(approveBtn)
    fireEvent.keyDown(approveBtn, { key: 'Enter' })
    expect(onDecide).not.toHaveBeenCalled()

    await act(async () => { vi.advanceTimersByTime(1_050) })
    fireEvent.click(approveBtn)
    expect(onDecide).toHaveBeenCalledWith('approved')
  })

  it('blocks clicks & Enter on NativeChatApprovalCard for 1s without HTML disabled', async () => {
    const onChoose = vi.fn()
    render(
      <NativeChatApprovalCard
        approval={{
          title: 'Run command?',
          description: 'echo hi',
          options: [
            { label: 'Allow', send: 'accept' },
            { label: 'Deny', send: 'decline' }
          ]
        }}
        onChoose={onChoose}
        shouldFocus
      />
    )
    const allowBtn = screen.getByRole('button', { name: 'Allow' })
    expect(allowBtn.hasAttribute('disabled')).toBe(false)
    expect(allowBtn.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(allowBtn)
    fireEvent.keyDown(allowBtn, { key: 'Enter' })
    expect(onChoose).not.toHaveBeenCalled()

    await act(async () => { vi.advanceTimersByTime(1_050) })
    fireEvent.click(allowBtn)
    expect(onChoose).toHaveBeenCalledWith('accept')
  })
})
