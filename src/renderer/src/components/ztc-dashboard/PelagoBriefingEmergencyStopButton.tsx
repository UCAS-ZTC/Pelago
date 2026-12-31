// Header emergency-stop control for Briefing Home reusing the existing confirmation and resume dialogs.
import { useState } from 'react'
import { Pause, Play, RefreshCw } from 'lucide-react'
import {
  AutomationEmergencyResumeConfirmDialog,
  AutomationEmergencyStopConfirmDialog
} from '@/components/automations/emergency-stop/AutomationEmergencyStopDialogs'
import type { UseAutomationEmergencyStopResult } from '@/components/automations/emergency-stop/use-automation-emergency-stop'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'

export function PelagoBriefingEmergencyStopButton({
  controller,
  offline
}: {
  controller: UseAutomationEmergencyStopResult
  offline: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const [stopOpen, setStopOpen] = useState(false)
  const [resumeOpen, setResumeOpen] = useState(false)
  const { status, saving, refresh, stopAll, resumeAll } = controller

  if (status?.unreadable) {
    return (
      <div
        data-pelago-briefing-emergency-stop="unreadable"
        className="flex items-center gap-2"
      >
        <span className="text-xs text-destructive">
          {t('pelago.briefing.emergencyStop.readFailed', 'Could not read pause status')}
        </span>
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={offline || saving}
          onClick={() => void refresh()}
        >
          <RefreshCw className="size-3" aria-hidden />
          <span>{t('automations.emergencyStop.retryRead', 'Retry')}</span>
        </Button>
      </div>
    )
  }

  if (status?.stopped) {
    return (
      <>
        <div
          data-pelago-briefing-emergency-stop="stopped"
          className="inline-flex items-center gap-2 rounded-lg border border-primary/40 bg-accent px-2.5 py-1 text-xs text-accent-foreground"
        >
          <span className="inline-flex items-center gap-1.5 font-medium">
            <Pause className="size-3.5 text-primary" aria-hidden />
            <span>{t('pelago.briefing.emergencyStop.allPaused', 'All paused')}</span>
          </span>
          <Button
            type="button"
            size="xs"
            disabled={offline || saving}
            data-pelago-briefing-resume-btn=""
            onClick={() => {
              void refresh()
              setResumeOpen(true)
            }}
          >
            <Play className="size-3" aria-hidden />
            <span>{t('pelago.briefing.emergencyStop.resumeAll', 'Resume all')}</span>
          </Button>
        </div>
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

  return (
    <>
      <Button
        type="button"
        size="xs"
        variant="outline"
        disabled={offline || saving}
        data-pelago-briefing-emergency-stop="running"
        onClick={() => setStopOpen(true)}
      >
        <Pause className="size-3.5" aria-hidden />
        <span>{t('pelago.briefing.emergencyStop.stopLabel', 'Stop automatic runs')}</span>
      </Button>
      <AutomationEmergencyStopConfirmDialog
        open={stopOpen}
        busy={saving}
        onOpenChange={setStopOpen}
        onConfirm={async ({ stopRunning }) => {
          const ok = await stopAll({ stopRunning })
          if (ok) {
            setStopOpen(false)
          }
        }}
      />
    </>
  )
}
