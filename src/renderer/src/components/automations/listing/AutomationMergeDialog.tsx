// Confirmation dialog previewing duplicate scheduled tasks, the kept task name, and merged times.
import React from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type { AutomationDuplicateGroup } from '../../../../../shared/automations/automation-duplicates'
import { formatUiAutomationSchedule } from '../details/automation-schedule-label'

export function AutomationMergeDialog({
  group,
  isMerging,
  onOpenChange,
  onConfirm
}: {
  group: AutomationDuplicateGroup | null
  isMerging: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: (group: AutomationDuplicateGroup) => void
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const combinedRrule = group?.canMerge ? group.combinedRrule : null
  const primary = group?.automations[0] ?? null
  const hasDifferingNames = Boolean(
    group && new Set(group.automations.map((entry) => entry.name.trim())).size > 1
  )

  return (
    <Dialog open={group !== null} onOpenChange={onOpenChange}>
      <DialogContent surface="panel" className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {t('automations.duplicates.dialogTitle', 'Merge into one scheduled task?')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'automations.duplicates.dialogDescription',
              'These tasks will be combined into one. All past run history will be kept on the merged task, and you can undo this merge within 30 days.'
            )}
          </DialogDescription>
        </DialogHeader>

        {group && combinedRrule && primary ? (
          <div className="flex flex-col gap-3 py-1 text-sm">
            <div className="rounded-md border border-border/60 bg-muted/40 px-3 py-2">
              <div className="text-xs font-medium text-muted-foreground">
                {t('automations.duplicates.mergedScheduleLabel', 'Merged schedule')}
              </div>
              <div className="mt-0.5 font-medium text-foreground" data-testid="merge-preview-schedule">
                {formatUiAutomationSchedule(combinedRrule, t, intlLocale)}
              </div>
              {hasDifferingNames ? (
                <div
                  className="mt-1 text-xs text-muted-foreground"
                  data-testid="merge-preview-kept-name"
                >
                  {t(
                    'automations.duplicates.keptNameNote',
                    'Name kept after merge: {{name}}',
                    { name: primary.name }
                  )}
                </div>
              ) : null}
            </div>
            <div>
              <div className="mb-1.5 text-xs font-medium text-muted-foreground">
                {t('automations.duplicates.tasksIncludedLabel', 'Tasks to merge')}
              </div>
              <ul className="flex flex-col gap-1.5 rounded-md border border-border/60 p-2.5">
                {group.automations.map((automation, index) => (
                  <li
                    key={automation.id}
                    className="flex items-center justify-between gap-3 text-xs"
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate font-medium text-foreground">
                        {automation.name}
                      </span>
                      {index === 0 && hasDifferingNames ? (
                        <Badge variant="secondary" className="shrink-0">
                          {t('automations.duplicates.keptBadge', 'Name kept')}
                        </Badge>
                      ) : null}
                    </span>
                    <span className="shrink-0 text-muted-foreground">
                      {formatUiAutomationSchedule(automation.rrule, t, intlLocale)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        ) : null}

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={isMerging}
            onClick={() => onOpenChange(false)}
          >
            {t('auto.components.automations.AutomationEditorDialog.fb1896a5e7', 'Cancel')}
          </Button>
          <Button
            type="button"
            data-testid="confirm-merge-automations"
            disabled={isMerging || !group || !combinedRrule}
            onClick={() => group && onConfirm(group)}
          >
            {t('automations.duplicates.confirmMerge', 'Merge into one')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
