// Official web search API connectors (Brave, Tavily, Exa, Serper, Bocha, SearXNG) over SSRF-guarded fetch.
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
    if (typeof val === 'string' && val.trim()) { return val.trim() }
    if (Array.isArray(val)) {
      const joined = val.filter((e): e is string => typeof e === 'string' && e.trim().length > 0).map((e) => e.trim()).join(' … ')
      if (joined) { return joined }
    }
  }
  return ''
}

function parseJsonBody(bodyText: string, provider: string): Record<string, unknown> {
  try {
    const obj = asRecord(JSON.parse(bodyText) as unknown)
    if (!obj) { throw new Error('non-object JSON payload') }
    return obj
  } catch {
    throw new Error(`${provider} search returned malformed JSON response.`)
  }
}

function extractApiErrorDetail(bodyText: string, secrets: readonly string[]): string {
  if (!bodyText.trim()) { return '' }
  try {
    const parsed = asRecord(JSON.parse(bodyText))
    const nestedErr = parsed ? asRecord(parsed.error) : null
    const detail = parsed
      ? readStr(parsed, 'msg', 'message', 'detail', 'error') || (nestedErr ? readStr(nestedErr, 'message', 'detail') : '')
      : ''
    return detail ? `: ${scrubDirectToolText(detail, secrets).slice(0, 180)}` : ''
  } catch {
    return ''
  }
}

function parseCandidateArray(
  items: unknown,
  titleKeys: readonly string[],
  urlKeys: readonly string[],
  snippetKeys: readonly string[]
): RawSearchCandidate[] {
  if (!Array.isArray(items)) { return [] }
  const out: RawSearchCandidate[] = []
  for (const entry of items) {
    const obj = asRecord(entry)
    if (!obj) { continue }
    const url = readStr(obj, ...urlKeys)
    if (url) {
      out.push({
        title: readStr(obj, ...titleKeys).slice(0, 220) || url,
        url,
        snippet: readStr(obj, ...snippetKeys).slice(0, 420)
      })
    }
  }
  return out
}

function assertProviderNotBlocked(providerHost: string, blockedDomains: readonly string[]): void {
  const verdict = evaluateWebDomainPolicy(providerHost, { allowedDomains: [], blockedDomains: [...blockedDomains] })
  if (!verdict.allowed) {
    throw new Error(`Search provider host "${providerHost}" is blocked by company denylist.`)
  }
}

function requireApiKey(provider: string, apiKey: string | null): string {
  const clean = apiKey?.trim() ?? ''
  if (!clean) {
    throw new Error(
      `${provider} search is selected, but no API key is saved. Add an API key in Policies & Knowledge -> New employee defaults or switch back to Auto (Zero-Key).`
    )
  }
  return clean
}

function assertOkStatus(status: number, provider: string, bodyText: string, secrets: readonly string[]): void {
  if (status >= 200 && status < 300) { return }
  const detail = extractApiErrorDetail(bodyText, secrets)
  if (provider === 'SearXNG' && status === 403) {
    throw new Error(`SearXNG returned HTTP 403 (ensure "json" is enabled under search.formats in settings.yml, or verify your Bearer token)${detail}.`)
  }
  if (status === 401 || status === 403) {
    throw new Error(`${provider} search authentication failed (HTTP ${status}); check your API key${detail}.`)
  }
  if (status === 429) {
    throw new Error(`${provider} search rate limit exceeded (HTTP 429)${detail}.`)
  }
  throw new Error(`${provider} search failed with HTTP ${status}${detail}.`)
}

async function postOfficialJsonSearch(args: {
  provider: string
  host: string
  url: string
  headers: Record<string, string>
  payload: Record<string, unknown>
  blockedDomains: readonly string[]
  common: Omit<GuardedWebFetchOptions, 'method' | 'body' | 'domainPolicy' | 'enforceDomainPolicy' | 'headers'>
  secrets: readonly string[]
}): Promise<Record<string, unknown>> {
  assertProviderNotBlocked(args.host, args.blockedDomains)
  const res = await guardedWebFetch(args.url, {
    ...args.common,
    method: 'POST',
    body: JSON.stringify(args.payload),
    domainPolicy: { allowedDomains: [args.host], blockedDomains: [...args.blockedDomains] },
    enforceDomainPolicy: true,
    headers: { accept: 'application/json', 'content-type': 'application/json', ...args.headers }
  })
  assertOkStatus(res.status, args.provider, res.bodyText, args.secrets)
  return parseJsonBody(res.bodyText, args.provider)
}

/** Executes a single official search provider API call with zero-redirect secret isolation. */
export async function executeOfficialSearchProvider(
  req: OfficialSearchRequest
): Promise<RawSearchCandidate[]> {
  const timeoutMs = req.fetchOptions?.timeoutMs ?? 12_000
  const count = Math.max(1, Math.min(10, req.maxResults))
  const cleanQuery = req.query.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 300)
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
        domainPolicy: { allowedDomains: ['api.search.brave.com'], blockedDomains: [...req.blockedDomains] },
        enforceDomainPolicy: true,
        headers: { accept: 'application/json', 'x-subscription-token': key }
      })
      assertOkStatus(res.status, 'Brave', res.bodyText, req.vaultSecrets)
      const web = asRecord(parseJsonBody(res.bodyText, 'Brave').web)
      return parseCandidateArray(web?.results, ['title'], ['url'], ['description', 'snippet'])
    }

    case 'tavily': {
      const key = requireApiKey('Tavily', req.apiKey)
      const payload: Record<string, unknown> = { query: cleanQuery, max_results: count, search_depth: 'basic' }
      if (req.narrowedDomains.length > 0) { payload.include_domains = req.narrowedDomains.slice(0, 20) }
      if (req.blockedDomains.length > 0) { payload.exclude_domains = req.blockedDomains.slice(0, 20) }
      const json = await postOfficialJsonSearch({
        provider: 'Tavily',
        host: 'api.tavily.com',
        url: 'https://api.tavily.com/search',
        headers: { authorization: `Bearer ${key}` },
        payload,
        blockedDomains: req.blockedDomains,
        common,
        secrets: req.vaultSecrets
      })
      return parseCandidateArray(json.results, ['title'], ['url'], ['content', 'snippet'])
    }

    case 'exa': {
      const key = requireApiKey('Exa', req.apiKey)
      const payload: Record<string, unknown> = {
        query: cleanQuery,
        type: 'auto',
        numResults: count,
        contents: { highlights: { maxCharacters: 420 } }
      }
      if (req.narrowedDomains.length > 0) { payload.includeDomains = req.narrowedDomains.slice(0, 20) }
      if (req.blockedDomains.length > 0) { payload.excludeDomains = req.blockedDomains.slice(0, 20) }
      const json = await postOfficialJsonSearch({
        provider: 'Exa',
        host: 'api.exa.ai',
        url: 'https://api.exa.ai/search',
        headers: { 'x-api-key': key },
        payload,
        blockedDomains: req.blockedDomains,
        common,
        secrets: req.vaultSecrets
      })
      return parseCandidateArray(json.results, ['title'], ['url'], ['highlights', 'summary', 'text', 'snippet'])
    }

    case 'serper': {
      const key = requireApiKey('Serper', req.apiKey)
      const json = await postOfficialJsonSearch({
        provider: 'Serper',
        host: 'google.serper.dev',
        url: 'https://google.serper.dev/search',
        headers: { 'x-api-key': key },
        payload: { q: req.effectiveQuery, num: count },
        blockedDomains: req.blockedDomains,
        common,
        secrets: req.vaultSecrets
      })
      return parseCandidateArray(json.organic, ['title'], ['link', 'url'], ['snippet'])
    }

    case 'bocha': {
      const key = requireApiKey('Bocha', req.apiKey)
      const json = await postOfficialJsonSearch({
        provider: 'Bocha',
        host: 'api.bochaai.com',
        url: 'https://api.bochaai.com/v1/web-search',
        headers: { authorization: `Bearer ${key}` },
        payload: { query: req.effectiveQuery, count, summary: true },
        blockedDomains: req.blockedDomains,
        common,
        secrets: req.vaultSecrets
      })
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
            'SearXNG is selected, but no valid SearXNG URL is configured in Policies & Knowledge -> New employee defaults.'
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
