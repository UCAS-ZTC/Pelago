// The foot of "Add a tool": the employee who can do it instead, and the two buttons.
import { Loader2 } from 'lucide-react'
import { BotAvatar } from '@/components/bots/BotAvatar'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../../../../shared/bot-types'

export function AddToolFooter({
  contact,
  isHandingOver,
  isSaving,
  busy,
  canSave,
  onHandOver,
  onCancel
}: {
  contact: Bot | null
  isHandingOver: boolean
  isSaving: boolean
  busy: boolean
  canSave: boolean
  onHandOver: () => void
  onCancel: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <>
      {contact ? (
        <div className="mr-auto flex min-w-0 items-center gap-2">
          <BotAvatar bot={contact} className="size-6 rounded-full" />
          <Button type="button" variant="link" size="inline" disabled={busy} onClick={onHandOver}>
            {isHandingOver ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : null}
            <span className="truncate">
              {t('pelago.companyTool.handOver.button', 'Leave it to {{name}}', { name: contact.name })}
            </span>
          </Button>
        </div>
      ) : null}
      <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
        {t('ztc.cards.cancel', 'Cancel')}
      </Button>
      <Button type="submit" disabled={!canSave || busy}>
        {isSaving ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : null}
        {isSaving
          ? t('pelago.companyTool.saving', 'Saving and trying\u2026')
          : t('pelago.companyTool.save', 'Save and try once')}
      </Button>
    </>
  )
}
