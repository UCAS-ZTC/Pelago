// Pluggable official search providers + health-ordered zero-key fallback with anti-bot detection & SSRF/domain filtering.
import {
  evaluateWebDomainPolicy,
  narrowRequestedWebDomains,
  type PelagoWebAccessPolicy
} from '../../shared/ztc-bots/pelago-web-access-policy'
import type {
  PelagoWebSearchApiProviderId,
  PelagoWebSearchProviderId
} from '../../shared/ztc-bots/pelago-web-search-config'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'
import {
  assertPublicWebUrlSyntactic,
  containsOutboundSecret,
  guardedWebFetch,
  type GuardedWebFetchOptions
} from './pelago-direct-web-fetch-client'
import {
  detectSearchAntiBotChallenge,
  orderZeroKeyProvidersByHealth,
  recordSearchProviderFailure,
  recordSearchProviderSuccess,
  type ZeroKeySearchProviderId
} from './pelago-direct-web-search-health'
import {
  parseBingHtmlResults,
  parseDuckDuckGoHtmlResults
} from './pelago-direct-web-search-parsers'
import { executeOfficialSearchProvider } from './pelago-direct-web-search-providers'
import { getHostPelagoWebSearchConfigStore } from './pelago-web-search-vault'

export { parseBingHtmlResults, parseDuckDuckGoHtmlResults }

export type PelagoWebSearchResult = {
  title: string
  url: string
  snippet: string
  domain: string
}

export type PelagoWebSearchOutcome = {
  query: string
  effectiveQuery: string
  provider: ZeroKeySearchProviderId | PelagoWebSearchApiProviderId
  results: PelagoWebSearchResult[]
  filteredOutCount: number
}

export type PelagoWebSearchRuntimeOverride = {
  provider: PelagoWebSearchProviderId
  apiKey?: string | null
  searxngBaseUrl?: string | null
}

function validateQuerySiteOperators(
  query: string,
  effectivePolicy: Pick<PelagoWebAccessPolicy, 'allowedDomains' | 'blockedDomains'>
): void {
  for (const m of query.matchAll(/\bsite:([^\s)]+)/gi)) {
    const rawHost = (m[1] ?? '').trim().replace(/^https?:\/\//i, '').split(/[/?#]/, 1)[0] ?? ''
    if (!rawHost) {
      continue
    }
    const verdict = evaluateWebDomainPolicy(rawHost, effectivePolicy)
    if (!verdict.allowed) {
      throw new Error(`Search query "site:${rawHost}" violates company web-access policy: ${verdict.reason}`)
    }
  }
}

function buildEffectiveSearchQuery(rawQuery: string, narrowedDomains: readonly string[]): string {
  const clean = rawQuery.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 300)
  // Avoid dropping domains 6..N when a company allowlist has >5 entries; filter locally instead.
  if (narrowedDomains.length === 0 || narrowedDomains.length > 5 || /\bsite:/i.test(clean)) {
    return clean
  }
  if (narrowedDomains.length === 1) {
    return `${clean} site:${narrowedDomains[0]}`
  }
  return `${clean} (${narrowedDomains.map((d) => `site:${d}`).join(' OR ')})`
}

function filterAndValidateSearchResults(
  candidates: readonly { title: string; url: string; snippet: string }[],
  effectivePolicy: Pick<PelagoWebAccessPolicy, 'allowedDomains' | 'blockedDomains'>,
  vaultSecrets: readonly string[],
  maxResults: number
): { results: PelagoWebSearchResult[]; filteredOutCount: number } {
  const results: PelagoWebSearchResult[] = []
  const seen = new Set<string>()
  let filteredOutCount = 0
  for (const item of candidates) {
    let validUrl: URL
    try {
      validUrl = assertPublicWebUrlSyntactic(item.url, {
        domainPolicy: effectivePolicy,
        enforceDomainPolicy: true,
        vaultSecrets
      })
    } catch {
      filteredOutCount += 1
      continue
    }
    const canonical = validUrl.toString()
    if (seen.has(canonical)) {
      continue
    }
    seen.add(canonical)
    results.push({
      title: scrubDirectToolText(item.title, vaultSecrets),
      url: canonical,
      snippet: scrubDirectToolText(item.snippet, vaultSecrets),
      domain: validUrl.hostname.toLowerCase()
    })
    if (results.length >= maxResults) {
      break
    }
  }
  return { results, filteredOutCount }
}

/** Runs controlled web search via configured official API or health-ordered zero-key fallback. */
export async function executeControlledWebSearch(input: {
  query: string
  maxResults?: number
  domains?: readonly string[]
  domainPolicy: Pick<PelagoWebAccessPolicy, 'allowedDomains' | 'blockedDomains'>
  vaultSecrets?: readonly string[]
  signal?: AbortSignal
  searchConfig?: PelagoWebSearchRuntimeOverride
  fetchOptions?: Pick<GuardedWebFetchOptions, 'customTransport' | 'resolveDns' | 'timeoutMs'>
}): Promise<PelagoWebSearchOutcome> {
  const query = input.query.trim()
  if (!query) {
    throw new Error('web_search requires a non-empty "query" string.')
  }
  const secrets = input.vaultSecrets ?? []
  let runtimeCfg: PelagoWebSearchRuntimeOverride
  if (input.searchConfig) {
    runtimeCfg = input.searchConfig
  } else {
    try {
      runtimeCfg = await getHostPelagoWebSearchConfigStore().resolveRuntimeConfig()
    } catch {
      runtimeCfg = { provider: 'auto', apiKey: null, searxngBaseUrl: null }
    }
  }
  const allSecrets = runtimeCfg.apiKey ? [...secrets, runtimeCfg.apiKey] : secrets
  if (containsOutboundSecret(query, allSecrets)) {
    throw new Error('Refusing web_search because the query appears to contain secret material.')
  }
  if (input.domains?.some((d) => typeof d === 'string' && containsOutboundSecret(d, allSecrets))) {
    throw new Error('Refusing web_search because requested domains appear to contain secret material.')
  }
  const maxResults = Math.max(1, Math.min(8, Math.floor(input.maxResults ?? 5)))
  const narrowed = narrowRequestedWebDomains(input.domains, input.domainPolicy)
  if (narrowed.rejectedReason) {
    throw new Error(narrowed.rejectedReason)
  }
  const effectivePolicy = {
    allowedDomains: narrowed.domains,
    blockedDomains: input.domainPolicy.blockedDomains
  }
  validateQuerySiteOperators(query, effectivePolicy)
  const effectiveQuery = buildEffectiveSearchQuery(query, narrowed.domains)
  const upstreamCount = narrowed.domains.length > 5 ? Math.min(10, maxResults * 2) : maxResults

  if (runtimeCfg.provider !== 'auto') {
    let candidates: { title: string; url: string; snippet: string }[]
    try {
      candidates = await executeOfficialSearchProvider({
        provider: runtimeCfg.provider,
        query,
        effectiveQuery,
        maxResults: upstreamCount,
        narrowedDomains: narrowed.domains,
        blockedDomains: input.domainPolicy.blockedDomains,
        apiKey: runtimeCfg.apiKey ?? null,
        searxngBaseUrl: runtimeCfg.searxngBaseUrl ?? null,
        vaultSecrets: allSecrets,
        signal: input.signal,
        fetchOptions: input.fetchOptions
      })
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      throw new Error(scrubDirectToolText(msg, allSecrets))
    }
    const { results, filteredOutCount } = filterAndValidateSearchResults(
      candidates,
      effectivePolicy,
      allSecrets,
      maxResults
    )
    return { query, effectiveQuery, provider: runtimeCfg.provider, results, filteredOutCount }
  }

  const zeroKeyMap: Record<
    ZeroKeySearchProviderId,
    { rootDomain: string; url: string; parse: (html: string) => { title: string; url: string; snippet: string }[] }
  > = {
    duckduckgo: {
      rootDomain: 'duckduckgo.com',
      url: `https://html.duckduckgo.com/html/?q=${encodeURIComponent(effectiveQuery)}`,
      parse: parseDuckDuckGoHtmlResults
    },
    bing: {
      rootDomain: 'bing.com',
      url: `https://www.bing.com/search?q=${encodeURIComponent(effectiveQuery)}&count=${Math.min(15, maxResults * 2)}`,
      parse: parseBingHtmlResults
    }
  }
  const orderedIds = orderZeroKeyProvidersByHealth(['duckduckgo', 'bing'])
  const errors: string[] = []
  let antiBotReason: string | undefined
  let fallbackOutcome: PelagoWebSearchOutcome | null = null

  for (const id of orderedIds) {
    const provider = zeroKeyMap[id]
    if (input.signal?.aborted) {
      throw input.signal.reason instanceof Error ? input.signal.reason : new Error('Search aborted.')
    }
    if (!evaluateWebDomainPolicy(provider.rootDomain, { allowedDomains: [], blockedDomains: input.domainPolicy.blockedDomains }).allowed) {
      errors.push(`${id}: blocked by company denylist`)
      continue
    }
    const startedAt = Date.now()
    try {
      const res = await guardedWebFetch(provider.url, {
        domainPolicy: { allowedDomains: [provider.rootDomain], blockedDomains: input.domainPolicy.blockedDomains },
        enforceDomainPolicy: true,
        timeoutMs: input.fetchOptions?.timeoutMs ?? 12_000,
        maxBytes: 1_500_000,
        truncateOversizedText: true,
        vaultSecrets: allSecrets,
        signal: input.signal,
        resolveDns: input.fetchOptions?.resolveDns,
        customTransport: input.fetchOptions?.customTransport
      })
      const challenge = detectSearchAntiBotChallenge(res.status, res.bodyText, id)
      if (res.status !== 200) {
        const reason = challenge.reason ?? `HTTP ${res.status}`
        if (challenge.blocked) {
          antiBotReason ??= reason
        }
        recordSearchProviderFailure(id, reason)
        errors.push(`${id}: ${reason}`)
        continue
      }
      const parsedCandidates = provider.parse(res.bodyText)
      if (parsedCandidates.length === 0 && challenge.blocked) {
        const reason = challenge.reason ?? 'anti-bot challenge'
        antiBotReason ??= reason
        recordSearchProviderFailure(id, reason)
        errors.push(`${id}: ${reason}`)
        continue
      }
      recordSearchProviderSuccess(id, Date.now() - startedAt)
      const { results, filteredOutCount } = filterAndValidateSearchResults(
        parsedCandidates,
        effectivePolicy,
        allSecrets,
        maxResults
      )
      if (results.length > 0) {
        return { query, effectiveQuery, provider: id, results, filteredOutCount }
      }
      if (!fallbackOutcome) {
        fallbackOutcome = { query, effectiveQuery, provider: id, results: [], filteredOutCount }
      }
    } catch (err) {
      if (input.signal?.aborted) {
        throw input.signal.reason instanceof Error ? input.signal.reason : new Error('Search aborted.')
      }
      const msg = scrubDirectToolText(err instanceof Error ? err.message : String(err), allSecrets)
      recordSearchProviderFailure(id, msg)
      errors.push(`${id}: ${msg}`)
    }
  }
  if (fallbackOutcome) {
    return fallbackOutcome
  }
  const hint = antiBotReason
    ? ' Consider configuring a free official search API key (Brave, Tavily, Exa, Serper, Bocha, or self-hosted SearXNG) in Settings -> Controlled Web Research.'
    : ''
  throw new Error(
    `Web search failed across all providers (${errors.join('; ') || 'network unreachable'}).${hint}`
  )
}
