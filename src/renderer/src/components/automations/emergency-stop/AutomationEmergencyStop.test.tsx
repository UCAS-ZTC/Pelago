// @vitest-environment happy-dom
// Renderer tests for Global Automation Emergency Stop UI (Part II):
// Stop-all confirmation (checked-by-default "also stop running"), stopped & unreadable banners,
// and Resume dialog showing held count with "Catch up one by one" vs "Skip them".
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AutomationEmergencyStopStatusResponse, HeldEventFacts } from '../../../../../shared/automations/automation-emergency-stop'
import { AutomationEmergencyStopBanner } from './AutomationEmergencyStopBanner'
import { AutomationEmergencyStopHeaderButton } from './AutomationEmergencyStopHeaderButton'
import { useAutomationEmergencyStop, type UseAutomationEmergencyStopResult } from './use-automation-emergency-stop'

const mocks = vi.hoisted(() => ({ call: vi.fn(), warning: vi.fn() }))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({ callRuntimeRpc: mocks.call }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: mocks.warning } }))

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, defaultValue: string, vars?: Record<string, unknown>) =>
    defaultValue.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(vars?.[k] ?? '')),
  useIntlLocale: () => 'en-US'
}))

function makeController(
  status: AutomationEmergencyStopStatusResponse,
  overrides?: Partial<UseAutomationEmergencyStopResult>
): UseAutomationEmergencyStopResult {
  return {
    status,
    loading: false,
    saving: false,
    refresh: vi.fn(async () => {}),
    stopAll: vi.fn(async () => true),
    resumeAll: vi.fn(async () => true),
    ...overrides
  }
}

const RUNNING_STATUS: AutomationEmergencyStopStatusResponse = {
  stopped: false,
  unreadable: false,
  unreadableReason: null,
  stoppedAt: null,
  stoppedByKind: null,
  stoppedByBotId: null,
  stoppedByName: null,
  reason: null,
  resumedAt: null,
  updatedAt: 1_000,
  heldCount: 0,
  heldEventsCount: 0,
  heldOnceCount: 0,
  heldItems: [],
  replayingHeld: false
}

const STOPPED_WITH_HELD_STATUS: AutomationEmergencyStopStatusResponse = {
  ...RUNNING_STATUS,
  stopped: true,
  stoppedAt: Date.parse('2026-12-30T10:00:00Z'),
  stoppedByKind: 'owner',
  reason: 'Emergency brake',
  heldCount: 3,
  heldEventsCount: 2,
  heldOnceCount: 1,
  heldItems: [
    { id: '1', kind: 'event', title: 'PR event', occurredAt: 1_000 },
    { id: '2', kind: 'ztc_event', title: 'Webhook alert', occurredAt: 2_000 },
    { id: '3', kind: 'once', title: 'Lunch reminder', occurredAt: 3_000 }
  ]
}

afterEach(() => {
  cleanup()
})

describe('AutomationEmergencyStop UI', () => {
  it('says that runs the owner started go on, only while there is one and the tick would seem to end it', () => {
    const draw = (ownRunsGoOn?: boolean) =>
      render(<AutomationEmergencyStopHeaderButton controller={makeController({ ...RUNNING_STATUS, ownRunsGoOn })} />)
    const openWindow = (): void => void fireEvent.click(document.querySelector('[data-emergency-stop-header-stop]')!)
    const sentence = () => screen.queryByText('Runs you started yourself keep going.')
    draw()
    openWindow()
    expect(sentence()).toBeNull()
    cleanup()
    draw(true)
    openWindow()
    expect(sentence()).not.toBeNull()
    fireEvent.click(screen.getByRole('checkbox'))
    expect(sentence()).toBeNull()
  })

  it('opens confirmation dialog with checked-by-default "also stop running" and submits stopAll', async () => {
    const stopAll = vi.fn(async () => true)
    const ctrl = makeController(RUNNING_STATUS, { stopAll })
    render(<AutomationEmergencyStopHeaderButton controller={ctrl} />)

    fireEvent.click(screen.getByRole('button', { name: 'Stop all' }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toContain('Stop all automatic runs?')
    const checkbox = screen.getByRole('checkbox')
    expect(checkbox.getAttribute('data-state')).toBe('checked')

    const confirmBtn = document.querySelector('[data-emergency-stop-confirm-button]') as HTMLElement
    fireEvent.click(confirmBtn)
    await waitFor(() => expect(stopAll).toHaveBeenCalledWith({ stopRunning: true }))
  })

  it('renders stopped banner with held count and lets owner pick Catch up one by one or Skip them on Resume', async () => {
    const resumeAll = vi.fn(async () => true)
    const ctrl = makeController(STOPPED_WITH_HELD_STATUS, { resumeAll })
    render(<AutomationEmergencyStopBanner controller={ctrl} />)

    const banner = screen.getByRole('alert')
    expect(banner.textContent).toContain('All automatic runs stopped since')
    expect(banner.textContent).toContain('3 held events or reminders')

    fireEvent.click(screen.getByRole('button', { name: 'Resume' }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toContain('3 items arrived while stopped (2 events, 1 one-time reminders).')

    fireEvent.click(screen.getByRole('button', { name: 'Catch up one by one' }))
    await waitFor(() => expect(resumeAll).toHaveBeenCalledWith({ resumeHeldMode: 'sequential' }))
  })

  it('tells two kept events of one rule apart by time, employee, subject and reason', async () => {
    const at = (minute: number): number => new Date(2026, 11, 30, 14, minute).getTime()
    const held = (id: string, minute: number, about: HeldEventFacts) =>
      ({ id, kind: 'ztc_event', title: 'Explain failures', occurredAt: at(minute), about }) as const
    const ctrl = makeController({
      ...STOPPED_WITH_HELD_STATUS,
      heldItems: [
        held('1', 5, { type: 'bot.turn.failed', who: 'Ada', error: 'The agent hit its usage limit.' }),
        held('2', 9, { type: 'automation.failed', who: 'Ben', what: 'Morning post' })
      ]
    })
    render(<AutomationEmergencyStopBanner controller={ctrl} />)
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }))
    await screen.findByRole('dialog')
    const [first, second] = [...document.querySelectorAll('[data-emergency-held-item]')].map((row) => row.textContent)
    expect(first).toBe('12-30 14:05Employee reply failed \u00b7 AdaThe account has no quota left. \u00b7 Rule: Explain failures')
    expect(second).toMatch(/^12-30 14:09.*Ben \u00b7 Morning post.*Rule: Explain failures$/)
  })

  it('renders fail-closed unreadable banner with reason and Retry button when state cannot be read', () => {
    const refresh = vi.fn(async () => {})
    const ctrl = makeController(
      {
        ...RUNNING_STATUS,
        stopped: true,
        unreadable: true,
        unreadableReason: 'SQLITE_CORRUPT: disk error'
      },
      { refresh }
    )
    render(<AutomationEmergencyStopBanner controller={ctrl} />)

    const banner = screen.getByRole('alert')
    expect(banner.getAttribute('data-emergency-stop-banner')).toBe('unreadable')
    expect(banner.textContent).toContain('SQLITE_CORRUPT: disk error')
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('shows remaining held items banner when NOT stopped and lets owner continue or discard them (Item 2)', async () => {
    const resumeAll = vi.fn(async () => true)
    const ctrl = makeController(
      {
        ...RUNNING_STATUS,
        stopped: false,
        replayingHeld: false,
        heldCount: 2,
        heldEventsCount: 1,
        heldOnceCount: 1,
        heldItems: [
          { id: '1', kind: 'event', title: 'PR event', occurredAt: 1_000 },
          { id: '2', kind: 'once', title: 'Reminder', occurredAt: 2_000 }
        ]
      },
      { resumeAll }
    )
    const { container } = render(<AutomationEmergencyStopBanner controller={ctrl} />)
    const banner = container.querySelector('[data-emergency-stop-pending-held-banner]')!
    expect(banner.textContent).toContain('2 held events or reminders have not been caught up yet.')

    fireEvent.click(container.querySelector('[data-emergency-stop-pending-continue]')!)
    await waitFor(() => expect(resumeAll).toHaveBeenCalledWith({ resumeHeldMode: 'sequential' }))

    fireEvent.click(container.querySelector('[data-emergency-stop-pending-discard]')!)
    await waitFor(() => expect(resumeAll).toHaveBeenCalledWith({ resumeHeldMode: 'discard' }))
  })

  it('describes catch-up vs discard held item counts on emergency_resume approval sheets (Item 1)', async () => {
    const { describeApproval } = await import('../../pelago-org/pelago-approval-copy')
    const { formatGovernanceRecordDisplay } = await import('../../pelago-org/pelago-governance-format')
    const t = (_k: string, d: string, vars?: Record<string, unknown>) =>
      d.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(vars?.[k] ?? ''))
    const seqProposal = {
      proposalId: 'P-seq',
      actorBotId: 'chief',
      actorBotName: 'Chief',
      approverBotId: null,
      delegationId: null,
      action: 'automation.emergency_resume' as const,
      targetId: 'global',
      summary: 'Resume automatic runs and catch up 3 held items one by one',
      reason: null,
      payloadJson: JSON.stringify({ stopped: false, resumeHeldMode: 'sequential', heldCount: 3 }),
      status: 'pending' as const,
      decisionNote: null,
      createdAt: 1_000,
      decidedAt: null
    }
    const discProposal = {
      ...seqProposal,
      proposalId: 'P-disc',
      payloadJson: JSON.stringify({ stopped: false, resumeHeldMode: 'discard', heldCount: 2 })
    }
    expect(describeApproval(seqProposal as never, false, t as never).approveEffect).toContain(
      'catches up 3 held items one by one'
    )
    expect(formatGovernanceRecordDisplay(seqProposal as never, t as never).detailHint).toContain(
      'Catch up 3 held items one by one'
    )
    expect(describeApproval(discProposal as never, false, t as never).approveEffect).toContain(
      'skips 2 held items'
    )
    expect(formatGovernanceRecordDisplay(discProposal as never, t as never).detailHint).toContain(
      'Skip 2 held items'
    )
  })
})

describe('after everything was stopped', () => {
  it('says by name what could not be ended, and nothing when all ended', async () => {
    const answer = (extra: object) => async (_target: unknown, method: string) =>
      method === 'automation.emergencyStop.set'
        ? { ok: true, state: { ...RUNNING_STATUS, stopped: true }, ...extra }
        : RUNNING_STATUS
    mocks.call.mockImplementation(answer({}))
    const { result } = renderHook(() => useAutomationEmergencyStop())
    await act(async () => void (await result.current.stopAll({ stopRunning: true })))
    expect(mocks.warning).not.toHaveBeenCalled()
    mocks.call.mockImplementation(
      answer({ stillRunning: [{ kind: 'task', id: 'D-1', title: 'Print', who: 'Kim' }] })
    )
    await act(async () => void (await result.current.stopAll({ stopRunning: true })))
    expect(mocks.warning).toHaveBeenCalledWith('Still running: Print \u00b7 Kim')
  })
})
