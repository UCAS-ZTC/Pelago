// Header emergency-stop control for Briefing Home. While stopped, the banner below it says so and resumes.
import { useState } from 'react'
import { Pause } from 'lucide-react'
import { AutomationEmergencyStopConfirmDialog } from '@/components/automations/emergency-stop/AutomationEmergencyStopDialogs'
import type { UseAutomationEmergencyStopResult } from '@/components/automations/emergency-stop/use-automation-emergency-stop'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'

/** The banner explains a stop and holds the one button to resume; the header then offers nothing. */
export function canStopAutomaticRuns({ status }: UseAutomationEmergencyStopResult): boolean {
  return !status?.stopped && !status?.unreadable
}

export function PelagoBriefingEmergencyStopButton({
  controller,
  offline
}: {
  controller: UseAutomationEmergencyStopResult
  offline: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const [stopOpen, setStopOpen] = useState(false)
  const { status, saving, refresh, stopAll } = controller

  return (
    <>
      <Button
        type="button"
        size="xs"
        variant="outline"
        disabled={offline || saving}
        data-pelago-briefing-emergency-stop="running"
        onClick={() => {
          void refresh()
          setStopOpen(true)
        }}
      >
        <Pause className="size-3.5" aria-hidden />
        <span>{t('pelago.briefing.emergencyStop.stopLabel', 'Stop automatic runs')}</span>
      </Button>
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
    </>
  )
}
