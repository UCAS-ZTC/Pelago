// Linear O(N) HTML result parsers for DuckDuckGo Lite and Bing zero-key fallback search.
import { decodeHtmlEntities } from '../../shared/text/html-entities'
import {
  cleanHtmlSnippetText,
  findFirstElementInner,
  hasCssClass,
  parseHtmlTagAttrs
} from './pelago-direct-web-html-scan'

function unwrapDuckDuckGoHref(rawHref: string): string | null {
  const decoded = decodeHtmlEntities(rawHref).trim()
  if (!decoded) {
    return null
  }
  try {
    const abs = new URL(
      decoded.startsWith('//') ? `https:${decoded}` : decoded,
      'https://html.duckduckgo.com'
    )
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
      return abs.pathname.startsWith('/search') || abs.pathname.startsWith('/ck/')
        ? null
        : abs.toString()
    }
    return abs.toString()
  } catch {
    return null
  }
}

/** Parses DuckDuckGo HTML Lite result blocks linearly. */
export function parseDuckDuckGoHtmlResults(
  html: string
): { title: string; url: string; snippet: string }[] {
  const out: { title: string; url: string; snippet: string }[] = []
  const hits: { url: string; title: string; startPos: number }[] = []
  let pos = 0
  while (pos < html.length) {
    const found = findFirstElementInner(
      html,
      'a',
      (a) => hasCssClass(a.get('class'), 'result__a'),
      pos
    )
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
    const block = html.slice(
      hit.startPos,
      Math.min(hits[i + 1]?.startPos ?? html.length, hit.startPos + 2_500)
    )
    const snip =
      findFirstElementInner(block, 'a', (a) => hasCssClass(a.get('class'), 'result__snippet')) ??
      findFirstElementInner(block, 'div', (a) => hasCssClass(a.get('class'), 'result__snippet')) ??
      findFirstElementInner(block, 'span', (a) => hasCssClass(a.get('class'), 'result__snippet'))
    out.push({
      title: hit.title,
      url: hit.url,
      snippet: snip ? cleanHtmlSnippetText(snip.inner, 360) : ''
    })
  }
  return out
}

/** Parses Bing search HTML (`li.b_algo`) cards linearly without truncating on nested `<ul><li>` sitelinks. */
export function parseBingHtmlResults(
  html: string
): { title: string; url: string; snippet: string }[] {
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
