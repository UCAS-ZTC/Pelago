import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Copy, ExternalLink, Github, ShieldCheck } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { DialogCancel, DialogDisclosure } from '@/components/ui/dialog-parts'
import { Label } from '@/components/ui/label'
import { openHelpLink } from '@/components/sidebar/chrome/help-link-open'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import { sanitizeCrashReportString } from '../../../../shared/crash-reporting/crash-report-redaction'
import {
  formatCrashReportText,
  isReactErrorBoundaryReport,
  MAX_USER_NOTES_LENGTH,
  type CrashReportRecord
} from '../../../../shared/crash-reporting/crash-reporting'
import { sliceAtCodeUnitLimit } from '../../../../shared/text/surrogate-safe-text-slice'
import { PELAGO_NEW_ISSUE_URL } from '../../../../shared/ztc-bots/pelago-release-notes'
import {
  formatSummary,
  getDialogDescription,
  getDialogTitle,
  getNotesPlaceholder
} from './crash-report-dialog-copy'
import { CRASH_REPORT_COPY_FAILURE_TOAST_ID, useCrashReportCopy } from './use-crash-report-copy'

const MAX_ISSUE_TITLE_CHARS = 120
const MAX_ENCODED_ISSUE_URL_CHARS = 2000

function sanitizeSingleLine(value: string, maxLength: number): string {
  return sanitizeCrashReportString(value, maxLength)
    .replaceAll(/[\r\n]+/g, ' ')
    .trim()
}

// Keep raw notes, stack traces, and breadcrumbs out of URL query parameters; clipboard carries the full redacted text.
function buildPelagoCrashIssueUrl(
  report: CrashReportRecord | null,
  isFreezeReport: boolean
): string {
  const prefix = isFreezeReport ? '[Freeze]' : '[Crash]'
  let rawDetail = 'Manual crash report'
  if (report) {
    if (isFreezeReport) {
      rawDetail = 'Main thread hang'
    } else if (isReactErrorBoundaryReport(report)) {
      const surface =
        typeof report.details.surface === 'string'
          ? sanitizeSingleLine(report.details.surface, 48)
          : ''
      rawDetail = surface ? `React render error in ${surface}` : 'React render error'
    } else {
      rawDetail = `${report.processType} ${report.reason}${
        report.exitCode === null ? '' : ` (exit ${report.exitCode})`
      }`
    }
  }
  const safeDetail = sanitizeSingleLine(rawDetail, MAX_ISSUE_TITLE_CHARS) || 'Unexpected error'
  const title = sliceAtCodeUnitLimit(`${prefix} ${safeDetail}`, MAX_ISSUE_TITLE_CHARS)
  const versionLine = report
    ? `Pelago ${sanitizeSingleLine(report.appVersion, 32)} · ${sanitizeSingleLine(report.platform, 24)} ${sanitizeSingleLine(report.arch, 24)}`
    : ''
  const body = [
    ...(versionLine ? [`**Environment:** ${versionLine}`, ''] : []),
    '<!-- Paste the copied redacted diagnostics below (Ctrl+V / Cmd+V) -->',
    '```text',
    '',
    '```'
  ].join('\n')
  const candidate = `${PELAGO_NEW_ISSUE_URL}?${new URLSearchParams({ title, body }).toString()}`
  return candidate.length > MAX_ENCODED_ISSUE_URL_CHARS ? PELAGO_NEW_ISSUE_URL : candidate
}

type CrashReportDialogSurfaceProps = {
  open: boolean
  report: CrashReportRecord | null
  loading: boolean
  onOpenChange: (open: boolean) => void
  onReportChange: (report: CrashReportRecord | null) => void
}

export function CrashReportDialogSurface({
  open,
  report,
  loading,
  onOpenChange,
  onReportChange
}: CrashReportDialogSurfaceProps): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const mountedRef = useMountedRef()
  const [notes, setNotes] = useState('')
  const [includeDiagnosticLogs, setIncludeDiagnosticLogs] = useState(true)
  const [opening, setOpening] = useState(false)
  const openingRef = useRef(false)
  const openRef = useRef(open)
  const reportIdRef = useRef<string | null>(report?.id ?? null)
  useLayoutEffect(() => {
    openRef.current = open
    reportIdRef.current = report?.id ?? null
  }, [open, report?.id])
  useEffect(() => {
    if (open) {
      setIncludeDiagnosticLogs(true)
    }
  }, [open])

  const deferredNotes = useDeferredValue(notes)
  const diagnosticText = useMemo(
    // Defer full-payload redaction/truncation so notes typing stays responsive.
    () => (report ? formatCrashReportText(report, deferredNotes) : ''),
    [deferredNotes, report]
  )
  const copyCrashReportDetails = useCrashReportCopy(report, notes, includeDiagnosticLogs)
  const isFreezeReport = report?.reason === 'main-thread-hang'

  const dismissReportIfNeeded = async (targetReport: CrashReportRecord | null): Promise<void> => {
    if (targetReport?.status !== 'pending') {
      return
    }
    try {
      await window.api.crashReports.dismiss({ reportId: targetReport.id })
      if (mountedRef.current && reportIdRef.current === targetReport.id) {
        onReportChange({ ...targetReport, status: 'dismissed' })
      }
    } catch (error) {
      console.error('Failed to dismiss crash report:', error)
    }
  }

  const handleOpenGitHubIssue = async (
    event: React.MouseEvent<HTMLButtonElement>
  ): Promise<void> => {
    if (openingRef.current) {
      return
    }
    const targetReport = report
    const targetReportId = targetReport?.id ?? null
    const targetIsFreeze = targetReport?.reason === 'main-thread-hang'
    const capturedNotes = notes
    openingRef.current = true
    setOpening(true)
    await runWithFinally(
      async () => {
        let copied = false
        let copyError: string | undefined
        try {
          const result = await window.api.crashReports.copyLatestDiagnostics({
            ...(targetReport ? { reportId: targetReport.id } : {}),
            notes: capturedNotes,
            includeDiagnosticLogs
          })
          copied = result.ok
          if (!result.ok && result.error) {
            copyError = sanitizeSingleLine(result.error, 200)
          }
        } catch (error) {
          console.error('Failed to copy crash report diagnostics:', error)
          copied = false
        }
        if (!mountedRef.current || !openRef.current || reportIdRef.current !== targetReportId) {
          return
        }
        const issueUrl = buildPelagoCrashIssueUrl(targetReport, targetIsFreeze)
        openHelpLink(issueUrl, { event, destination: 'system' })
        if (copied) {
          toast.dismiss(CRASH_REPORT_COPY_FAILURE_TOAST_ID)
          toast.success(
            t(
              'pelago.crashReport.openedWithCopy',
              'Redacted diagnostics copied and Pelago GitHub Issues opened. Paste them into the issue editor before submitting.'
            )
          )
          await dismissReportIfNeeded(targetReport)
          if (mountedRef.current && openRef.current && reportIdRef.current === targetReportId) {
            setNotes('')
            onOpenChange(false)
          }
        } else {
          toast.warning(
            t(
              'pelago.crashReport.openedCopyFailedTitle',
              'Opened Pelago GitHub Issues without copying diagnostics'
            ),
            {
              id: CRASH_REPORT_COPY_FAILURE_TOAST_ID,
              description:
                copyError ||
                t(
                  'pelago.crashReport.openedCopyFailedDesc',
                  'Your notes were kept open. Copy the redacted diagnostics manually and paste them into the issue.'
                ),
              duration: Infinity,
              dismissible: true,
              action: {
                label: t('crashReport.copyDetails', 'Copy details'),
                onClick: () => {
                  void copyCrashReportDetails()
                }
              }
            }
          )
        }
      },
      () => {
        openingRef.current = false
        if (mountedRef.current) {
          setOpening(false)
        }
      }
    )
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (opening && !nextOpen) {
          return
        }
        if (!nextOpen) {
          const closingReport = report
          const closingReportId = closingReport?.id ?? null
          void dismissReportIfNeeded(closingReport).finally(() => {
            if (mountedRef.current && reportIdRef.current === closingReportId) {
              onOpenChange(false)
            }
          })
          return
        }
        onOpenChange(true)
      }}
    >
      <DialogContent size="form" busy={opening}>
        <DialogHeader>
          <DialogTitle>{getDialogTitle(report, t)}</DialogTitle>
          <DialogDescription>{getDialogDescription(report, t)}</DialogDescription>
        </DialogHeader>

        {report ? null : (
          <p className="text-[13px] text-muted-foreground">
            {loading
              ? t(
                  'auto.components.crash.report.CrashReportDialog.765591798d',
                  'Checking for crash reports...'
                )
              : t(
                  'auto.components.crash.report.CrashReportDialog.ead6fc0510',
                  'No automatic crash report was captured. You can still send details and include recent diagnostic logs when available.'
                )}
          </p>
        )}
        <div className="grid gap-1">
          <textarea
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            rows={3}
            disabled={opening}
            // Keep the UI and formatter on the same input budget.
            maxLength={MAX_USER_NOTES_LENGTH}
            aria-label={getNotesPlaceholder(report, t)}
            placeholder={getNotesPlaceholder(report, t)}
            className="min-h-16 w-full rounded-md border border-input bg-background px-3 py-2 text-[13px] outline-none ring-offset-background placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          />
          {/* Why only near the limit: the count matters once typing can be cut off. */}
          {notes.length > MAX_USER_NOTES_LENGTH * 0.8 ? (
            <div
              aria-hidden="true"
              className="text-right text-xs tabular-nums text-muted-foreground"
            >
              {notes.length.toLocaleString(intlLocale)} /{' '}
              {MAX_USER_NOTES_LENGTH.toLocaleString(intlLocale)}
            </div>
          ) : null}
        </div>
        <div className="flex items-start gap-2">
          <Checkbox
            id="crash-report-attach-diagnostics"
            checked={includeDiagnosticLogs}
            onCheckedChange={(checked) => setIncludeDiagnosticLogs(checked === true)}
            disabled={opening}
            className="mt-0.5"
          />
          <Label htmlFor="crash-report-attach-diagnostics" variant="dialog">
            {isFreezeReport
              ? t(
                  'crashReport.freeze.includeRedacted',
                  'Include the saved freeze report and recent logs (redacted)'
                )
              : t('crashReport.includeRecentLogsRedacted', 'Include recent logs (redacted)')}
          </Label>
        </div>
        <div className="flex items-start gap-2 rounded-lg border border-border/80 bg-muted/35 px-3 py-2.5 text-xs text-muted-foreground">
          <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-foreground/75" aria-hidden="true" />
          <span>
            {t(
              'pelago.crashReport.localOnlyNote',
              'Diagnostics are redacted locally and never uploaded to any external server. Opening an issue copies the summary so you can review and paste it on UCAS-ZTC/Pelago.'
            )}
          </span>
        </div>
        {report ? (
          <DialogDisclosure label={t('crashReport.details', 'Details')} variant="code">
            <div className="text-foreground">{formatSummary(report, t)}</div>
            <div>
              {new Date(
                isFreezeReport && typeof report.details.detectedAt === 'string'
                  ? report.details.detectedAt
                  : report.createdAt
              ).toLocaleString(intlLocale)}{' '}
              · {report.platform} {report.arch} ·{' '}
              {t('auto.components.crash.report.CrashReportDialog.835037edc9', 'Orca')}{' '}
              {report.appVersion}
            </div>
            <pre className="mt-1.5 whitespace-pre-wrap [overflow-wrap:anywhere]">
              {diagnosticText}
            </pre>
          </DialogDisclosure>
        ) : null}

        <DialogFooter
          start={
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => void copyCrashReportDetails()}
              disabled={loading || opening}
            >
              <Copy className="size-3.5" aria-hidden="true" />
              {t('crashReport.copyDetails', 'Copy details')}
            </Button>
          }
        >
          <DialogCancel disabled={opening}>{t('pelago.crashReport.close', 'Close')}</DialogCancel>
          <Button
            type="button"
            size="sm"
            onClick={(event) => void handleOpenGitHubIssue(event)}
            disabled={loading || opening}
          >
            <Github className="size-3.5" aria-hidden="true" />
            {opening
              ? t('pelago.crashReport.openingIssue', 'Copying…')
              : t('pelago.crashReport.openIssue', 'Copy & open GitHub Issue')}
            <ExternalLink className="size-3.5" aria-hidden="true" />
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
