// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../../shared/orca-profiles/constants'
import { PELAGO_NEW_ISSUE_URL } from '../../../../../shared/ztc-bots/pelago-release-notes'
import { PRIVACY_URL } from '@/diagnostics/telemetry/telemetry'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { PrivacyPane } from './PrivacyPane'

vi.mock('@/lib/browser/navigation/app-http-link-open', () => ({
  openAppHttpLink: vi.fn()
}))

const mockOpenAppHttpLink = vi.mocked(openAppHttpLink)

const getStatus = vi.fn()
const collectBundle = vi.fn()
const openBundlePreview = vi.fn()
const discardBundlePreview = vi.fn()
const uploadBundle = vi.fn()
const deleteBundle = vi.fn()

beforeEach(() => {
  getStatus.mockReset().mockResolvedValue({
    localFileEnabled: true,
    bundleEnabled: true,
    traceFilePath: '/tmp/pelago-trace.ndjson',
    traceFamilySize: 1024
  })
  collectBundle.mockReset().mockResolvedValue({
    bundleSubmissionId: 'bundle-1234567890abcdef',
    bytes: 4096,
    spanCount: 12
  })
  openBundlePreview.mockReset().mockResolvedValue(undefined)
  discardBundlePreview.mockReset().mockResolvedValue(undefined)
  uploadBundle.mockReset()
  deleteBundle.mockReset()
  mockOpenAppHttpLink.mockReset()

  Object.defineProperty(window, 'api', {
    configurable: true,
    writable: true,
    value: {
      diagnostics: {
        getStatus,
        collectBundle,
        openBundlePreview,
        discardBundlePreview,
        uploadBundle,
        deleteBundle
      },
      ui: {
        writeClipboardText: vi.fn().mockResolvedValue(undefined)
      }
    }
  })
})

afterEach(() => {
  cleanup()
})

describe('PrivacyPane & PrivacyDiagnosticsSection', () => {
  it('shows honest build-time disabled telemetry notice without a fake toggle', async () => {
    render(<PrivacyPane settings={getDefaultSettings('/Users/test')} />)

    expect(screen.queryByRole('switch')).toBeNull()
    expect(screen.getByText('Disabled at build time')).toBeTruthy()
    expect(screen.getByText(/permanently disabled at build time in Pelago/i)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Privacy policy' }))
    expect(mockOpenAppHttpLink).toHaveBeenCalledWith(PRIVACY_URL, expect.any(Object))

    await waitFor(() => expect(getStatus).toHaveBeenCalledTimes(1))
  })

  it('hides Send to support when upload is unconfigured and supports local bundle + GitHub Issue', async () => {
    render(<PrivacyPane settings={getDefaultSettings('/Users/test')} />)

    const createBtn = await screen.findByRole('button', { name: 'Create diagnostic file' })
    await waitFor(() => expect(createBtn.hasAttribute('disabled')).toBe(false))
    expect(screen.queryByRole('button', { name: 'Send to support' })).toBeNull()

    fireEvent.click(createBtn)

    const openReviewBtn = await screen.findByRole('button', { name: 'Open review file' })
    expect(screen.queryByRole('button', { name: 'Send to support' })).toBeNull()

    fireEvent.click(openReviewBtn)
    await waitFor(() => expect(openBundlePreview).toHaveBeenCalledWith('bundle-1234567890abcdef'))

    fireEvent.click(screen.getByRole('button', { name: 'Open GitHub Issue' }))
    expect(mockOpenAppHttpLink).toHaveBeenCalledWith(
      PELAGO_NEW_ISSUE_URL,
      expect.objectContaining({ destination: 'system' })
    )

    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    await waitFor(() =>
      expect(discardBundlePreview).toHaveBeenCalledWith('bundle-1234567890abcdef')
    )
  })

  it('keeps Send to support available if a build explicitly reports uploadConfigured: true', async () => {
    getStatus.mockResolvedValueOnce({
      localFileEnabled: true,
      bundleEnabled: true,
      traceFilePath: '/tmp/pelago-trace.ndjson',
      traceFamilySize: 1024,
      uploadConfigured: true
    })

    render(<PrivacyPane settings={getDefaultSettings('/Users/test')} />)

    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Create diagnostic file' }).hasAttribute('disabled')
      ).toBe(false)
    )
    fireEvent.click(screen.getByRole('button', { name: 'Create diagnostic file' }))

    expect(await screen.findByRole('button', { name: 'Send to support' })).toBeTruthy()
  })
})
