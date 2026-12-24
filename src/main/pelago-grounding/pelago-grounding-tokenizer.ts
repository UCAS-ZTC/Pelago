// CJK-aware Unicode & NFKC tokenizer preserving exact raw UTF-16 code-unit offsets (CRLF-safe).

export type GroundingToken = {
  /** Exact slice from the original raw text. */
  raw: string
  /** Lowercased NFKC-normalized token used for deterministic matching. */
  norm: string
  /** Inclusive UTF-16 code-unit start offset in the raw string. */
  start: number
  /** Exclusive UTF-16 code-unit end offset in the raw string. */
  end: number
  /** True for punctuation/symbol tokens kept for boundary fidelity. */
  isSymbol: boolean
}

export type LineColumn = {
  line: number
  col: number
}

// Matches:
// 1. Genuine financial accounting-negative parentheses (currency like ($2.4)/(¥100), decimal/thousands like (18.5)/(1,200),
//    or >=3-digit non-year integer like (500) — never years (1900)-(2099), footnotes (1)-(99), or percentages (12.5%)/(100%))
// 2. Latin/Unicode words (excluding Han/Hiragana/Katakana/Hangul matched per-char) without gluing CJK commas
// 3. Individual CJK/Hiragana/Katakana/Hangul characters (character-level Chinese alignment)
// 4. Semantic currency/unit symbols (%, $, ¥, €, £, ℃, °C, °F, ‰)
const TOKEN_PATTERN =
  /[(\uff08]\s*(?:[$\u00a5\u20ac\u00a3\uFF04\uFFE5]\s*(?:[0-9\uFF10-\uFF19]+(?:[,\uFF0C][0-9\uFF10-\uFF19]{3}(?![0-9\uFF10-\uFF19]))*(?:[.\uFF0E][0-9\uFF10-\uFF19]+)?|[.\uFF0E][0-9\uFF10-\uFF19]+)|[0-9\uFF10-\uFF19]{1,3}(?:[,\uFF0C][0-9\uFF10-\uFF19]{3}(?![0-9\uFF10-\uFF19]))+(?:[.\uFF0E][0-9\uFF10-\uFF19]+)?|[0-9\uFF10-\uFF19]+[.\uFF0E][0-9\uFF10-\uFF19]+|[.\uFF0E][0-9\uFF10-\uFF19]+|(?:(?!(?:19|20)[0-9\uFF10-\uFF19]{2}\s*[)\uff09])[0-9\uFF10-\uFF19]{3,}))\s*[)\uff09]|(?<![A-Za-z0-9\uFF10-\uFF19])[-\u2212\uff0d][$\u00a5\u20ac\u00a3\uFF04\uFFE5]\s*(?:[0-9\uFF10-\uFF19]+(?:[,\uFF0C][0-9\uFF10-\uFF19]{3}(?![0-9\uFF10-\uFF19]))*(?:[.\uFF0E][0-9\uFF10-\uFF19]+)?|[.\uFF0E][0-9\uFF10-\uFF19]+)|(?<![A-Za-z0-9\uFF10-\uFF19])[-\u2212\uff0d](?:[0-9\uFF10-\uFF19]+(?:[,\uFF0C][0-9\uFF10-\uFF19]{3}(?![0-9\uFF10-\uFF19]))*(?:[.\uFF0E][0-9\uFF10-\uFF19]+)?|[.\uFF0E][0-9\uFF10-\uFF19]+)|[0-9\uFF10-\uFF19]+(?:[,\uFF0C][0-9\uFF10-\uFF19]{3}(?![0-9\uFF10-\uFF19]))*(?:[.\uFF0E][0-9\uFF10-\uFF19]+)?|(?<![A-Za-z0-9\uFF10-\uFF19])[.\uFF0E][0-9\uFF10-\uFF19]+|(?:(?!\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul})[\p{L}\p{N}])+(?:[._\-\uFF0E](?:(?!\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul})[\p{L}\p{N}])+)*|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]|\u00b0[CcFf]|[%$\u00a5\u20ac\u00a3\u2103\u2030\uFF05\uFF04\uFFE5]/gu

const SYMBOL_ONLY_PATTERN = /^(?:[%$\u00a5\u20ac\u00a3\u2103\u2030]+|\u00b0[cf])$/

const ACCOUNTING_PAREN_EXACT_RE =
  /^\(\s*(?:([$\u00a5\u20ac\u00a3])\s*(\d{1,3}(?:,\d{3})*(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+)|(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+\.\d+|\.\d+|(?!(?:19|20)\d\d\s*\))\d{3,}))\s*\)$/
const ACCOUNTING_PAREN_EXTRACT_RE =
  /\(\s*(?:([$\u00a5\u20ac\u00a3])\s*(\d{1,3}(?:,\d{3})*(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+)|(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+\.\d+|\.\d+|(?!(?:19|20)\d\d\s*\))\d{3,}))\s*\)/g
const NEGATIVE_CURRENCY_EXACT_RE = /^-[$\u00a5\u20ac\u00a3]\s*(\d+(?:,\d{3}(?!\d))*(?:\.\d+)?|\.\d+)$/
const NEGATIVE_CURRENCY_EXTRACT_RE =
  /(?<![A-Za-z0-9.])-[$\u00a5\u20ac\u00a3]\s*(\d+(?:,\d{3}(?!\d))*(?:\.\d+)?|\.\d+)/g

/** Returns true only for genuine financial accounting-negative parentheses (currency, decimal, or thousands-grouped). */
export function isAccountingNegativeParen(raw: string): boolean {
  return ACCOUNTING_PAREN_EXACT_RE.test(raw.normalize('NFKC'))
}

function canonicalizeAsciiNumber(raw: string): string {
  const signed = raw.startsWith('-')
  const unsigned = signed ? raw.slice(1) : raw
  const normalized = unsigned.startsWith('.') ? `0${unsigned}` : unsigned
  const [intRaw, fracRaw] = normalized.split('.')
  const normInt = (intRaw ?? '0').replace(/^0+(?=\d)/, '') || '0'
  const normFrac = (fracRaw ?? '').replace(/0+$/, '')
  const body = normFrac ? `${normInt}.${normFrac}` : normInt
  if (body === '0') {
    return '0'
  }
  return signed ? `-${body}` : body
}

/** Normalizes a token for comparison (NFKC fullwidth->halfwidth + lowercase + canonical signed numbers). */
export function normalizeGroundingToken(raw: string): string {
  const nfkc = raw
    .normalize('NFKC')
    .replace(/[\u2212\uFF0D]/g, '-')
    .toLowerCase()
  if (isAccountingNegativeParen(nfkc)) {
    const inner = nfkc
      .slice(1, -1)
      .trim()
      .replace(/^[$\u00a5\u20ac\u00a3]\s*/, '')
      .replace(/%$/, '')
      .trim()
    const numeric = `-${inner.replace(/(?<=\d),(?=\d{3}(?!\d))/g, '')}`
    if (/^-(?:\d+(?:\.\d+)?|\.\d+)$/.test(numeric)) {
      return canonicalizeAsciiNumber(numeric)
    }
  }
  const negCurMatch = NEGATIVE_CURRENCY_EXACT_RE.exec(nfkc)
  if (negCurMatch) {
    const numeric = `-${negCurMatch[1]!.replace(/(?<=\d),(?=\d{3}(?!\d))/g, '')}`
    if (/^-(?:\d+(?:\.\d+)?|\.\d+)$/.test(numeric)) {
      return canonicalizeAsciiNumber(numeric)
    }
  }
  const numeric = nfkc.replace(/(?<=\d),(?=\d{3}(?!\d))/g, '')
  if (/^-?(?:\d+(?:\.\d+)?|\.\d+)$/.test(numeric)) {
    return canonicalizeAsciiNumber(numeric)
  }
  return nfkc
}

/**
 * Tokenizes raw text without modifying CRLF/whitespace so every token's [start, end]
 * maps verbatim onto raw UTF-16 offsets (matching disk files and Monaco editor offsets).
 */
export function tokenizeForGrounding(text: string): GroundingToken[] {
  const tokens: GroundingToken[] = []
  TOKEN_PATTERN.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = TOKEN_PATTERN.exec(text)) !== null) {
    const raw = match[0]
    const norm = normalizeGroundingToken(raw)
    if (!norm) {
      continue
    }
    tokens.push({
      raw,
      norm,
      start: match.index,
      end: match.index + raw.length,
      isSymbol: SYMBOL_ONLY_PATTERN.test(norm)
    })
  }
  return tokens
}

/** Extracts canonical signed numeric literals (NFKC + comma-stripped + accounting parentheses `(18.5)` -> `-18.5`). */
export function extractCanonicalNumbers(text: string): string[] {
  const nfkc = text.normalize('NFKC').replace(/[\u2212\uFF0D]/g, '-')
  const collapsed = nfkc
    .replace(
      ACCOUNTING_PAREN_EXTRACT_RE,
      (_match, _cur: string | undefined, curNum: string | undefined, finNum: string | undefined) =>
        ` -${curNum ?? finNum ?? ''} `
    )
    .replace(NEGATIVE_CURRENCY_EXTRACT_RE, (_match, curNum: string) => ` -${curNum} `)
    .replace(/(?<=\d),(?=\d{3}(?!\d))/g, '')
  const matches = collapsed.match(
    /(?<![A-Za-z0-9.])-\d+(?:\.\d+)?|(?<![A-Za-z0-9.])-?\.\d+|\d+(?:\.\d+)?/g
  )
  if (!matches) {
    return []
  }
  return matches.map(canonicalizeAsciiNumber)
}

const CHINESE_NUMERAL_REGEX =
  /[\u96f6\u3007\u4e00\u4e8c\u4e24\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d\u5341\u767e\u5343\u4e07\u4ebf\u58f9\u8d30\u53c1\u8086\u4f0d\u9646\u67d2\u634c\u7396\u62fe\u4f70\u4edf\u842c]{2,}|[\u96f6\u3007\u4e00\u4e8c\u4e24\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d\u5341\u58f9\u8d30\u53c1\u8086\u4f0d\u9646\u67d2\u634c\u7396\u62fe](?=[%\u2030\u5143\u4e07\u4ebf\u5343\u767e\u4e2a\u6b21\u500d\u5e74\u5929\u6708\u65e5\u5ea6])/g

function extractChineseNumerals(text: string): string[] {
  const matches = text.match(CHINESE_NUMERAL_REGEX)
  return matches ? [...matches] : []
}

const ZH_NON_UNIT_WORDS_REGEX =
  /\u4e8b\u534a\u529f\u500d|\u5343\u65b9\u767e\u8ba1|\u5143\u65e6|\u5143\u7d20|\u5355\u5143|\u767e\u8d27|\u4e07\u4e00|\u5343\u4e07|\u516c\u5143|\u5143\u5e74|\u591a\u5143|\u4e00\u5143\u5316|\u767e\u79d1|\u767e\u59d3/g
const HONORIFIC_MS_REGEX = /(?<![A-Za-z0-9])Ms\.(?![A-Za-z0-9])/g
const UNIT_MARKER_REGEX =
  /\u00b0[cf]|[%\u2030$\u00a5\u20ac\u00a3]|\u7f8e\u5143|\u6b27\u5143|[\u4e07\u4ebf\u5343\u767e\u5143\u500d]|(?<![a-z0-9])(?:trillion|billion|million|thousand|usd|eur|cny|rmb|gbp|jpy|tb|gb|mb|kb|ms|kg|lb)(?![a-z0-9])/g
const CRITICAL_UNIT_MARKER_REGEX =
  /[%\u2030$\u00a5\u20ac\u00a3]|\u7f8e\u5143|\u6b27\u5143|[\u4e07\u4ebf\u5343\u767e\u5143\u500d]|(?<![a-z0-9])(?:trillion|billion|million|thousand|usd|eur|cny|rmb|gbp|jpy|tb|gb|mb|kb)(?![a-z0-9])/g

function extractUnitMarkers(text: string): string[] {
  const scrubbed = text
    .normalize('NFKC')
    .replace(ZH_NON_UNIT_WORDS_REGEX, ' ')
    .replace(HONORIFIC_MS_REGEX, ' ')
    .toLowerCase()
  const matches = scrubbed.match(UNIT_MARKER_REGEX)
  return matches ? [...matches] : []
}

function extractCriticalUnitMarkers(text: string): string[] {
  const scrubbed = text
    .normalize('NFKC')
    .replace(ZH_NON_UNIT_WORDS_REGEX, ' ')
    .replace(HONORIFIC_MS_REGEX, ' ')
    .toLowerCase()
  const matches = scrubbed.match(CRITICAL_UNIT_MARKER_REGEX)
  return matches ? [...matches] : []
}

const ZH_NON_NEGATING_COMPOUNDS_REGEX =
  /\u4e0d\u53ef\u5426\u8ba4|\u4e0d\u53ef\u9006|\u4e0d\u52a8\u4ea7|\u4e0d\u9508\u94a2|\u65e0\u4eba\u673a|\u4e0d\u540c|\u4e0d\u9519|\u4e0d\u65ad|\u4e0d\u5c11|\u4e0d\u51e1|\u4e0d\u4fd7|\u4e0d\u83f2|\u4e0d\u96be|\u4e0d\u4e4f|\u4e0d\u7981|\u4e0d\u4ec5|\u65e0\u8bba|\u65e0\u7ebf|\u65e0\u635f|\u65e0\u7591|\u65e0\u5173|\u65e0\u7f1d|\u65e0\u9650|\u672a\u6765|\u672a\u5fc5|\u672a\u77e5|\u975e\u5e38|\u975e\u6d32|\u662f\u5426|\u5426\u5219/g
const NEGATION_MARKER_REGEX =
  /\u6ca1\u6709|\u5e76\u975e|\u7edd\u4e0d|\u5426\u8ba4|\u5426\u5b9a|\u5426\u51b3|\u7981\u6b62|\u4e25\u7981|\u7f3a\u4e4f|[\u4e0d\u672a\u65e0\u975e\u5426]|(?<![a-z0-9'])(?:not|no|never|without|neither|nor|none|nothing|fail|failed|fails|failing|deny|denied|denies|unable|zero|cannot|can't|don't|didn't|doesn't|won't|isn't|aren't|wasn't|weren't|shouldn't|wouldn't|couldn't|haven't|hasn't|hadn't)(?![a-z0-9'])/g

/** Extracts English & CJK negation/polarity markers in canonical form. */
export function extractNegationMarkers(text: string): string[] {
  const normalized = text
    .normalize('NFKC')
    .replace(/[\u2018\u2019\u02BC\uFF07]/g, "'")
    .replace(ZH_NON_NEGATING_COMPOUNDS_REGEX, ' ')
    .toLowerCase()
  const matches = normalized.match(NEGATION_MARKER_REGEX)
  return matches ? [...matches] : []
}

/** Verifies symmetric negation/polarity parity so dropping OR inserting a negation never passes grounding. */
export function hasNegationIntegrity(extractionText: string, matchedSourceText: string): boolean {
  const claimed = extractNegationMarkers(extractionText)
  const source = extractNegationMarkers(matchedSourceText)
  if (claimed.length !== source.length) {
    return false
  }
  return multisetContains(source, claimed) && multisetContains(claimed, source)
}

function multisetContains(
  sourceItems: readonly string[],
  claimedItems: readonly string[]
): boolean {
  if (claimedItems.length === 0) {
    return true
  }
  if (sourceItems.length < claimedItems.length) {
    return false
  }
  const counts = new Map<string, number>()
  for (const item of sourceItems) {
    counts.set(item, (counts.get(item) ?? 0) + 1)
  }
  for (const item of claimedItems) {
    const remaining = counts.get(item) ?? 0
    if (remaining <= 0) {
      return false
    }
    counts.set(item, remaining - 1)
  }
  return true
}

/**
 * Verifies every numeric literal (signed ASCII & Chinese numerals) and numeric unit/currency marker
 * in `extractionText` is present (respecting multiplicity) inside `matchedSourceText`.
 * Prevents hallucinations like `18.5% -> 81.5%`, `-18.5 -> 18.5`, `18.5 亿元 -> 18.5 万元`, or `百分之十八 -> 百分之八十`.
 */
export function hasNumericIntegrity(extractionText: string, matchedSourceText: string): boolean {
  const claimedNums = extractCanonicalNumbers(extractionText)
  const sourceNums = extractCanonicalNumbers(matchedSourceText)
  if (!multisetContains(sourceNums, claimedNums)) {
    return false
  }
  const claimedZhNums = extractChineseNumerals(extractionText)
  const sourceZhNums = extractChineseNumerals(matchedSourceText)
  if (!multisetContains(sourceZhNums, claimedZhNums)) {
    return false
  }
  if (
    claimedNums.length > 0 ||
    claimedZhNums.length > 0 ||
    sourceNums.length > 0 ||
    sourceZhNums.length > 0
  ) {
    const claimedUnits = extractUnitMarkers(extractionText)
    const sourceUnits = extractUnitMarkers(matchedSourceText)
    if (!multisetContains(sourceUnits, claimedUnits)) {
      return false
    }
    // Bidirectional check on critical magnitude/percentage/currency units so dropping `亿`/`万`/`million`/`%`/`$` never passes.
    const claimedCritical = extractCriticalUnitMarkers(extractionText)
    const sourceCritical = extractCriticalUnitMarkers(matchedSourceText)
    if (!multisetContains(claimedCritical, sourceCritical)) {
      return false
    }
  }
  return true
}

/** Precomputes 0-based UTF-16 start offset of every line (counts `\n`, CRLF- and LF-safe). */
export function computeLineStarts(text: string): number[] {
  const starts: number[] = [0]
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) {
      starts.push(i + 1)
    }
  }
  return starts
}

/** Binary-searches a precomputed `lineStarts` table for 1-based `{ line, col }` at `offset`. */
export function offsetToLineColumn(lineStarts: readonly number[], offset: number): LineColumn {
  const clamped = Math.max(0, offset)
  let lo = 0
  let hi = lineStarts.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if ((lineStarts[mid] ?? 0) <= clamped) {
      lo = mid
    } else {
      hi = mid - 1
    }
  }
  const lineStart = lineStarts[lo] ?? 0
  return {
    line: lo + 1,
    col: clamped - lineStart + 1
  }
}
