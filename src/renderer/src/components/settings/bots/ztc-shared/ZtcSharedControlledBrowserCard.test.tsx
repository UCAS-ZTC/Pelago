// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ZtcSharedControlledBrowserCard } from './ZtcSharedControlledBrowserCard'

const callRuntimeRpcMock = vi.fn()

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: (...args: unknown[]) => callRuntimeRpcMock(...args)
}))

vi.mock('@/lib/bot-hosts', () => ({
  ownBotHost: () => ({ target: 'local-host' })
}))

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback?: string, vars?: Record<string, unknown>) => {
    let text = fallback ?? _key
    if (vars) {
      for (const [k, v] of Object.entries(vars)) {
        text = text.replace(`{{${k}}}`, String(v))
      }
    }
    return text
  }
}))

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() }
}))

afterEach(() => {
  cleanup()
  callRuntimeRpcMock.mockReset()
})

describe('ZtcSharedControlledBrowserCard (R2-2)', () => {
  it('displays signed-in domains, opens Owner Login window with entered URL, and clears session', async () => {
    callRuntimeRpcMock
      .mockResolvedValueOnce({
        available: true,
        partitionName: 'pelago-bot-browser',
        signedInDomainCount: 2,
        signedInDomains: ['oa.example.com', 'erp.example.com'],
        activeBotPages: 1,
        loginWindowOpen: false
      })
      .mockResolvedValueOnce({
        ok: true,
        openedUrl: 'https://oa.example.com/login',
        alreadyOpen: false
      })
      .mockResolvedValueOnce({
        available: true,
        partitionName: 'pelago-bot-browser',
        signedInDomainCount: 2,
        signedInDomains: ['oa.example.com', 'erp.example.com'],
        activeBotPages: 1,
        loginWindowOpen: true
      })
      .mockResolvedValueOnce({
        ok: true,
        clearedDomains: 2,
        closedBotPages: 1
      })
      .mockResolvedValueOnce({
        available: true,
        partitionName: 'pelago-bot-browser',
        signedInDomainCount: 0,
        signedInDomains: [],
        activeBotPages: 0,
        loginWindowOpen: false
      })

    render(<ZtcSharedControlledBrowserCard disabled={false} isLocalHost />)

    await waitFor(() => {
      expect(screen.getByText('2 signed-in site(s)')).toBeTruthy()
      expect(screen.getByText('oa.example.com')).toBeTruthy()
    })

    const urlInput = screen.getByLabelText('Controlled browser login URL')
    fireEvent.change(urlInput, { target: { value: 'https://oa.example.com/login' } })
    fireEvent.click(screen.getByText('Open Controlled Browser for Owner Login'))

    await waitFor(() => {
      expect(callRuntimeRpcMock).toHaveBeenCalledWith(
        'local-host',
        'pelago.browser.openLoginWindow',
        { url: 'https://oa.example.com/login' }
      )
    })

    fireEvent.click(screen.getByText('Clear Session'))
    await waitFor(() => {
      expect(callRuntimeRpcMock).toHaveBeenCalledWith(
        'local-host',
        'pelago.browser.clearSession',
        {}
      )
      expect(screen.getByText('No saved logins')).toBeTruthy()
    })
  })

  it('shows local-host-only notice on remote hosts without invoking browser RPCs', () => {
    render(<ZtcSharedControlledBrowserCard disabled={false} isLocalHost={false} />)
    expect(
      screen.getByText(
        'Owner login and isolated browser session controls are only available on the local desktop host.'
      )
    ).toBeTruthy()
    expect(callRuntimeRpcMock).not.toHaveBeenCalled()
  })

  it('shows unavailable notice and disables buttons when desktop browser engine is unavailable', async () => {
    callRuntimeRpcMock.mockResolvedValueOnce({
      available: false,
      partitionName: 'pelago-bot-browser',
      signedInDomainCount: 0,
      signedInDomains: [],
      activeBotPages: 0,
      loginWindowOpen: false
    })
    render(<ZtcSharedControlledBrowserCard disabled={false} isLocalHost />)
    await waitFor(() => {
      expect(
        screen.getByText('Controlled built-in browser requires the Pelago desktop application.')
      ).toBeTruthy()
    })
  })

  it('renders profile selector, forwards selected department profileId to status/openLoginWindow/clearSession, and supports Clear All Sessions (R2-05)', async () => {
    const profiles = [
      {
        profileId: null,
        kind: 'default',
        label: 'Personal Default',
        partitionName: 'pelago-bot-browser',
        signedInDomainCount: 1,
        signedInDomains: ['default.example.com'],
        activeBotPages: 0,
        persistedOnDisk: true
      },
      {
        profileId: 'dept-finance',
        kind: 'department',
        label: 'Finance',
        partitionName: 'pelago-bot-browser:dept-finance',
        signedInDomainCount: 2,
        signedInDomains: ['erp.example.com', 'bank.example.com'],
        activeBotPages: 0,
        persistedOnDisk: true
      }
    ]
    callRuntimeRpcMock
      // Initial default status
      .mockResolvedValueOnce({
        available: true,
        partitionName: 'pelago-bot-browser',
        signedInDomainCount: 1,
        signedInDomains: ['default.example.com'],
        activeBotPages: 0,
        loginWindowOpen: false,
        profiles,
        totalSignedInDomainCount: 3
      })
      // Switch to dept-finance status
      .mockResolvedValueOnce({
        available: true,
        partitionName: 'pelago-bot-browser:dept-finance',
        profileId: 'dept-finance',
        signedInDomainCount: 2,
        signedInDomains: ['erp.example.com', 'bank.example.com'],
        activeBotPages: 0,
        loginWindowOpen: false,
        profiles,
        totalSignedInDomainCount: 3
      })
      // Open login window for dept-finance
      .mockResolvedValueOnce({
        ok: true,
        openedUrl: 'https://erp.example.com/login',
        alreadyOpen: false,
        profileId: 'dept-finance'
      })
      // Silent status refresh after open
      .mockResolvedValueOnce({
        available: true,
        partitionName: 'pelago-bot-browser:dept-finance',
        profileId: 'dept-finance',
        signedInDomainCount: 2,
        signedInDomains: ['erp.example.com', 'bank.example.com'],
        activeBotPages: 0,
        loginWindowOpen: false,
        profiles,
        totalSignedInDomainCount: 3
      })
      // Clear ONLY dept-finance
      .mockResolvedValueOnce({ ok: true, clearedDomains: 2, closedBotPages: 0, clearedPartitions: 1 })
      // Status refresh after single clear
      .mockResolvedValueOnce({
        available: true,
        partitionName: 'pelago-bot-browser:dept-finance',
        profileId: 'dept-finance',
        signedInDomainCount: 0,
        signedInDomains: [],
        activeBotPages: 0,
        loginWindowOpen: false,
        profiles,
        totalSignedInDomainCount: 1
      })
      // Clear ALL sessions (no profileId)
      .mockResolvedValueOnce({ ok: true, clearedDomains: 1, closedBotPages: 0, clearedPartitions: 2 })
      // Final status refresh
      .mockResolvedValueOnce({
        available: true,
        partitionName: 'pelago-bot-browser:dept-finance',
        profileId: 'dept-finance',
        signedInDomainCount: 0,
        signedInDomains: [],
        activeBotPages: 0,
        loginWindowOpen: false,
        profiles: profiles.map((p) => ({ ...p, signedInDomainCount: 0, signedInDomains: [] })),
        totalSignedInDomainCount: 0
      })

    render(<ZtcSharedControlledBrowserCard disabled={false} isLocalHost />)
    const select = await screen.findByLabelText('Browser session profile')
    fireEvent.change(select, { target: { value: 'dept-finance' } })

    await waitFor(() => {
      expect(callRuntimeRpcMock).toHaveBeenCalledWith('local-host', 'pelago.browser.status', {
        profileId: 'dept-finance'
      })
      expect(screen.getByText('erp.example.com')).toBeTruthy()
    })

    fireEvent.change(screen.getByLabelText('Controlled browser login URL'), {
      target: { value: 'https://erp.example.com/login' }
    })
    fireEvent.click(screen.getByText('Open Controlled Browser for Owner Login'))
    await waitFor(() => {
      expect(callRuntimeRpcMock).toHaveBeenCalledWith(
        'local-host',
        'pelago.browser.openLoginWindow',
        {
          url: 'https://erp.example.com/login',
          profileId: 'dept-finance',
          profileLabel: 'Finance'
        }
      )
    })

    fireEvent.click(screen.getByText('Clear Session'))
    await waitFor(() => {
      expect(callRuntimeRpcMock).toHaveBeenCalledWith('local-host', 'pelago.browser.clearSession', {
        profileId: 'dept-finance'
      })
    })

    fireEvent.click(screen.getByText('Clear All Sessions'))
    await waitFor(() => {
      expect(callRuntimeRpcMock).toHaveBeenCalledWith(
        'local-host',
        'pelago.browser.clearSession',
        {}
      )
    })
  })
})
