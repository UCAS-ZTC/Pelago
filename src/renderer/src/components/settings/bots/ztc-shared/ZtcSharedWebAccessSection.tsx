// Company-wide controlled web search & webpage reader policy card inside Shared Brain -> Defaults.
import React, { useMemo, useState } from 'react'
import { Globe } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { SettingsSwitchRow } from '@/components/settings/form-controls/SettingsFormControls'
import { useTranslate } from '@/i18n/use-translate'
import {
  parseWebDomainsWithInvalid,
  sameNormalizedWebDomains
} from '../../../../../../shared/ztc-bots/pelago-web-access-policy'
import type { ZtcSharedBotDefaults } from '../../../../../../shared/ztc-bots/ztc-shared-defaults-schema'
import { ZtcSharedWebSearchProviderFields } from './ZtcSharedWebSearchProviderFields'
import { ZtcSharedControlledBrowserCard } from './ZtcSharedControlledBrowserCard'

type Props = {
  defaults: ZtcSharedBotDefaults
  frameless?: boolean
  disabled: boolean
  isLocalHost?: boolean
  onPatch: (updates: Partial<ZtcSharedBotDefaults>) => Promise<boolean>
}

export function ZtcSharedWebAccessSection({
  defaults,
  frameless = false,
  disabled,
  isLocalHost = true,
  onPatch
}: Props): React.JSX.Element {
  const t = useTranslate()
  const savedAllowedText = useMemo(
    () => (defaults.webAccessAllowedDomains ?? []).join(', '),
    [defaults.webAccessAllowedDomains]
  )
  const savedBlockedText = useMemo(
    () => (defaults.webAccessBlockedDomains ?? []).join(', '),
    [defaults.webAccessBlockedDomains]
  )
  const [allowedDraft, setAllowedDraft] = useState<string | null>(null)
  const [blockedDraft, setBlockedDraft] = useState<string | null>(null)

  const currentAllowedText = allowedDraft ?? savedAllowedText
  const currentBlockedText = blockedDraft ?? savedBlockedText
  const parsedAllowed = useMemo(
    () => parseWebDomainsWithInvalid(currentAllowedText),
    [currentAllowedText]
  )
  const parsedBlocked = useMemo(
    () => parseWebDomainsWithInvalid(currentBlockedText),
    [currentBlockedText]
  )
  const invalidTokens = useMemo(
    () => [...parsedAllowed.invalid, ...parsedBlocked.invalid],
    [parsedAllowed.invalid, parsedBlocked.invalid]
  )
  const hasDraftChange =
    currentAllowedText !== savedAllowedText || currentBlockedText !== savedBlockedText
  const domainsChanged =
    !sameNormalizedWebDomains(parsedAllowed.valid, defaults.webAccessAllowedDomains) ||
    !sameNormalizedWebDomains(parsedBlocked.valid, defaults.webAccessBlockedDomains)
  // Block saving when user typed invalid tokens (prevents silently converting an allowlist into allow-all).
  const canSave = domainsChanged && invalidTokens.length === 0

  const handleSaveDomains = async (): Promise<void> => {
    if (!canSave) {
      return
    }
    const ok = await onPatch({
      webAccessAllowedDomains: parsedAllowed.valid,
      webAccessBlockedDomains: parsedBlocked.valid
    })
    if (ok) {
      setAllowedDraft(null)
      setBlockedDraft(null)
    }
  }

  return (
    <div
      data-pelago-web-access-section=""
      className={
        frameless
          ? 'space-y-3 rounded-xl border border-border bg-card p-4 pelago-surface-card'
          : 'space-y-3 py-4'
      }
    >
      <div className="flex items-center gap-2">
        <Globe className="size-3.5 shrink-0 text-primary" aria-hidden />
        <h3 className="text-2xs font-semibold tracking-wider text-muted-foreground uppercase">
          {t('pelago.webAccess.sectionTitle', 'Controlled Web Research (Built-in Employees)')}
        </h3>
      </div>

      <SettingsSwitchRow
        className="gap-x-8 py-1"
        label={t(
          'pelago.webAccess.companyDefaultLabel',
          'Enable controlled web search & webpage reading by default'
        )}
        description={t(
          'pelago.webAccess.companyDefaultDesc',
          'Built-in employees can search public info and read webpages with zero external plugins. Localhost/intranet/metadata IPs are always blocked, content is injection-fenced, and Strict Mode (C) gates outbound requests for Founder approval.'
        )}
        checked={defaults.defaultWebAccessEnabled !== false}
        disabled={disabled}
        onChange={() =>
          void onPatch({ defaultWebAccessEnabled: defaults.defaultWebAccessEnabled === false })
        }
      />

      <div className="grid grid-cols-1 gap-3 @[52rem]/team-pane:grid-cols-2">
        <label className="min-w-0 space-y-1">
          <span className="block text-xs font-medium text-foreground">
            {t('pelago.webAccess.allowedDomainsLabel', 'Allowed domains (optional allowlist)')}
          </span>
          <Input
            value={currentAllowedText}
            disabled={disabled}
            onChange={(event) => setAllowedDraft(event.target.value)}
            placeholder={t(
              'pelago.webAccess.allowedDomainsPlaceholder',
              'Empty = all public domains (e.g. github.com, docs.python.org)'
            )}
            aria-label={t(
              'pelago.webAccess.allowedDomainsLabel',
              'Allowed domains (optional allowlist)'
            )}
            variant="code"
            className="h-8"
          />
          <span className="block text-2xs text-muted-foreground">
            {t(
              'pelago.webAccess.allowedDomainsHint',
              'Leave empty to allow all public domains; add suffixes to restrict research to trusted sites only.'
            )}
          </span>
        </label>

        <label className="min-w-0 space-y-1">
          <span className="block text-xs font-medium text-foreground">
            {t('pelago.webAccess.blockedDomainsLabel', 'Blocked domains (denylist)')}
          </span>
          <Input
            value={currentBlockedText}
            disabled={disabled}
            onChange={(event) => setBlockedDraft(event.target.value)}
            placeholder={t(
              'pelago.webAccess.blockedDomainsPlaceholder',
              'e.g. example-blocked.com, untrusted.site'
            )}
            aria-label={t('pelago.webAccess.blockedDomainsLabel', 'Blocked domains (denylist)')}
            variant="code"
            className="h-8"
          />
          <span className="block text-2xs text-muted-foreground">
            {t(
              'pelago.webAccess.blockedDomainsHint',
              'Comma-separated domain suffixes blocked across web search and webpage reading (denylist always wins).'
            )}
          </span>
        </label>
      </div>

      {invalidTokens.length > 0 ? (
        <p role="alert" className="break-words text-2xs text-status-warning-text">
          {t(
            'pelago.webAccess.invalidDomainsWarning',
            'Invalid domain entries (IPs/local hosts are not allowed here): {{items}}',
            { items: invalidTokens.slice(0, 5).join(', ') }
          )}
        </p>
      ) : null}

      {hasDraftChange ? (
        <div className="flex items-center justify-end gap-2">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={disabled}
            onClick={() => {
              setAllowedDraft(null)
              setBlockedDraft(null)
            }}
          >
            {t('pelago.webAccess.resetDomains', 'Reset')}
          </Button>
          <Button
            type="button"
            size="xs"
            disabled={disabled || !canSave}
            onClick={() => void handleSaveDomains()}
          >
            {t('pelago.webAccess.saveDomains', 'Save domain rules')}
          </Button>
        </div>
      ) : null}

      <ZtcSharedWebSearchProviderFields disabled={disabled} isLocalHost={isLocalHost} />
      <ZtcSharedControlledBrowserCard disabled={disabled} isLocalHost={isLocalHost} />
    </div>
  )
}
