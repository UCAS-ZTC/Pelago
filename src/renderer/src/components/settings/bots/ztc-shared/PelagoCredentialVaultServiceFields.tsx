// The short way through the vault form: the address of the service and how the key gets there.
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
import {
  PELAGO_VAULT_MAIN_CALL_METHODS,
  type PelagoVaultMainCall
} from '../../../../../../shared/ztc-bots/pelago-credential-vault-proxy'
import type { VaultProxyFormState } from './pelago-credential-vault-proxy-state'
import {
  isSimpleVaultScheme,
  readServiceAddress,
  SIMPLE_VAULT_SCHEMES,
  type VaultServiceState
} from './pelago-credential-vault-service-state'

export function PelagoCredentialVaultAddressFields({
  service,
  proxy,
  isOutsideHosts,
  onAddressChange,
  onMethodChange
}: {
  service: VaultServiceState
  proxy: VaultProxyFormState
  isOutsideHosts: boolean
  onAddressChange: (address: string) => void
  onMethodChange: (method: PelagoVaultMainCall['method']) => void
}): React.JSX.Element {
  const t = useTranslate()
  const read = readServiceAddress(service.address, proxy.allowPrivateNetwork)
  const isEmpty = !service.address.trim()
  const problem =
    isEmpty || !proxy.proxyEnabled
      ? null
      : !read
        ? t('pelago.vault.address.incomplete', 'Enter the full address, such as https://api.exa.ai/search.')
        : read.problem === 'http'
          ? t('pelago.vault.address.needsHttps', 'The address must start with https://, or the key could be read on its way.')
          : read.problem === 'private'
            ? t('pelago.vault.address.isPrivate', 'This is an address in your own network. Turn on "Allow local or LAN addresses" under More settings.')
            : isOutsideHosts
              ? t('pelago.vault.address.outside', 'This website is not in the list of allowed websites under More settings.')
              : null
  const methodLabel = (method: PelagoVaultMainCall['method']): string =>
    method === 'GET'
      ? t('pelago.vault.method.get', 'Read only (GET)')
      : method === 'POST'
        ? t('pelago.vault.method.post', 'Send a request (POST)')
        : t('pelago.vault.method.change', 'Change something ({{method}})', { method })
  const host = read?.host ?? ''
  return (
    <div className="flex flex-col gap-1">
      <div className="grid grid-cols-1 items-end gap-2.5 sm:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1 sm:col-span-2">
          <Label htmlFor="vault-address">{t('pelago.vault.address.label', 'Address of the service')}</Label>
          <Input
            id="vault-address"
            variant="code"
            density="compact"
            maxLength={512}
            aria-invalid={problem !== null}
            aria-describedby="vault-address-note"
            value={service.address}
            onChange={(e) => onAddressChange(e.target.value)}
            placeholder="https://api.exa.ai/search"
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <Label htmlFor="vault-method">{t('pelago.vault.method.label', 'How it is used')}</Label>
          <Select
            value={service.method}
            onValueChange={(value) => {
              const method = PELAGO_VAULT_MAIN_CALL_METHODS.find((entry) => entry === value)
              if (method) {
                onMethodChange(method)
              }
            }}
          >
            <SelectTrigger id="vault-method" className="w-full" size="sm" density="compact">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PELAGO_VAULT_MAIN_CALL_METHODS.map((method) => (
                <SelectItem key={method} value={method}>
                  {methodLabel(method)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <p
        id="vault-address-note"
        className={problem ? 'text-3xs text-destructive' : 'text-3xs text-muted-foreground'}
      >
        {problem ??
          (isEmpty && proxy.proxyEnabled
            ? t('pelago.vault.address.addHint', 'Enter the address employees call. Then you can try it, and they can send to it.')
            : isEmpty
            ? t('pelago.vault.address.emptyHint', 'From the service\u2019s documentation. Leave it empty to only keep an account or password that no employee uses.')
            : read?.query
              ? t('pelago.vault.address.queryHint', 'The part after "?" is not saved; employees fill it in for each request.')
              : service.method === 'GET' || proxy.allowWriteMethods
                ? t('pelago.vault.address.readHint', 'The key goes to {{host}} only. Employees may read other addresses there too.', { host })
                : t('pelago.vault.address.sendHint', 'The key goes to {{host}} only. Employees may send to this address, and read others there.', { host }))}
      </p>
    </div>
  )
}

export function PelagoCredentialVaultKeyWayFields({
  proxy,
  isNameMissing,
  isNameInvalid,
  onChange
}: {
  proxy: VaultProxyFormState
  isNameMissing: boolean
  isNameInvalid: boolean
  onChange: (patch: Partial<VaultProxyFormState>) => void
}): React.JSX.Element {
  const t = useTranslate()
  const isSimple = isSimpleVaultScheme(proxy.authScheme)
  const hasName = proxy.authScheme === 'header' || proxy.authScheme === 'query'
  return (
    <div className="grid grid-cols-1 items-end gap-2.5 sm:grid-cols-2">
      <div className="flex min-w-0 flex-col gap-1">
        <Label htmlFor="vault-key-way">{t('pelago.vault.authSchemeLabel', 'How the key is sent')}</Label>
        <Select
          value={isSimple ? proxy.authScheme : 'other'}
          onValueChange={(value) => {
            const authScheme = SIMPLE_VAULT_SCHEMES.find((scheme) => scheme === value)
            if (authScheme) {
              onChange({ authScheme, headerName: '', headerPrefix: '' })
            }
          }}
        >
          <SelectTrigger id="vault-key-way" className="w-full" size="sm" density="compact">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="bearer">{t('pelago.vault.keyWay.bearer', 'As a Bearer token (most common)')}</SelectItem>
            <SelectItem value="header">{t('pelago.vault.keyWay.header', 'In a header with its own name')}</SelectItem>
            <SelectItem value="query">{t('pelago.vault.keyWay.query', 'In the address')}</SelectItem>
            {isSimple ? null : (
              <SelectItem value="other">{t('pelago.vault.keyWay.other', 'Another way (see More settings)')}</SelectItem>
            )}
          </SelectContent>
        </Select>
      </div>
      {hasName ? (
        <div className="flex min-w-0 flex-col gap-1">
          <Label htmlFor="vault-header-name">
            {proxy.authScheme === 'query'
              ? t('pelago.vault.customQueryLabel', 'Query Parameter Name')
              : t('pelago.vault.customHeaderLabel', 'Header Name')}
          </Label>
          <Input
            id="vault-header-name"
            variant="code"
            density="compact"
            maxLength={64}
            aria-invalid={isNameMissing || isNameInvalid}
            value={proxy.headerName}
            onChange={(e) => onChange({ headerName: e.target.value })}
            placeholder={proxy.authScheme === 'query' ? 'api_key' : 'x-api-key'}
          />
        </div>
      ) : null}
      {hasName && isNameInvalid ? (
        <p className="text-3xs text-destructive sm:col-span-2">
          {proxy.authScheme === 'query'
            ? t('pelago.vault.invalidQueryParamError', 'Invalid query parameter name (use letters, digits, dots, hyphens, or underscores).')
            : t('pelago.vault.invalidHeaderNameError', 'Invalid or forbidden custom HTTP header name (use letters, digits, hyphens, or underscores; Host/Cookie are forbidden).')}
        </p>
      ) : null}
    </div>
  )
}
