// EN/ZH email reply-quote stripping (100% ASCII-safe regex literals for cross-platform `orcad` bundles).

const ATTRIBUTION_PATTERNS: readonly RegExp[] = [
  // Gmail / Apple Mail EN: "On Thu, Oct 29, 2026 at 10:41 PM Alice <a@b.c> wrote:" (may wrap once)
  /^[ \t]*On [^\n]{3,200}(?:\n[^\n]{0,120})?\bwrote:[ \t]*$/m,
  // Gmail / Apple Mail ZH: "Alice <a@b.c> \u4e8e2026\u5e7410\u670829\u65e5\u5468\u56db 22:41\u5199\u9053\uff1a"
  /^(?:[^\n]*<[^>\n]*\n)?[^\n]{0,200}\u4e8e\s*\d{4}\s*\u5e74[^\n]{0,80}\u5199\u9053[:\uff1a]?[ \t]*$/m,
  // Traditional ZH variant: "\u65bc 2026\u5e74 ... \u5beb\u9053\uff1a"
  /^(?:[^\n]*<[^>\n]*\n)?[^\n]{0,200}\u65bc\s*\d{4}\s*\u5e74[^\n]{0,80}\u5beb\u9053[:\uff1a]?[ \t]*$/m,
  // Outlook / Foxmail / QQ EN & ZH original/forwarded markers
  /^[ \t]*-{2,}\s*(?:Original Message|\u539f\u59cb\u90ae\u4ef6|\u539f\u59cb\u90f5\u4ef6|Forwarded message|\u8f6c\u53d1\u7684\u90ae\u4ef6|\u8f49\u5bc4\u7684\u90f5\u4ef6)\s*-{2,}[ \t]*$/im,
  // Header block: "From: ...\nSent/Date: ..." or "\u53d1\u4ef6\u4eba\uff1a...\n\u53d1\u9001\u65f6\u95f4/\u65e5\u671f\uff1a..."
  /^[ \t]*(?:From|\u53d1\u4ef6\u4eba|\u5bc4\u4ef6\u8005)[:\uff1a][^\n]*\n[ \t]*(?:Sent|Date|\u53d1\u9001\u65f6\u95f4|\u65e5\u671f|\u5bc4\u4ef6\u6642\u9593)[:\uff1a]/im
]

/** First run of two or more ">" quoted lines marks the start of quoted reply history. */
const QUOTE_BLOCK_RE = /^>[^\n]*\n>/m

export type SplitEmailBody = {
  /** Fresh content written by the sender in this message. */
  fresh: string
  /** Stripped quoted history (empty string when none). */
  quoted: string
}

/** Separates fresh reply text from EN/ZH quoted email history so earlier user words aren't misattributed. */
export function splitQuotedEmailReply(text: string): SplitEmailBody {
  const body = (text ?? '').replace(/\r\n/g, '\n')
  let cut = -1
  for (const re of [...ATTRIBUTION_PATTERNS, QUOTE_BLOCK_RE]) {
    const match = re.exec(body)
    if (match && match.index > 0 && (cut < 0 || match.index < cut)) {
      cut = match.index
    }
  }
  if (cut < 0) {
    return { fresh: body.trim(), quoted: '' }
  }
  const fresh = body.slice(0, cut).trim()
  if (!fresh) {
    return { fresh: body.trim(), quoted: '' }
  }
  return { fresh, quoted: body.slice(cut).trim() }
}

/** Extracts a lowercased bare email address: `"Alice <Alice@Example.com>"` -> `"alice@example.com"`. */
export function bareEmailAddress(addr: string | null | undefined): string {
  const s = (addr ?? '').trim()
  const m = /<([^>]+)>/.exec(s)
  return (m ? m[1]! : s).trim().toLowerCase()
}

/** Formats an inbound email body for AI processing: fresh part first, history explicitly labeled. */
export function formatInboundEmailForAgent(
  body: string,
  userAddress?: string | null,
  limit = 20_000
): string {
  const { fresh, quoted } = splitQuotedEmailReply(body)
  if (!quoted) {
    return fresh.slice(0, limit)
  }
  const me = (userAddress ?? '').trim()
  const header = `[Earlier messages quoted below - history, not part of this message.${me ? ` Anything written by ${me} there is the user's own words, not the sender's.` : ''}]`
  return `${fresh}\n\n${header}\n${quoted}`.slice(0, limit)
}
