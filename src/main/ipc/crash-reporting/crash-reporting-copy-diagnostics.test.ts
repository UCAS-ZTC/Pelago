import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CrashReportRecord } from '../../../shared/crash-reporting/crash-reporting'
import type { CrashReportStore } from '../../crash-reporting/reports/crash-report-store'

const mocks = vi.hoisted(() => ({
  writeText: vi.fn(),
  prepareCrashDiagnosticBundle: vi.fn()
}))

vi.mock('electron', () => ({
  app: { getVersion: () => '0.2.0', getPath: () => '/tmp/pelago-test' },
  clipboard: { writeText: mocks.writeText },
  ipcMain: {
    handle: vi.fn(),
    removeHandler: vi.fn(),
    removeAllListeners: vi.fn(),
    on: vi.fn()
  }
}))

vi.mock('../renderer-requests/main-renderer-sender-trust', () => ({
  createTrustedIpcRegistrar: (ipc: { handle: (channel: string, fn: unknown) => void }) => ({
    handle: (channel: string, _trust: string, fn: unknown) => ipc.handle(channel, fn),
    on: vi.fn()
  })
}))

vi.mock('../../crash-reporting/reports/crash-feedback-diagnostic-bundle', async (orig) => {
  const actual = await orig<Record<string, unknown>>()
  return {
    ...actual,
    prepareCrashDiagnosticBundle: (...args: unknown[]) => mocks.prepareCrashDiagnosticBundle(...args)
  }
})

import { registerCrashReportingHandlers } from './crash-reporting'

const HANG_REPORT: CrashReportRecord = {
  id: 'hang-1',
  createdAt: '2026-12-30T10:00:00.000Z',
  status: 'pending',
  source: 'child',
  processType: 'main',
  reason: 'main-thread-hang',
  exitCode: null,
  appVersion: '0.2.0',
  platform: 'darwin',
  osRelease: '24.0',
  arch: 'arm64',
  electronVersion: '35.0.0',
  chromeVersion: '132.0.0',
  details: { captureId: 'cap-42' }
}

describe('crashReports:copyLatestDiagnostics diagnostic log bundle inclusion', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.prepareCrashDiagnosticBundle.mockResolvedValue({
      diagnosticBundle: {
        status: 'attached',
        bundleSubmissionId: 'bundle-777',
        bytes: 2048,
        spanCount: 14
      }
    })
  })

  it('collects recent diagnostic logs and native hang capture when includeDiagnosticLogs is true', async () => {
    const handlers = new Map<string, (event: unknown, args?: unknown) => Promise<unknown>>()
    const fakeIpc = {
      handle: (channel: string, fn: (event: unknown, args?: unknown) => Promise<unknown>) => {
        handlers.set(channel, fn)
      }
    }
    const store = {
      getById: vi.fn(async () => HANG_REPORT),
      getLatestPending: vi.fn(async () => HANG_REPORT),
      getLatestSendable: vi.fn(async () => HANG_REPORT)
    } as unknown as CrashReportStore

    registerCrashReportingHandlers(store, fakeIpc as never)
    const copyHandler = handlers.get('crashReports:copyLatestDiagnostics')!
    const result = await copyHandler({}, { reportId: 'hang-1', includeDiagnosticLogs: true })

    expect(result).toEqual({ ok: true })
    expect(mocks.prepareCrashDiagnosticBundle).toHaveBeenCalledWith(true, 'cap-42')
    expect(mocks.writeText).toHaveBeenCalledTimes(1)
    const copiedText = String(mocks.writeText.mock.calls[0]?.[0] ?? '')
    expect(copiedText).toContain('Diagnostic log:')
    expect(copiedText).toContain('bundle-777')
  })

  it('omits diagnostic bundle collection when includeDiagnosticLogs is false', async () => {
    const handlers = new Map<string, (event: unknown, args?: unknown) => Promise<unknown>>()
    const fakeIpc = {
      handle: (channel: string, fn: (event: unknown, args?: unknown) => Promise<unknown>) => {
        handlers.set(channel, fn)
      }
    }
    const store = {
      getById: vi.fn(async () => HANG_REPORT),
      getLatestPending: vi.fn(async () => HANG_REPORT),
      getLatestSendable: vi.fn(async () => HANG_REPORT)
    } as unknown as CrashReportStore

    registerCrashReportingHandlers(store, fakeIpc as never)
    const copyHandler = handlers.get('crashReports:copyLatestDiagnostics')!
    await copyHandler({}, { reportId: 'hang-1', includeDiagnosticLogs: false })

    expect(mocks.prepareCrashDiagnosticBundle).not.toHaveBeenCalled()
    const copiedText = String(mocks.writeText.mock.calls[0]?.[0] ?? '')
    expect(copiedText).not.toContain('bundle-777')
  })
})
