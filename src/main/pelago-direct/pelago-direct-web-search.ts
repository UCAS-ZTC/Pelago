// Resilient zero-key controlled web search (DuckDuckGo HTML Lite + Bing fallback) with O(N) parsers & SSRF/domain filtering.
import { decodeHtmlEntities } from '../../shared/text/html-entities'
import { evaluateWebDomainPolicy, narrowRequestedWebDomains, type PelagoWebAccessPolicy } from '../../shared/ztc-bots/pelago-web-access-policy'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'
import { assertPublicWebUrlSyntactic, containsOutboundSecret, guardedWebFetch, type GuardedWebFetchOptions } from './pelago-direct-web-fetch-client'
import { cleanHtmlSnippetText, findFirstElementInner, hasCssClass, parseHtmlTagAttrs } from './pelago-direct-web-html-scan'

export type PelagoWebSearchResult = {
  title: string
  url: string
  snippet: string
  domain: string
}

export type PelagoWebSearchOutcome = {
  query: string
  effectiveQuery: string
  provider: 'duckduckgo' | 'bing'
  results: PelagoWebSearchResult[]
  filteredOutCount: number
}

function unwrapDuckDuckGoHref(rawHref: string): string | null {
  const decoded = decodeHtmlEntities(rawHref).trim()
  if (!decoded) {
    return null
  }
  try {
    const abs = new URL(decoded.startsWith('//') ? `https:${decoded}` : decoded, 'https://html.duckduckgo.com')
    const uddg = abs.searchParams.get('uddg')
    if (uddg) {
      return uddg.trim()
    }
    return abs.hostname.endsWith('duckduckgo.com') ? null : abs.toString()
  } catch {
    return null
  }
}

function unwrapBingHref(rawHref: string): string | null {
  const decoded = decodeHtmlEntities(rawHref).trim()
  if (!decoded) {
    return null
  }
  try {
    const abs = new URL(decoded, 'https://www.bing.com')
    if (abs.hostname.endsWith('bing.com') && abs.pathname.startsWith('/ck/')) {
      const u = abs.searchParams.get('u')
      if (u && u.startsWith('a1') && u.length > 2) {
        const b64 = u.slice(2).replace(/-/g, '+').replace(/_/g, '/')
        const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4))
        const target = Buffer.from(`${b64}${pad}`, 'base64').toString('utf8').trim()
        if (target.startsWith('http://') || target.startsWith('https://')) {
          return target
        }
      }
      return null
    }
    if (abs.hostname.endsWith('bing.com') || abs.hostname.endsWith('microsoft.com')) {
      return abs.pathname.startsWith('/search') || abs.pathname.startsWith('/ck/') ? null : abs.toString()
    }
    return abs.toString()
  } catch {
    return null
  }
}

/** Parses DuckDuckGo HTML Lite result blocks linearly (order-independent attributes, single or double quotes). */
export function parseDuckDuckGoHtmlResults(html: string): { title: string; url: string; snippet: string }[] {
  const out: { title: string; url: string; snippet: string }[] = []
  const hits: { url: string; title: string; startPos: number }[] = []
  let pos = 0
  while (pos < html.length) {
    const found = findFirstElementInner(html, 'a', (a) => hasCssClass(a.get('class'), 'result__a'), pos)
    if (!found) {
      break
    }
    const url = unwrapDuckDuckGoHref(found.attrs.get('href') ?? '')
    const title = cleanHtmlSnippetText(found.inner, 200)
    if (url && title) {
      hits.push({ url, title, startPos: found.endPos })
    }
    pos = found.endPos
  }
  for (let i = 0; i < hits.length; i += 1) {
    const hit = hits[i]!
    const block = html.slice(hit.startPos, Math.min(hits[i + 1]?.startPos ?? html.length, hit.startPos + 2_500))
    const snip =
      findFirstElementInner(block, 'a', (a) => hasCssClass(a.get('class'), 'result__snippet')) ??
      findFirstElementInner(block, 'div', (a) => hasCssClass(a.get('class'), 'result__snippet')) ??
      findFirstElementInner(block, 'span', (a) => hasCssClass(a.get('class'), 'result__snippet'))
    out.push({ title: hit.title, url: hit.url, snippet: snip ? cleanHtmlSnippetText(snip.inner, 360) : '' })
  }
  return out
}

/** Parses Bing search HTML (`li.b_algo`) cards linearly without truncating on nested `<ul><li>` sitelinks. */
export function parseBingHtmlResults(html: string): { title: string; url: string; snippet: string }[] {
  const out: { title: string; url: string; snippet: string }[] = []
  const lower = html.toLowerCase()
  const starts: number[] = []
  let pos = 0
  while (pos < html.length) {
    const lt = lower.indexOf('<li', pos)
    if (lt === -1) {
      break
    }
    if (lower[lt + 3] && !/[\s/>]/.test(lower[lt + 3]!)) {
      pos = lt + 3
      continue
    }
    const gt = html.indexOf('>', lt + 3)
    if (gt === -1) {
      break
    }
    if (hasCssClass(parseHtmlTagAttrs(html.slice(lt + 1, gt)).get('class'), 'b_algo')) {
      starts.push(gt + 1)
    }
    pos = gt + 1
  }
  for (let i = 0; i < starts.length; i += 1) {
    const start = starts[i]!
    const block = html.slice(start, Math.min(starts[i + 1] ?? html.length, start + 12_000))
    const h2 = findFirstElementInner(block, 'h2', () => true)
    const link = h2 ? findFirstElementInner(h2.inner, 'a', (a) => Boolean(a.get('href'))) : null
    if (!link) {
      continue
    }
    const url = unwrapBingHref(link.attrs.get('href') ?? '')
    const title = cleanHtmlSnippetText(link.inner, 200)
    if (!url || !title) {
      continue
    }
    const pEl =
      findFirstElementInner(block, 'p', (a) => (a.get('class') ?? '').includes('b_lineclamp')) ??
      findFirstElementInner(block, 'p', () => true)
    out.push({ title, url, snippet: pEl ? cleanHtmlSnippetText(pEl.inner, 360) : '' })
  }
  return out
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
  if (narrowedDomains.length === 0 || /\bsite:/i.test(clean)) {
    return clean
  }
  if (narrowedDomains.length === 1) {
    return `${clean} site:${narrowedDomains[0]}`
  }
  return `${clean} (${narrowedDomains.slice(0, 5).map((d) => `site:${d}`).join(' OR ')})`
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

/** Runs controlled zero-key web search with automatic fallback and strict SSRF/domain filtering. */
export async function executeControlledWebSearch(input: {
  query: string
  maxResults?: number
  domains?: readonly string[]
  domainPolicy: Pick<PelagoWebAccessPolicy, 'allowedDomains' | 'blockedDomains'>
  vaultSecrets?: readonly string[]
  signal?: AbortSignal
  fetchOptions?: Pick<GuardedWebFetchOptions, 'customTransport' | 'resolveDns' | 'timeoutMs'>
}): Promise<PelagoWebSearchOutcome> {
  const query = input.query.trim()
  if (!query) {
    throw new Error('web_search requires a non-empty "query" string.')
  }
  const secrets = input.vaultSecrets ?? []
  if (containsOutboundSecret(query, secrets)) {
    throw new Error('Refusing web_search because the query appears to contain secret material.')
  }
  if (input.domains?.some((d) => typeof d === 'string' && containsOutboundSecret(d, secrets))) {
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
  const providers: {
    id: 'duckduckgo' | 'bing'
    rootDomain: string
    url: string
    parse: (html: string) => { title: string; url: string; snippet: string }[]
  }[] = [
    {
      id: 'duckduckgo',
      rootDomain: 'duckduckgo.com',
      url: `https://html.duckduckgo.com/html/?q=${encodeURIComponent(effectiveQuery)}`,
      parse: parseDuckDuckGoHtmlResults
    },
    {
      id: 'bing',
      rootDomain: 'bing.com',
      url: `https://www.bing.com/search?q=${encodeURIComponent(effectiveQuery)}&count=${Math.min(15, maxResults * 2)}`,
      parse: parseBingHtmlResults
    }
  ]

  const errors: string[] = []
  let fallbackOutcome: PelagoWebSearchOutcome | null = null
  for (const provider of providers) {
    if (input.signal?.aborted) {
      throw input.signal.reason instanceof Error ? input.signal.reason : new Error('Search aborted.')
    }
    if (!evaluateWebDomainPolicy(provider.rootDomain, { allowedDomains: [], blockedDomains: input.domainPolicy.blockedDomains }).allowed) {
      errors.push(`${provider.id}: blocked by company denylist`)
      continue
    }
    try {
      const res = await guardedWebFetch(provider.url, {
        domainPolicy: { allowedDomains: [provider.rootDomain], blockedDomains: input.domainPolicy.blockedDomains },
        enforceDomainPolicy: true,
        timeoutMs: input.fetchOptions?.timeoutMs ?? 12_000,
        maxBytes: 1_500_000,
        vaultSecrets: secrets,
        signal: input.signal,
        resolveDns: input.fetchOptions?.resolveDns,
        customTransport: input.fetchOptions?.customTransport
      })
      if (res.status !== 200) {
        errors.push(`${provider.id}: HTTP ${res.status}`)
        continue
      }
      const { results, filteredOutCount } = filterAndValidateSearchResults(
        provider.parse(res.bodyText),
        effectivePolicy,
        secrets,
        maxResults
      )
      if (results.length > 0) {
        return { query, effectiveQuery, provider: provider.id, results, filteredOutCount }
      }
      if (!fallbackOutcome) {
        fallbackOutcome = { query, effectiveQuery, provider: provider.id, results: [], filteredOutCount }
      }
    } catch (err) {
      errors.push(`${provider.id}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  if (fallbackOutcome) {
    return fallbackOutcome
  }
  throw new Error(`Web search failed across all providers (${errors.join('; ') || 'network unreachable'}).`)
}
