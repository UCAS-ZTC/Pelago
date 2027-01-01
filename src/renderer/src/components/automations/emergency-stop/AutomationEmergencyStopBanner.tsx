// Prominent banner displayed on both Home and Automations whenever global automatic runs are stopped or unreadable.
import React, { useState } from 'react'
import { AlertOctagon, Loader2, Play, RefreshCw } from 'lucide-react'
import { PelagoOriginalMessage } from '@/components/pelago-org/PelagoOriginalMessage'
import { Button } from '@/components/ui/button'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { formatAutomationDateTime } from '../automation-page-parts'
import { AutomationEmergencyResumeConfirmDialog } from './AutomationEmergencyStopDialogs'
import {
  useAutomationEmergencyStop,
  type UseAutomationEmergencyStopResult
} from './use-automation-emergency-stop'

export function AutomationEmergencyStopBanner({
  hostId,
  target,
  offline = false,
  controller,
  className
}: {
  hostId?: ExecutionHostId
  target?: RuntimeClientTarget
  offline?: boolean
  /** Optional pre-created controller so Automations page shares one hook instance with its header button. */
  controller?: UseAutomationEmergencyStopResult
  className?: string
}): React.JSX.Element | null {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const ownController = useAutomationEmergencyStop({
    hostId,
    target,
    enabled: !controller && !offline
  })
  const active = controller ?? ownController
  const [resumeOpen, setResumeOpen] = useState(false)
  const { status, saving, refresh, resumeAll } = active

  if (!status) {
    return null
  }

  if (!status.stopped && status.replayingHeld) {
    return (
      <section
        role="status"
        data-emergency-stop-replaying-banner=""
        className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-muted/40 px-4 py-2.5 text-xs text-foreground ${className ?? ''}`}
      >
        <div className="flex min-w-0 items-center gap-2">
          <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" aria-hidden />
          <span className="truncate">
            {t(
              'automations.emergencyStop.replayingBanner',
              'Catching up held events and reminders one by one ({{count}} remaining)…',
              { count: status.heldCount }
            )}
          </span>
        </div>
      </section>
    )
  }

  if (!status.stopped && !status.unreadable && status.heldCount > 0) {
    return (
      <section
        role="status"
        data-emergency-stop-pending-held-banner=""
        className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border border-status-warning-border bg-status-warning-background px-4 py-2.5 text-xs text-status-warning-text ${className ?? ''}`}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <AlertOctagon className="size-3.5 shrink-0" aria-hidden />
          <span className="min-w-0 break-words">
            {t(
              'automations.emergencyStop.pendingHeldBanner',
              '{{count}} held events or reminders have not been caught up yet.',
              {
                count: status.heldCount,
                defaultValue_one: '{{count}} held event or reminder has not been caught up yet.'
              }
            )}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={offline || saving}
            data-emergency-stop-pending-discard=""
            onClick={() => void resumeAll({ resumeHeldMode: 'discard' })}
          >
            <span>{t('automations.emergencyStop.resumeSkipHeld', 'Skip them')}</span>
          </Button>
          <Button
            type="button"
            variant="default"
            size="sm"
            disabled={offline || saving}
            data-emergency-stop-pending-continue=""
            onClick={() => void resumeAll({ resumeHeldMode: 'sequential' })}
          >
            <Play className="size-3.5" aria-hidden />
            <span>{t('automations.emergencyStop.resumeCatchUp', 'Catch up one by one')}</span>
          </Button>
        </div>
      </section>
    )
  }

  if (!status.stopped && !status.unreadable) {
    return null
  }

  const sinceText = status.stoppedAt
    ? formatAutomationDateTime(status.stoppedAt, t, intlLocale)
    : null

  const headline = status.unreadable
    ? t(
        'automations.emergencyStop.unreadableBannerTitle',
        'Automatic runs are stopped because the stop status could not be read'
      )
    : sinceText
      ? t(
          'automations.emergencyStop.stoppedBannerTitleWithTime',
          'All automatic runs stopped since {{time}}',
          { time: sinceText }
        )
      : t('automations.emergencyStop.stoppedBannerTitle', 'All automatic runs are stopped')

  const subtitle = status.unreadable
    ? t(
        'automations.emergencyStop.unreadableBannerFallback',
        'Pelago keeps automatic runs paused until the saved status can be read again.'
      )
    : status.heldCount > 0
      ? t(
          'automations.emergencyStop.stoppedBannerHeldNote',
          '{{count}} held events or reminders are waiting for your decision when you resume.',
          {
            count: status.heldCount,
            defaultValue_one:
              '{{count}} held event or reminder is waiting for your decision when you resume.'
          }
        )
      : status.stoppedByName
        ? t('automations.emergencyStop.stoppedBannerBy', 'Stopped by {{name}}.', {
            name: status.stoppedByName
          })
        : t(
            'automations.emergencyStop.stoppedBannerNote',
            'Your own chats and tasks you assign directly are unaffected.'
          )

  return (
    <>
      <section
        role="alert"
        data-emergency-stop-banner={status.unreadable ? 'unreadable' : 'stopped'}
        className={`pelago-surface-card flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/[0.06] px-4 py-3 text-foreground ${className ?? ''}`}
      >
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          <AlertOctagon className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
          <div className="flex min-w-0 flex-col gap-0.5">
            <div className="text-sm font-semibold text-foreground">{headline}</div>
            <div className="text-xs text-muted-foreground break-words">{subtitle}</div>
            {status.unreadable ? (
              <PelagoOriginalMessage text={status.unreadableReason ?? null} />
            ) : null}
            {status.reason && !status.unreadable ? (
              <div className="text-2xs text-muted-foreground break-words">
                {t('automations.emergencyStop.stoppedReasonLine', 'Reason: {{reason}}', {
                  reason: status.reason
                })}
              </div>
            ) : null}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {status.unreadable ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={offline || saving}
              onClick={() => void refresh()}
            >
              <RefreshCw className="size-3.5" aria-hidden />
              <span>{t('automations.emergencyStop.retryRead', 'Retry')}</span>
            </Button>
          ) : null}
          <Button
            type="button"
            variant="default"
            size="sm"
            disabled={offline || saving}
            data-emergency-stop-resume-trigger=""
            onClick={() => {
              void refresh()
              setResumeOpen(true)
            }}
          >
            <Play className="size-3.5" aria-hidden />
            <span>{t('automations.emergencyStop.resumeAction', 'Resume')}</span>
          </Button>
        </div>
      </section>
      <AutomationEmergencyResumeConfirmDialog
        open={resumeOpen}
        busy={saving}
        status={status}
        onOpenChange={setResumeOpen}
        onConfirm={async ({ resumeHeldMode }) => {
          const ok = await resumeAll({ resumeHeldMode })
          if (ok) {
            setResumeOpen(false)
          }
        }}
      />
    </>
  )
}
