// Confirmation dialog when manually clicking "Run Now" on a task that already has a live run.
import React from 'react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'

export function AutomationOverlapConfirmDialog({
  automationName,
  onCancel,
  onRunAnyway
}: {
  automationName: string | null
  onCancel: () => void
  onRunAnyway: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <Dialog open={automationName !== null} onOpenChange={(open) => !open && onCancel()}>
      <DialogContent surface="panel" className="sm:max-w-md" data-automation-overlap-dialog="">
        <DialogHeader>
          <DialogTitle>
            {t('automations.overlap.dialogTitle', 'This scheduled task is already running')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'automations.overlap.dialogDescription',
              '“{{name}}” already has a run in progress. Starting another one now may repeat work or spend extra cost.',
              { name: automationName ?? '' }
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onCancel}>
            {t('automations.overlap.cancel', 'Cancel')}
          </Button>
          <Button type="button" variant="default" onClick={onRunAnyway}>
            {t('automations.overlap.runAnyway', 'Run another anyway')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
