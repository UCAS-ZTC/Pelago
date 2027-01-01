import { clipboard, ipcMain } from 'electron'
import { createTrustedIpcRegistrar } from '../renderer-requests/main-renderer-sender-trust'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'
import { getCanonicalUserDataPath } from '../../persistence/loading-store/user-data-path'
import { nativeHangCaptureDirectory } from '../../hang-watchdog/native-hang-capture-store'
import { createPreviousNativeHangReport } from '../../hang-watchdog/previous-native-hang-report'
import { unrecoveredStallImportSettled } from '../../hang-watchdog/previous-unrecovered-stall-import'
import {
  type CrashReportCopyDiagnosticsArgs,
  type CrashReportSubmitArgs,
  formatCrashReportText
} from '../../../shared/crash-reporting/crash-reporting'
import type { CrashReportStore } from '../../crash-reporting/reports/crash-report-store'
import { rendererCrashBreadcrumbOrigin } from '../../../shared/crash-reporting/crash-breadcrumb-origin'
import {
  assertClipboardTextWriteWithinLimit,
  isClipboardTextWriteTooLargeError
} from '../../../shared/clipboard/clipboard-text'
import { formatCrashReportCopyText } from '../../crash-reporting/reports/crash-report-copy-text'
import { prepareCrashDiagnosticBundle } from '../../crash-reporting/reports/crash-feedback-diagnostic-bundle'
import { recordRendererErrorReport } from './crash-reporting-renderer-error-report'
import { recordRendererBreadcrumbFromRenderer } from './crash-reporting-renderer-breadcrumbs'
import {
  getLatestPendingReport,
  getLatestSendableReport,
  getRequestedCrashReport,
  inFlightSubmissions,
  submittedReportIds
} from './crash-reporting-sendable-reports'
import { buildUncapturedCrashReportText, submitCrashReport } from './crash-reporting-submission'

export function registerCrashReportingHandlers(
  store: CrashReportStore,
  ipc: IpcHandleRegistrar = ipcMain
): void {
  const directory = nativeHangCaptureDirectory(getCanonicalUserDataPath())
  const previousHang =
    process.platform === 'darwin'
      ? createPreviousNativeHangReport({
          store,
          directory,
          processStartedAt: Date.now() - process.uptime() * 1000
        })
      : null
  const trustedIpc = createTrustedIpcRegistrar(ipc)
  if (ipc === ipcMain) {
    for (const channel of [
      'crashReports:getLatestPending',
      'crashReports:getLatestReport',
      'crashReports:dismiss',
      'crashReports:copyLatestDiagnostics',
      'crashReports:recordRendererError',
      'crashReports:submit'
    ]) {
      ipcMain.removeHandler(channel)
    }
    ipcMain.removeAllListeners('crashReports:recordBreadcrumb')
    createTrustedIpcRegistrar(ipcMain).on(
      'crashReports:recordBreadcrumb',
      'all-trusted-ui',
      (event, args?: { name?: unknown; data?: unknown }) => {
        const sender = event?.sender
        const origin =
          typeof sender?.id === 'number' ? rendererCrashBreadcrumbOrigin(sender.id) : undefined
        recordRendererBreadcrumbFromRenderer(args, origin)
      }
    )
  }

  trustedIpc.handle('crashReports:getLatestPending', 'main-only', () =>
    getLatestPendingReport(store)
  )

  trustedIpc.handle('crashReports:getLatestReport', 'main-only', async () => {
    // Every platform with the watchdog files the startup stall import; wait so Help never races it.
    await unrecoveredStallImportSettled()
    await previousHang?.ensureImported()
    return getLatestSendableReport(store)
  })

  trustedIpc.handle('crashReports:dismiss', 'main-only', async (_event, args: { reportId: string }) => {
    if (inFlightSubmissions.has(args.reportId)) {
      return store.getById(args.reportId)
    }
    if (submittedReportIds.has(args.reportId)) {
      const report = await store.getById(args.reportId)
      return report ? { ...report, status: 'sent' as const } : null
    }
    return store.dismiss(args.reportId)
  })

  trustedIpc.handle(
    'crashReports:copyLatestDiagnostics',
    'main-only',
    async (_event, args?: CrashReportCopyDiagnosticsArgs) => {
      const report = await getRequestedCrashReport(store, args)
      const diagnosticAttachment = args?.includeDiagnosticLogs
        ? await prepareCrashDiagnosticBundle(
            true,
            report?.reason === 'main-thread-hang' && typeof report.details.captureId === 'string'
              ? report.details.captureId
              : undefined
          )
        : undefined
      const baseText = report
        ? formatCrashReportText(report, args?.notes, diagnosticAttachment?.diagnosticBundle)
        : buildUncapturedCrashReportText(args?.notes, diagnosticAttachment?.diagnosticBundle)
      try {
        await clipboard.writeText(
          assertClipboardTextWriteWithinLimit(
            formatCrashReportCopyText(baseText, args?.submissionFailure)
          )
        )
      } catch (error) {
        if (isClipboardTextWriteTooLargeError(error)) {
          return { ok: false as const, error: 'Crash diagnostics are too large to copy safely.' }
        }
        throw error
      }
      return { ok: true as const }
    }
  )

  trustedIpc.handle('crashReports:recordRendererError', 'all-trusted-ui', async (event, args: unknown) => {
    try {
      return await recordRendererErrorReport(store, args, event?.sender?.id)
    } catch (error) {
      console.error('[crash-reporting] Failed to record renderer error report:', error)
      return { ok: false, error: 'Failed to record renderer error report.' }
    }
  })

  trustedIpc.handle('crashReports:submit', 'main-only', async (_event, args: CrashReportSubmitArgs) =>
    submitCrashReport(store, args)
  )
}
