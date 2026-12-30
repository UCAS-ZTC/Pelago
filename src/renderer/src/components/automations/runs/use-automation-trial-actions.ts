// Shared owner action hook for accepting a finished pre-launch automation trial from Detail or Run Details.
import { useCallback, useState } from 'react'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import type { AutomationHostTarget } from '../hosts/automation-host-client'
import { acceptAutomationTrialForTarget } from '../hosts/automation-trial-merge-client'
import type { AutomationListRow } from '../listing/automation-list-row-identity'

export function useAutomationTrialActions({
  hostTargetFor,
  refresh
}: {
  hostTargetFor: (row: AutomationListRow) => AutomationHostTarget | null
  refresh: () => Promise<void>
}) {
  const [acceptingId, setAcceptingId] = useState<string | null>(null)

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

  return { acceptingId, acceptTrial }
}
