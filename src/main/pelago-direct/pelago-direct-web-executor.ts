// Built-in `web_search` and `web_fetch` tool executors with evidence artifact grounding and secret scrubbing.
import type { NativeChatWebSearchResult } from '../../shared/native-chat/tools/native-chat-tool-identity'
import {
  DEFAULT_ZTC_SHARED_BOT_DEFAULTS
} from '../../shared/ztc-bots/ztc-shared-defaults-schema'
import type { PelagoWebAccessPolicy } from '../../shared/ztc-bots/pelago-web-access-policy'
import { resolveActivePelagoGroupContext } from '../bots/pelago-org/pelago-group-context-registry'
import { verifyClaimsDeterministically } from '../pelago-grounding/pelago-grounded-artifact-builder'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'
import type { DirectToolExecutionOutput, DirectToolRunContext } from './pelago-direct-tool-runner'
import { extractReadableWebContent } from './pelago-direct-web-extract'
import {
  guardedWebFetch,
  type GuardedWebFetchOptions
} from './pelago-direct-web-fetch-client'
import { executeControlledWebSearch } from './pelago-direct-web-search'

function defaultWebPolicy(ctx: DirectToolRunContext): PelagoWebAccessPolicy {
  return (
    ctx.webAccessPolicy ?? {
      enabled: DEFAULT_ZTC_SHARED_BOT_DEFAULTS.defaultWebAccessEnabled,
      allowedDomains: [],
      blockedDomains: []
    }
  )
}

function parseOptionalDomainsArg(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) {
    return undefined
  }
  const items = raw
    .filter((entry): entry is string => typeof entry === 'string')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .slice(0, 10)
  return items.length > 0 ? items : undefined
}

function parseOptionalInt(raw: unknown, min: number, max: number, fallback: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return fallback
  }
  return Math.max(min, Math.min(max, Math.floor(raw)))
}

/** Executes `web_search` and returns scrubbed formatted results plus clickable journal annotations. */
export async function execDirectWebSearch(
  args: Record<string, unknown>,
  ctx: DirectToolRunContext,
  secrets: readonly string[],
  fetchOptions?: Pick<GuardedWebFetchOptions, 'customTransport' | 'resolveDns' | 'timeoutMs'>
): Promise<DirectToolExecutionOutput> {
  const policy = defaultWebPolicy(ctx)
  if (!policy.enabled) {
    return {
      text: 'Controlled web search is disabled for this employee by company/employee policy.',
      isError: true
    }
  }
  const query = typeof args.query === 'string' ? args.query.trim() : ''
  if (!query) {
    return { text: 'web_search requires a non-empty string argument "query".', isError: true }
  }
  const maxResults = parseOptionalInt(args.max_results, 1, 8, 5)
  const domains = parseOptionalDomainsArg(args.domains)
  const outcome = await executeControlledWebSearch({
    query,
    maxResults,
    domains,
    domainPolicy: policy,
    vaultSecrets: secrets,
    signal: ctx.signal,
    fetchOptions
  })
  if (outcome.results.length === 0) {
    const note =
      outcome.filteredOutCount > 0 && !/\bsite:/i.test(query)
        ? ` (${outcome.filteredOutCount} result(s) filtered out by company domain/SSRF policy)`
        : ''
    return {
      text: `No public web results found for "${scrubDirectToolText(query, secrets)}" via ${outcome.provider}${note}.`,
      isError: false,
      untrustedSourceLabel: `Web search results (${outcome.provider}) for "${query.slice(0, 80)}"`,
      webAuditMeta: { provider: outcome.provider }
    }
  }
  const lines = [
    `Web search (${outcome.provider}) for "${scrubDirectToolText(outcome.query, secrets)}" — ${outcome.results.length} result(s):`
  ]
  for (let i = 0; i < outcome.results.length; i += 1) {
    const r = outcome.results[i]!
    lines.push(`${i + 1}. ${r.title}`)
    lines.push(`   URL: ${r.url}`)
    if (r.snippet) {
      lines.push(`   Snippet: ${r.snippet}`)
    }
  }
  if (outcome.filteredOutCount > 0) {
    lines.push(`(Filtered ${outcome.filteredOutCount} result(s) outside allowed public domain policy.)`)
  }
  const webSearchResults: NativeChatWebSearchResult[] = outcome.results.slice(0, 5).map((r) => ({
    title: r.title,
    url: r.url
  }))
  return {
    text: lines.join('\n'),
    isError: false,
    webSearchResults,
    untrustedSourceLabel: `Web search results (${outcome.provider}) for "${query.slice(0, 80)}"`,
    webAuditMeta: { provider: outcome.provider }
  }
}

/** Executes `web_fetch`, extracts readable text, and optionally persists a grounded `web_page` artifact. */
export async function execDirectWebFetch(
  args: Record<string, unknown>,
  ctx: DirectToolRunContext,
  secrets: readonly string[],
  fetchOptions?: Pick<GuardedWebFetchOptions, 'customTransport' | 'resolveDns' | 'timeoutMs'>
): Promise<DirectToolExecutionOutput> {
  const policy = defaultWebPolicy(ctx)
  if (!policy.enabled) {
    return {
      text: 'Controlled webpage reading is disabled for this employee by company/employee policy.',
      isError: true
    }
  }
  const rawUrl = typeof args.url === 'string' ? args.url.trim() : ''
  if (!rawUrl) {
    return { text: 'web_fetch requires a non-empty string argument "url".', isError: true }
  }
  const maxChars = parseOptionalInt(args.max_chars, 500, 24_000, 12_000)
  const saveEvidence = args.save_evidence !== false

  let approvedHost: string | undefined
  if (ctx.governancePolicy === 'approval') {
    try {
      approvedHost = new URL(rawUrl).hostname.toLowerCase()
    } catch {
      approvedHost = undefined
    }
  }

  const fetched = await guardedWebFetch(rawUrl, {
    domainPolicy: policy,
    enforceDomainPolicy: true,
    ...(approvedHost ? { allowedRedirectHost: approvedHost } : {}),
    vaultSecrets: secrets,
    signal: ctx.signal,
    timeoutMs: fetchOptions?.timeoutMs,
    resolveDns: fetchOptions?.resolveDns,
    customTransport: fetchOptions?.customTransport
  })
  if (fetched.status >= 400) {
    return {
      text: `web_fetch failed for ${scrubDirectToolText(fetched.finalUrl, secrets).slice(0, 300)}: HTTP ${fetched.status}.`,
      isError: true,
      webAuditMeta: { finalUrl: fetched.finalUrl, redirectCount: fetched.redirectCount }
    }
  }
  const extracted = extractReadableWebContent(
    fetched.bodyText,
    fetched.contentType,
    fetched.finalUrl,
    maxChars
  )
  const safeTitle = scrubDirectToolText(extracted.title, secrets)
  const safeDesc = scrubDirectToolText(extracted.description, secrets)
  const safeText = scrubDirectToolText(extracted.text, secrets)
  const finalParsed = new URL(fetched.finalUrl)
  const domain = finalParsed.hostname.toLowerCase()
  const fetchedAt = Date.now()
  const label = safeTitle || `${domain}${finalParsed.pathname === '/' ? '' : finalParsed.pathname}`

  let artifactId: string | undefined
  if (saveEvidence && ctx.saveVerifiedArtifact && safeText.length > 0) {
    try {
      const groupCtx = await resolveActivePelagoGroupContext(ctx.sessionId)
      const artifact = verifyClaimsDeterministically({
        title: label.slice(0, 160),
        description: safeDesc || `Fetched public webpage snapshot from ${domain}`,
        producerKind: 'pelago_direct',
        producerBotId: ctx.botId ?? null,
        sessionId: ctx.sessionId,
        contextId: groupCtx ? `group:${groupCtx.groupId}` : null,
        worktreeId: ctx.worktreeId ?? null,
        vaultSecrets: secrets,
        source: {
          kind: 'web_page',
          label: label.slice(0, 200),
          url: fetched.finalUrl,
          fetchedAt,
          mediaType: fetched.contentType.split(';', 1)[0]?.trim() || 'text/html',
          text: safeText
        },
        claims: [],
        summaryText: safeDesc || safeText.slice(0, 400),
        metadata: {
          url: fetched.finalUrl,
          domain,
          fetchedAt,
          statusCode: fetched.status,
          truncated: extracted.truncated,
          provider: 'pelago_web_fetch'
        }
      })
      const saved = await ctx.saveVerifiedArtifact(artifact)
      artifactId = saved.artifactId
    } catch {
      // Evidence persistence is best-effort and must not break reading the webpage.
    }
  }

  const headerLines = [
    `Title: ${safeTitle || '(untitled webpage)'}`,
    `URL: ${fetched.finalUrl}`,
    `Domain: ${domain} | HTTP ${fetched.status} | Fetched: ${new Date(fetchedAt).toISOString()}`
  ]
  if (safeDesc) {
    headerLines.push(`Description: ${safeDesc}`)
  }
  if (artifactId) {
    headerLines.push(`Evidence Artifact ID: ${artifactId} (cite this artifactId in delegation reports, cards, or shared memory)`)
  }
  headerLines.push('', safeText || '(No readable text extracted from this webpage.)')
  const webSearchResults: NativeChatWebSearchResult[] = [{ title: label.slice(0, 160), url: fetched.finalUrl }]
  return {
    text: headerLines.join('\n'),
    isError: false,
    webSearchResults,
    untrustedSourceLabel: `Webpage content from ${fetched.finalUrl}`,
    webAuditMeta: { finalUrl: fetched.finalUrl, redirectCount: fetched.redirectCount }
  }
}
