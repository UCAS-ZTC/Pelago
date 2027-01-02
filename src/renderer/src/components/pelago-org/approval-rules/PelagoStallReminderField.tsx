// After how many minutes without progress whoever gave a task out is told.
import { useId, useState } from 'react'
import { toast } from 'sonner'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoOrgRpcTarget } from '../pelago-org-client'
import { usePelagoOrgSettingSave } from '../use-pelago-org-setting-save'

export function PelagoStallReminderField({
  target,
  timeoutMinutes,
  disabled = false,
  onSaved
}: {
  target: PelagoOrgRpcTarget
  timeoutMinutes: number
  disabled?: boolean
  onSaved: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const id = useId()
  const { saving, save } = usePelagoOrgSettingSave(target, onSaved)
  const [draft, setDraft] = useState<string | null>(null)
  const [invalid, setInvalid] = useState(false)

  const commit = () => {
    if (draft === null) {
      return
    }
    const trimmed = draft.trim()
    const parsed = Number.parseInt(trimmed, 10)
    if (!/^\d+$/.test(trimmed) || !Number.isFinite(parsed) || parsed < 1 || parsed > 1440) {
      setInvalid(true)
      toast.error(
        t(
          'ztc.org.supervision.timeoutInvalid',
          'The time must be a whole number from 1 to 1440 (minutes).'
        )
      )
      return
    }
    setInvalid(false)
    setDraft(null)
    if (parsed !== timeoutMinutes) {
      void save(
        { defaultDelegationTimeoutMinutes: parsed },
        t('ztc.org.supervision.saved', 'Settings saved.')
      )
    }
  }

  return (
    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
      <div className="min-w-48 flex-1 space-y-0.5">
        <Label htmlFor={id} variant="control">
          {t('ztc.org.supervision.timeoutTitle', 'Reminder without progress')}
        </Label>
        <p id={`${id}-hint`} className="text-xs leading-relaxed text-muted-foreground">
          {t(
            'ztc.org.supervision.timeoutDesc',
            'If an assigned task makes no progress for this long, Pelago tells whoever assigned it once. Applies to tasks assigned from now on. The check uses no model credit.'
          )}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Input
          id={id}
          type="number"
          min={1}
          max={1440}
          density="compact"
          aria-invalid={invalid}
          aria-describedby={`${id}-hint`}
          value={draft ?? String(timeoutMinutes)}
          disabled={disabled || saving}
          className="w-20"
          onChange={(event) => {
            setInvalid(false)
            setDraft(event.target.value)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              commit()
            }
          }}
          onBlur={commit}
        />
        <span className="text-xs text-muted-foreground">
          {t('pelago.approvalRules.minutes', 'minutes')}
        </span>
      </div>
    </div>
  )
}
