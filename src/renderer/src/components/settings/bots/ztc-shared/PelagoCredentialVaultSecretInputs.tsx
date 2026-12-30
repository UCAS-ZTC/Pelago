// Encrypted secret inputs of the vault form: the key everybody needs, and the rest under "More settings".
import { Eye, EyeOff } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { PelagoVaultAuthScheme } from '../../../../../../shared/ztc-bots/pelago-credential-vault-proxy'

type SecretFieldProps = {
  value: string
  isSaved: boolean
  isCleared: boolean
  isShown: boolean
  onChange: (value: string) => void
  onToggleClear: () => void
}

function SecretField({
  id,
  label,
  placeholder,
  action,
  value,
  isSaved,
  isCleared,
  isShown,
  onChange,
  onToggleClear
}: SecretFieldProps & {
  id: string
  label: string
  placeholder: string
  action?: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Label htmlFor={id}>{label}</Label>
        <span className="flex items-center gap-2">
          {isSaved ? (
            <button
              type="button"
              onClick={onToggleClear}
              className={cn(
                'text-3xs underline-offset-2 hover:underline',
                isCleared ? 'font-medium text-destructive' : 'text-muted-foreground'
              )}
            >
              {isCleared
                ? t('pelago.vault.willClearSecret', 'Will clear on save (undo)')
                : t('pelago.vault.clearSavedSecret', 'Clear saved value')}
            </button>
          ) : null}
          {action}
        </span>
      </div>
      <Input
        id={id}
        type={isShown ? 'text' : 'password'}
        autoComplete="new-password"
        density="compact"
        disabled={isCleared}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={
          isCleared
            ? t('pelago.vault.willClearPlaceholder', 'Saved value will be cleared on save')
            : isSaved
              ? t('pelago.vault.keepExisting', 'Leave blank to keep existing encrypted value')
              : placeholder
        }
      />
    </div>
  )
}

export function PelagoCredentialVaultKeyInput({
  authScheme,
  onToggleShown,
  ...field
}: SecretFieldProps & {
  authScheme: PelagoVaultAuthScheme | null
  onToggleShown: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const label =
    authScheme === 'oauth2_client_credentials'
      ? t('pelago.vault.secretOAuthClientLabel', 'Client Secret / App Secret')
      : authScheme === 'oauth2_refresh_token'
        ? t('pelago.vault.secretOAuthClientOptLabel', 'Client Secret (optional for public clients)')
        : authScheme === 'dual_header'
          ? t('pelago.vault.secretDualPrimaryLabel', 'Primary Key / Secret (required)')
          : t('pelago.vault.passwordLabel', 'API Key / Token / Password')
  return (
    <div className="flex flex-col gap-1">
      <SecretField
        id="vault-secret"
        label={label}
        placeholder={t('pelago.vault.passwordPlaceholder', 'Enter API token, App Secret, or password')}
        action={
          <Button type="button" size="xs" variant="ghost" onClick={onToggleShown}>
            {field.isShown ? <EyeOff className="size-3" aria-hidden /> : <Eye className="size-3" aria-hidden />}
            {field.isShown ? t('pelago.vault.hide', 'Hide') : t('pelago.vault.show', 'Show')}
          </Button>
        }
        {...field}
      />
      <p className="text-3xs text-muted-foreground">
        {t('pelago.vault.keyHint', 'Stays encrypted on this computer. Employees and the AI model never see it.')}
      </p>
    </div>
  )
}

export function PelagoCredentialVaultOtherSecrets({
  authScheme,
  secondary,
  recovery
}: {
  authScheme: PelagoVaultAuthScheme | null
  secondary: SecretFieldProps
  recovery: SecretFieldProps
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <>
      <SecretField
        id="vault-secondary"
        label={
          authScheme === 'oauth2_refresh_token'
            ? t('pelago.vault.secretOAuthRefreshLabel', 'OAuth2 Refresh Token (required)')
            : authScheme === 'dual_header'
              ? t('pelago.vault.secretDualSecondaryLabel', 'Secondary Key / Secret (required)')
              : t('pelago.vault.secondaryLabel', 'Secondary Token / API Secret (optional)')
        }
        placeholder={t('pelago.vault.secondaryPlaceholder', 'Optional secondary API secret or OAuth refresh token')}
        {...secondary}
      />
      <SecretField
        id="vault-recovery"
        label={t('pelago.vault.recoveryLabel', '2FA / Recovery Note (optional, non-financial)')}
        placeholder={t('pelago.vault.recoveryPlaceholder', 'e.g. Authenticator app on phone')}
        {...recovery}
      />
    </>
  )
}
