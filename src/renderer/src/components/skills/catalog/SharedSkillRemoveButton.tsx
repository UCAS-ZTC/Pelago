// Removes a shared skill: asks once more, and offers to undo.
import { useState } from 'react'
import { Loader2, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { rollbackPelagoAudit } from '@/components/pelago-org/pelago-org-client'
import { removeZtcSharedSkill } from '@/components/settings/bots/ztc-shared/ztc-shared-bot-client'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { ZtcSharedSkillSummary } from '../../../../../shared/ztc-bots/ztc-shared-defaults-schema'

export function SharedSkillRemoveButton({
  skill,
  onChanged
}: {
  skill: ZtcSharedSkillSummary
  onChanged?: () => void | Promise<void>
}): React.JSX.Element | null {
  const t = useTranslate()
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const { entry, name } = skill

  const undo = async (auditId: string): Promise<void> => {
    try {
      await rollbackPelagoAudit(auditId)
      toast.success(t('pelago.skills.sharedRestored', 'Shared skill {{name}} restored', { name }))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
    await onChanged?.()
  }

  const remove = async (): Promise<void> => {
    if (!entry) {
      return
    }
    if (!confirming) {
      setConfirming(true)
      return
    }
    setBusy(true)
    try {
      const { auditId } = await removeZtcSharedSkill(entry)
      toast.success(
        t('pelago.skills.sharedRemoved', 'Shared skill {{name}} removed', { name }),
        auditId
          ? {
              action: {
                label: t('pelago.skills.sharedRemoveUndo', 'Undo'),
                onClick: () => void undo(auditId)
              }
            }
          : undefined
      )
      await onChanged?.()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
    setBusy(false)
    setConfirming(false)
  }

  // A host of an earlier version does not say under which name the skill can be removed.
  return entry ? (
    <Button
      type="button"
      size={confirming ? 'xs' : 'icon-xs'}
      variant={confirming ? 'destructive' : 'ghost'}
      data-ztc-shared-skill-remove={entry}
      disabled={busy}
      aria-label={t('pelago.skills.sharedRemoveAria', 'Remove shared skill {{name}}', { name })}
      onClick={() => void remove()}
      onBlur={() => setConfirming(false)}
    >
      {busy ? (
        <Loader2 className="size-3 animate-spin" aria-hidden="true" />
      ) : (
        <Trash2 className="size-3" aria-hidden="true" />
      )}
      {confirming ? (
        <span>{t('pelago.skills.sharedRemoveConfirm', 'Confirm removal')}</span>
      ) : null}
    </Button>
  ) : null
}
