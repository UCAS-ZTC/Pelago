// Main-process image pre-fetcher for PDF export: validates every hop against SSRF rules,
// inlines reachable public images as data: URIs so BrowserWindow keeps `img-src data:` + `javascript: false`,
// and replaces SSRF-blocked or unreachable images with visible escaped HTML placeholders.
import { detectImageFileSignature } from '../../shared/file-content/image-file-signature'
import { getMainHttpClient } from '../network/http-client'
import { assertProxiedUrlSsrfPrecheck } from '../security/proxied-url-ssrf-precheck'

const MAX_CONCURRENCY = 4
const MAX_REDIRECTS = 4
const PER_IMAGE_TIMEOUT_MS = 8_000
const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const MAX_TOTAL_IMAGE_BYTES = 15 * 1024 * 1024

const IMG_TAG_RE = /<img\b(?:"[^"]*"|'[^']*'|[^'">])*>/gi
const SRC_ATTR_RE = /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i
const ALT_ATTR_RE = /\balt\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i
const SAFE_IMAGE_MIME_RE = /^image\/[a-z0-9.+-]+$/i

type ImageResolveOutcome =
  | { kind: 'inlined'; dataUri: string }
  | { kind: 'blocked' }
  | { kind: 'unavailable' }

type ImgMatch = {
  start: number
  end: number
  tag: string
  srcAttrStart: number
  srcAttrEnd: number
  url: string
  alt: string | null
}

function unescapeHtmlEntities(value: string): string {
  return value
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function renderImagePlaceholder(alt: string | null, blocked: boolean): string {
  const label = alt ? alt.trim() : ''
  const reason = blocked
    ? 'Image unavailable in PDF export (blocked by network policy)'
    : 'Image unavailable in PDF export'
  const text = label ? `${label} - ${reason}` : reason
  const escaped = escapeHtml(text)
  return `<span role="img" aria-label="${escaped}" style="display:inline-block;padding:6px 10px;border:1px dashed gray;border-radius:4px;background:whitesmoke;color:dimgray;font-size:12px;line-height:1.4;">${escaped}</span>`
}

function collectHttpImageMatches(html: string): ImgMatch[] {
  const matches: ImgMatch[] = []
  IMG_TAG_RE.lastIndex = 0
  let tagMatch: RegExpExecArray | null
  while ((tagMatch = IMG_TAG_RE.exec(html)) !== null) {
    const tag = tagMatch[0]
    const srcMatch = SRC_ATTR_RE.exec(tag)
    if (!srcMatch || srcMatch.index === undefined) {
      continue
    }
    const rawSrc = (srcMatch[1] ?? srcMatch[2] ?? srcMatch[3] ?? '').trim()
    const url = unescapeHtmlEntities(rawSrc)
    if (!/^https?:\/\//i.test(url)) {
      continue
    }
    const altMatch = ALT_ATTR_RE.exec(tag)
    const rawAlt = altMatch ? (altMatch[1] ?? altMatch[2] ?? altMatch[3] ?? '') : null
    matches.push({
      start: tagMatch.index,
      end: tagMatch.index + tag.length,
      tag,
      srcAttrStart: srcMatch.index,
      srcAttrEnd: srcMatch.index + srcMatch[0].length,
      url,
      alt: rawAlt !== null ? unescapeHtmlEntities(rawAlt) : null
    })
  }
  return matches
}

async function readBoundedBytes(response: Response, maxBytes: number): Promise<Buffer | null> {
  const contentLength = Number(response.headers.get('content-length') ?? '')
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    await response.body?.cancel().catch(() => undefined)
    return null
  }
  const reader = response.body?.getReader()
  if (!reader) {
    const buf = Buffer.from(await response.arrayBuffer())
    return buf.byteLength <= maxBytes ? buf : null
  }
  const chunks: Buffer[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) {
        break
      }
      if (!value) {
        continue
      }
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined)
        return null
      }
      chunks.push(Buffer.from(value))
    }
  } finally {
    reader.releaseLock()
  }
  return Buffer.concat(chunks)
}

function resolveImageMimeType(contentTypeHeader: string | null, bytes: Buffer): string | null {
  const declared = contentTypeHeader?.split(';')[0]?.trim().toLowerCase() ?? ''
  if (SAFE_IMAGE_MIME_RE.test(declared)) {
    return declared
  }
  const detected = detectImageFileSignature(bytes)
  return detected?.mimeType ?? null
}

async function fetchOneImageAsDataUri(
  initialUrl: string,
  budget: { remaining: number },
  parentSignal?: AbortSignal
): Promise<ImageResolveOutcome> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), PER_IMAGE_TIMEOUT_MS)
  timer.unref?.()
  const onParentAbort = (): void => controller.abort(parentSignal?.reason)
  parentSignal?.addEventListener('abort', onParentAbort, { once: true })
  if (parentSignal?.aborted) {
    controller.abort(parentSignal.reason)
  }

  try {
    const client = getMainHttpClient()
    let currentUrl = initialUrl
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      try {
        await assertProxiedUrlSsrfPrecheck(currentUrl, {
          allowPrivateNetwork: false,
          signal: controller.signal
        })
      } catch {
        return { kind: 'blocked' }
      }
      const response = client.fetchManualRedirects
        ? await client.fetchManualRedirects(currentUrl, {
            method: 'GET',
            signal: controller.signal
          })
        : await client.fetch(currentUrl, {
            method: 'GET',
            redirect: 'manual',
            signal: controller.signal
          })
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location')
        await response.body?.cancel().catch(() => undefined)
        if (!location || hop >= MAX_REDIRECTS) {
          return { kind: 'unavailable' }
        }
        let nextUrl: URL
        try {
          nextUrl = new URL(location, currentUrl)
        } catch {
          return { kind: 'unavailable' }
        }
        if (nextUrl.protocol !== 'http:' && nextUrl.protocol !== 'https:') {
          return { kind: 'blocked' }
        }
        currentUrl = nextUrl.toString()
        continue
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined)
        return { kind: 'unavailable' }
      }
      const maxForThisImage = Math.min(MAX_IMAGE_BYTES, budget.remaining)
      if (maxForThisImage <= 0) {
        await response.body?.cancel().catch(() => undefined)
        return { kind: 'unavailable' }
      }
      const bytes = await readBoundedBytes(response, maxForThisImage)
      if (!bytes || bytes.byteLength === 0) {
        return { kind: 'unavailable' }
      }
      const mimeType = resolveImageMimeType(response.headers.get('content-type'), bytes)
      if (!mimeType) {
        return { kind: 'unavailable' }
      }
      budget.remaining = Math.max(0, budget.remaining - bytes.byteLength)
      return { kind: 'inlined', dataUri: `data:${mimeType};base64,${bytes.toString('base64')}` }
    }
    return { kind: 'unavailable' }
  } catch {
    return { kind: 'unavailable' }
  } finally {
    clearTimeout(timer)
    parentSignal?.removeEventListener('abort', onParentAbort)
  }
}

/**
 * Resolves external `http(s)` `<img>` tags in `html` from the main process using SSRF-checked
 * manual-redirect fetches, inlining valid images as `data:` URIs and replacing blocked/failed
 * images with visible inline placeholders.
 */
export async function inlinePdfExportImages(html: string, signal?: AbortSignal): Promise<string> {
  const matches = collectHttpImageMatches(html)
  if (matches.length === 0) {
    return html
  }
  const uniqueUrls = [...new Set(matches.map((m) => m.url))]
  const outcomes = new Map<string, ImageResolveOutcome>()
  const budget = { remaining: MAX_TOTAL_IMAGE_BYTES }
  let cursor = 0
  const workers = Array.from({ length: Math.min(MAX_CONCURRENCY, uniqueUrls.length) }, async () => {
    while (cursor < uniqueUrls.length) {
      signal?.throwIfAborted()
      const url = uniqueUrls[cursor]!
      cursor += 1
      outcomes.set(url, await fetchOneImageAsDataUri(url, budget, signal))
    }
  })
  await Promise.all(workers)

  let out = ''
  let lastIndex = 0
  for (const match of matches) {
    out += html.slice(lastIndex, match.start)
    const outcome = outcomes.get(match.url) ?? { kind: 'unavailable' as const }
    out +=
      outcome.kind === 'inlined'
        ? `${match.tag.slice(0, match.srcAttrStart)}src="${outcome.dataUri}"${match.tag.slice(match.srcAttrEnd)}`
        : renderImagePlaceholder(match.alt, outcome.kind === 'blocked')
    lastIndex = match.end
  }
  out += html.slice(lastIndex)
  return out
}
