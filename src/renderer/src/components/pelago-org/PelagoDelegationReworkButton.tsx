// "Send back" with its small form: what has to change goes to the employee together with the task.
import { useState } from 'react'
import { RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import { countedRevisions } from '../../../../shared/ztc-bots/pelago-delegation-send-back'

export function PelagoDelegationReworkButton({
  item,
  busy,
  size = 'xs',
  onSend
}: {
  item: Pick<PelagoDelegationRecord, 'revisionCount' | 'revisionHistory' | 'resultJson' | 'maxRevisions'>
  busy: boolean
  size?: 'xs' | 'sm'
  /** True once the host took it; the form keeps the words otherwise. */
  onSend: (feedback: string) => Promise<boolean>
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const [feedback, setFeedback] = useState('')
  const changeOpen = (next: boolean): void => {
    setOpen(next)
    if (!next) {
      setFeedback('')
    }
  }
  const send = async (): Promise<void> => {
    if (await onSend(feedback.trim())) {
      changeOpen(false)
    }
  }
  return (
    <Popover open={open} onOpenChange={changeOpen}>
      <PopoverTrigger asChild>
        <Button type="button" size={size} variant="outline" disabled={busy}>
          <RotateCcw className="size-3 shrink-0" aria-hidden />
          <span>{t('ztc.org.delegation.rework', 'Request Rework')}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 max-w-[calc(100vw-2rem)]">
        <div className="flex flex-col gap-2 p-3">
          <div className="text-xs font-semibold text-foreground">
            {t('ztc.org.delegation.reworkTitle', 'Request Rework ({{next}}/{{max}})', {
              next: countedRevisions(item) + 1,
              max: item.maxRevisions
            })}
          </div>
          <Textarea
            rows={3}
            value={feedback}
            onChange={(e) => setFeedback(e.target.value)}
            aria-label={t('ztc.org.delegation.rework', 'Request Rework')}
            placeholder={t(
              'ztc.org.delegation.reworkPlaceholder',
              'Explain what needs revision or what acceptance check failed…'
            )}
          />
          <div className="flex justify-end gap-1.5">
            <Button type="button" size="xs" variant="ghost" onClick={() => changeOpen(false)}>
              {t('ztc.cards.cancel', 'Cancel')}
            </Button>
            <Button
              type="button"
              size="xs"
              disabled={busy || !feedback.trim()}
              onClick={() => void send()}
            >
              {t('ztc.org.delegation.reworkSubmit', 'Send Rework')}
            </Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}
