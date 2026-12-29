// Addresses the owner allowed for good: the service's own one as a switch, the others as a list.
import { useState } from 'react'
import { Plus, X } from 'lucide-react'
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
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import {
  isSameVaultCall,
  PELAGO_VAULT_MAX_STANDING_CALLS,
  PELAGO_VAULT_STANDING_METHODS,
  type PelagoVaultStandingCall
} from '../../../../../../shared/ztc-bots/pelago-credential-vault-proxy'
import { readServiceAddress, type VaultServiceState } from './pelago-credential-vault-service-state'

const GRAPHQL_PATH_RE = /(?:^|\/)(?:graphql|gql)(?:\/v\d+)?\/?$/i

export function PelagoCredentialVaultNoAskFields({
  service,
  allowsOtherWrites,
  isReachable,
  onChange
}: {
  service: VaultServiceState
  /** Whether employees may send to other addresses than the service's own at all. */
  allowsOtherWrites: boolean
  isReachable: (address: string) => boolean
  onChange: (patch: Partial<VaultServiceState>) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [isAdding, setIsAdding] = useState(false)
  const [address, setAddress] = useState('')
  const [method, setMethod] = useState<PelagoVaultStandingCall['method']>('POST')
  const main = readServiceAddress(service.address, false)
  const isGraphql = main !== null && GRAPHQL_PATH_RE.test(new URL(main.address).pathname)
  const read = readServiceAddress(address, false)
  const canAdd =
    read !== null &&
    read.problem === null &&
    isReachable(read.address) &&
    service.otherCalls.length < PELAGO_VAULT_MAX_STANDING_CALLS
  const add = (): void => {
    if (!canAdd) {
      return
    }
    const call = { method, address: read.address }
    if (!service.otherCalls.some((other) => isSameVaultCall(other, call))) {
      onChange({ otherCalls: [...service.otherCalls, call] })
    }
    setAddress('')
    setIsAdding(false)
  }
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border/80 bg-muted/15 p-3">
      {service.method === 'GET' || isGraphql ? (
        <p className="text-2xs text-muted-foreground">
          {t('pelago.vault.noAsk.readsNeverAsk', 'Reading never asks you. Sending or changing something asks you once for each matter.')}
        </p>
      ) : (
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <Label htmlFor="vault-no-ask">{t('pelago.vault.noAsk.label', 'Only a query, no need to ask me each time')}</Label>
            <p className="mt-0.5 text-3xs text-muted-foreground">
              {service.isAllowedForGood
                ? t('pelago.vault.noAsk.on', 'Employees use this address without asking. Files, deleting and other addresses still ask you.')
                : t('pelago.vault.noAsk.off', 'Employees ask you once for each matter.')}
            </p>
          </div>
          <Switch
            id="vault-no-ask"
            size="compact"
            checked={service.isAllowedForGood}
            onCheckedChange={(isAllowedForGood) => onChange({ isAllowedForGood })}
          />
        </div>
      )}
      {service.otherCalls.length > 0 ? (
        <ul className="flex flex-col gap-1" aria-label={t('pelago.vault.noAsk.others', 'Other addresses that do not ask')}>
          {service.otherCalls.map((call) => (
            <li key={`${call.method} ${call.address}`} className="flex min-w-0 items-center gap-1.5 text-3xs">
              <span className="min-w-0 flex-1 break-all font-mono text-foreground">
                {call.method} {call.address}
                {isReachable(call.address) ? null : (
                  <span className="ml-1 font-sans text-destructive">
                    {t('pelago.vault.noAsk.dropped', '(website no longer allowed; removed when you save)')}
                  </span>
                )}
              </span>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label={t('pelago.vault.noAsk.remove', 'Ask again about {{address}}', { address: call.address })}
                onClick={() => onChange({ otherCalls: service.otherCalls.filter((other) => other !== call) })}
              >
                <X className="size-3" aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      {isAdding ? (
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <Select
              value={method}
              onValueChange={(value) =>
                setMethod(PELAGO_VAULT_STANDING_METHODS.find((entry) => entry === value) ?? 'POST')
              }
            >
              <SelectTrigger
                size="xs"
                className="w-24"
                aria-label={t('pelago.vault.method.label', 'How it is used')}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PELAGO_VAULT_STANDING_METHODS.map((entry) => (
                  <SelectItem key={entry} value={entry}>
                    {entry}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <div className="min-w-40 flex-1">
              <Input
                variant="code"
                density="compact"
                maxLength={512}
                aria-label={t('pelago.vault.noAsk.addressLabel', 'Address that should not ask')}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                    e.preventDefault()
                    add()
                  }
                }}
                placeholder="https://api.exa.ai/contents"
              />
            </div>
            <Button type="button" size="xs" variant="outline" disabled={!canAdd} onClick={add}>
              {t('pelago.vault.noAsk.add', 'Add')}
            </Button>
          </div>
          {address.trim() && !canAdd ? (
            <p className="text-3xs text-destructive">
              {t('pelago.vault.noAsk.addInvalid', 'Enter a full https:// address on a website this key may be used for.')}
            </p>
          ) : null}
          {allowsOtherWrites ? null : (
            <p className="text-3xs text-muted-foreground">
              {t('pelago.vault.noAsk.needsWrites', 'Employees can use it only when "Allow changes and submissions" is on under More settings.')}
            </p>
          )}
        </div>
      ) : (
        <div>
          <Button type="button" size="xs" variant="ghost" onClick={() => setIsAdding(true)}>
            <Plus className="size-3" aria-hidden />
            {t('pelago.vault.noAsk.addAnother', 'Another address that should not ask')}
          </Button>
        </div>
      )}
    </div>
  )
}
