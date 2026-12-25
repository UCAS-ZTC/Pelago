// Profile selector, login/clear controls, and active domain badges for ZtcSharedControlledBrowserCard (R2-05).
import React from 'react'
import { ExternalLink, Loader2, Trash2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoControlledBrowserProfileSummary } from '../../../../../../shared/ztc-bots/pelago-controlled-browser-contract'

type Props = {
  profiles: readonly PelagoControlledBrowserProfileSummary[]
  selectedProfileId: string
  onSelectProfile: (profileId: string) => void
  loginUrl: string
  onLoginUrlChange: (url: string) => void
  onOpenLoginWindow: () => void
  onClearSession: (clearAllPartitions: boolean) => void
  signedInDomains: readonly string[]
  signedInCount: number
  totalSignedInCount: number
  activeBotPages: number
  loginWindowOpen: boolean
  disabled: boolean
  unavailable: boolean
  opening: boolean
  clearing: boolean
  clearingAll: boolean
  feedbackError: string | null
}

export function ZtcSharedControlledBrowserControls({
  profiles,
  selectedProfileId,
  onSelectProfile,
  loginUrl,
  onLoginUrlChange,
  onOpenLoginWindow,
  onClearSession,
  signedInDomains,
  signedInCount,
  totalSignedInCount,
  activeBotPages,
  loginWindowOpen,
  disabled,
  unavailable,
  opening,
  clearing,
  clearingAll,
  feedbackError
}: Props): React.JSX.Element {
  const t = useTranslate()
  const busy = opening || clearing || clearingAll
  const hasMultipleProfiles = profiles.length > 1
  const hasPersistedNonDefault = profiles.some((p) => Boolean(p.profileId) && p.persistedOnDisk)
  const visibleDomains = signedInDomains.slice(0, 6)
  const hiddenDomainCount = Math.max(0, signedInCount - visibleDomains.length)

  const formatProfileOptionLabel = (profile: PelagoControlledBrowserProfileSummary): string => {
    let base: string
    if (profile.kind === 'default' || !profile.profileId) {
      base = t('pelago.controlledBrowser.profileDefaultOption', 'Personal Default')
    } else if (profile.kind === 'department') {
      base = t('pelago.controlledBrowser.profileDepartmentOption', 'Department: {{name}}', {
        name: profile.label
      })
    } else if (profile.kind === 'bot') {
      base = t('pelago.controlledBrowser.profileBotOption', 'Employee: {{name}}', {
        name: profile.label
      })
    } else {
      base = profile.label
    }
    return profile.signedInDomainCount > 0 ? `${base} (${profile.signedInDomainCount})` : base
  }

  return (
    <>
      {profiles.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          <label
            htmlFor="pelago-controlled-browser-profile-select"
            className="text-2xs font-medium text-muted-foreground"
          >
            {t('pelago.controlledBrowser.profileLabel', 'Browser session profile')}
          </label>
          <select
            id="pelago-controlled-browser-profile-select"
            data-pelago-browser-profile-select=""
            value={selectedProfileId}
            disabled={disabled || busy || unavailable}
            onChange={(event) => onSelectProfile(event.target.value)}
            className="h-7 min-w-[12rem] rounded-md border border-input bg-background px-2 text-2xs text-foreground shadow-xs focus:outline-none focus:ring-1 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
          >
            {profiles.map((profile) => {
              const value = profile.profileId ?? ''
              return (
                <option key={value || '__default__'} value={value}>
                  {formatProfileOptionLabel(profile)}
                </option>
              )
            })}
          </select>
        </div>
      ) : null}

      <form
        className="flex flex-col gap-2 @[44rem]/team-pane:flex-row @[44rem]/team-pane:items-center"
        onSubmit={(event) => {
          event.preventDefault()
          onOpenLoginWindow()
        }}
      >
        <Input
          value={loginUrl}
          disabled={disabled || busy || unavailable}
          onChange={(event) => onLoginUrlChange(event.target.value)}
          placeholder={t(
            'pelago.controlledBrowser.urlPlaceholder',
            'Optional login URL (e.g. https://oa.example.com/login)'
          )}
          aria-label={t('pelago.controlledBrowser.urlAria', 'Controlled browser login URL')}
          variant="code"
          className="h-8 min-w-0 flex-1"
        />
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Button
            type="submit"
            size="xs"
            disabled={disabled || busy || unavailable}
            data-pelago-open-controlled-browser=""
          >
            {opening ? (
              <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden />
            ) : (
              <ExternalLink className="size-3" aria-hidden />
            )}
            {t('pelago.controlledBrowser.openLoginButton', 'Open Controlled Browser for Owner Login')}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={
              disabled ||
              busy ||
              unavailable ||
              (signedInCount === 0 && activeBotPages === 0 && !loginWindowOpen)
            }
            onClick={() => onClearSession(false)}
            data-pelago-clear-controlled-browser=""
          >
            {clearing ? (
              <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden />
            ) : (
              <Trash2 className="size-3" aria-hidden />
            )}
            {t('pelago.controlledBrowser.clearSessionButton', 'Clear Session')}
          </Button>
          {hasMultipleProfiles || hasPersistedNonDefault ? (
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={
                disabled ||
                busy ||
                unavailable ||
                (totalSignedInCount === 0 &&
                  !hasPersistedNonDefault &&
                  activeBotPages === 0 &&
                  !loginWindowOpen)
              }
              onClick={() => onClearSession(true)}
              data-pelago-clear-all-controlled-browser=""
            >
              {clearingAll ? (
                <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden />
              ) : (
                <Trash2 className="size-3" aria-hidden />
              )}
              {t('pelago.controlledBrowser.clearAllPartitionsButton', 'Clear All Sessions')}
            </Button>
          ) : null}
        </div>
      </form>

      {unavailable ? (
        <p className="text-2xs text-muted-foreground">
          {t(
            'pelago.controlledBrowser.unavailableNotice',
            'Controlled built-in browser requires the Pelago desktop application.'
          )}
        </p>
      ) : null}

      {visibleDomains.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-2xs text-muted-foreground">
            {t('pelago.controlledBrowser.savedSitesLabel', 'Active session domains:')}
          </span>
          {visibleDomains.map((domain) => (
            <Badge key={domain} variant="outline">
              {domain}
            </Badge>
          ))}
          {hiddenDomainCount > 0 ? <Badge variant="outline">+{hiddenDomainCount}</Badge> : null}
        </div>
      ) : null}

      {feedbackError ? (
        <p role="alert" className="break-words text-2xs text-status-warning-text">
          {feedbackError}
        </p>
      ) : null}
    </>
  )
}
