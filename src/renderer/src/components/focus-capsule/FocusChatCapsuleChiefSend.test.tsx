// @vitest-environment happy-dom
// A capsule message the Chief of Staff did not take comes back into the input, with the reason shown.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  modelReady: vi.fn<() => Promise<boolean | null>>(async () => true),
  openBotHomeTab: vi.fn<(bot: unknown, options?: unknown) => Promise<boolean>>(async () => true),
  toastWarning: vi.fn(),
  toastError: vi.fn()
}))

const chief = {
  id: 'bot-chief',
  hostId: 'local',
  name: 'Ada',
  agent: 'pelago-direct',
  org: { role: 'chief' }
}

vi.mock('sonner', () => ({ toast: { warning: mocks.toastWarning, error: mocks.toastError } }))
vi.mock('@/lib/bot-catalog', () => ({
  useBots: () => [chief],
  openBotHomeTab: mocks.openBotHomeTab
}))
vi.mock('@/components/ztc-dashboard/pelago-welcome-starter-options', () => ({
  checkWelcomeModelFabricReady: mocks.modelReady
}))
vi.mock('@/components/dashboard/snapshot/useLiveDashboardSnapshot', () => ({
  useLiveDashboardSnapshot: () => ({ cards: [] })
}))
vi.mock('@/pelago-shell/pelago-stage-geometry', () => ({
  useActiveWorktreeHasVisibleBrowserPane: () => true
}))

import { setPelagoExperienceMode } from '@/app-shell/appearance/pelago-experience-mode-store'
import { setPelagoIdeRightAgentOpen } from '@/pelago-shell/pelago-ide-layout-store'
import { useAppStore } from '@/store/index'
import { FocusChatCapsuleHost } from './FocusChatCapsuleHost'

const initialStoreState = useAppStore.getState()

function sendFromCapsule(text: string): void {
  render(<FocusChatCapsuleHost />)
  fireEvent.click(screen.getByRole('button', { name: 'Ask AI...' }))
  fireEvent.change(screen.getByRole('textbox'), { target: { value: text } })
  fireEvent.click(screen.getByRole('button', { name: 'Send prompt' }))
}

describe('focus capsule message to the Chief of Staff', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.modelReady.mockResolvedValue(true)
    mocks.openBotHomeTab.mockResolvedValue(true)
    useAppStore.setState(
      { ...initialStoreState, activeView: 'terminal', activeWorktreeId: null },
      true
    )
    setPelagoExperienceMode('pro')
    setPelagoIdeRightAgentOpen(false)
  })
  afterEach(() => {
    cleanup()
    useAppStore.setState(initialStoreState, true)
  })

  it('keeps a refused message in the input and shows the reason', async () => {
    mocks.openBotHomeTab.mockRejectedValue(new Error('The host is offline.'))
    sendFromCapsule('Plan the week')
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('The host is offline.'))
    await waitFor(() => expect(screen.getByRole('textbox')).toHaveProperty('value', 'Plan the week'))
  })

  it('does not send without an AI model, says so and keeps the message', async () => {
    mocks.modelReady.mockResolvedValue(false)
    sendFromCapsule('Plan the week')
    await waitFor(() => expect(mocks.toastWarning).toHaveBeenCalledTimes(1))
    expect(mocks.openBotHomeTab).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.getByRole('textbox')).toHaveProperty('value', 'Plan the week'))
  })

  it('closes and clears after the message is taken', async () => {
    sendFromCapsule('Plan the week')
    await waitFor(() =>
      expect(mocks.openBotHomeTab).toHaveBeenCalledWith(chief, {
        send: 'Plan the week',
        ownWords: true
      })
    )
    expect(screen.queryByRole('textbox')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Ask AI...' }))
    expect(screen.getByRole('textbox')).toHaveProperty('value', '')
  })
})
