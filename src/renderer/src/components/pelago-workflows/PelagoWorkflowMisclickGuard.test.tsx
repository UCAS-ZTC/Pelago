// @vitest-environment happy-dom
// UI tests for D3 anti-misclick guard (700ms appear, cumulative half-button-height shift,
// 250ms post-shift intentional pointer click during 150msx20s streaming, pre-shift keyboard focus,
// user scroll exemption, non-silent blocked feedback) plus confirmed HH:MM receipt & 10s Undo.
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

function makeRect(top: number, height = 32, left = 20, width = 160): DOMRect {
  return {
    top,
    left,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON: () => ({})
  } as DOMRect
}

beforeEach(() => {
  vi.useFakeTimers()
  host.answer = { 'bots.shared.get': () => ({ defaults: {}, sharedSkills: [] }) }
  host.calls = []
  vi.clearAllMocks()
  forgetWorkflowAnswersForTests()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

async function flushMicrotasks(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0)
  })
}

describe('D3 Round 2 anti-misclick guard: streaming, sudden appearance, scroll, keyboard & feedback', () => {
  it('blocks a click when the card suddenly appears directly underneath the pointer, shows brief dim feedback, and recovers within 700ms', async () => {
    const planDraft: PelagoWorkflowDraft = draft()
    host.answer['pelago.pipelines.drafts.get'] = () => ({ draft: planDraft })
    host.answer['pelago.pipelines.drafts.confirm'] = () => ({
      pipeline: savedDefinition(),
      confirmedAt: Date.now(),
      undoDeadlineAt: Date.now() + 10_000
    })

    // User's pointer is already hovering where the card suddenly appears.
    fireEvent.mouseMove(document, { clientX: 80, clientY: 215 })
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
    vi.spyOn(confirmBtn, 'getBoundingClientRect').mockImplementation(() => makeRect(200, 32))
    expect(confirmBtn.hasAttribute('disabled')).toBe(false)
    expect(confirmBtn.getAttribute('aria-disabled')).toBe('true')

    // Simultaneous click right under the cursor is intercepted with visible blocked feedback.
    fireEvent.click(confirmBtn, { clientX: 80, clientY: 215, detail: 1 })
    expect(host.calls.filter((c) => c.method === 'pelago.pipelines.drafts.confirm')).toHaveLength(0)
    expect(confirmBtn.getAttribute('data-action-blocked')).toBe('true')

    // Automatically recovers within 700ms.
    await act(async () => {
      vi.advanceTimersByTime(700)
    })
    expect(confirmBtn.getAttribute('data-action-blocked')).toBeNull()
    expect(confirmBtn.getAttribute('aria-disabled')).toBeNull()

    // Now clicking succeeds and shows HH:MM receipt + Undo.
    host.answer['pelago.pipelines.drafts.get'] = () => ({ draft: null })
    fireEvent.click(confirmBtn, { clientX: 80, clientY: 215, detail: 1 })
    await flushMicrotasks()
    expect(
      host.calls.filter((c) => c.method === 'pelago.pipelines.drafts.confirm').map((c) => c.params)
    ).toEqual([{ pipelineId: 'wf-news', revision: 1, confirmSource: 'chat_card' }])
    expect(screen.getByText(/You confirmed “Coffee news” at \d{2}:\d{2}/)).toBeTruthy()
  })

  it('allows an intentional first click during 20s of 150ms streaming lines once user moves mouse onto button (>250ms after shift)', async () => {
    const planDraft: PelagoWorkflowDraft = draft()
    host.answer['pelago.pipelines.drafts.get'] = () => ({ draft: planDraft })
    host.answer['pelago.pipelines.drafts.confirm'] = () => ({
      pipeline: savedDefinition(),
      confirmedAt: Date.now(),
      undoDeadlineAt: Date.now() + 10_000
    })

    const { container } = render(
      <div data-native-chat-scroll="true">
        <NativeChatWorkflowDraftCard
          notice={{ pipelineId: 'wf-news', revision: 1, name: 'Coffee news' }}
          timestamp={null}
        />
      </div>
    )
    await flushMicrotasks()

    const scrollHost = container.querySelector('[data-native-chat-scroll]')!
    const confirmBtn = screen.getByRole('button', { name: 'Confirm and switch on' })
    const guardRoot = confirmBtn.closest('div')?.parentElement as HTMLElement
    let cardTop = 100
    vi.spyOn(guardRoot, 'getBoundingClientRect').mockImplementation(() => makeRect(cardTop, 80))
    vi.spyOn(confirmBtn, 'getBoundingClientRect').mockImplementation(() => makeRect(cardTop + 40, 32))

    // Wait past initial 700ms appear settle.
    await act(async () => {
      vi.advanceTimersByTime(750)
    })

    // Stream one new line every 150ms for 20 seconds (133 lines, each nudging card by 10px -> accumulates past 16px half-button height).
    // Halfway through (around 10s), user moves mouse onto the button and clicks after 300ms -> MUST succeed on the first click!
    let clickedAtMs: number | null = null
    let userMovedAtMs: number | null = null
    for (let elapsed = 150; elapsed <= 20_000; elapsed += 150) {
      await act(async () => {
        vi.advanceTimersByTime(150)
      })
      cardTop += 10
      fireEvent.scroll(scrollHost)

      // At 9_900ms, user intentionally moves mouse onto the button (while streaming continues!).
      if (elapsed === 9_900) {
        userMovedAtMs = elapsed
        fireEvent.mouseMove(confirmBtn, { clientX: 80, clientY: cardTop + 56 })
      }
      // At 10_200ms (300ms later, even with streaming lines arriving at 10_050 and 10_200), user clicks once!
      if (elapsed === 10_200) {
        // Keep pointer tracking the button as it clicks.
        fireEvent.mouseMove(confirmBtn, { clientX: 80, clientY: cardTop + 56 })
        host.answer['pelago.pipelines.drafts.get'] = () => ({ draft: null })
        fireEvent.click(confirmBtn, { clientX: 80, clientY: cardTop + 56, detail: 1 })
        clickedAtMs = elapsed
        await flushMicrotasks()
        break
      }
    }

    expect(userMovedAtMs).toBe(9_900)
    expect(clickedAtMs).toBe(10_200)
    expect(host.calls.filter((c) => c.method === 'pelago.pipelines.drafts.confirm')).toHaveLength(1)
  })

  it('blocks stationary click after >half-button shift, allows pre-shift keyboard focus, and ignores user own wheel scroll', async () => {
    const onDecide = vi.fn()
    const { container } = render(
      <div data-native-chat-scroll="true">
        <PelagoApprovalRequestRow
          item={sensitiveReadProposal()}
          taskTitle={null}
          canApproveMatter
          busyDecision={null}
          note=""
          onNoteChange={vi.fn()}
          onDecide={onDecide}
        />
      </div>
    )
    const scrollHost = container.querySelector('[data-native-chat-scroll]')!
    const approveBtn = screen.getByRole('button', { name: 'Approve' })
    const cardEl = container.querySelector('[data-pelago-proposal-id]') as HTMLElement
    let top = 120
    vi.spyOn(cardEl, 'getBoundingClientRect').mockImplementation(() => makeRect(top, 100))
    vi.spyOn(approveBtn, 'getBoundingClientRect').mockImplementation(() => makeRect(top + 60, 32))

    // Wait past initial 700ms appear settle.
    await act(async () => {
      vi.advanceTimersByTime(750)
    })

    // Small shift (10px <= 16px half button height) does NOT lock yet.
    top += 10
    fireEvent.scroll(scrollHost)
    // Another 10px accumulates to 20px > 16px -> triggers shift lock!
    top += 10
    fireEvent.scroll(scrollHost)

    // Stationary click (pointer never moved after shift) is BLOCKED with visible feedback!
    fireEvent.click(approveBtn, { clientX: 80, clientY: top + 72, detail: 1 })
    expect(onDecide).not.toHaveBeenCalled()
    expect(approveBtn.getAttribute('data-action-blocked')).toBe('true')

    // Wait 700ms -> recovers.
    await act(async () => {
      vi.advanceTimersByTime(700)
    })
    expect(approveBtn.getAttribute('data-action-blocked')).toBeNull()

    // User's own wheel scroll does NOT arm a shift lock.
    fireEvent.wheel(scrollHost, { deltaY: 120 })
    top -= 80
    fireEvent.scroll(scrollHost)
    fireEvent.click(approveBtn, { clientX: 80, clientY: top + 72, detail: 1 })
    expect(onDecide).toHaveBeenCalledTimes(1)

    // Keyboard focus already on button BEFORE a non-user shift is allowed immediately.
    await act(async () => {
      vi.advanceTimersByTime(250)
    })
    approveBtn.focus()
    top += 50
    fireEvent.scroll(scrollHost)
    const enterEvent = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    approveBtn.dispatchEvent(enterEvent)
    expect(enterEvent.defaultPrevented).toBe(false)
    fireEvent.click(approveBtn, { detail: 0 })
    expect(onDecide).toHaveBeenCalledTimes(2)
  })

  it('hides the Undo button automatically once 10 seconds pass on automations page and guards NativeChatApprovalCard for 700ms', async () => {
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
    await act(async () => {
      vi.advanceTimersByTime(750)
    })

    host.answer['pelago.pipelines.drafts.list'] = () => ({ drafts: [] })
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and switch on' }))
    await flushMicrotasks()

    expect(screen.getByRole('button', { name: /Undo \(\d+s\)/ })).toBeTruthy()
    await act(async () => {
      vi.advanceTimersByTime(10_500)
    })
    expect(screen.queryByRole('button', { name: /Undo/ })).toBeNull()

    // NativeChatApprovalCard also shares the 700ms appear guard without HTML disabled.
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
    fireEvent.click(allowBtn)
    expect(onChoose).not.toHaveBeenCalled()
    expect(allowBtn.getAttribute('data-action-blocked')).toBe('true')
    await act(async () => {
      vi.advanceTimersByTime(750)
    })
    fireEvent.click(allowBtn)
    expect(onChoose).toHaveBeenCalledWith('accept')
  })
})
