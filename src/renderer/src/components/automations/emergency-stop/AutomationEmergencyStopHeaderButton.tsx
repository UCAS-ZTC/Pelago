// Top-of-Automations "Stop all" / "Resume" header action paired with confirmation dialogs.
import React, { useState } from 'react'
import { OctagonX, Play } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import {
  AutomationEmergencyResumeConfirmDialog,
  AutomationEmergencyStopConfirmDialog
} from './AutomationEmergencyStopDialogs'
import type { UseAutomationEmergencyStopResult } from './use-automation-emergency-stop'

export function AutomationEmergencyStopHeaderButton({
  controller
}: {
  controller: UseAutomationEmergencyStopResult
}): React.JSX.Element {
  const t = useTranslate()
  const [stopOpen, setStopOpen] = useState(false)
  const [resumeOpen, setResumeOpen] = useState(false)
  const { status, saving, refresh, stopAll, resumeAll } = controller
  const isStopped = Boolean(status?.stopped || status?.unreadable)

  return (
    <>
      {isStopped ? (
        <Button
          type="button"
          variant="outline"
          size="toolbar"
          disabled={saving}
          data-emergency-stop-header-resume=""
          onClick={() => {
            void refresh()
            setResumeOpen(true)
          }}
        >
          <Play className="size-3.5" aria-hidden />
          <span>{t('automations.emergencyStop.resumeAction', 'Resume')}</span>
        </Button>
      ) : (
        <Button
          type="button"
          variant="outline"
          size="toolbar"
          disabled={saving}
          data-emergency-stop-header-stop=""
          onClick={() => {
            void refresh()
            setStopOpen(true)
          }}
        >
          <OctagonX className="size-3.5 text-destructive" aria-hidden />
          <span>{t('automations.emergencyStop.stopAllButton', 'Stop all')}</span>
        </Button>
      )}
      <AutomationEmergencyStopConfirmDialog
        open={stopOpen}
        busy={saving}
        ownRunsGoOn={status?.ownRunsGoOn}
        onOpenChange={setStopOpen}
        onConfirm={async ({ stopRunning }) => {
          const ok = await stopAll({ stopRunning })
          if (ok) {
            setStopOpen(false)
          }
        }}
      />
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
