// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setPelagoExperienceMode } from '@/app-shell/appearance/pelago-experience-mode-store'
import { PelagoTopBarUpdateItem } from '@/pelago-shell/PelagoTopBarUpdateItem'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import type { UpdateStatus } from '../../../../../shared/updater/update-status-types'
import { UpdateCard } from './UpdateCard'

vi.mock('@/hooks/theme/usePrefersReducedMotion', () => ({
  usePrefersReducedMotion: () => true
}))

const initialStore = useAppStore.getState()
const setUiMock = vi.fn().mockResolvedValue(undefined)
const dismissAvailableMock = vi.fn().mockResolvedValue(undefined)
const dismissNudgeMock = vi.fn().mockResolvedValue(undefined)

beforeEach(() => {
  vi.clearAllMocks()
  setPelagoExperienceMode('simple')
  useAppStore.setState(initialStore, true)
  Object.assign(window, {
    api: {
      ui: { set: setUiMock },
      updater: {
        download: vi.fn().mockResolvedValue(undefined),
        dismissAvailableUpdate: dismissAvailableMock,
        dismissNudge: dismissNudgeMock
      }
    }
  })
  useAppStore.setState({
    activeView: 'terminal',
    updateStatus: { state: 'idle' },
    updateDetailsOpen: false,
    updateCardCollapsed: false,
    updateUserInitiatedCycle: false,
    dismissedUpdateVersion: null
  })
})

afterEach(() => {
  cleanup()
  setPelagoExperienceMode('simple')
  useAppStore.setState(initialStore, true)
})

describe('UpdateCard version dismissal, Zen mode restore, and downloading continuity note', () => {
  it('remembers dismissed version when closing an available update card (even when top bar is icon-only)', () => {
    const available: UpdateStatus = {
      state: 'available',
      version: '0.3.0',
      changelog: null
    }
    useAppStore.setState({ updateStatus: available, updateDetailsOpen: true })

    render(
      <TooltipProvider>
        <PelagoTopBarUpdateItem size="icon" />
        <UpdateCard />
      </TooltipProvider>
    )

    const closeBtn = screen.getByRole('button', { name: /Dismiss update|Close update details/i })
    fireEvent.click(closeBtn)

    expect(useAppStore.getState().dismissedUpdateVersion).toBe('0.3.0')
    expect(setUiMock).toHaveBeenCalledWith({ dismissedUpdateVersion: '0.3.0' })
    expect(dismissAvailableMock).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('complementary')).toBeNull()
  })

  it('shows terminal/chat continuity reassurance copy while downloading', () => {
    useAppStore.setState({
      updateStatus: { state: 'downloading', version: '0.3.0', percent: 45 },
      updateCardCollapsed: false
    })

    render(
      <TooltipProvider>
        <UpdateCard />
      </TooltipProvider>
    )

    const card = screen.getByRole('complementary')
    expect(card.textContent).toMatch(/won't be interrupted|will not be interrupted/i)
  })

  it('provides a visible restore control in Zen Mode after minimizing a downloading or ready update card', () => {
    setPelagoExperienceMode('zen')
    useAppStore.setState({
      activeView: 'terminal',
      updateStatus: { state: 'downloading', version: '0.3.0', percent: 60 },
      updateCardCollapsed: false
    })

    render(
      <TooltipProvider>
        <UpdateCard />
      </TooltipProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: /Minimize/i }))
    expect(useAppStore.getState().updateCardCollapsed).toBe(true)

    const restoreBtn = screen.getByRole('button', { name: /Downloading 60%|Show update/i })
    expect(restoreBtn).toBeTruthy()

    fireEvent.click(restoreBtn)
    expect(useAppStore.getState().updateCardCollapsed).toBe(false)
    expect(screen.getByRole('complementary')).toBeTruthy()
  })

  it('surfaces a compact available-update trigger in Zen Mode when a background update arrives', () => {
    setPelagoExperienceMode('zen')
    useAppStore.setState({
      activeView: 'terminal',
      updateStatus: { state: 'available', version: '0.3.1', changelog: null },
      updateDetailsOpen: false,
      dismissedUpdateVersion: null
    })

    render(
      <TooltipProvider>
        <UpdateCard />
      </TooltipProvider>
    )

    const trigger = screen.getByRole('button', { name: /0\.3\.1 is available/i })
    expect(trigger).toBeTruthy()
    act(() => {
      fireEvent.click(trigger)
    })
    expect(useAppStore.getState().updateDetailsOpen).toBe(true)
    expect(screen.getByRole('complementary')).toBeTruthy()
  })
})
