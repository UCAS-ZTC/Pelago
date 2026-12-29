// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as BotCatalog from '@/lib/bot-catalog'
import type { Bot } from '../../../../../shared/bot-types'

const catalog = vi.hoisted(() => ({
  bots: [] as Bot[],
  openBotHomeTab: vi.fn()
}))
vi.mock('@/lib/bot-catalog', async (importOriginal) => ({
  ...(await importOriginal<typeof BotCatalog>()),
  useBots: () => catalog.bots,
  openBotHomeTab: catalog.openBotHomeTab
}))

const requests = vi.hoisted(() => ({
  openEventRule: vi.fn(),
  openWorkflow: vi.fn()
}))
vi.mock('./automatic-work-requests', () => ({
  openEventRule: requests.openEventRule,
  openWorkflow: requests.openWorkflow
}))

import { AutomationsCreateMenu } from './AutomationsCreateMenu'
import { AutomationsWhichWayGuide } from './AutomationsWhichWayGuide'

const employee = (id: string, name: string, change: Partial<Bot> = {}): Bot =>
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the guide reads only id, name, org, and paused.
  ({ id, name, agent: 'pelago-direct', hostId: 'local', paused: false, ...change }) as Bot

beforeEach(() => {
  window.localStorage.clear()
  catalog.bots = [
    employee('chief-1', 'Alice', { org: { role: 'chief' } }),
    employee('member-1', 'Ben', { org: { role: 'member' } })
  ]
  catalog.openBotHomeTab.mockReset().mockResolvedValue(true)
  requests.openEventRule.mockReset()
  requests.openWorkflow.mockReset()
})

afterEach(() => {
  cleanup()
  window.localStorage.clear()
})

describe('AutomationsWhichWayGuide', () => {
  it('starts expanded when there is no automatic work, and remembers collapsing it', () => {
    const onCreateTask = vi.fn()
    const first = render(
      <AutomationsWhichWayGuide
        hasAutomaticWork={false}
        canCreateTask
        onCreateTask={onCreateTask}
      />
    )
    const toggle = screen.getByRole('button', { name: 'Which one to use when' })
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText('At a set time (like a daily report at 9 AM)')).toBeTruthy()
    expect(screen.getByText('For a one-time job, just ask an employee directly in chat.')).toBeTruthy()

    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(window.localStorage.getItem('pelago.automationsGuide.v1')).toBe('closed')
    first.unmount()

    render(
      <AutomationsWhichWayGuide
        hasAutomaticWork={false}
        canCreateTask
        onCreateTask={onCreateTask}
      />
    )
    expect(
      screen.getByRole('button', { name: 'Which one to use when' }).getAttribute('aria-expanded')
    ).toBe('false')
  })

  it('starts collapsed when automatic work exists, and remembers expanding it', () => {
    const onCreateTask = vi.fn()
    const first = render(
      <AutomationsWhichWayGuide hasAutomaticWork canCreateTask onCreateTask={onCreateTask} />
    )
    const toggle = screen.getByRole('button', { name: 'Which one to use when' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('button', { name: 'New scheduled task' })).toBeNull()

    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByRole('button', { name: 'New scheduled task' })).toBeTruthy()
    expect(window.localStorage.getItem('pelago.automationsGuide.v1')).toBe('open')
    first.unmount()

    render(<AutomationsWhichWayGuide hasAutomaticWork canCreateTask onCreateTask={onCreateTask} />)
    expect(
      screen.getByRole('button', { name: 'Which one to use when' }).getAttribute('aria-expanded')
    ).toBe('true')
  })

  it('opens the matching creation flow for each of the three rows', () => {
    const onCreateTask = vi.fn()
    render(
      <AutomationsWhichWayGuide
        hasAutomaticWork={false}
        canCreateTask
        onCreateTask={onCreateTask}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: 'New scheduled task' }))
    expect(onCreateTask).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: 'New event rule' }))
    expect(requests.openEventRule).toHaveBeenCalledWith(null)

    fireEvent.click(screen.getByRole('button', { name: 'New workflow' }))
    expect(requests.openWorkflow).toHaveBeenCalledWith(null)
  })

  it('disables the scheduled task button when task creation is unavailable', () => {
    render(
      <AutomationsWhichWayGuide
        hasAutomaticWork={false}
        canCreateTask={false}
        onCreateTask={vi.fn()}
      />
    )
    expect(
      (screen.getByRole('button', { name: 'New scheduled task' }) as HTMLButtonElement).disabled
    ).toBe(true)
  })

  it('shows the Chief of Staff shortcut and opens their chat when an active Chief exists', () => {
    render(
      <AutomationsWhichWayGuide hasAutomaticWork={false} canCreateTask onCreateTask={vi.fn()} />
    )
    expect(
      screen.getByText(
        'You can also tell your Chief of Staff in one sentence, and they will fill it in for you to confirm.'
      )
    ).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Open Chief of Staff chat' }))
    expect(catalog.openBotHomeTab).toHaveBeenCalledWith(catalog.bots[0])
  })

  it('hides the Chief of Staff line when there is no active Chief of Staff', () => {
    catalog.bots = [
      employee('member-1', 'Ben', { org: { role: 'member' } }),
      employee('chief-paused', 'Dana', { org: { role: 'chief' }, paused: true })
    ]
    render(
      <AutomationsWhichWayGuide hasAutomaticWork={false} canCreateTask onCreateTask={vi.fn()} />
    )
    expect(screen.queryByRole('button', { name: 'Open Chief of Staff chat' })).toBeNull()
    expect(
      screen.queryByText(
        'You can also tell your Chief of Staff in one sentence, and they will fill it in for you to confirm.'
      )
    ).toBeNull()
  })

  it('keeps the create menu copy aligned with the three guide rows and exposes aria-controls', () => {
    render(
      <>
        <AutomationsWhichWayGuide
          hasAutomaticWork={false}
          canCreateTask
          onCreateTask={vi.fn()}
        />
        <AutomationsCreateMenu
          label="New Automation"
          canCreateTask
          onCreateTask={vi.fn()}
          onOpenBriefings={vi.fn()}
        />
      </>
    )
    const toggle = screen.getByRole('button', { name: 'Which one to use when' })
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    const controlsId = toggle.getAttribute('aria-controls')
    expect(controlsId).toBeTruthy()
    expect(document.getElementById(controlsId!)).toBeTruthy()

    const menuTrigger = screen.getByRole('button', { name: 'New Automation' })
    fireEvent.pointerDown(menuTrigger, { button: 0, ctrlKey: false })
    fireEvent.click(menuTrigger)
    for (const shared of [
      'Scheduled task',
      'At a set time (like a daily report at 9 AM)',
      'Event rule',
      'As soon as something happens (like new email or a changed file)',
      'Workflow',
      'Several steps in order, with someone checking in between'
    ]) {
      expect(screen.getAllByText(shared).length).toBeGreaterThanOrEqual(2)
    }
  })
})
