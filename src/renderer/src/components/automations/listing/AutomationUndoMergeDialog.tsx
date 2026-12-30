// Confirmation dialog shown before undoing a merge when the merged task was edited afterwards.
import React from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import type { AutomationPostMergeEditedField } from '../../../../../shared/automations/automation-merge-undo'

function editedFieldLabel(field: AutomationPostMergeEditedField, t: Translate): string {
  switch (field) {
    case 'name':
      return t('automations.duplicates.editedField.name', 'name')
    case 'prompt':
      return t('automations.duplicates.editedField.prompt', 'instructions')
    case 'schedule':
      return t('automations.duplicates.editedField.schedule', 'schedule times')
    case 'limits':
      return t('automations.duplicates.editedField.limits', 'cost or time limits')
    case 'timezone':
      return t('automations.duplicates.editedField.timezone', 'timezone')
    case 'resultsTo':
      return t('automations.duplicates.editedField.resultsTo', 'where results go')
    case 'enabled':
      return t('automations.duplicates.editedField.enabled', 'enabled status')
    case 'other':
      return t('automations.duplicates.editedField.other', 'other settings')
  }
}

export function AutomationUndoMergeDialog({
  open,
  editedFields,
  isUndoing,
  onOpenChange,
  onConfirm
}: {
  open: boolean
  editedFields: readonly AutomationPostMergeEditedField[]
  isUndoing: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const fieldsText = editedFields.map((field) => editedFieldLabel(field, t)).join(', ')

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent surface="panel" className="max-w-md" data-testid="automation-undo-merge-dialog">
        <DialogHeader>
          <DialogTitle>
            {t(
              'automations.duplicates.undoConfirmTitle',
              'Undo merge and discard later edits?'
            )}
          </DialogTitle>
          <DialogDescription>
            {t(
              'automations.duplicates.undoConfirmDescription',
              'This task was edited after you merged it. Undoing will restore the original tasks, drop these later edits ({{fields}}), and keep runs that happened after the merge on the main task.',
              { fields: fieldsText }
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={isUndoing}
            onClick={() => onOpenChange(false)}
          >
            {t('auto.components.automations.AutomationEditorDialog.fb1896a5e7', 'Cancel')}
          </Button>
          <Button
            type="button"
            variant="destructive"
            data-testid="confirm-undo-merge-discard"
            disabled={isUndoing}
            onClick={onConfirm}
          >
            {t('automations.duplicates.confirmUndoDiscard', 'Undo merge anyway')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
