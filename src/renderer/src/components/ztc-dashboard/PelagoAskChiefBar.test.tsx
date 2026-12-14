// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'

const mocks = vi.hoisted(() => ({
  openBotHomeTab: vi.fn(),
  updateBot: vi.fn(),
  dispatchPelagoDelegation: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  toastWarning: vi.fn()
}))

vi.mock('sonner', () => ({
  toast: {
    success: (...args: unknown[]) => mocks.toastSuccess(...args),
    error: (...args: unknown[]) => mocks.toastError(...args),
    warning: (...args: unknown[]) => mocks.toastWarning(...args)
  }
}))
vi.mock('@/lib/bot-catalog', () => ({
  openBotHomeTab: (...args: unknown[]) => mocks.openBotHomeTab(...args),
  updateBot: (...args: unknown[]) => mocks.updateBot(...args)
}))
vi.mock('../pelago-org/pelago-org-client', () => ({
  dispatchPelagoDelegation: (...args: unknown[]) => mocks.dispatchPelagoDelegation(...args)
}))
vi.mock('../pelago-org/pelago-org-display', () => ({
  usePelagoOrgTerminology: () => ({ chiefLabel: 'Chief of Staff' })
}))
vi.mock('@/pelago-shell/pelago-topbar-context', () => ({
  usePelagoTopBarMounted: () => true
}))
vi.mock('@/store/index', () => ({
  useAppStore: (selector: (s: { openModal: () => void }) => unknown) =>
    selector({ openModal: vi.fn() })
}))

import { PelagoAskChiefBar } from './PelagoAskChiefBar'

function makeChief(paused: boolean): Bot {
  return {
    id: 'bot-chief',
    name: 'Atlas',
    hostId: LOCAL_EXECUTION_HOST_ID,
    folder: 'bot-chief',
    folderWorkspaceId: 'fw-chief',
    agent: 'pelago-direct',
    avatar: null,
    paused,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: 'sess-chief',
    createdAt: 1,
    updatedAt: 1
  }
}

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(() => {
  cleanup()
})

describe('PelagoAskChiefBar', () => {
  it('shows paused badge & banner with Resume action and blocks submit while chief is paused', async () => {
    const onDispatched = vi.fn(async () => undefined)
    mocks.updateBot.mockResolvedValue(makeChief(false))

    render(
      <PelagoAskChiefBar
        chiefBot={makeChief(true)}
        target={{ kind: 'local' }}
        onNavigateSection={vi.fn()}
        onDispatched={onDispatched}
      />
    )

    expect(screen.getByText('Paused')).toBeTruthy()
    expect(screen.getByText(/Atlas is paused/i)).toBeTruthy()
    const input = screen.getByLabelText(/Directive for Chief of Staff/i)
    fireEvent.change(input, { target: { value: 'Check blockers' } })
    const submitBtn = screen.getByRole('button', { name: /Open Chief of Staff Chat/i })
    expect((submitBtn as HTMLButtonElement).disabled).toBe(true)

    fireEvent.submit(input.closest('form')!)
    expect(mocks.toastWarning).toHaveBeenCalled()
    expect(mocks.openBotHomeTab).not.toHaveBeenCalled()
    expect(mocks.dispatchPelagoDelegation).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: /^Resume$/i }))
    await waitFor(() => {
      expect(mocks.updateBot).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'bot-chief' }),
        { paused: false }
      )
      expect(onDispatched).toHaveBeenCalled()
    })
  })

  it('uses explicit Open Chief Chat label in chat mode and opens Home tab with draft', async () => {
    mocks.openBotHomeTab.mockResolvedValue(true)
    render(
      <PelagoAskChiefBar
        chiefBot={makeChief(false)}
        target={{ kind: 'local' }}
        onNavigateSection={vi.fn()}
        onDispatched={vi.fn(async () => undefined)}
      />
    )

    expect(screen.queryByText('Paused')).toBeNull()
    const input = screen.getByLabelText(/Directive for Chief of Staff/i)
    fireEvent.change(input, { target: { value: 'Review today status' } })
    fireEvent.click(screen.getByRole('button', { name: /Open Chief of Staff Chat/i }))

    await waitFor(() => {
      expect(mocks.openBotHomeTab).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'bot-chief' }),
        { draft: 'Review today status' }
      )
    })
  })

  it('shows resumed success toast and does not falsely report resume failure if onDispatched rejects', async () => {
    mocks.updateBot.mockResolvedValue(makeChief(false))
    const onDispatched = vi.fn(async () => {
      throw new Error('transient refresh error')
    })

    render(
      <PelagoAskChiefBar
        chiefBot={makeChief(true)}
        target={{ kind: 'local' }}
        onNavigateSection={vi.fn()}
        onDispatched={onDispatched}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /^Resume$/i }))
    await waitFor(() => {
      expect(mocks.updateBot).toHaveBeenCalled()
      expect(onDispatched).toHaveBeenCalled()
      expect(mocks.toastSuccess).toHaveBeenCalledWith(expect.stringContaining('Resumed Atlas'))
    })
    expect(mocks.toastError).not.toHaveBeenCalled()
  })
})
