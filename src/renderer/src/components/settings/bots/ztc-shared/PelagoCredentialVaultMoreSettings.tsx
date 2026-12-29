// "More settings" of the vault form: everything a service with one key does not need.
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import {
  PELAGO_VAULT_CATEGORIES,
  type PelagoVaultCategory
} from '../../../../../../shared/ztc-bots/pelago-credential-vault-guard'
import { vaultCategoryLabel } from './pelago-credential-vault-client'

export type VaultEntryDetails = {
  category: PelagoVaultCategory
  serviceName: string
  loginIdentifier: string
  url: string
  notesNonSecret: string
}

export function PelagoCredentialVaultMoreSettings({
  details,
  isOAuth,
  urlInvalid,
  otherSecrets,
  onChange
}: {
  details: VaultEntryDetails
  isOAuth: boolean
  urlInvalid: boolean
  otherSecrets: React.ReactNode
  onChange: (patch: Partial<VaultEntryDetails>) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <>
      <div className="grid grid-cols-1 items-end gap-2.5 sm:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1">
          <Label htmlFor="vault-category">{t('pelago.vault.categoryLabel', 'Category')}</Label>
          <Select
            value={details.category}
            onValueChange={(value) => {
              const category = PELAGO_VAULT_CATEGORIES.find((entry) => entry === value)
              if (category) {
                onChange({ category })
              }
            }}
          >
            <SelectTrigger id="vault-category" className="w-full" size="sm" density="compact">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PELAGO_VAULT_CATEGORIES.map((cat) => (
                <SelectItem key={cat} value={cat}>
                  {vaultCategoryLabel(cat, t)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <Label htmlFor="vault-service">{t('pelago.vault.serviceLabel', 'Platform / Service')}</Label>
          <Input
            id="vault-service"
            density="compact"
            maxLength={80}
            value={details.serviceName}
            onChange={(e) => onChange({ serviceName: e.target.value })}
            placeholder={t('pelago.vault.servicePlaceholder', 'e.g. GitHub / Linear / Notion / Feishu')}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <Label htmlFor="vault-login">
            {isOAuth
              ? t('pelago.vault.oauthClientIdLabel', 'Client ID / App ID')
              : t('pelago.vault.loginOptionalLabel', 'Account / App ID (if there is one)')}
          </Label>
          <Input
            id="vault-login"
            density="compact"
            maxLength={160}
            value={details.loginIdentifier}
            onChange={(e) => onChange({ loginIdentifier: e.target.value })}
            placeholder={isOAuth ? 'cli_a1b2c3d4e5' : t('pelago.vault.loginPlaceholder', 'e.g. github-bot or cli_app_id')}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <Label htmlFor="vault-url">{t('pelago.vault.urlLabel', 'API Base / Service URL (optional)')}</Label>
          <Input
            id="vault-url"
            density="compact"
            maxLength={512}
            aria-invalid={urlInvalid}
            value={details.url}
            onChange={(e) => onChange({ url: e.target.value })}
            placeholder="https://api.github.com"
          />
        </div>
      </div>
      {urlInvalid ? (
        <p className="text-3xs text-destructive">
          {t('pelago.vault.invalidUrlError', 'Service URL must start with http:// or https:// without embedded credentials.')}
        </p>
      ) : null}
      {otherSecrets}
      <div className="flex flex-col gap-1">
        <Label htmlFor="vault-notes">{t('pelago.vault.privateNotesLabel', 'Note for yourself (employees do not see it)')}</Label>
        <Textarea
          id="vault-notes"
          rows={2}
          maxLength={1000}
          value={details.notesNonSecret}
          onChange={(e) => onChange({ notesNonSecret: e.target.value })}
          placeholder={t('pelago.vault.notesPlaceholder', 'e.g. Read-only issue tracking token for engineering')}
        />
      </div>
    </>
  )
}
