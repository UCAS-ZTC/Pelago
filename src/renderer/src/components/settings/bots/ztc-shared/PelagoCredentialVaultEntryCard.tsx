// Single encrypted credential archive entry card with 15s timed reveal and 30s auto-clearing clipboard copy.
import { useEffect, useRef, useState } from 'react'
import {
  Copy,
  Globe,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  Pencil,
  Server,
  Share2,
  Trash2,
  Users
} from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type {
  PelagoCredentialVaultSummary,
  PelagoVaultCategory
} from '../../../../../../shared/ztc-bots/pelago-credential-vault-schema'
import { vaultAccessWords } from './pelago-credential-vault-access-words'
import { vaultCategoryLabel } from './pelago-credential-vault-client'
import { PelagoCredentialVaultProxyStrip } from './PelagoCredentialVaultProxyFields'
import { PelagoCredentialVaultSecrets } from './PelagoCredentialVaultSecrets'
import type { ZtcSharedRuntimeTarget } from './ztc-shared-bot-client'

function CategoryIcon({ category }: { category: PelagoVaultCategory }): React.JSX.Element {
  switch (category) {
    case 'email':
      return <Mail className="size-3.5 text-primary" aria-hidden />
    case 'google_account':
      return <Globe className="size-3.5 text-primary" aria-hidden />
    case 'social_media':
      return <Share2 className="size-3.5 text-primary" aria-hidden />
    case 'dev_service':
      return <Server className="size-3.5 text-primary" aria-hidden />
    case 'other':
      return <KeyRound className="size-3.5 text-primary" aria-hidden />
  }
}

export function PelagoCredentialVaultEntryCard({
  entry,
  deptNameById,
  botNameById,
  target,
  offline,
  onEdit,
  onDelete,
  onActivity
}: {
  entry: PelagoCredentialVaultSummary
  deptNameById: ReadonlyMap<string, string>
  botNameById: ReadonlyMap<string, string>
  target?: ZtcSharedRuntimeTarget
  offline?: boolean
  onEdit: (entry: PelagoCredentialVaultSummary) => void
  onDelete: (entry: PelagoCredentialVaultSummary) => Promise<void>
  onActivity?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [busy, setBusy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const handleCopyLogin = () => {
    const writeText = navigator.clipboard?.writeText
    if (typeof writeText !== 'function') {
      toast.error(t('pelago.vault.copyFailed', 'Copy failed.'))
      return
    }
    void navigator.clipboard
      .writeText(entry.loginIdentifier)
      .then(() => toast.success(t('pelago.vault.loginCopied', 'Account ID copied.')))
      .catch(() => toast.error(t('pelago.vault.copyFailed', 'Copy failed.')))
  }

  const handleConfirmDelete = async () => {
    setBusy(true)
    try { await onDelete(entry) } finally { if (mountedRef.current) { setBusy(false) } }
  }

  const access = vaultAccessWords(entry, { deptNameById, botNameById }, t)

  return (
    <div className="flex min-w-0 flex-col gap-2.5 rounded-xl border border-border bg-card p-3.5 shadow-2xs">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary/10">
            <CategoryIcon category={entry.category} />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="min-w-0 max-w-full truncate text-xs font-semibold text-foreground" title={entry.label}>
                {entry.label}
              </span>
              <Badge variant="secondary">{vaultCategoryLabel(entry.category, t)}</Badge>
              <Badge variant="outline" className="max-w-full">
                {!access.isShared ? (
                  <Lock className="size-2.5 shrink-0" aria-hidden />
                ) : (
                  <Users className="size-2.5 shrink-0" aria-hidden />
                )}
                <span className="truncate">{access.text}</span>
              </Badge>
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-2 text-2xs text-muted-foreground">
              <span className="min-w-0 max-w-full truncate">{entry.serviceName}</span>
              {entry.loginIdentifier ? (
                <>
                  <span>·</span>
                  <button
                    type="button"
                    onClick={handleCopyLogin}
                    className="inline-flex min-w-0 max-w-full items-center gap-1 font-mono text-foreground/90 hover:text-primary"
                    title={t('pelago.vault.copyLoginHint', 'Copy account / client ID')}
                  >
                    <span className="min-w-0 max-w-full truncate">{entry.loginIdentifier}</span>
                    <Copy className="size-2.5 shrink-0 opacity-70" aria-hidden />
                  </button>
                </>
              ) : null}
              {entry.url ? (
                <span className="min-w-0 max-w-full truncate opacity-75" title={entry.url}>
                  {entry.url}
                </span>
              ) : null}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {confirmDelete ? (
            <>
              <Button
                type="button"
                size="xs"
                variant="destructive"
                disabled={offline || busy}
                onClick={() => void handleConfirmDelete()}
              >
                {busy ? (
                  <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden />
                ) : null}
                {t('pelago.vault.confirmDelete', 'Delete')}
              </Button>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                disabled={busy}
                onClick={() => setConfirmDelete(false)}
              >
                {t('ztc.cards.cancel', 'Cancel')}
              </Button>
            </>
          ) : (
            <>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                disabled={offline || busy}
                aria-label={t('pelago.vault.editAria', 'Edit {{name}}', { name: entry.label })}
                onClick={() => onEdit(entry)}
              >
                <Pencil className="size-3.5" aria-hidden />
              </Button>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                disabled={offline || busy}
                aria-label={t('pelago.vault.deleteAria', 'Delete {{name}}', { name: entry.label })}
                onClick={() => setConfirmDelete(true)}
              >
                <Trash2 className="size-3.5" aria-hidden />
              </Button>
            </>
          )}
        </div>
      </div>

      {entry.notesNonSecret ? (
        <p className="break-words text-2xs text-muted-foreground">{entry.notesNonSecret}</p>
      ) : null}

      <PelagoCredentialVaultProxyStrip entry={entry} />

      <PelagoCredentialVaultSecrets
        entry={entry}
        target={target}
        offline={offline || busy}
        onActivity={onActivity}
      />
    </div>
  )
}
