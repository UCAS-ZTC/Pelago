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
  /[(（]\s*(?:[$¥€£\uFF04\uFFE5]\s*(?:[0-9\uFF10-\uFF19]+(?:[,\uFF0C][0-9\uFF10-\uFF19]{3}(?![0-9\uFF10-\uFF19]))*(?:[.\uFF0E][0-9\uFF10-\uFF19]+)?|[.\uFF0E][0-9\uFF10-\uFF19]+)|[0-9\uFF10-\uFF19]{1,3}(?:[,\uFF0C][0-9\uFF10-\uFF19]{3}(?![0-9\uFF10-\uFF19]))+(?:[.\uFF0E][0-9\uFF10-\uFF19]+)?|[0-9\uFF10-\uFF19]+[.\uFF0E][0-9\uFF10-\uFF19]+|[.\uFF0E][0-9\uFF10-\uFF19]+|(?:(?!(?:19|20)[0-9\uFF10-\uFF19]{2}\s*[)）])[0-9\uFF10-\uFF19]{3,}))\s*[)）]|(?<![A-Za-z0-9\uFF10-\uFF19])[-−－][$¥€£\uFF04\uFFE5]\s*(?:[0-9\uFF10-\uFF19]+(?:[,\uFF0C][0-9\uFF10-\uFF19]{3}(?![0-9\uFF10-\uFF19]))*(?:[.\uFF0E][0-9\uFF10-\uFF19]+)?|[.\uFF0E][0-9\uFF10-\uFF19]+)|(?<![A-Za-z0-9\uFF10-\uFF19])[-−－](?:[0-9\uFF10-\uFF19]+(?:[,\uFF0C][0-9\uFF10-\uFF19]{3}(?![0-9\uFF10-\uFF19]))*(?:[.\uFF0E][0-9\uFF10-\uFF19]+)?|[.\uFF0E][0-9\uFF10-\uFF19]+)|[0-9\uFF10-\uFF19]+(?:[,\uFF0C][0-9\uFF10-\uFF19]{3}(?![0-9\uFF10-\uFF19]))*(?:[.\uFF0E][0-9\uFF10-\uFF19]+)?|(?<![A-Za-z0-9\uFF10-\uFF19])[.\uFF0E][0-9\uFF10-\uFF19]+|(?:(?!\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul})[\p{L}\p{N}])+(?:[._\-\uFF0E](?:(?!\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul})[\p{L}\p{N}])+)*|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]|°[CcFf]|[%$¥€£℃‰\uFF05\uFF04\uFFE5]/gu

const SYMBOL_ONLY_PATTERN = /^(?:[%$¥€£℃‰]+|°[cf])$/

const ACCOUNTING_PAREN_EXACT_RE =
  /^\(\s*(?:([$¥€£])\s*(\d{1,3}(?:,\d{3})*(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+)|(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+\.\d+|\.\d+|(?!(?:19|20)\d\d\s*\))\d{3,}))\s*\)$/
const ACCOUNTING_PAREN_EXTRACT_RE =
  /\(\s*(?:([$¥€£])\s*(\d{1,3}(?:,\d{3})*(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+)|(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+\.\d+|\.\d+|(?!(?:19|20)\d\d\s*\))\d{3,}))\s*\)/g
const NEGATIVE_CURRENCY_EXACT_RE = /^-[$¥€£]\s*(\d+(?:,\d{3}(?!\d))*(?:\.\d+)?|\.\d+)$/
const NEGATIVE_CURRENCY_EXTRACT_RE =
  /(?<![A-Za-z0-9.])-[$¥€£]\s*(\d+(?:,\d{3}(?!\d))*(?:\.\d+)?|\.\d+)/g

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
      .replace(/^[$¥€£]\s*/, '')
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
  /[零〇一二两三四五六七八九十百千万亿壹贰叁肆伍陆柒捌玖拾佰仟萬]{2,}|[零〇一二两三四五六七八九十壹贰叁肆伍陆柒捌玖拾](?=[%‰元万亿千百个次倍年天月日度])/g

function extractChineseNumerals(text: string): string[] {
  const matches = text.match(CHINESE_NUMERAL_REGEX)
  return matches ? [...matches] : []
}

const ZH_NON_UNIT_WORDS_REGEX =
  /事半功倍|千方百计|元旦|元素|单元|百货|万一|千万|公元|元年|多元|一元化|百科|百姓/g
const HONORIFIC_MS_REGEX = /(?<![A-Za-z0-9])Ms\.(?![A-Za-z0-9])/g
const UNIT_MARKER_REGEX =
  /°[cf]|[%‰$¥€£]|美元|欧元|[万亿千百元倍]|(?<![a-z0-9])(?:trillion|billion|million|thousand|usd|eur|cny|rmb|gbp|jpy|tb|gb|mb|kb|ms|kg|lb)(?![a-z0-9])/g
const CRITICAL_UNIT_MARKER_REGEX =
  /[%‰$¥€£]|美元|欧元|[万亿千百元倍]|(?<![a-z0-9])(?:trillion|billion|million|thousand|usd|eur|cny|rmb|gbp|jpy|tb|gb|mb|kb)(?![a-z0-9])/g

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
  /不可否认|不可逆|不动产|不锈钢|无人机|不同|不错|不断|不少|不凡|不俗|不菲|不难|不乏|不禁|不仅|无论|无线|无损|无疑|无关|无缝|无限|未来|未必|未知|非常|非洲|是否|否则/g
const NEGATION_MARKER_REGEX =
  /没有|并非|绝不|否认|否定|否决|禁止|严禁|缺乏|[不未无非否]|(?<![a-z0-9'])(?:not|no|never|without|neither|nor|none|nothing|fail|failed|fails|failing|deny|denied|denies|unable|zero|cannot|can't|don't|didn't|doesn't|won't|isn't|aren't|wasn't|weren't|shouldn't|wouldn't|couldn't|haven't|hasn't|hadn't)(?![a-z0-9'])/g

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
