// Saves one company setting, reads the settings again and tells the owner how it went.
import { useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import { savePelagoGovernanceSettings, type PelagoOrgRpcTarget } from './pelago-org-client'

export function usePelagoOrgSettingSave(
  target: PelagoOrgRpcTarget,
  onSaved: () => Promise<void>
): {
  saving: boolean
  save: (
    patch: Parameters<typeof savePelagoGovernanceSettings>[0],
    successMessage: string
  ) => Promise<void>
} {
  const t = useTranslate()
  const [saving, setSaving] = useState(false)
  const save = async (
    patch: Parameters<typeof savePelagoGovernanceSettings>[0],
    successMessage: string
  ): Promise<void> => {
    setSaving(true)
    await runWithFinally(
      async () => {
        try {
          await savePelagoGovernanceSettings(patch, target)
          await onSaved()
          toast.success(successMessage)
        } catch (err) {
          toast.error(
            err instanceof Error
              ? err.message
              : t('ztc.org.saveFailed', 'Could not save the settings.')
          )
        }
      },
      () => setSaving(false)
    )
  }
  return { saving, save }
}
