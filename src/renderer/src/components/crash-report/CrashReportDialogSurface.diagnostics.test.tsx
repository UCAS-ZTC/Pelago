// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CrashReportRecord } from '../../../../shared/crash-reporting/crash-reporting'
import { CrashReportDialogSurface } from './CrashReportDialogSurface'

vi.mock('@/components/sidebar/chrome/help-link-open', () => ({
  openHelpLink: vi.fn()
}))

const SAMPLE_REPORT: CrashReportRecord = {
  id: 'crash-1',
  createdAt: '2026-12-30T10:00:00.000Z',
  status: 'pending',
  source: 'renderer',
  processType: 'renderer',
  reason: 'crashed',
  exitCode: 1,
  appVersion: '0.2.0',
  platform: 'win32',
  osRelease: '10.0',
  arch: 'x64',
  electronVersion: '35.0.0',
  chromeVersion: '132.0.0',
  details: {}
}

beforeEach(() => {
  vi.clearAllMocks()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal preload stub.
  window.api = {
    ...window.api,
    crashReports: {
      copyLatestDiagnostics: vi.fn(async () => ({ ok: true as const })),
      dismiss: vi.fn(async () => SAMPLE_REPORT)
    }
  } as unknown as typeof window.api
})

afterEach(() => {
  cleanup()
})

describe('CrashReportDialogSurface diagnostic log attachment toggle', () => {
  it('offers the attach-diagnostics checkbox defaulting to checked and forwards includeDiagnosticLogs on copy and issue open', async () => {
    render(
      <CrashReportDialogSurface
        open
        report={SAMPLE_REPORT}
        loading={false}
        onOpenChange={vi.fn()}
        onReportChange={vi.fn()}
      />
    )

    const checkbox = document.getElementById('crash-report-attach-diagnostics')
    expect(checkbox).not.toBeNull()
    expect(checkbox?.getAttribute('aria-checked')).toBe('true')

    fireEvent.click(screen.getByRole('button', { name: /Copy details/i }))
    await waitFor(() => {
      expect(window.api.crashReports.copyLatestDiagnostics).toHaveBeenCalledWith(
        expect.objectContaining({
          reportId: 'crash-1',
          includeDiagnosticLogs: true
        })
      )
    })

    fireEvent.click(checkbox!)
    expect(checkbox?.getAttribute('aria-checked')).toBe('false')

    fireEvent.click(screen.getByRole('button', { name: /Copy & open GitHub Issue/i }))
    await waitFor(() => {
      expect(window.api.crashReports.copyLatestDiagnostics).toHaveBeenLastCalledWith(
        expect.objectContaining({
          reportId: 'crash-1',
          includeDiagnosticLogs: false
        })
      )
    })
  })
})
