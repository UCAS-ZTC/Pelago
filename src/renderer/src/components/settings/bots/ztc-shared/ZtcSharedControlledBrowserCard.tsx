// Isolated Controlled Built-in Browser status, Owner Login window launcher & session clear strip inside Shared Brain (R2-05).
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { RefreshCw, ShieldCheck } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { ownBotHost } from '@/lib/bot-hosts'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type {
  PelagoControlledBrowserClearResult,
  PelagoControlledBrowserOpenLoginResult,
  PelagoControlledBrowserProfileSummary,
  PelagoControlledBrowserSessionStatus
} from '../../../../../../shared/ztc-bots/pelago-controlled-browser-contract'
import { ZtcSharedControlledBrowserControls } from './ZtcSharedControlledBrowserControls'

type Props = {
  disabled: boolean
  isLocalHost?: boolean
}

export function ZtcSharedControlledBrowserCard({
  disabled,
  isLocalHost = true
}: Props): React.JSX.Element {
  const t = useTranslate()
  const [status, setStatus] = useState<PelagoControlledBrowserSessionStatus | null>(null)
  const [selectedProfileId, setSelectedProfileId] = useState<string>('')
  const [loading, setLoading] = useState(isLocalHost)
  const [opening, setOpening] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [clearingAll, setClearingAll] = useState(false)
  const [loginUrl, setLoginUrl] = useState('')
  const [feedbackError, setFeedbackError] = useState<string | null>(null)
  const mountedRef = useRef(true)
  const refreshSeqRef = useRef(0)
  const tRef = useRef(t)

  useEffect(() => {
    tRef.current = t
  }, [t])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const refreshStatus = useCallback(
    async (silent = false, profileOverride?: string) => {
      if (!isLocalHost) {
        setLoading(false)
        return
      }
      const effectiveProfileId =
        profileOverride !== undefined ? profileOverride : selectedProfileId
      const seq = ++refreshSeqRef.current
      if (!silent) {
        setLoading(true)
      }
      try {
        const next = await callRuntimeRpc<PelagoControlledBrowserSessionStatus>(
          ownBotHost().target,
          'pelago.browser.status',
          effectiveProfileId ? { profileId: effectiveProfileId } : {}
        )
        if (mountedRef.current && seq === refreshSeqRef.current && next) {
          setStatus(next)
          setFeedbackError(null)
        }
      } catch (err) {
        if (mountedRef.current && seq === refreshSeqRef.current && !silent) {
          setFeedbackError(
            err instanceof Error
              ? err.message
              : tRef.current(
                  'pelago.controlledBrowser.statusLoadFailed',
                  'Could not load controlled browser session status.'
                )
          )
        }
      }
      if (mountedRef.current && seq === refreshSeqRef.current && !silent) {
        setLoading(false)
      }
    },
    [isLocalHost, selectedProfileId]
  )

  useEffect(() => {
    void refreshStatus()
  }, [refreshStatus])

  const loginWindowOpen = status?.loginWindowOpen === true
  useEffect(() => {
    if (!isLocalHost) {
      return
    }
    const onFocus = (): void => {
      void refreshStatus(true)
    }
    const onVisibility = (): void => {
      if (document.visibilityState === 'visible') {
        void refreshStatus(true)
      }
    }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [isLocalHost, refreshStatus])

  useEffect(() => {
    if (!isLocalHost || !loginWindowOpen) {
      return
    }
    const pollTimer = setInterval(() => void refreshStatus(true), 2_000)
    return () => clearInterval(pollTimer)
  }, [isLocalHost, loginWindowOpen, refreshStatus])

  const profiles: PelagoControlledBrowserProfileSummary[] = Array.isArray(status?.profiles)
    ? status.profiles
    : []
  const selectedProfile =
    profiles.find((p) => (p.profileId ?? '') === selectedProfileId) ?? null

  const handleOpenLoginWindow = async (): Promise<void> => {
    if (disabled || opening || clearing || clearingAll) {
      return
    }
    setOpening(true)
    setFeedbackError(null)
    try {
      const trimmed = loginUrl.trim()
      const payload: { url?: string; profileId?: string; profileLabel?: string } = {}
      if (trimmed) {
        payload.url = trimmed
      }
      if (selectedProfileId) {
        payload.profileId = selectedProfileId
        if (selectedProfile?.label) {
          payload.profileLabel = selectedProfile.label
        }
      }
      const res = await callRuntimeRpc<PelagoControlledBrowserOpenLoginResult>(
        ownBotHost().target,
        'pelago.browser.openLoginWindow',
        payload
      )
      if (mountedRef.current) {
        if (!res?.ok) {
          const msg =
            res?.error ||
            t(
              'pelago.controlledBrowser.openFailed',
              'Could not open the controlled browser login window.'
            )
          setFeedbackError(msg)
          toast.error(msg)
        } else {
          toast.success(
            t(
              'pelago.controlledBrowser.openedToast',
              'Controlled browser opened in an isolated login profile. Close it after signing in.'
            )
          )
          await refreshStatus(true)
        }
      }
    } catch (err) {
      if (mountedRef.current) {
        const msg =
          err instanceof Error
            ? err.message
            : t(
                'pelago.controlledBrowser.openFailed',
                'Could not open the controlled browser login window.'
              )
        setFeedbackError(msg)
        toast.error(msg)
      }
    }
    if (mountedRef.current) {
      setOpening(false)
    }
  }

  const handleClearSession = async (clearAllPartitions = false): Promise<void> => {
    if (disabled || opening || clearing || clearingAll) {
      return
    }
    if (clearAllPartitions) {
      setClearingAll(true)
    } else {
      setClearing(true)
    }
    setFeedbackError(null)
    try {
      const payload = !clearAllPartitions && selectedProfileId ? { profileId: selectedProfileId } : {}
      const res = await callRuntimeRpc<PelagoControlledBrowserClearResult>(
        ownBotHost().target,
        'pelago.browser.clearSession',
        payload
      )
      if (mountedRef.current) {
        if (!res?.ok) {
          const msg = t(
            'pelago.controlledBrowser.clearFailed',
            'Could not clear controlled browser session.'
          )
          setFeedbackError(msg)
          toast.error(msg)
        } else {
          toast.success(
            t(
              'pelago.controlledBrowser.clearedToast',
              'Cleared isolated controlled browser session ({{count}} site(s)).',
              { count: res.clearedDomains }
            )
          )
          await refreshStatus()
        }
      }
    } catch (err) {
      if (mountedRef.current) {
        const msg =
          err instanceof Error
            ? err.message
            : t('pelago.controlledBrowser.clearFailed', 'Could not clear controlled browser session.')
        setFeedbackError(msg)
        toast.error(msg)
      }
    }
    if (mountedRef.current) {
      setClearing(false)
      setClearingAll(false)
    }
  }

  if (!isLocalHost) {
    return (
      <div data-pelago-controlled-browser="" className="space-y-1.5 border-t border-border/60 pt-3">
        <span className="flex items-center gap-1.5 text-xs font-medium text-foreground">
          <ShieldCheck className="size-3.5 shrink-0 text-primary" aria-hidden />
          {t('pelago.controlledBrowser.title', 'Controlled Built-in Browser (Isolated Profile)')}
        </span>
        <p className="text-2xs text-muted-foreground">
          {t(
            'pelago.controlledBrowser.remoteHostDisabled',
            'Owner login and isolated browser session controls are only available on the local desktop host.'
          )}
        </p>
      </div>
    )
  }

  const signedInDomains = Array.isArray(status?.signedInDomains) ? status.signedInDomains : []
  const signedInCount = status?.signedInDomainCount ?? signedInDomains.length
  const totalSignedInCount = status?.totalSignedInDomainCount ?? signedInCount
  const unavailable = status !== null && !status.available
  const busy = opening || clearing || clearingAll
  const refreshLabel = t(
    'pelago.controlledBrowser.refreshAria',
    'Refresh controlled browser session status'
  )

  return (
    <div data-pelago-controlled-browser="" className="space-y-2.5 border-t border-border/60 pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <ShieldCheck className="size-3.5 shrink-0 text-primary" aria-hidden />
          <span className="text-xs font-medium text-foreground">
            {t('pelago.controlledBrowser.title', 'Controlled Built-in Browser (Isolated Profile)')}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {loginWindowOpen ? (
            <Badge variant="outline">
              {t('pelago.controlledBrowser.windowOpenBadge', 'Login window open')}
            </Badge>
          ) : null}
          <Badge variant="secondary" data-pelago-browser-domain-count="">
            {loading && !status
              ? t('pelago.controlledBrowser.loadingBadge', 'Checking session…')
              : signedInCount > 0
                ? t('pelago.controlledBrowser.signedInBadge', '{{count}} signed-in site(s)', {
                    count: signedInCount
                  })
                : t('pelago.controlledBrowser.emptyBadge', 'No saved logins')}
          </Badge>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            disabled={loading || busy}
            onClick={() => void refreshStatus()}
            aria-label={refreshLabel}
            title={refreshLabel}
          >
            <RefreshCw
              className={`size-3 ${loading ? 'animate-spin motion-reduce:animate-none' : ''}`}
              aria-hidden
            />
          </Button>
        </div>
      </div>

      <p className="text-2xs leading-relaxed text-muted-foreground">
        {t(
          'pelago.controlledBrowser.description',
          'Built-in employees browse dynamic SaaS/OA/ERP pages in a dedicated isolated browser profile that never reads your personal browser cookies or passwords. When a site requires QR/SMS login or human verification, sign in yourself below—employees never bypass CAPTCHAs and Strict Mode (C) requests approval before clicks or form submissions.'
        )}
      </p>

      <ZtcSharedControlledBrowserControls
        profiles={profiles}
        selectedProfileId={selectedProfileId}
        onSelectProfile={(nextProfileId) => {
          setSelectedProfileId(nextProfileId)
          if (feedbackError) {
            setFeedbackError(null)
          }
        }}
        loginUrl={loginUrl}
        onLoginUrlChange={(nextUrl) => {
          setLoginUrl(nextUrl)
          if (feedbackError) {
            setFeedbackError(null)
          }
        }}
        onOpenLoginWindow={() => void handleOpenLoginWindow()}
        onClearSession={(clearAll) => void handleClearSession(clearAll)}
        signedInDomains={signedInDomains}
        signedInCount={signedInCount}
        totalSignedInCount={totalSignedInCount}
        activeBotPages={status?.activeBotPages ?? 0}
        loginWindowOpen={loginWindowOpen}
        disabled={disabled}
        unavailable={unavailable}
        opening={opening}
        clearing={clearing}
        clearingAll={clearingAll}
        feedbackError={feedbackError}
      />
    </div>
  )
}
