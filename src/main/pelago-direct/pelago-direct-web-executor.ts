// Built-in `web_search` and 3-channel `web_fetch` executors (static HTTP, hosted PDF/OOXML, offscreen JS render).
import type { NativeChatWebSearchResult } from '../../shared/native-chat/tools/native-chat-tool-identity'
import { DEFAULT_ZTC_SHARED_BOT_DEFAULTS } from '../../shared/ztc-bots/ztc-shared-defaults-schema'
import type { PelagoWebAccessPolicy } from '../../shared/ztc-bots/pelago-web-access-policy'
import type { PelagoExtractionMethod } from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import { hasMatterOutsideToolGrant } from '../bots/pelago-org/pelago-matter-request-grants'
import { webAccessDisabledReason } from './pelago-cli-browser-web-gate'
import type { PdfTextExtractorFn } from '../pelago-grounding/pelago-document-source-parser'
import type { DocumentPageLineRange } from '../pelago-grounding/pelago-tabular-source-parser'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'
import { buildDirectVisionOcrContext } from './pelago-direct-read-doc'
import type { DirectToolExecutionOutput, DirectToolRunContext } from './pelago-direct-tool-runner'
import {
  extractHostedWebDocument,
  formatWebFetchToolOutput,
  hasValidDocumentMagicBytes,
  persistWebSnapshotArtifact,
  type WebFetchChannelKind
} from './pelago-direct-web-doc-fetch'
import {
  extractReadableWebContent,
  isAntiBotShellHtml,
  needsDynamicJsRendering
} from './pelago-direct-web-extract'
import { guardedWebFetch, type GuardedWebFetchOptions } from './pelago-direct-web-fetch-client'
import { renderDynamicWebPage, type DynamicWebRendererFn } from './pelago-direct-web-render'
import {
  executeControlledWebSearch,
  type PelagoWebSearchRuntimeOverride
} from './pelago-direct-web-search'

export type DirectWebFetchExtras = Pick<GuardedWebFetchOptions, 'customTransport' | 'resolveDns' | 'timeoutMs'> & {
  renderDynamicPage?: DynamicWebRendererFn
  extractPdf?: PdfTextExtractorFn
  searchConfig?: PelagoWebSearchRuntimeOverride
}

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
  if (!Array.isArray(raw)) { return undefined }
  const items = raw
    .filter((entry): entry is string => typeof entry === 'string')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .slice(0, 10)
  return items.length > 0 ? items : undefined
}

function parseOptionalInt(raw: unknown, min: number, max: number, fallback: number): number {
  return typeof raw === 'number' && Number.isFinite(raw)
    ? Math.max(min, Math.min(max, Math.floor(raw)))
    : fallback
}

/** Executes `web_search` and returns scrubbed formatted results plus clickable journal annotations. */
export async function execDirectWebSearch(
  args: Record<string, unknown>,
  ctx: DirectToolRunContext,
  secrets: readonly string[],
  fetchOptions?: DirectWebFetchExtras
): Promise<DirectToolExecutionOutput> {
  const policy = defaultWebPolicy(ctx)
  if (
    !policy.enabled &&
    !hasMatterOutsideToolGrant({ actorBotId: ctx.botId, sessionId: ctx.sessionId, targetKind: 'tool_web', governancePolicy: ctx.governancePolicy })
  ) {
    return { text: webAccessDisabledReason({ subject: 'web_search' }), isError: true }
  }
  const query = typeof args.query === 'string' ? args.query.trim() : ''
  if (!query) {
    return { text: 'web_search requires a non-empty string argument "query".', isError: true }
  }
  const maxResults = parseOptionalInt(args.max_results, 1, 8, 5)
  const domains = parseOptionalDomainsArg(args.domains)
  const outcome = await executeControlledWebSearch({
    query, maxResults, domains, domainPolicy: policy, vaultSecrets: secrets,
    signal: ctx.signal, searchConfig: fetchOptions?.searchConfig, fetchOptions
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
  const lines = [`Web search (${outcome.provider}) for "${scrubDirectToolText(outcome.query, secrets)}" — ${outcome.results.length} result(s):`]
  for (let i = 0; i < outcome.results.length; i += 1) {
    const r = outcome.results[i]!
    lines.push(`${i + 1}. ${r.title}`, `   URL: ${r.url}`)
    if (r.snippet) { lines.push(`   Snippet: ${r.snippet}`) }
  }
  if (outcome.filteredOutCount > 0) {
    lines.push(`(Filtered ${outcome.filteredOutCount} result(s) outside allowed public domain policy.)`)
  }
  const webSearchResults: NativeChatWebSearchResult[] = outcome.results.slice(0, 5).map((r) => ({ title: r.title, url: r.url }))
  return {
    text: lines.join('\n'), isError: false, webSearchResults,
    untrustedSourceLabel: `Web search results (${outcome.provider}) for "${query.slice(0, 80)}"`,
    webAuditMeta: { provider: outcome.provider }
  }
}

/** Executes 3-channel `web_fetch` (static HTTP, hosted PDF/OOXML, offscreen JS render) & saves an unverified web snapshot. */
export async function execDirectWebFetch(
  args: Record<string, unknown>,
  ctx: DirectToolRunContext,
  secrets: readonly string[],
  fetchOptions?: DirectWebFetchExtras
): Promise<DirectToolExecutionOutput> {
  const policy = defaultWebPolicy(ctx)
  if (
    !policy.enabled &&
    !hasMatterOutsideToolGrant({ actorBotId: ctx.botId, sessionId: ctx.sessionId, targetKind: 'tool_web', governancePolicy: ctx.governancePolicy })
  ) {
    return { text: webAccessDisabledReason({ subject: 'web_fetch' }), isError: true }
  }
  const rawUrl = typeof args.url === 'string' ? args.url.trim() : ''
  if (!rawUrl) {
    return { text: 'web_fetch requires a non-empty string argument "url".', isError: true }
  }
  const maxChars = parseOptionalInt(args.max_chars, 500, 24_000, 12_000)
  const startPage =
    typeof args.start_page === 'number' && Number.isFinite(args.start_page)
      ? Math.max(1, Math.floor(args.start_page))
      : undefined
  const endPage =
    typeof args.end_page === 'number' && Number.isFinite(args.end_page)
      ? Math.max(1, Math.floor(args.end_page))
      : undefined
  const sheetName = typeof args.sheet_name === 'string' && args.sheet_name.trim() ? args.sheet_name.trim() : undefined
  const saveEvidence = args.save_evidence !== false
  const forceRenderJs = args.render_js === true
  let approvedHost: string | undefined
  if (ctx.governancePolicy === 'approval') {
    try { approvedHost = new URL(rawUrl).hostname.toLowerCase() } catch { approvedHost = undefined }
  }

  const fetched = await guardedWebFetch(rawUrl, {
    domainPolicy: policy,
    enforceDomainPolicy: true,
    allowBinaryDocuments: true,
    truncateOversizedText: true,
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

  let fetchChannel: WebFetchChannelKind = 'static_http'
  let finalUrl = fetched.finalUrl
  let mediaType = fetched.contentType.split(';', 1)[0]?.trim() || 'text/html'
  let safeTitle = ''
  let safeDesc = ''
  let safeText = ''
  let snapshotText = ''
  let truncatedByByteCap = Boolean(fetched.truncatedByByteCap)
  let truncated = truncatedByByteCap
  let pageCount: number | undefined
  let rawFileSha256: string | undefined
  let extractionMethod: PelagoExtractionMethod | undefined
  let ocrModel: string | undefined
  let ocrPages: number[] | undefined
  let pageLineRanges: readonly DocumentPageLineRange[] | undefined

  if (fetched.detectedDocumentKind && fetched.rawBytes) {
    if (!hasValidDocumentMagicBytes(fetched.rawBytes, fetched.detectedDocumentKind)) {
      return {
        text: `web_fetch failed for ${scrubDirectToolText(fetched.finalUrl, secrets).slice(0, 300)}: response did not contain valid ${fetched.detectedDocumentKind.toUpperCase()} document bytes.`,
        isError: true,
        webAuditMeta: { finalUrl: fetched.finalUrl, redirectCount: fetched.redirectCount }
      }
    }
    const parsedDoc = await extractHostedWebDocument({
      bytes: fetched.rawBytes,
      kind: fetched.detectedDocumentKind,
      finalUrl: fetched.finalUrl,
      ...(startPage !== undefined ? { startPage } : {}),
      ...(endPage !== undefined ? { endPage } : {}),
      ...(sheetName ? { sheetName } : {}),
      extractPdf: fetchOptions?.extractPdf,
      visionOcr: buildDirectVisionOcrContext(ctx, { maxOcrPages: 3 })
    })
    fetchChannel = 'document_parser'
    mediaType = parsedDoc.mediaType ?? mediaType
    pageCount = parsedDoc.pageCount
    rawFileSha256 = parsedDoc.rawFileSha256
    extractionMethod = parsedDoc.extractionMethod
    ocrModel = parsedDoc.ocrModel
    ocrPages = parsedDoc.ocrPages
    pageLineRanges = parsedDoc.pageLineRanges
    safeTitle = scrubDirectToolText(parsedDoc.label, secrets)
    safeDesc = parsedDoc.truncationWarning ? scrubDirectToolText(parsedDoc.truncationWarning, secrets) : ''
    snapshotText = scrubDirectToolText(parsedDoc.text, secrets)
    truncated = Boolean(parsedDoc.truncated) || snapshotText.length > maxChars
    const mapPrefix = parsedDoc.documentMap ? `${scrubDirectToolText(parsedDoc.documentMap, secrets)}\n\n` : ''
    const bodyLimit = Math.max(500, maxChars - mapPrefix.length)
    safeText =
      snapshotText.length > bodyLimit
        ? `${mapPrefix}${snapshotText.slice(0, bodyLimit).trimEnd()}\n\n[truncated]`
        : `${mapPrefix}${snapshotText}`
  } else {
    let extracted = extractReadableWebContent(fetched.bodyText, fetched.contentType, fetched.finalUrl, maxChars)
    const antiBotWall = isAntiBotShellHtml(fetched.bodyText)
    if (forceRenderJs && antiBotWall) {
      return {
        text: `web_fetch refused dynamic JS render for ${scrubDirectToolText(fetched.finalUrl, secrets).slice(0, 300)}: target returned an anti-bot/CAPTCHA verification wall.`,
        isError: true,
        webAuditMeta: { finalUrl: fetched.finalUrl, redirectCount: fetched.redirectCount }
      }
    }
    const shouldRenderJs =
      !antiBotWall &&
      (forceRenderJs || needsDynamicJsRendering(fetched.bodyText, fetched.contentType, extracted.text))
    if (shouldRenderJs) {
      const renderFn = fetchOptions?.renderDynamicPage ?? renderDynamicWebPage
      try {
        const rendered = await renderFn({
          url: fetched.finalUrl,
          domainPolicy: policy,
          ...(approvedHost ? { allowedRedirectHost: approvedHost } : {}),
          vaultSecrets: secrets,
          timeoutMs: fetchOptions?.timeoutMs,
          signal: ctx.signal,
          resolveDns: fetchOptions?.resolveDns
        })
        if (rendered.ok) {
          const renderedExtracted = extractReadableWebContent(rendered.html, 'text/html', rendered.finalUrl, maxChars)
          if (renderedExtracted.text.length >= extracted.text.length || forceRenderJs) {
            extracted = { ...renderedExtracted, title: renderedExtracted.title || rendered.title }
            finalUrl = rendered.finalUrl
            fetchChannel = 'headless_browser'
            mediaType = 'text/html'
            truncatedByByteCap = false
          }
        } else if (forceRenderJs && !rendered.unavailable) {
          return {
            text: `web_fetch dynamic JS render failed for ${scrubDirectToolText(fetched.finalUrl, secrets).slice(0, 300)}: ${scrubDirectToolText(rendered.error, secrets)}`,
            isError: true,
            webAuditMeta: { finalUrl: fetched.finalUrl, redirectCount: fetched.redirectCount }
          }
        }
      } catch (err) {
        if (ctx.signal?.aborted || forceRenderJs) {
          throw err
        }
      }
    }
    safeTitle = scrubDirectToolText(extracted.title, secrets)
    safeDesc = scrubDirectToolText(extracted.description, secrets)
    safeText = scrubDirectToolText(extracted.text, secrets)
    snapshotText = scrubDirectToolText(extracted.fullText, secrets)
    truncated = truncatedByByteCap || extracted.truncated
  }

  const finalParsed = new URL(finalUrl)
  const domain = finalParsed.hostname.toLowerCase()
  const fetchedAt = Date.now()
  const label = safeTitle || `${domain}${finalParsed.pathname === '/' ? '' : finalParsed.pathname}`

  const artifactId = saveEvidence
    ? await persistWebSnapshotArtifact({
        saveVerifiedArtifact: ctx.saveVerifiedArtifact, sessionId: ctx.sessionId, botId: ctx.botId,
        worktreeId: ctx.worktreeId, secrets, label, description: safeDesc, finalUrl, domain,
        fetchedAt, status: fetched.status, mediaType, fetchChannel, truncated, truncatedByByteCap,
        pageCount, rawFileSha256, extractionMethod, ocrModel, ocrPages, pageLineRanges, snapshotText
      })
    : undefined

  return {
    text: formatWebFetchToolOutput({
      title: safeTitle, description: safeDesc, finalUrl, domain, status: fetched.status,
      fetchChannel, fetchedAt, pageCount, truncatedByByteCap, artifactId, text: safeText
    }),
    isError: false,
    webSearchResults: [{ title: label.slice(0, 160), url: finalUrl }],
    untrustedSourceLabel: `Webpage content from ${finalUrl}`,
    webAuditMeta: { finalUrl, redirectCount: fetched.redirectCount }
  }
}
