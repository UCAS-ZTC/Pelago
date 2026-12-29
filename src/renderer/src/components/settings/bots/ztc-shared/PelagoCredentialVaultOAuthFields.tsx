// OAuth2 Token Endpoint & advanced field-mapping controls for PelagoCredentialVaultProxyFields (R2-1).
import { useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoVaultOAuth2ClientAuthMethod } from '../../../../../../shared/ztc-bots/pelago-credential-vault-proxy'
import type { VaultProxyFormState } from './PelagoCredentialVaultProxyFields'

export function PelagoCredentialVaultOAuthFields({
  state,
  tokenUrlError,
  invalidHeaderName,
  invalidHeaderPrefix,
  invalidTokenField,
  invalidExpiresField,
  invalidClientIdField,
  invalidClientSecretField,
  onChange
}: {
  state: VaultProxyFormState
  tokenUrlError: string | null
  invalidHeaderName: boolean
  invalidHeaderPrefix: boolean
  invalidTokenField: boolean
  invalidExpiresField: boolean
  invalidClientIdField: boolean
  invalidClientSecretField: boolean
  onChange: (patch: Partial<VaultProxyFormState>) => void
}): React.JSX.Element {
  const t = useTranslate()
  const hasCustomAdvanced = Boolean(
    state.oauth2TokenField ||
      state.oauth2ClientIdField ||
      state.oauth2ClientSecretField ||
      state.oauth2ExpiresInField ||
      state.headerName ||
      state.headerPrefix
  )
  const customPresenceKey = hasCustomAdvanced ? 'custom' : 'default'
  const [toggleState, setToggleState] = useState<{ key: string; open: boolean } | null>(null)
  const showAdvanced =
    toggleState && toggleState.key === customPresenceKey ? toggleState.open : hasCustomAdvanced
  const isRefresh = state.authScheme === 'oauth2_refresh_token'
  const fieldErrMsg = t(
    'pelago.vault.oauthFieldsInvalidError',
    'Use letters, digits, underscores, or dots (e.g. access_token or data.token).'
  )

  return (
    <div className="flex flex-col gap-2 rounded-md border border-border/60 bg-background/50 p-2.5">
      <div className="flex flex-col gap-1">
        <Label htmlFor="vault-oauth-token-url">
          {t('pelago.vault.oauthTokenUrlLabel', 'OAuth2 Token URL (required)')}
        </Label>
        <Input
          id="vault-oauth-token-url"
          variant="code"
          density="compact"
          maxLength={512}
          aria-invalid={Boolean(tokenUrlError)}
          value={state.oauth2TokenUrl}
          onChange={(e) => onChange({ oauth2TokenUrl: e.target.value })}
          placeholder="https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal"
        />
        {tokenUrlError ? (
          <p className="text-3xs text-destructive">{tokenUrlError}</p>
        ) : (
          <p className="text-3xs text-muted-foreground">
            {isRefresh
              ? t(
                  'pelago.vault.oauthRefreshHint',
                  'This computer automatically exchanges your Refresh Token (secondary secret) for short-lived access tokens and refreshes them before expiry.'
                )
              : t(
                  'pelago.vault.oauthClientHint',
                  'This computer automatically exchanges your App ID and Primary Secret for short-lived access tokens and refreshes them before expiry.'
                )}
          </p>
        )}
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1">
          <Label htmlFor="vault-oauth-client-auth">
            {t('pelago.vault.oauthClientAuthLabel', 'Client Credentials Format')}
          </Label>
          <Select
            value={state.oauth2ClientAuthMethod}
            onValueChange={(v) =>
              onChange({ oauth2ClientAuthMethod: v as PelagoVaultOAuth2ClientAuthMethod })
            }
          >
            <SelectTrigger id="vault-oauth-client-auth" className="w-full" size="sm" density="compact">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="basic">
                {t('pelago.vault.oauthAuthBasic', 'HTTP Basic + Form (RFC 6749)')}
              </SelectItem>
              <SelectItem value="body">
                {t('pelago.vault.oauthAuthBody', 'Form Body (x-www-form-urlencoded)')}
              </SelectItem>
              <SelectItem value="json">
                {t('pelago.vault.oauthAuthJson', 'JSON Body (Feishu / Custom API)')}
              </SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="flex min-w-0 flex-col gap-1">
          <Label htmlFor="vault-oauth-scope">
            {t('pelago.vault.oauthScopeLabel', 'Scope (optional)')}
          </Label>
          <Input
            id="vault-oauth-scope"
            variant="code"
            density="compact"
            maxLength={256}
            value={state.oauth2Scope}
            onChange={(e) => onChange({ oauth2Scope: e.target.value })}
            placeholder="read:issues write:docs"
          />
        </div>
      </div>

      <div>
        <Button
          type="button"
          size="xs"
          variant="ghost"
          aria-expanded={showAdvanced}
          onClick={() => setToggleState({ key: customPresenceKey, open: !showAdvanced })}
        >
          {showAdvanced ? (
            <ChevronDown className="size-3" aria-hidden />
          ) : (
            <ChevronRight className="size-3" aria-hidden />
          )}
          <span>{t('pelago.vault.oauthAdvancedToggle', 'Advanced Token & Field Mapping')}</span>
        </Button>
      </div>

      {showAdvanced ? (
        <div className="grid grid-cols-1 gap-2 border-t border-border/50 pt-2 sm:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-1">
            <Label htmlFor="vault-oauth-token-field">
              {t('pelago.vault.oauthTokenFieldLabel', 'Response Token Field')}
            </Label>
            <Input
              id="vault-oauth-token-field"
              variant="code"
              density="compact"
              maxLength={64}
              aria-invalid={invalidTokenField}
              value={state.oauth2TokenField}
              onChange={(e) => onChange({ oauth2TokenField: e.target.value })}
              placeholder="access_token"
            />
            {invalidTokenField ? <p className="text-3xs text-destructive">{fieldErrMsg}</p> : null}
          </div>
          <div className="flex min-w-0 flex-col gap-1">
            <Label htmlFor="vault-oauth-expires-field">
              {t('pelago.vault.oauthExpiresFieldLabel', 'Response Expiry Field')}
            </Label>
            <Input
              id="vault-oauth-expires-field"
              variant="code"
              density="compact"
              maxLength={64}
              aria-invalid={invalidExpiresField}
              value={state.oauth2ExpiresInField}
              onChange={(e) => onChange({ oauth2ExpiresInField: e.target.value })}
              placeholder="expires_in"
            />
            {invalidExpiresField ? <p className="text-3xs text-destructive">{fieldErrMsg}</p> : null}
          </div>
          <div className="flex min-w-0 flex-col gap-1">
            <Label htmlFor="vault-oauth-id-field">
              {t('pelago.vault.oauthClientIdFieldLabel', 'Request ID Field')}
            </Label>
            <Input
              id="vault-oauth-id-field"
              variant="code"
              density="compact"
              maxLength={48}
              aria-invalid={invalidClientIdField}
              value={state.oauth2ClientIdField}
              onChange={(e) => onChange({ oauth2ClientIdField: e.target.value })}
              placeholder="client_id"
            />
            {invalidClientIdField ? <p className="text-3xs text-destructive">{fieldErrMsg}</p> : null}
          </div>
          <div className="flex min-w-0 flex-col gap-1">
            <Label htmlFor="vault-oauth-secret-field">
              {t('pelago.vault.oauthClientSecretFieldLabel', 'Request Secret Field')}
            </Label>
            <Input
              id="vault-oauth-secret-field"
              variant="code"
              density="compact"
              maxLength={48}
              aria-invalid={invalidClientSecretField}
              value={state.oauth2ClientSecretField}
              onChange={(e) => onChange({ oauth2ClientSecretField: e.target.value })}
              placeholder="client_secret"
            />
            {invalidClientSecretField ? <p className="text-3xs text-destructive">{fieldErrMsg}</p> : null}
          </div>
          <div className="flex min-w-0 flex-col gap-1">
            <Label htmlFor="vault-oauth-header-name">
              {t('pelago.vault.oauthHeaderNameLabel', 'Access Token Header (optional)')}
            </Label>
            <Input
              id="vault-oauth-header-name"
              variant="code"
              density="compact"
              maxLength={64}
              aria-invalid={invalidHeaderName}
              value={state.headerName}
              onChange={(e) => onChange({ headerName: e.target.value })}
              placeholder="Authorization"
            />
            {invalidHeaderName ? (
              <p className="text-3xs text-destructive">
                {t(
                  'pelago.vault.invalidHeaderNameError',
                  'Invalid or forbidden custom HTTP header name (use letters, digits, hyphens, or underscores; Host/Cookie are forbidden).'
                )}
              </p>
            ) : null}
          </div>
          <div className="flex min-w-0 flex-col gap-1">
            <Label htmlFor="vault-oauth-header-prefix">
              {t('pelago.vault.oauthHeaderPrefixLabel', 'Access Token Prefix (optional)')}
            </Label>
            <Input
              id="vault-oauth-header-prefix"
              variant="code"
              density="compact"
              maxLength={48}
              aria-invalid={invalidHeaderPrefix}
              value={state.headerPrefix}
              onChange={(e) => onChange({ headerPrefix: e.target.value })}
              placeholder="Bearer "
            />
            {invalidHeaderPrefix ? (
              <p className="text-3xs text-destructive">
                {t(
                  'pelago.vault.invalidHeaderPrefixError',
                  'Header prefix must be at most 48 characters with no control characters.'
                )}
              </p>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  )
}
