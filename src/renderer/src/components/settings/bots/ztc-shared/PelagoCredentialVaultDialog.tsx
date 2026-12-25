// Create/edit dialog for Pelago Shared Brain Local Encrypted Credential Vault (strictly non-payment).
import { useRef, useState } from 'react'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../../../shared/bot-types'
import type { PelagoCredentialVaultSummary } from '../../../../../../shared/ztc-bots/pelago-credential-vault-schema'
import type { PelagoDepartmentRecord } from '../../../../../../shared/ztc-bots/pelago-department-schema'
import { PelagoCredentialVaultForm } from './PelagoCredentialVaultForm'
import { usePelagoUnsavedConfirm } from './use-pelago-unsaved-confirm'
import type { ZtcSharedRuntimeTarget } from './ztc-shared-bot-client'

export function PelagoCredentialVaultDialog({
  open,
  editing,
  departments,
  bots,
  target,
  onClose,
  onSaved
}: {
  open: boolean
  editing: PelagoCredentialVaultSummary | null
  departments: readonly PelagoDepartmentRecord[]
  bots: readonly Bot[]
  target?: ZtcSharedRuntimeTarget
  onClose: () => void
  onSaved: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const confirmDiscard = usePelagoUnsavedConfirm()
  const [saving, setSaving] = useState(false)
  const dirtyRef = useRef(false)
  const confirmingRef = useRef(false)

  const requestClose = async () => {
    if (saving || confirmingRef.current) {
      return
    }
    if (!dirtyRef.current) {
      onClose()
      return
    }
    confirmingRef.current = true
    try {
      const ok = await confirmDiscard({
        title: t('pelago.vault.discardTitle', 'Discard unsaved credential changes?'),
        description: t(
          'pelago.vault.discardDesc',
          'Your unsaved credential details and secret fields will be cleared.'
        )
      })
      if (ok) {
        dirtyRef.current = false
        onClose()
      }
    } finally {
      confirmingRef.current = false
    }
  }

  const guardCloseEvent = (event: { preventDefault: () => void }) => {
    if (saving || dirtyRef.current) {
      event.preventDefault()
      void requestClose()
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && void requestClose()}>
      <DialogContent
        surface="panel"
        showCloseButton
        busy={saving}
        onEscapeKeyDown={guardCloseEvent}
        onPointerDownOutside={guardCloseEvent}
        className="flex max-h-[calc(100dvh-2rem)] max-w-xl flex-col overflow-hidden"
      >
        {open ? (
          <PelagoCredentialVaultForm
            key={editing?.id ?? 'new'}
            editing={editing}
            departments={departments}
            bots={bots}
            target={target}
            saving={saving}
            onSavingChange={setSaving}
            onDirtyChange={(dirty) => {
              dirtyRef.current = dirty
            }}
            onRequestClose={() => void requestClose()}
            onForceClose={() => {
              dirtyRef.current = false
              onClose()
            }}
            onSaved={onSaved}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
