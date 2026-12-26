// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PelagoStorageDiagnosticsCard } from './PelagoStorageDiagnosticsCard'

const callRuntimeRpcMock = vi.fn()

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: (...args: unknown[]) => callRuntimeRpcMock(...args)
}))

vi.mock('@/app-shell/platform/web-client-location', () => ({
  isWebClientLocation: () => false
}))

vi.mock('@/lib/bot-hosts', () => ({
  ownBotHost: () => ({ hostId: 'local', target: { kind: 'local' } })
}))

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback?: string, vars?: Record<string, unknown>) => {
    let text = fallback ?? _key
    if (vars) {
      for (const [k, v] of Object.entries(vars)) {
        text = text.replaceAll(`{{${k}}}`, String(v))
      }
    }
    return text
  }
}))

describe('PelagoStorageDiagnosticsCard (W0-09 Settings -> Storage & Data UI)', () => {
  beforeEach(() => {
    callRuntimeRpcMock.mockReset()
  })

  afterEach(() => {
    cleanup()
  })

  it('loads real disk diagnostics, executes Reclaim Space, and displays freed-bytes feedback', async () => {
    callRuntimeRpcMock
      .mockResolvedValueOnce({
        totalBytes: 12 * 1024 * 1024,
        databaseBytes: 10 * 1024 * 1024,
        walBytes: 2 * 1024 * 1024,
        reclaimableBytes: 4 * 1024 * 1024,
        databaseCount: 5,
        databases: [
          {
            path: '/userData/bots/_shared/pelago-model-ledger.sqlite',
            name: 'pelago-model-ledger.sqlite',
            category: 'model-routing',
            bytes: 6 * 1024 * 1024,
            walBytes: 1024 * 1024,
            reclaimableBytes: 2 * 1024 * 1024,
            autoVacuum: 'incremental'
          },
          {
            path: '/userData/profiles/default/profile-state.db',
            name: 'profile-state.db',
            category: 'profile-state',
            bytes: 4 * 1024 * 1024,
            walBytes: 512 * 1024,
            reclaimableBytes: 1024 * 1024,
            autoVacuum: 'incremental'
          },
          {
            path: '/userData/profiles/work/profile-state.db',
            name: 'profile-state.db',
            category: 'profile-state',
            bytes: 2 * 1024 * 1024,
            walBytes: 512 * 1024,
            reclaimableBytes: 1024 * 1024,
            autoVacuum: 'incremental'
          }
        ],
        measuredAt: Date.now()
      })
      .mockResolvedValueOnce({
        beforeBytes: 12 * 1024 * 1024,
        afterBytes: 8 * 1024 * 1024,
        reclaimedBytes: 4 * 1024 * 1024,
        databaseCount: 5,
        walBytesBefore: 2 * 1024 * 1024,
        walBytesAfter: 0,
        databases: [],
        completedAt: Date.now()
      })
      .mockResolvedValueOnce({
        totalBytes: 8 * 1024 * 1024,
        databaseBytes: 8 * 1024 * 1024,
        walBytes: 0,
        reclaimableBytes: 0,
        databaseCount: 5,
        databases: [],
        measuredAt: Date.now()
      })

    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      render(<PelagoStorageDiagnosticsCard />)

      await waitFor(() => {
        expect(screen.getByText('12.0 MB')).toBeTruthy()
      })
      expect(screen.getByText('5')).toBeTruthy()

      // Expand database breakdown to verify localized Model Routing Center label
      // and duplicate-filename profiles keyed cleanly by unique db.path.
      fireEvent.click(screen.getByText('Show database breakdown (3)'))
      expect(screen.getByText('Model Routing Center')).toBeTruthy()
      expect(screen.getByText('pelago-model-ledger.sqlite')).toBeTruthy()
      expect(screen.getAllByText('profile-state.db')).toHaveLength(2)
      expect(consoleErrorSpy).not.toHaveBeenCalled()

      // Click Reclaim Space and verify freed bytes banner & refreshed metrics.
      const reclaimBtn = screen.getByRole('button', { name: /Reclaim Space/i })
      fireEvent.click(reclaimBtn)

      await waitFor(() => {
        const feedback = screen.getByRole('status')
        expect(feedback.textContent).toContain('Reclaimed 4.00 MB')
        expect(feedback.textContent).toContain('12.0 MB → 8.00 MB')
      })

      await waitFor(() => {
        expect(screen.getByText('8.00 MB')).toBeTruthy()
      })
      expect(callRuntimeRpcMock).toHaveBeenCalledWith({ kind: 'local' }, 'pelago.storage.reclaim', {})
    } finally {
      consoleErrorSpy.mockRestore()
    }
  })
})
