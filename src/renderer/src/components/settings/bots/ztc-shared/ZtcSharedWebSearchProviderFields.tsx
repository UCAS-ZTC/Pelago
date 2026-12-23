// Search engine provider selector, encrypted API key inputs, and live connectivity test inside Controlled Web Research.
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { KeyRound, Loader2, RefreshCw, Search, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import { ownBotHost } from '@/lib/bot-hosts'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import {
  normalizeSearxngBaseUrl,
  PELAGO_WEB_SEARCH_PROVIDERS,
  type PelagoWebSearchApiProviderId,
  type PelagoWebSearchConfigSnapshot,
  type PelagoWebSearchProviderId,
  type PelagoWebSearchTestResult
} from '../../../../../../shared/ztc-bots/pelago-web-search-config'
import {
  buildSearchProviderLabels,
  localizeSearxngError,
  ZtcSharedWebSearchTestBanner
} from './ZtcSharedWebSearchTestBanner'

type Props = {
  disabled: boolean
  isLocalHost?: boolean
}

function isApiProvider(id: PelagoWebSearchProviderId): id is PelagoWebSearchApiProviderId {
  return id !== 'auto'
}

export function ZtcSharedWebSearchProviderFields({
  disabled,
  isLocalHost = true
}: Props): React.JSX.Element {
  const t = useTranslate()
  const [config, setConfig] = useState<PelagoWebSearchConfigSnapshot | null>(null)
  const [loading, setLoading] = useState(isLocalHost)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [providerDraft, setProviderDraft] = useState<PelagoWebSearchProviderId>('auto')
  const [apiKeyDraft, setApiKeyDraft] = useState('')
  const [searxngUrlDraft, setSearxngUrlDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<PelagoWebSearchTestResult | null>(null)
  const mountedRef = useRef(true)
  const testSeqRef = useRef(0)

  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  const loadConfig = useCallback(async () => {
    if (!isLocalHost) { setLoading(false); setLoadError(null); return }
    setLoading(true)
    setLoadError(null)
    try {
      const snap = await callRuntimeRpc<PelagoWebSearchConfigSnapshot>(ownBotHost().target, 'pelago.webSearch.getConfig', {})
      if (!mountedRef.current) { return }
      setConfig(snap)
      setProviderDraft(snap.provider)
      setSearxngUrlDraft(snap.searxngBaseUrl ?? '')
    } catch (err) {
      if (mountedRef.current) {
        setLoadError(err instanceof Error ? err.message : t('pelago.webAccess.loadFailed', 'Could not load search engine configuration.'))
      }
    } finally {
      if (mountedRef.current) { setLoading(false) }
    }
  }, [isLocalHost, t])

  useEffect(() => {
    void loadConfig()
  }, [loadConfig])

  if (!isLocalHost) {
    return (
      <div
        data-pelago-web-search-provider=""
        className="space-y-1.5 border-t border-border/60 pt-3"
      >
        <span className="flex items-center gap-1.5 text-xs font-medium text-foreground">
          <Search className="size-3.5 shrink-0 text-primary" aria-hidden />
          {t('pelago.webAccess.searchProviderTitle', 'Search Engine Provider')}
        </span>
        <p className="text-2xs text-muted-foreground">
          {t(
            'pelago.webAccess.remoteHostDisabled',
            'Web-access policy can only be edited on the local host.'
          )}
        </p>
      </div>
    )
  }

  const controlsLocked = disabled || loading || saving || Boolean(loadError)
  const selectedKeyMeta = isApiProvider(providerDraft) ? config?.providers[providerDraft] : undefined
  const searxngValidation =
    providerDraft === 'searxng' && searxngUrlDraft.trim()
      ? normalizeSearxngBaseUrl(searxngUrlDraft)
      : { url: null }
  const searxngErrorText = localizeSearxngError(searxngValidation.errorCode, t)
  const providerChanged = config ? providerDraft !== config.provider : false
  const searxngChanged = config
    ? providerDraft === 'searxng' && (searxngUrlDraft.trim() || null) !== (config.searxngBaseUrl ?? null)
    : false
  const hasKeyInput = apiKeyDraft.trim().length > 0
  const hasUnsavedChanges = providerChanged || searxngChanged || hasKeyInput
  const missingRequiredKey =
    isApiProvider(providerDraft) &&
    providerDraft !== 'searxng' &&
    !selectedKeyMeta?.hasKey &&
    !hasKeyInput
  const missingSearxngUrl = providerDraft === 'searxng' && !searxngUrlDraft.trim()
  const canSave =
    hasUnsavedChanges &&
    !searxngErrorText &&
    !missingRequiredKey &&
    !missingSearxngUrl &&
    !controlsLocked
  const providerLabels = buildSearchProviderLabels(t)

  const handleSave = async (): Promise<void> => {
    if (!canSave) { return }
    setSaving(true)
    try {
      const next = await callRuntimeRpc<PelagoWebSearchConfigSnapshot>(
        ownBotHost().target,
        'pelago.webSearch.saveConfig',
        {
          provider: providerDraft,
          ...(providerDraft === 'searxng' ? { searxngBaseUrl: searxngUrlDraft.trim() || null } : {}),
          ...(isApiProvider(providerDraft) && hasKeyInput ? { keyProvider: providerDraft, apiKey: apiKeyDraft.trim() } : {})
        }
      )
      if (!mountedRef.current) { return }
      setConfig(next)
      setProviderDraft(next.provider)
      setSearxngUrlDraft(next.searxngBaseUrl ?? '')
      setApiKeyDraft('')
      toast.success(t('pelago.webAccess.providerSaved', 'Search engine configuration saved'))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('pelago.webAccess.saveFailed', 'Failed to save search engine configuration'))
    } finally {
      if (mountedRef.current) { setSaving(false) }
    }
  }

  const handleClearKey = async (): Promise<void> => {
    if (!isApiProvider(providerDraft) || controlsLocked) { return }
    setSaving(true)
    try {
      const clearingActive = config?.provider === providerDraft
      const next = await callRuntimeRpc<PelagoWebSearchConfigSnapshot>(
        ownBotHost().target,
        'pelago.webSearch.saveConfig',
        {
          ...(clearingActive ? { provider: 'auto' as const } : {}),
          keyProvider: providerDraft,
          clearKey: true
        }
      )
      if (!mountedRef.current) { return }
      setConfig(next)
      if (clearingActive) {
        setProviderDraft(next.provider)
      }
      setApiKeyDraft('')
      toast.success(
        clearingActive
          ? t(
              'pelago.webAccess.keyClearedAutoFallback',
              'API key cleared; active search provider switched back to Auto fallback.'
            )
          : t('pelago.webAccess.providerSaved', 'Search engine configuration saved')
      )
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('pelago.webAccess.clearKeyFailed', 'Failed to clear search API key'))
    } finally {
      if (mountedRef.current) { setSaving(false) }
    }
  }

  const handleTest = async (): Promise<void> => {
    if (testing || controlsLocked || searxngErrorText) { return }
    const seq = (testSeqRef.current += 1)
    setTesting(true)
    setTestResult(null)
    try {
      const res = await callRuntimeRpc<PelagoWebSearchTestResult>(
        ownBotHost().target,
        'pelago.webSearch.test',
        {
          provider: providerDraft,
          ...(providerDraft === 'searxng' ? { searxngBaseUrl: searxngUrlDraft.trim() || null } : {}),
          ...(isApiProvider(providerDraft) && hasKeyInput ? { apiKey: apiKeyDraft.trim() } : {})
        }
      )
      if (mountedRef.current && testSeqRef.current === seq) { setTestResult(res) }
    } catch (err) {
      if (mountedRef.current && testSeqRef.current === seq) {
        setTestResult({
          ok: false, provider: providerDraft, resultCount: 0, latencyMs: 0,
          error: err instanceof Error ? err.message : t('pelago.webAccess.testFallbackError', 'Search connectivity test failed.')
        })
      }
    } finally {
      if (mountedRef.current && testSeqRef.current === seq) { setTesting(false) }
    }
  }

  return (
    <div data-pelago-web-search-provider="" className="space-y-3 border-t border-border/60 pt-3">
      <div className="space-y-0.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-xs font-medium text-foreground">
            <Search className="size-3.5 shrink-0 text-primary" aria-hidden />
            {t('pelago.webAccess.searchProviderTitle', 'Search Engine Provider')}
          </span>
          {selectedKeyMeta?.hasKey ? (
            <Badge variant="outline">
              <KeyRound className="size-2.5 shrink-0" aria-hidden />
              <span>
                {t('pelago.webAccess.apiKeySavedBadge', 'Key saved (••••{{tail}})', {
                  tail: selectedKeyMeta.keyTail ?? '****'
                })}
              </span>
            </Badge>
          ) : null}
        </div>
        <p className="text-2xs leading-relaxed text-muted-foreground">
          {t(
            'pelago.webAccess.searchProviderDesc',
            'Use Zero-Key Automatic Fallback out of the box, or configure an official search API (Brave, Tavily, Exa, Serper, Bocha, or self-hosted SearXNG) for research-grade stability without CAPTCHA walls.'
          )}
        </p>
      </div>

      {loadError ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-2xs text-destructive">
          <span className="min-w-0 flex-1 break-words">{loadError}</span>
          <Button type="button" variant="outline" size="xs" onClick={() => void loadConfig()}>
            <RefreshCw className="size-3" aria-hidden />
            {t('pelago.webAccess.retry', 'Retry')}
          </Button>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-3 @[52rem]/team-pane:grid-cols-2">
        <div className="min-w-0 space-y-1">
          <span className="block text-xs font-medium text-foreground">
            {t('pelago.webAccess.searchProviderLabel', 'Active search engine')}
          </span>
          <Select
            value={providerDraft}
            disabled={controlsLocked || testing}
            onValueChange={(value) => {
              testSeqRef.current += 1
              setProviderDraft(value as PelagoWebSearchProviderId)
              setApiKeyDraft('')
              setTestResult(null)
            }}
          >
            <SelectTrigger
              data-pelago-web-search-select=""
              aria-label={t('pelago.webAccess.searchProviderLabel', 'Active search engine')}
              className="h-8 w-full"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PELAGO_WEB_SEARCH_PROVIDERS.map((id) => (
                <SelectItem key={id} value={id}>
                  {providerLabels[id]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {isApiProvider(providerDraft) ? (
          <label className="min-w-0 space-y-1">
            <span className="block text-xs font-medium text-foreground">
              {providerDraft === 'searxng'
                ? t('pelago.webAccess.apiKeyOptionalLabel', 'API Key / Bearer Token (optional)')
                : t('pelago.webAccess.apiKeyLabel', 'Encrypted API Key')}
            </span>
            <div className="flex items-center gap-1.5">
              <Input
                type="password"
                autoComplete="off"
                data-pelago-web-search-key=""
                value={apiKeyDraft}
                disabled={controlsLocked}
                onChange={(event) => setApiKeyDraft(event.target.value)}
                placeholder={
                  selectedKeyMeta?.hasKey
                    ? t(
                        'pelago.webAccess.apiKeySavedPlaceholder',
                        'Saved (ends in ••••{{tail}}) — paste to replace',
                        { tail: selectedKeyMeta.keyTail ?? '****' }
                      )
                    : t('pelago.webAccess.apiKeyPlaceholder', 'Paste API key (stored encrypted locally)')
                }
                variant="code"
                className="h-8 min-w-0 flex-1"
              />
              {selectedKeyMeta?.hasKey ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  disabled={controlsLocked}
                  aria-label={t('pelago.webAccess.clearKey', 'Clear key')}
                  title={t('pelago.webAccess.clearKey', 'Clear key')}
                  onClick={() => void handleClearKey()}
                >
                  <Trash2 className="size-3.5 text-muted-foreground hover:text-destructive" />
                </Button>
              ) : null}
            </div>
          </label>
        ) : null}
      </div>

      {providerDraft === 'searxng' ? (
        <label className="block min-w-0 space-y-1">
          <span className="block text-xs font-medium text-foreground">
            {t('pelago.webAccess.searxngUrlLabel', 'SearXNG Base URL')}
          </span>
          <Input
            data-pelago-web-search-searxng-url=""
            value={searxngUrlDraft}
            disabled={controlsLocked}
            onChange={(event) => setSearxngUrlDraft(event.target.value)}
            placeholder={t(
              'pelago.webAccess.searxngUrlPlaceholder',
              'e.g. http://127.0.0.1:8080 or https://search.example.com'
            )}
            variant="code"
            className="h-8"
          />
          <span className="block text-2xs text-muted-foreground">
            {t(
              'pelago.webAccess.searxngUrlHint',
              'JSON format must be enabled in your SearXNG settings. Localhost/LAN instances are allowed for owner configuration.'
            )}
          </span>
          {searxngErrorText ? (
            <span role="alert" className="block text-2xs text-destructive">
              {searxngErrorText}
            </span>
          ) : null}
        </label>
      ) : null}

      {hasUnsavedChanges && (missingRequiredKey || missingSearxngUrl) ? (
        <p role="status" className="text-2xs text-status-warning-text">
          {missingSearxngUrl
            ? t('pelago.webAccess.missingSearxngUrlHint', 'Enter a valid SearXNG URL before saving.')
            : t('pelago.webAccess.missingKeyHint', 'Paste an API key for this provider before saving.')}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
        <div className="min-w-0 flex-1">
          {testResult ? <ZtcSharedWebSearchTestBanner result={testResult} /> : null}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="xs"
            data-pelago-web-search-test=""
            disabled={controlsLocked || testing || Boolean(searxngErrorText)}
            onClick={() => void handleTest()}
          >
            {testing ? (
              <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden />
            ) : null}
            {testing
              ? t('pelago.webAccess.testingSearch', 'Testing…')
              : t('pelago.webAccess.testSearch', 'Test connectivity')}
          </Button>
          {hasUnsavedChanges ? (
            <Button
              type="button"
              size="xs"
              data-pelago-web-search-save=""
              disabled={!canSave}
              onClick={() => void handleSave()}
            >
              {t('pelago.webAccess.saveProvider', 'Save search engine')}
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  )
}
