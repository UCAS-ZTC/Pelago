// "Add a tool": paste what the vendor handed out, look at what it was taken for, save it and try it once.
import { useRef, useState } from 'react'
import type { OnlineService } from '@/components/tools-page/online-service-rows'
import { useToolsDepartments } from '@/components/tools-page/use-tools-vault'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import { ownBotHost } from '@/lib/bot-hosts'
import type { PelagoCredentialVaultSummary } from '../../../../../../../shared/ztc-bots/pelago-credential-vault-schema'
import { usePelagoUnsavedConfirm } from '../use-pelago-unsaved-confirm'
import { AddCompanyToolForm, type AddToolChoice } from './AddCompanyToolForm'

export function AddCompanyToolDialog({
  open,
  server = null,
  online,
  initialText,
  onClose,
  onSaved,
  onChoose
}: {
  open: boolean
  /** A saved server to change; without it something new is added. */
  server?: PelagoCredentialVaultSummary | null
  online?: readonly OnlineService[]
  /** Stands in the box from the start. */
  initialText?: string
  onClose: () => void
  onSaved: () => void | Promise<void>
  /** Goes on to what the owner fills in by hand. */
  onChoose: (choice: AddToolChoice) => void
}): React.JSX.Element {
  const t = useTranslate()
  const confirmDiscard = usePelagoUnsavedConfirm()
  const { hostId, target } = ownBotHost()
  const bots = useBots(open).filter((bot) => bot.hostId === hostId)
  const departments = useToolsDepartments(target, open)
  const [busy, setBusy] = useState(false)
  const isDirty = useRef(false)
  const isAsking = useRef(false)

  const close = (): void => {
    isDirty.current = false
    onClose()
  }
  /** Closes, after a question where something would be lost; `then` only when it closed. */
  const requestClose = async (then?: () => void): Promise<void> => {
    if (busy || isAsking.current) {
      return
    }
    if (!isDirty.current) {
      close()
      then?.()
      return
    }
    isAsking.current = true
    const ok = await confirmDiscard({
      title: t('pelago.companyTool.discardTitle', 'Close without saving?'),
      description: t('pelago.companyTool.discardDesc', 'What you pasted is not stored anywhere yet.')
    }).finally(() => {
      isAsking.current = false
    })
    if (ok) {
      close()
      then?.()
    }
  }
  const guardClose = (event: { preventDefault: () => void }): void => {
    if (busy || isDirty.current) {
      event.preventDefault()
      void requestClose()
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && void requestClose()}>
      <DialogContent
        surface="panel"
        showCloseButton
        busy={busy}
        onEscapeKeyDown={guardClose}
        onPointerDownOutside={guardClose}
        className="flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden sm:max-w-[37.625rem]"
      >
        {open ? (
          <AddCompanyToolForm
            key={server?.id ?? 'new'}
            server={server}
            online={online}
            initialText={initialText}
            bots={bots}
            departments={departments}
            onBusyChange={setBusy}
            onDirtyChange={(dirty) => {
              isDirty.current = dirty
            }}
            onRequestClose={() => void requestClose()}
            onClose={close}
            onSaved={onSaved}
            onChoose={(choice) => void requestClose(() => onChoose(choice))}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
