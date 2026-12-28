// One sentence for a proxy's HTML error page, so its markup never reaches the chat.
const HTML_PAGE_RE = /^(?:<!--[\s\S]{0,2000}?-->\s*)?<(?:!doctype\s+html|html|head|body)\b/i
const HTML_TITLE_RE = /<title[^>]{0,200}>([^<]{1,500})/i

/** Null when the body is not an HTML page. Only the page title says anything useful. */
export function describeHtmlErrorPage(body: string, status: number): string | null {
  if (!HTML_PAGE_RE.test(body)) {
    return null
  }
  const title = HTML_TITLE_RE.exec(body)?.[1]?.replace(/\s+/g, ' ').trim().slice(0, 120)
  return `Upstream request failed with HTTP ${status}${title ? ` (${title})` : ''}.`
}
