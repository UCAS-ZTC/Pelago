// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { EVENT_ONLY_SCHEDULE } from '../../../../shared/automation-event-triggers'
import type { Automation } from '../../../../shared/automations/automation-definition'

const host = vi.hoisted(() => ({
  automations: [] as unknown[],
  fail: false,
  update: vi.fn(),
  open: vi.fn()
}))
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: async () => {
    if (host.fail) {
      throw new Error('no answer')
    }
    return { automations: host.automations }
  }
}))
vi.mock('@/components/automations/hosts/automation-host-client', () => ({
  updateAutomationForTarget: host.update
}))
vi.mock('@/components/bots/bot-automation-open', () => ({ openBotAutomation: host.open }))

import {
  PelagoBriefingSchedulesCard,
  resetSchedulesForTests,
  shownSchedules
} from './PelagoBriefingSchedulesCard'

const task = (id: string, more: Partial<Automation> = {}): Automation =>
  ({
    id,
    name: `Task ${id}`,
    enabled: true,
    rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0',
    dtstart: 1,
    nextRunAt: Date.now() + 3_600_000,
    ...more
  }) as unknown as Automation

const show = () =>
  render(<PelagoBriefingSchedulesCard hostId="local" target={{ kind: 'local' }} offline={false} />)

beforeEach(() => {
  vi.clearAllMocks()
  host.fail = false
  resetSchedulesForTests()
})
afterEach(cleanup)

it('lists what runs next, then what is off, and not a reminder that is over', () => {
  const now = Date.now()
  const names = shownSchedules([
    task('off', { enabled: false }),
    task('later', { nextRunAt: now + 9_000_000 }),
    task('soon', { nextRunAt: now + 60_000 }),
    task('reminder', { ...EVENT_ONLY_SCHEDULE, once: { by: now + 120_000 } } as Partial<Automation>),
    task('fired', { ...EVENT_ONLY_SCHEDULE, enabled: false, once: { by: 1 } } as Partial<Automation>),
    task('on-event', { ...EVENT_ONLY_SCHEDULE } as Partial<Automation>)
  ]).map((entry) => entry.id)
  expect(names).toEqual(['soon', 'reminder', 'later', 'off'])
})

it('opens a task on the automations page and switches it off here', async () => {
  host.automations = Array.from({ length: 7 }, (_, index) =>
    task(String(index), { nextRunAt: Date.now() + index * 60_000 + 60_000 })
  )
  host.update.mockImplementation(async (automation: Automation, { enabled }: { enabled: boolean }) => {
    host.automations = [{ ...automation, enabled }]
  })
  const { container } = show()
  await waitFor(() =>
    expect(container.querySelectorAll('[data-pelago-briefing-schedule]')).toHaveLength(5)
  )
  expect(screen.getByRole('button', { name: 'All 7' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Task 0' }))
  expect(host.open).toHaveBeenCalledWith('local', '0', null)
  fireEvent.click(screen.getByRole('switch', { name: 'Run Task 0 on schedule' }))
  await waitFor(() => expect(screen.getByText('Off')).toBeTruthy())
  expect(host.update.mock.calls[0]![1]).toEqual({ enabled: false })
})

it('says when a one-time reminder is due', async () => {
  host.automations = [
    task('r', {
      ...EVENT_ONLY_SCHEDULE,
      once: { by: Date.now() + 2 * 3_600_000 + 5_000 }
    } as Partial<Automation>)
  ]
  const { container } = show()
  await waitFor(() => expect(container.textContent).toContain('Task r'))
  expect(container.textContent).toMatch(/in 2/)
  expect(container.textContent).not.toContain('Runs on events')
})

it('does not say there are none when they could not be read', async () => {
  host.fail = true
  show()
  expect(await screen.findByText('Could not load scheduled tasks.')).toBeTruthy()
  expect(screen.queryByText('No scheduled tasks yet.')).toBeNull()
})

it('leaves a task that was switched off where it is, until the page is left', async () => {
  const start = Date.now()
  host.automations = [
    ...Array.from({ length: 6 }, (_, index) => task(String(index), { nextRunAt: start + (index + 2) * 60_000 })),
    task('reminder', { ...EVENT_ONLY_SCHEDULE, once: { by: start + 60_000 } } as Partial<Automation>)
  ]
  host.update.mockImplementation(async (automation: Automation, { enabled }: { enabled: boolean }) => {
    host.automations = (host.automations as Automation[]).map((entry) =>
      entry.id === automation.id ? { ...entry, enabled } : entry
    )
  })
  const { container, unmount } = show()
  const ids = () =>
    [...container.querySelectorAll('[data-pelago-briefing-schedule]')].map((row) =>
      row.getAttribute('data-pelago-briefing-schedule')
    )
  await waitFor(() => expect(ids()).toEqual(['reminder', '0', '1', '2', '3']))
  for (const name of ['reminder', '1']) {
    fireEvent.click(screen.getByRole('switch', { name: `Run Task ${name} on schedule` }))
    await waitFor(() =>
      expect(
        screen.queryByRole('switch', { name: `Run Task ${name} on schedule`, checked: false })
      ).not.toBeNull()
    )
    expect(ids()).toEqual(['reminder', '0', '1', '2', '3'])
  }
  expect(screen.getAllByText('Off')).toHaveLength(2)

  // Switched on again right there.
  fireEvent.click(screen.getByRole('switch', { name: 'Run Task 1 on schedule' }))
  await waitFor(() => expect(screen.getAllByText('Off')).toHaveLength(1))
  expect(ids()).toEqual(['reminder', '0', '1', '2', '3'])

  unmount()
  const again = show().container
  await waitFor(() =>
    expect(again.querySelectorAll('[data-pelago-briefing-schedule]')).toHaveLength(5)
  )
  expect(again.querySelector('[data-pelago-briefing-schedule="reminder"]')).toBeNull()
})
