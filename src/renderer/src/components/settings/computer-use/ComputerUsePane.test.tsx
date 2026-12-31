// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { readComputerUseEnabled } from '../../../../../main/computer/computer-team-policy'
import { resolveLocalComputerUseEnabled } from './ComputerUseLocalControlCard'
import { ComputerUsePane } from './ComputerUsePane'

vi.mock('@/lib/orca-team-policy', () => ({
  useOrcaTeamFeatureBlocked: () => false
}))
vi.mock('./ComputerUseSkillSetupPanel', () => ({
  ComputerUseSkillSetupPanel: () => <div data-testid="skill-setup" />
}))
vi.mock('./ComputerUseMacPermissionsCard', () => ({
  ComputerUseMacPermissionsCard: () => <div data-testid="mac-permissions-card" />
}))
vi.mock('sonner', () => ({
  toast: {
    error: vi.fn(),
    message: vi.fn()
  }
}))

const initialStoreState = useAppStore.getState()

describe('ComputerUsePane platform defaults and failed status probe behavior', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useAppStore.setState(initialStoreState, true)
  })

  afterEach(() => {
    cleanup()
    useAppStore.setState(initialStoreState, true)
  })

  it('defaults unknown/null platform to disabled so UI matches Windows and Linux backend policy', () => {
    expect(resolveLocalComputerUseEnabled(null, null)).toBe(readComputerUseEnabled(null, 'win32'))
    expect(resolveLocalComputerUseEnabled(null, 'win32')).toBe(false)
    expect(resolveLocalComputerUseEnabled(null, 'linux')).toBe(false)
    expect(resolveLocalComputerUseEnabled(null, 'darwin')).toBe(true)
  })

  it('shows Disabled and hides macOS permissions on Windows while loading or when getStatus fails, and toggling writes true', async () => {
    const updateSettings = vi.fn().mockResolvedValue(undefined)
    const recordFeatureInteraction = vi.fn()
    const getStatus = vi.fn().mockRejectedValue(new Error('IPC unavailable'))
    Object.defineProperty(window, 'api', {
      configurable: true,
      writable: true,
      value: {
        platform: { get: () => ({ platform: 'win32', arch: 'x64' }) },
        computerUsePermissions: { getStatus, openSetup: vi.fn(), reset: vi.fn() }
      }
    })
    useAppStore.setState({
      settings: null,
      updateSettings,
      recordFeatureInteraction
    })

    render(<ComputerUsePane />)

    expect(screen.queryByTestId('mac-permissions-card')).toBeNull()
    expect(screen.getByText('Disabled')).toBeTruthy()
    const toggle = screen.getByRole('switch')
    expect(toggle.getAttribute('aria-checked')).toBe('false')

    await waitFor(() => expect(getStatus).toHaveBeenCalledTimes(1))
    expect(screen.queryByTestId('mac-permissions-card')).toBeNull()
    expect(screen.getByText('Disabled')).toBeTruthy()

    fireEvent.click(toggle)
    expect(updateSettings).toHaveBeenCalledWith({ computerUseEnabled: true })
  })

  it('defaults to Enabled and shows macOS permissions card on macOS', async () => {
    const getStatus = vi.fn().mockResolvedValue({
      platform: 'darwin',
      permissions: [],
      helperUnavailableReason: null
    })
    Object.defineProperty(window, 'api', {
      configurable: true,
      writable: true,
      value: {
        platform: { get: () => ({ platform: 'darwin', arch: 'arm64' }) },
        computerUsePermissions: { getStatus, openSetup: vi.fn(), reset: vi.fn() }
      }
    })
    useAppStore.setState({ settings: null })

    render(<ComputerUsePane />)

    expect(screen.getByTestId('mac-permissions-card')).toBeTruthy()
    expect(screen.getByText('Enabled')).toBeTruthy()
    await waitFor(() => expect(getStatus).toHaveBeenCalledTimes(1))
  })
})
