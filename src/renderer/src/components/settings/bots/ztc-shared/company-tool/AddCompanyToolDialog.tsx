// "Add a tool": paste what the vendor handed out, look at what it was taken for, save it and try it once.
import { useEffect, useRef, useState } from 'react'
import { fetchPelagoOrgState } from '@/components/pelago-org/pelago-org-client'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import { ownBotHost } from '@/lib/bot-hosts'
import type { PelagoCredentialVaultSummary } from '../../../../../../../shared/ztc-bots/pelago-credential-vault-schema'
import type { PelagoDepartmentRecord } from '../../../../../../../shared/ztc-bots/pelago-department-schema'
import { usePelagoUnsavedConfirm } from '../use-pelago-unsaved-confirm'
import { AddCompanyToolForm } from './AddCompanyToolForm'

export function AddCompanyToolDialog({
  open,
  server = null,
  onClose,
  onSaved,
  onFillInMyself
}: {
  open: boolean
  /** A saved server to change; without it something new is added. */
  server?: PelagoCredentialVaultSummary | null
  onClose: () => void
  onSaved: () => void | Promise<void>
  /** Opens the long form. */
  onFillInMyself: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const confirmDiscard = usePelagoUnsavedConfirm()
  const { hostId, target } = ownBotHost()
  const bots = useBots(open).filter((bot) => bot.hostId === hostId)
  const [departments, setDepartments] = useState<readonly PelagoDepartmentRecord[]>([])
  const [busy, setBusy] = useState(false)
  const isDirty = useRef(false)
  const isAsking = useRef(false)

  useEffect(() => {
    if (!open) {
      return
    }
    let isLive = true
    // Without it only the choice of departments stays empty.
    fetchPelagoOrgState(target).then(
      (state) => isLive && setDepartments(state.departments ?? []),
      () => undefined
    )
    return () => {
      isLive = false
    }
  }, [open, target])

  const close = (): void => {
    isDirty.current = false
    onClose()
  }
  const requestClose = async (): Promise<void> => {
    if (busy || isAsking.current) {
      return
    }
    if (!isDirty.current) {
      close()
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
        className="flex max-h-[calc(100dvh-2rem)] max-w-xl flex-col overflow-hidden"
      >
        {open ? (
          <AddCompanyToolForm
            key={server?.id ?? 'new'}
            server={server}
            bots={bots}
            departments={departments}
            onBusyChange={setBusy}
            onDirtyChange={(dirty) => {
              isDirty.current = dirty
            }}
            onRequestClose={() => void requestClose()}
            onClose={close}
            onSaved={onSaved}
            onFillInMyself={() => {
              close()
              onFillInMyself()
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
