// Single encrypted credential archive entry card with 15s timed reveal and 30s auto-clearing clipboard copy.
import { useEffect, useRef, useState } from 'react'
import {
  Copy,
  Eye,
  EyeOff,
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
  PelagoCredentialVaultSecretFields,
  PelagoCredentialVaultSummary,
  PelagoVaultCategory
} from '../../../../../../shared/ztc-bots/pelago-credential-vault-schema'
import {
  copyPelagoVaultSecret,
  revealPelagoVaultSecret,
  vaultCategoryLabel
} from './pelago-credential-vault-client'
import { formatPelagoVaultError } from './pelago-credential-vault-errors'
import { PelagoCredentialVaultProxyStrip } from './PelagoCredentialVaultProxyFields'
import type { ZtcSharedRuntimeTarget } from './ztc-shared-bot-client'

const REVEAL_AUTO_HIDE_MS = 15_000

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
  const [revealedState, setRevealedState] = useState<{
    updatedAt: number
    target: ZtcSharedRuntimeTarget | undefined
    secrets: PelagoCredentialVaultSecretFields
  } | null>(null)
  const revealed =
    revealedState && revealedState.updatedAt === entry.updatedAt && revealedState.target === target
      ? revealedState.secrets
      : null
  const [busy, setBusy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const mountedRef = useRef(true)

  const hideNow = () => {
    if (hideTimerRef.current) {
      clearTimeout(hideTimerRef.current)
      hideTimerRef.current = null
    }
    setRevealedState(null)
  }

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (hideTimerRef.current) {
        clearTimeout(hideTimerRef.current)
        hideTimerRef.current = null
      }
    }
  }, [])

  const handleToggleReveal = async () => {
    if (revealed) {
      hideNow()
      return
    }
    setBusy(true)
    try {
      const secrets = await revealPelagoVaultSecret(entry.id, target)
      if (!mountedRef.current) {
        return
      }
      if (hideTimerRef.current) {
        clearTimeout(hideTimerRef.current)
      }
      setRevealedState({ updatedAt: entry.updatedAt, target, secrets })
      onActivity?.()
      hideTimerRef.current = setTimeout(() => {
        if (mountedRef.current) {
          setRevealedState(null)
        }
        hideTimerRef.current = null
      }, REVEAL_AUTO_HIDE_MS)
    } catch (err) {
      if (mountedRef.current) {
        toast.error(
          formatPelagoVaultError(err, t, t('pelago.vault.revealFailed', 'Could not decrypt entry.'))
        )
      }
    } finally {
      if (mountedRef.current) {
        setBusy(false)
      }
    }
  }

  const handleCopyField = async (field: keyof PelagoCredentialVaultSecretFields) => {
    setBusy(true)
    try {
      const res = await copyPelagoVaultSecret(entry.id, field, target)
      if (!res.copied || !res.value) {
        if (mountedRef.current) {
          toast.error(t('pelago.vault.copyEmpty', 'Secret field is empty or unavailable.'))
        }
        return
      }
      onActivity?.()
      const clearAfterMs = res.clearAfterSeconds * 1000
      const writeSecret = window.api?.ui?.writeSecretClipboardText
      let clearsLater = false
      if (writeSecret) {
        const writeResult = await writeSecret(res.value, { clearAfterMs })
        clearsLater = writeResult?.clearsLater === true
      } else {
        await navigator.clipboard.writeText(res.value)
      }
      if (mountedRef.current) {
        toast.success(
          clearsLater
            ? t('pelago.vault.copiedToast', 'Copied to clipboard (auto-clears in {{sec}}s).', {
                sec: res.clearAfterSeconds
              })
            : t(
                'pelago.vault.copiedPlainToast',
                'Copied to clipboard (clear manually when finished).'
              )
        )
      }
    } catch (err) {
      if (mountedRef.current) {
        toast.error(formatPelagoVaultError(err, t, t('pelago.vault.copyFailed', 'Copy failed.')))
      }
    } finally {
      if (mountedRef.current) {
        setBusy(false)
      }
    }
  }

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
    hideNow()
    setBusy(true)
    try { await onDelete(entry) } finally { if (mountedRef.current) { setBusy(false) } }
  }

  const formatAclNames = (ids: readonly string[], nameMap: ReadonlyMap<string, string>) => {
    const shown = ids.slice(0, 2).map((id) => nameMap.get(id) ?? id)
    return ids.length > shown.length ? `${shown.join(', ')} +${ids.length - shown.length}` : shown.join(', ')
  }

  const hasAnySecret = entry.hasSecret || entry.hasSecondarySecret || entry.hasRecoveryNotes
  const hasAuthorizedTargets =
    (entry.visibility === 'departments' && entry.authorizedDepartmentIds.length > 0) ||
    (entry.visibility === 'bots' && entry.authorizedBotIds.length > 0)
  const hasProxyEnabled = Boolean(entry.proxy?.enabled && entry.proxy.allowedHosts.length > 0)
  const aclText =
    entry.visibility === 'departments' && entry.authorizedDepartmentIds.length > 0
      ? hasProxyEnabled
        ? t('pelago.vault.aclDeptsProxy', 'Proxy · {{names}}', {
            names: formatAclNames(entry.authorizedDepartmentIds, deptNameById)
          })
        : t('pelago.vault.aclDepts', 'Meta only · {{names}}', {
            names: formatAclNames(entry.authorizedDepartmentIds, deptNameById)
          })
      : entry.visibility === 'bots' && entry.authorizedBotIds.length > 0
        ? hasProxyEnabled
          ? t('pelago.vault.aclBotsProxy', 'Proxy · {{names}}', {
              names: formatAclNames(entry.authorizedBotIds, botNameById)
            })
          : t('pelago.vault.aclBots', 'Meta only · {{names}}', {
              names: formatAclNames(entry.authorizedBotIds, botNameById)
            })
        : t('pelago.vault.aclOwnerOnly', 'Private (Owner only)')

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
                {!hasAuthorizedTargets ? (
                  <Lock className="size-2.5 shrink-0" aria-hidden />
                ) : (
                  <Users className="size-2.5 shrink-0" aria-hidden />
                )}
                <span className="truncate">{aclText}</span>
              </Badge>
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-2 text-2xs text-muted-foreground">
              <span className="min-w-0 max-w-full truncate">{entry.serviceName}</span>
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

      {hasAnySecret ? (
        <div className="flex flex-col gap-2 rounded-lg border border-border/70 bg-muted/25 px-3 py-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {entry.hasSecret ? (
              <Button
                type="button"
                size="xs"
                variant="secondary"
                disabled={offline || busy}
                onClick={() => void handleCopyField('secretValue')}
              >
                <Copy className="size-3" aria-hidden />
                <span>{t('pelago.vault.copyPassword', 'Copy Secret (30s)')}</span>
              </Button>
            ) : null}
            {entry.hasSecondarySecret ? (
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={offline || busy}
                onClick={() => void handleCopyField('secondarySecret')}
              >
                <Copy className="size-3" aria-hidden />
                <span>{t('pelago.vault.copyToken', 'Copy Token (30s)')}</span>
              </Button>
            ) : null}
            {entry.hasRecoveryNotes ? (
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={offline || busy}
                onClick={() => void handleCopyField('recoveryNotes')}
              >
                <Copy className="size-3" aria-hidden />
                <span>{t('pelago.vault.copyRecoveryNotes', 'Copy 2FA / Note (30s)')}</span>
              </Button>
            ) : null}
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={offline || busy}
              onClick={() => void handleToggleReveal()}
            >
              {revealed ? (
                <EyeOff className="size-3" aria-hidden />
              ) : (
                <Eye className="size-3" aria-hidden />
              )}
              <span>
                {revealed
                  ? t('pelago.vault.hideNow', 'Hide')
                  : t('pelago.vault.revealTimed', 'Reveal (15s)')}
              </span>
            </Button>
          </div>
          {revealed ? (
            <div className="space-y-1 border-t border-border/60 pt-1.5 font-mono text-2xs text-foreground">
              {(
                [
                  [revealed.secretValue, t('pelago.vault.passwordShort', 'Primary Secret')],
                  [revealed.secondarySecret, t('pelago.vault.tokenShort', 'Token')],
                  [revealed.recoveryNotes, t('pelago.vault.recoveryShort', '2FA / Note')]
                ] as const
              ).map(([val, lbl]) =>
                val ? (
                  <div key={lbl} className="break-all">
                    <span className="text-muted-foreground">{lbl}: </span>
                    {val}
                  </div>
                ) : null
              )}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
