// Persisted 30-day "Undo merge" notice inside AutomationDetail, warning before dropping post-merge edits.
import React, { useMemo, useState } from 'react'
import { RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { Automation } from '../../../../../shared/automations/automation-definition'
import {
  automationMergeUndoDaysLeft,
  describePostMergeEdits,
  isAutomationMergeUndoAvailable
} from '../../../../../shared/automations/automation-merge-undo'
import { AutomationUndoMergeDialog } from '../listing/AutomationUndoMergeDialog'

export function AutomationDetailMergeUndoCard({
  automation,
  now,
  isUndoing = false,
  onUndoMerge
}: {
  automation: Automation
  now: number
  isUndoing?: boolean
  onUndoMerge: (confirmDiscardEdits: boolean) => void | Promise<void>
}): React.JSX.Element | null {
  const t = useTranslate()
  const [confirmOpen, setConfirmOpen] = useState(false)
  const available = isAutomationMergeUndoAvailable(automation, now)
  const editedFields = useMemo(
    () => (available ? describePostMergeEdits(automation) : []),
    [available, automation]
  )
  if (!available || !automation.mergeHistory) {
    return null
  }
  const mergedCount = 1 + automation.mergeHistory.removedDuplicates.length
  const days = automationMergeUndoDaysLeft(automation, now)

  const handleClick = (): void => {
    if (editedFields.length > 0) {
      setConfirmOpen(true)
      return
    }
    void onUndoMerge(false)
  }

  return (
    <>
      <div
        data-testid="automation-detail-undo-merge-card"
        className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border/60 bg-muted/40 px-3.5 py-2.5 text-sm text-muted-foreground"
      >
        <span className="min-w-0">
          {t(
            'automations.duplicates.detailUndoNotice',
            'Merged from {{count}} tasks. You can undo this merge within 30 days ({{days}} days left).',
            { count: mergedCount, days }
          )}
        </span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          data-testid="automation-detail-undo-merge-btn"
          disabled={isUndoing}
          onClick={handleClick}
        >
          <RotateCcw className="size-3.5" />
          {t('automations.duplicates.undoMerge', 'Undo')}
        </Button>
      </div>
      <AutomationUndoMergeDialog
        open={confirmOpen}
        editedFields={editedFields}
        isUndoing={isUndoing}
        onOpenChange={(open) => {
          if (!open && !isUndoing) {
            setConfirmOpen(false)
          }
        }}
        onConfirm={() => {
          setConfirmOpen(false)
          void onUndoMerge(true)
        }}
      />
    </>
  )
}
