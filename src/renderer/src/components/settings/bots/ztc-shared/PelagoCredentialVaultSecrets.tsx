// The secret fields of one entry: copied for 30 seconds or shown for 15, by the owner alone.
import { useEffect, useRef, useState } from 'react'
import { Copy, Eye, EyeOff } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type {
  PelagoCredentialVaultSecretFields,
  PelagoCredentialVaultSummary
} from '../../../../../../shared/ztc-bots/pelago-credential-vault-schema'
import { copyPelagoVaultSecret, revealPelagoVaultSecret } from './pelago-credential-vault-client'
import { formatPelagoVaultError } from './pelago-credential-vault-errors'
import type { ZtcSharedRuntimeTarget } from './ztc-shared-bot-client'

const REVEAL_AUTO_HIDE_MS = 15_000

export function PelagoCredentialVaultSecrets({
  entry,
  target,
  offline,
  onActivity
}: {
  entry: PelagoCredentialVaultSummary
  target?: ZtcSharedRuntimeTarget
  offline?: boolean
  onActivity?: () => void
}): React.JSX.Element | null {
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

  if (!entry.hasSecret && !entry.hasSecondarySecret && !entry.hasRecoveryNotes) {
    return null
  }
  return (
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
  )
}
