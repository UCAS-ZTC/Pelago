// @vitest-environment happy-dom
// Renderer tests for Global Automation Emergency Stop UI (Part II):
// Stop-all confirmation (checked-by-default "also stop running"), stopped & unreadable banners,
// and Resume dialog showing held count with "Catch up one by one" vs "Skip them".
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AutomationEmergencyStopStatusResponse } from '../../../../../shared/automations/automation-emergency-stop'
import { AutomationEmergencyStopBanner } from './AutomationEmergencyStopBanner'
import { AutomationEmergencyStopHeaderButton } from './AutomationEmergencyStopHeaderButton'
import type { UseAutomationEmergencyStopResult } from './use-automation-emergency-stop'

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
})
