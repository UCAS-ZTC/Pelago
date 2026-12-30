// Shared owner action hook for trial accept/retry/discard and persisted 30-day merge undo.
import { useCallback, useState } from 'react'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import type { AutomationHostTarget } from '../hosts/automation-host-client'
import {
  acceptAutomationTrialForTarget,
  discardAutomationTrialForTarget,
  runAutomationTrialForTarget,
  undoMergeAutomationsForTarget
} from '../hosts/automation-trial-merge-client'
import type { AutomationListRow } from '../listing/automation-list-row-identity'

export type AutomationTrialControls = {
  onAcceptTrial?: () => void
  onRetryTrial?: () => void
  onDiscardTrial?: () => void
  onUndoMerge?: (confirmDiscardEdits: boolean) => void
  isAcceptingTrial?: boolean
  isRetryingTrial?: boolean
  isDiscardingTrial?: boolean
  isUndoingMerge?: boolean
}

export function useAutomationTrialActions({
  hostTargetFor,
  refresh
}: {
  hostTargetFor: (row: AutomationListRow) => AutomationHostTarget | null
  refresh: () => Promise<void>
}) {
  const [acceptingId, setAcceptingId] = useState<string | null>(null)
  const [retryingId, setRetryingId] = useState<string | null>(null)
  const [discardingId, setDiscardingId] = useState<string | null>(null)
  const [undoingMergeId, setUndoingMergeId] = useState<string | null>(null)

  const acceptTrial = useCallback(
    async (row: AutomationListRow): Promise<void> => {
      const target = hostTargetFor(row) ?? { kind: 'local' as const }
      const kind = row.automation.trial?.kind ?? 'new'
      setAcceptingId(row.automation.id)
      try {
        await acceptAutomationTrialForTarget(target, row.automation.id)
        toast.success(
          kind === 'edit'
            ? translate('automations.trial.acceptedEditToast', 'Switched to the new settings.')
            : translate('automations.trial.acceptedNewToast', 'Started on schedule.')
        )
        await refresh()
      } catch (error) {
        toast.error(error instanceof Error ? error.message : String(error))
      } finally {
        setAcceptingId(null)
      }
    },
    [hostTargetFor, refresh]
  )

  const retryTrial = useCallback(
    async (row: AutomationListRow): Promise<void> => {
      const target = hostTargetFor(row) ?? { kind: 'local' as const }
      const kind = row.automation.trial?.kind
      setRetryingId(row.automation.id)
      try {
        await runAutomationTrialForTarget(target, row.automation.id, kind)
        toast.success(translate('automations.trial.restartedToast', 'Started another trial run.'))
        await refresh()
      } catch (error) {
        toast.error(error instanceof Error ? error.message : String(error))
      } finally {
        setRetryingId(null)
      }
    },
    [hostTargetFor, refresh]
  )

  const discardTrial = useCallback(
    async (row: AutomationListRow): Promise<void> => {
      const target = hostTargetFor(row) ?? { kind: 'local' as const }
      const kind = row.automation.trial?.kind ?? 'new'
      setDiscardingId(row.automation.id)
      try {
        await discardAutomationTrialForTarget(target, row.automation.id)
        toast.success(
          kind === 'edit'
            ? translate('automations.trial.discardedEditToast', 'Kept the current settings.')
            : translate(
                'automations.trial.discardedNewToast',
                'Kept paused. You can enable it anytime.'
              )
        )
        await refresh()
      } catch (error) {
        toast.error(error instanceof Error ? error.message : String(error))
      } finally {
        setDiscardingId(null)
      }
    },
    [hostTargetFor, refresh]
  )

  const undoMerge = useCallback(
    async (row: AutomationListRow, confirmDiscardEdits: boolean): Promise<void> => {
      const target = hostTargetFor(row) ?? { kind: 'local' as const }
      const mergeId = row.automation.mergeHistory?.mergeId
      setUndoingMergeId(row.automation.id)
      try {
        await undoMergeAutomationsForTarget(target, {
          ...(mergeId ? { mergeId } : { automationId: row.automation.id }),
          ...(confirmDiscardEdits ? { confirmDiscardEdits: true } : {})
        })
        toast.success(
          translate(
            'automations.duplicates.undoneSuccess',
            'Merge undone. All original tasks and run histories are back.'
          )
        )
        await refresh()
      } catch (error) {
        toast.error(error instanceof Error ? error.message : String(error))
      } finally {
        setUndoingMergeId(null)
      }
    },
    [hostTargetFor, refresh]
  )

  const controlsFor = useCallback(
    (row: AutomationListRow | null): AutomationTrialControls => {
      if (!row) {
        return {}
      }
      return {
        onAcceptTrial: () => void acceptTrial(row),
        onRetryTrial: () => void retryTrial(row),
        onDiscardTrial: () => void discardTrial(row),
        onUndoMerge: (confirmDiscardEdits) => void undoMerge(row, confirmDiscardEdits),
        isAcceptingTrial: acceptingId === row.automation.id,
        isRetryingTrial: retryingId === row.automation.id,
        isDiscardingTrial: discardingId === row.automation.id,
        isUndoingMerge: undoingMergeId === row.automation.id
      }
    },
    [
      acceptTrial,
      acceptingId,
      discardTrial,
      discardingId,
      retryTrial,
      retryingId,
      undoMerge,
      undoingMergeId
    ]
  )

  return {
    acceptingId,
    retryingId,
    discardingId,
    undoingMergeId,
    acceptTrial,
    retryTrial,
    discardTrial,
    undoMerge,
    controlsFor
  }
}
