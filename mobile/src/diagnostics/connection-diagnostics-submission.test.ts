import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  PELAGO_MOBILE_UPSTREAM_FEEDBACK_DISABLED_ERROR,
  boundConnectionDiagnosticsReport,
  isMobileUpstreamFeedbackEnabled,
  submitConnectionDiagnostics
} from './connection-diagnostics-submission'

const ORIGINAL_FLAG = process.env.PELAGO_UPSTREAM_FEEDBACK_ENABLED

afterEach(() => {
  if (ORIGINAL_FLAG === undefined) {
    delete process.env.PELAGO_UPSTREAM_FEEDBACK_ENABLED
  } else {
    process.env.PELAGO_UPSTREAM_FEEDBACK_ENABLED = ORIGINAL_FLAG
  }
})

describe('submitConnectionDiagnostics privacy detachment', () => {
  it('fails closed by default and sends zero network requests to orca.dev', async () => {
    delete process.env.PELAGO_UPSTREAM_FEEDBACK_ENABLED
    const fetchMock = vi.fn<typeof fetch>()

    expect(isMobileUpstreamFeedbackEnabled()).toBe(false)
    const result = await submitConnectionDiagnostics(
      { report: 'Connection failed on host', appVersion: '0.1.9', platform: 'ios 18' },
      fetchMock
    )

    expect(result).toEqual({
      ok: false,
      error: PELAGO_MOBILE_UPSTREAM_FEEDBACK_DISABLED_ERROR
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('remains disabled for non-1 opt-in values', async () => {
    const fetchMock = vi.fn<typeof fetch>()
    for (const value of ['0', 'true', 'yes', '']) {
      process.env.PELAGO_UPSTREAM_FEEDBACK_ENABLED = value
      const result = await submitConnectionDiagnostics(
        { report: 'Connection failed on host', appVersion: '0.1.9', platform: 'android 15' },
        fetchMock
      )
      expect(result.ok).toBe(false)
    }
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('allows explicit opt-in only when PELAGO_UPSTREAM_FEEDBACK_ENABLED=1', async () => {
    process.env.PELAGO_UPSTREAM_FEEDBACK_ENABLED = '1'
    const fetchMock = vi.fn(async () => new Response(null, { status: 200 }))

    const result = await submitConnectionDiagnostics(
      { report: 'Opt-in diagnostics', appVersion: '0.1.9', platform: 'ios 18' },
      fetchMock
    )

    expect(result).toEqual({ ok: true })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('bounds oversized reports cleanly', () => {
    const bounded = boundConnectionDiagnosticsReport('a'.repeat(500), 120)
    expect(new TextEncoder().encode(bounded).byteLength).toBeLessThanOrEqual(120)
  })
})
