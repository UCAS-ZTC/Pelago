// Official web search API connectors (Brave, Tavily, Serper, Bocha, SearXNG) over SSRF-guarded fetch.
import { isPrivateOrLoopbackHostname } from '../../shared/ztc-bots/pelago-credential-vault-proxy'
import { evaluateWebDomainPolicy } from '../../shared/ztc-bots/pelago-web-access-policy'
import {
  normalizeSearxngBaseUrl,
  type PelagoWebSearchApiProviderId
} from '../../shared/ztc-bots/pelago-web-search-config'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'
import { guardedWebFetch, type GuardedWebFetchOptions } from './pelago-direct-web-fetch-client'

export type RawSearchCandidate = {
  title: string
  url: string
  snippet: string
}

export type OfficialSearchRequest = {
  provider: PelagoWebSearchApiProviderId
  query: string
  effectiveQuery: string
  maxResults: number
  narrowedDomains: readonly string[]
  blockedDomains: readonly string[]
  apiKey: string | null
  searxngBaseUrl: string | null
  vaultSecrets: readonly string[]
  signal?: AbortSignal
  fetchOptions?: Pick<GuardedWebFetchOptions, 'customTransport' | 'resolveDns' | 'timeoutMs'>
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function readStr(obj: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const val = obj[key]
    if (typeof val === 'string' && val.trim()) {
      return val.trim()
    }
  }
  return ''
}

function parseJsonBody(bodyText: string, provider: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(bodyText)
    const obj = asRecord(parsed)
    if (!obj) {
      throw new Error('non-object JSON payload')
    }
    return obj
  } catch {
    throw new Error(`${provider} search returned malformed JSON response.`)
  }
}

function extractApiErrorDetail(bodyText: string, secrets: readonly string[]): string {
  if (!bodyText.trim()) {
    return ''
  }
  try {
    const parsed = asRecord(JSON.parse(bodyText))
    if (parsed) {
      const nestedErr = asRecord(parsed.error)
      const detail =
        readStr(parsed, 'msg', 'message', 'detail', 'error') ||
        (nestedErr ? readStr(nestedErr, 'message', 'detail') : '')
      if (detail) {
        return `: ${scrubDirectToolText(detail, secrets).slice(0, 180)}`
      }
    }
  } catch {
    // Non-JSON error response; omit raw body to avoid leaking upstream fragments.
  }
  return ''
}

function parseCandidateArray(
  items: unknown,
  titleKeys: readonly string[],
  urlKeys: readonly string[],
  snippetKeys: readonly string[]
): RawSearchCandidate[] {
  if (!Array.isArray(items)) {
    return []
  }
  const out: RawSearchCandidate[] = []
  for (const entry of items) {
    const obj = asRecord(entry)
    if (!obj) {
      continue
    }
    const title = readStr(obj, ...titleKeys).slice(0, 220)
    const url = readStr(obj, ...urlKeys)
    const snippet = readStr(obj, ...snippetKeys).slice(0, 420)
    if (url) {
      out.push({ title: title || url, url, snippet })
    }
  }
  return out
}

function assertProviderNotBlocked(providerHost: string, blockedDomains: readonly string[]): void {
  const verdict = evaluateWebDomainPolicy(providerHost, {
    allowedDomains: [],
    blockedDomains: [...blockedDomains]
  })
  if (!verdict.allowed) {
    throw new Error(`Search provider host "${providerHost}" is blocked by company denylist.`)
  }
}

function requireApiKey(provider: string, apiKey: string | null): string {
  const clean = apiKey?.trim() ?? ''
  if (!clean) {
    throw new Error(
      `${provider} search is selected, but no API key is saved. Add an API key in Settings -> Controlled Web Research or switch back to Auto (Zero-Key).`
    )
  }
  return clean
}

function assertOkStatus(
  status: number,
  provider: string,
  bodyText: string,
  secrets: readonly string[]
): void {
  if (status >= 200 && status < 300) {
    return
  }
  const detail = extractApiErrorDetail(bodyText, secrets)
  if (provider === 'SearXNG' && status === 403) {
    throw new Error(
      `SearXNG returned HTTP 403 (ensure "json" is enabled under search.formats in settings.yml, or verify your Bearer token)${detail}.`
    )
  }
  if (status === 401 || status === 403) {
    throw new Error(
      `${provider} search authentication failed (HTTP ${status}); check your API key${detail}.`
    )
  }
  if (status === 429) {
    throw new Error(`${provider} search rate limit exceeded (HTTP 429)${detail}.`)
  }
  throw new Error(`${provider} search failed with HTTP ${status}${detail}.`)
}

/** Executes a single official search provider API call with zero-redirect secret isolation. */
export async function executeOfficialSearchProvider(
  req: OfficialSearchRequest
): Promise<RawSearchCandidate[]> {
  const timeoutMs = req.fetchOptions?.timeoutMs ?? 12_000
  const count = Math.max(1, Math.min(10, req.maxResults))
  const common = {
    maxRedirects: 0,
    timeoutMs,
    maxBytes: 1_500_000,
    vaultSecrets: req.vaultSecrets,
    signal: req.signal,
    resolveDns: req.fetchOptions?.resolveDns,
    customTransport: req.fetchOptions?.customTransport
  }

  switch (req.provider) {
    case 'brave': {
      const key = requireApiKey('Brave', req.apiKey)
      assertProviderNotBlocked('api.search.brave.com', req.blockedDomains)
      const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(req.effectiveQuery)}&count=${count}`
      const res = await guardedWebFetch(url, {
        ...common,
        domainPolicy: {
          allowedDomains: ['api.search.brave.com'],
          blockedDomains: [...req.blockedDomains]
        },
        enforceDomainPolicy: true,
        headers: { accept: 'application/json', 'x-subscription-token': key }
      })
      assertOkStatus(res.status, 'Brave', res.bodyText, req.vaultSecrets)
      const json = parseJsonBody(res.bodyText, 'Brave')
      const web = asRecord(json.web)
      return parseCandidateArray(web?.results, ['title'], ['url'], ['description', 'snippet'])
    }

    case 'tavily': {
      const key = requireApiKey('Tavily', req.apiKey)
      assertProviderNotBlocked('api.tavily.com', req.blockedDomains)
      const cleanQuery = req.query.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 300)
      const payload: Record<string, unknown> = {
        query: cleanQuery,
        max_results: count,
        search_depth: 'basic'
      }
      if (req.narrowedDomains.length > 0) {
        payload.include_domains = req.narrowedDomains.slice(0, 20)
      }
      if (req.blockedDomains.length > 0) {
        payload.exclude_domains = req.blockedDomains.slice(0, 20)
      }
      const res = await guardedWebFetch('https://api.tavily.com/search', {
        ...common,
        method: 'POST',
        body: JSON.stringify(payload),
        domainPolicy: {
          allowedDomains: ['api.tavily.com'],
          blockedDomains: [...req.blockedDomains]
        },
        enforceDomainPolicy: true,
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          authorization: `Bearer ${key}`
        }
      })
      assertOkStatus(res.status, 'Tavily', res.bodyText, req.vaultSecrets)
      const json = parseJsonBody(res.bodyText, 'Tavily')
      return parseCandidateArray(json.results, ['title'], ['url'], ['content', 'snippet'])
    }

    case 'serper': {
      const key = requireApiKey('Serper', req.apiKey)
      assertProviderNotBlocked('google.serper.dev', req.blockedDomains)
      const res = await guardedWebFetch('https://google.serper.dev/search', {
        ...common,
        method: 'POST',
        body: JSON.stringify({ q: req.effectiveQuery, num: count }),
        domainPolicy: {
          allowedDomains: ['google.serper.dev'],
          blockedDomains: [...req.blockedDomains]
        },
        enforceDomainPolicy: true,
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          'x-api-key': key
        }
      })
      assertOkStatus(res.status, 'Serper', res.bodyText, req.vaultSecrets)
      const json = parseJsonBody(res.bodyText, 'Serper')
      return parseCandidateArray(json.organic, ['title'], ['link', 'url'], ['snippet'])
    }

    case 'bocha': {
      const key = requireApiKey('Bocha', req.apiKey)
      assertProviderNotBlocked('api.bochaai.com', req.blockedDomains)
      const res = await guardedWebFetch('https://api.bochaai.com/v1/web-search', {
        ...common,
        method: 'POST',
        body: JSON.stringify({ query: req.effectiveQuery, count, summary: true }),
        domainPolicy: {
          allowedDomains: ['api.bochaai.com'],
          blockedDomains: [...req.blockedDomains]
        },
        enforceDomainPolicy: true,
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          authorization: `Bearer ${key}`
        }
      })
      assertOkStatus(res.status, 'Bocha', res.bodyText, req.vaultSecrets)
      const json = parseJsonBody(res.bodyText, 'Bocha')
      if (typeof json.code === 'number' && json.code !== 200) {
        const msg = readStr(json, 'msg', 'message')
        const safeMsg = msg ? `: ${scrubDirectToolText(msg, req.vaultSecrets).slice(0, 180)}` : ''
        throw new Error(`Bocha search returned application error (code ${json.code})${safeMsg}.`)
      }
      const data = asRecord(json.data)
      const webPages = asRecord(data?.webPages) ?? asRecord(json.webPages)
      return parseCandidateArray(
        webPages?.value ?? json.value ?? json.results,
        ['name', 'title'],
        ['url'],
        ['summary', 'snippet']
      )
    }

    case 'searxng': {
      const normalized = normalizeSearxngBaseUrl(req.searxngBaseUrl)
      if (!normalized.url) {
        throw new Error(
          normalized.error ??
            'SearXNG is selected, but no valid SearXNG URL is configured in Settings -> Controlled Web Research.'
        )
      }
      const parsedBase = new URL(normalized.url)
      const bareHost = parsedBase.hostname.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.+$/, '')
      assertProviderNotBlocked(bareHost, req.blockedDomains)
      const headers: Record<string, string> = { accept: 'application/json' }
      if (req.apiKey?.trim()) {
        if (parsedBase.protocol === 'http:' && !isPrivateOrLoopbackHostname(bareHost)) {
          throw new Error(
            'SearXNG requires https:// when sending a Bearer token to a public non-local endpoint.'
          )
        }
        headers.authorization = `Bearer ${req.apiKey.trim()}`
      }
      const searchUrl = `${normalized.url}/search?format=json&q=${encodeURIComponent(req.effectiveQuery)}`
      const res = await guardedWebFetch(searchUrl, {
        ...common,
        allowOwnerConfiguredPrivateHost: true,
        enforceDomainPolicy: false,
        headers
      })
      assertOkStatus(res.status, 'SearXNG', res.bodyText, req.vaultSecrets)
      const json = parseJsonBody(res.bodyText, 'SearXNG')
      return parseCandidateArray(json.results, ['title'], ['url'], ['content', 'snippet'])
    }
  }
}
