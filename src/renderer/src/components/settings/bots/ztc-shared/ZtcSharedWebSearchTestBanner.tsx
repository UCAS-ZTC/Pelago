// Localized SearXNG URL error mapper and connectivity test result banner for ZtcSharedWebSearchProviderFields.
import React from 'react'
import { AlertCircle, CheckCircle2 } from 'lucide-react'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import type {
  PelagoWebSearchProviderId,
  PelagoWebSearchTestResult,
  SearxngUrlErrorCode
} from '../../../../../../shared/ztc-bots/pelago-web-search-config'

export function localizeSearxngError(code: SearxngUrlErrorCode | undefined, t: Translate): string | null {
  if (!code) {
    return null
  }
  switch (code) {
    case 'too_long':
      return t('pelago.webAccess.searxngErrTooLong', 'SearXNG URL contains invalid characters or exceeds 512 chars.')
    case 'invalid_url':
      return t('pelago.webAccess.searxngErrInvalidUrl', 'Enter a valid http:// or https:// SearXNG URL.')
    case 'invalid_protocol':
      return t('pelago.webAccess.searxngErrProtocol', 'SearXNG URL must start with http:// or https://.')
    case 'embedded_credentials':
      return t('pelago.webAccess.searxngErrCreds', 'Do not embed credentials in the URL; use the API key field instead.')
    case 'query_or_hash':
      return t('pelago.webAccess.searxngErrQuery', 'SearXNG base URL must not contain query parameters or fragments.')
    case 'blocked_host':
      return t('pelago.webAccess.searxngErrBlocked', 'This host address is blocked for security (cloud metadata / wildcard IP).')
  }
}

export function buildSearchProviderLabels(t: Translate): Record<PelagoWebSearchProviderId, string> {
  return {
    auto: t('pelago.webAccess.providerAuto', 'Auto (Zero-Key Resilient Fallback)'),
    brave: t('pelago.webAccess.providerBrave', 'Brave Search API'),
    tavily: t('pelago.webAccess.providerTavily', 'Tavily Search API'),
    exa: t('pelago.webAccess.providerExa', 'Exa AI Search API'),
    serper: t('pelago.webAccess.providerSerper', 'Serper (Google Search API)'),
    bocha: t('pelago.webAccess.providerBocha', 'Bocha AI Web Search (China-friendly)'),
    searxng: t('pelago.webAccess.providerSearxng', 'Self-hosted SearXNG')
  }
}

export function ZtcSharedWebSearchTestBanner({
  result
}: {
  result: PelagoWebSearchTestResult
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div
      data-pelago-web-search-test-result={result.ok ? 'ok' : 'error'}
      role="status"
      className={`flex items-start gap-1.5 text-2xs ${
        result.ok ? 'text-status-success' : 'text-destructive'
      }`}
    >
      {result.ok ? (
        <CheckCircle2 className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      ) : (
        <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      )}
      <span className="break-words">
        {result.ok
          ? result.resultCount > 0
            ? t(
                'pelago.webAccess.testOk',
                'Connected via {{provider}} ({{count}} result(s) in {{ms}}ms)',
                {
                  provider: result.provider,
                  count: result.resultCount,
                  ms: result.latencyMs
                }
              )
            : t(
                'pelago.webAccess.testOkEmpty',
                'Connected via {{provider}} in {{ms}}ms (0 matching results)',
                { provider: result.provider, ms: result.latencyMs }
              )
          : t('pelago.webAccess.testFailed', 'Connectivity test failed: {{error}}', {
              error:
                result.error ??
                t('pelago.webAccess.testFallbackError', 'Search connectivity test failed.')
            })}
      </span>
    </div>
  )
}
