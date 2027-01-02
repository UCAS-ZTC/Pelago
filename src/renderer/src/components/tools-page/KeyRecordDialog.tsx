// What was done with the saved keys, the newest forty: saved, changed, shown, copied, used. No key stands in it, and
// uses of tool services without a saved key do not either, which is why it is the record of the keys.
import { useCallback, useEffect, useRef, useState } from 'react'
import { PelagoCredentialVaultAuditCard } from '@/components/settings/bots/ztc-shared/PelagoCredentialVaultAuditCard'
import { listPelagoVaultAudit } from '@/components/settings/bots/ztc-shared/pelago-credential-vault-client'
import { formatPelagoVaultError } from '@/components/settings/bots/ztc-shared/pelago-credential-vault-errors'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoCredentialVaultAuditEntry } from '../../../../shared/ztc-bots/pelago-credential-vault-schema'

const SHOWN = 40

export function KeyRecordDialog({ onClose }: { onClose: () => void }): React.JSX.Element {
  const t = useTranslate()
  const [read, setRead] = useState<{
    audits: readonly PelagoCredentialVaultAuditEntry[]
    error: string | null
    isLoading: boolean
  }>({ audits: [], error: null, isLoading: true })
  const turn = useRef(0)
  const load = useCallback(async (): Promise<void> => {
    const mine = ++turn.current
    setRead((now) => ({ ...now, error: null, isLoading: true }))
    try {
      const { audits } = await listPelagoVaultAudit(SHOWN)
      if (mine === turn.current) {
        setRead({ audits, error: null, isLoading: false })
      }
    } catch (error) {
      if (mine === turn.current) {
        const words = formatPelagoVaultError(
          error,
          t,
          t('pelago.vault.auditLoadFailed', 'Could not load activity log.')
        )
        setRead((now) => ({ ...now, error: words, isLoading: false }))
      }
    }
  }, [t])
  useEffect(() => void load(), [load])
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent showCloseButton aria-describedby={undefined} className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t('pelago.tools.keyRecord', 'Key record')}</DialogTitle>
        </DialogHeader>
        <PelagoCredentialVaultAuditCard
          audits={read.audits}
          loading={read.isLoading}
          error={read.error}
          onRetry={() => void load()}
        />
      </DialogContent>
    </Dialog>
  )
}
