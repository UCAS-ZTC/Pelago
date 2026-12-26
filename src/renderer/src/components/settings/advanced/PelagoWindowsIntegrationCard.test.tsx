// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PelagoWindowsIntegrationCard } from './PelagoWindowsIntegrationCard'

const callRuntimeRpcMock = vi.fn()
let isWindowsMock = true
let isWebClientMock = false

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: (...args: unknown[]) => callRuntimeRpcMock(...args)
}))

vi.mock('@/app-shell/platform/web-client-location', () => ({
  isWebClientLocation: () => isWebClientMock
}))

vi.mock('@/app-shell/platform/user-agent-platform', () => ({
  isWindowsUserAgent: () => isWindowsMock
}))

vi.mock('@/lib/bot-hosts', () => ({
  ownBotHost: () => ({ hostId: 'local', target: { kind: 'local' } })
}))

vi.mock('@/i18n/i18n', () => ({
  getIntlLocale: () => 'zh-CN',
  translate: (_key: string, fallback?: string) => fallback ?? _key
}))

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback?: string) => fallback ?? _key
}))

describe('PelagoWindowsIntegrationCard (W0-09 Windows Explorer context menu toggle)', () => {
  beforeEach(() => {
    callRuntimeRpcMock.mockReset()
    isWindowsMock = true
    isWebClientMock = false
  })

  afterEach(() => {
    cleanup()
  })

  it('loads status and toggles Windows Explorer "Open with Pelago" context menu on and off', async () => {
    callRuntimeRpcMock
      .mockResolvedValueOnce({
        supported: true,
        enabled: false,
        directoryMenuRegistered: false,
        backgroundMenuRegistered: false,
        executablePath: 'C:\\Users\\Alice\\AppData\\Local\\Programs\\Pelago\\Orca.exe'
      })
      .mockResolvedValueOnce({
        supported: true,
        enabled: true,
        directoryMenuRegistered: true,
        backgroundMenuRegistered: true,
        executablePath: 'C:\\Users\\Alice\\AppData\\Local\\Programs\\Pelago\\Orca.exe'
      })
      .mockResolvedValueOnce({
        supported: true,
        enabled: false,
        directoryMenuRegistered: false,
        backgroundMenuRegistered: false,
        executablePath: 'C:\\Users\\Alice\\AppData\\Local\\Programs\\Pelago\\Orca.exe'
      })

    render(<PelagoWindowsIntegrationCard />)

    const toggle = await screen.findByRole('switch', {
      name: /Add "Open with Pelago" to folder context menu/i
    })
    await waitFor(() => {
      expect(toggle.getAttribute('aria-checked')).toBe('false')
      expect((toggle as HTMLButtonElement).disabled).toBe(false)
    })

    // Toggle ON.
    fireEvent.click(toggle)
    await waitFor(() => {
      expect(toggle.getAttribute('aria-checked')).toBe('true')
    })
    expect(callRuntimeRpcMock).toHaveBeenCalledWith(
      { kind: 'local' },
      'pelago.windows.explorerContextMenu.setEnabled',
      { enabled: true, locale: 'zh-CN' }
    )

    // Toggle OFF.
    fireEvent.click(toggle)
    await waitFor(() => {
      expect(toggle.getAttribute('aria-checked')).toBe('false')
    })
    expect(callRuntimeRpcMock).toHaveBeenCalledWith(
      { kind: 'local' },
      'pelago.windows.explorerContextMenu.setEnabled',
      { enabled: false, locale: 'zh-CN' }
    )
  })

  it('renders nothing on non-Windows platforms', () => {
    isWindowsMock = false
    const { container } = render(<PelagoWindowsIntegrationCard />)
    expect(container.firstChild).toBeNull()
    expect(callRuntimeRpcMock).not.toHaveBeenCalled()
  })
})
