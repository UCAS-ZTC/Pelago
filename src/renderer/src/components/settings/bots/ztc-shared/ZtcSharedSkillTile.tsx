// One skill of the Shared Skills Pool card, with a remove button that asks once more and offers to undo.
import { useState } from 'react'
import { Loader2, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { rollbackPelagoAudit } from '@/components/pelago-org/pelago-org-client'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { ZtcSharedSkillSummary } from '../../../../../../shared/ztc-bots/ztc-shared-defaults-schema'
import { removeZtcSharedSkill } from './ztc-shared-bot-client'

export function ZtcSharedSkillTile({
  skill,
  removable,
  onChanged
}: {
  skill: ZtcSharedSkillSummary
  removable: boolean
  onChanged?: () => void | Promise<void>
}): React.JSX.Element {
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

  return (
    <div
      className="flex min-w-0 flex-col gap-1 rounded-lg border border-border/75 bg-muted/20 px-3 py-2.5 pelago-inset-well"
      title={skill.description}
    >
      <div className="flex min-w-0 items-center justify-between gap-2">
        <span className="truncate text-xs font-medium text-foreground">{name}</span>
        {removable && entry ? (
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
        ) : null}
      </div>
      {skill.description ? (
        <p className="line-clamp-2 text-2xs leading-relaxed text-muted-foreground">
          {skill.description}
        </p>
      ) : null}
      <span className="truncate font-mono text-3xs text-muted-foreground/80">{skill.folder}</span>
    </div>
  )
}
