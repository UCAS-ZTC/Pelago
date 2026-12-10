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
// 1. Signed/unsigned decimals & thousand-grouped numbers (preserving `-` sign, e.g. -18.5, .5, 1,250.50)
// 2. Latin/Unicode words (excluding Han/Hiragana/Katakana/Hangul matched per-char) without gluing CJK commas
// 3. Individual CJK/Hiragana/Katakana/Hangul characters (character-level Chinese alignment)
// 4. Semantic currency/unit symbols (%, $, ¥, €, £, ℃, °C, °F, ‰)
const TOKEN_PATTERN =
  /(?<![A-Za-z0-9\uFF10-\uFF19])[-−－](?:[0-9\uFF10-\uFF19]+(?:[,\uFF0C][0-9\uFF10-\uFF19]{3}(?![0-9\uFF10-\uFF19]))*(?:[.\uFF0E][0-9\uFF10-\uFF19]+)?|[.\uFF0E][0-9\uFF10-\uFF19]+)|[0-9\uFF10-\uFF19]+(?:[,\uFF0C][0-9\uFF10-\uFF19]{3}(?![0-9\uFF10-\uFF19]))*(?:[.\uFF0E][0-9\uFF10-\uFF19]+)?|(?<![A-Za-z0-9\uFF10-\uFF19])[.\uFF0E][0-9\uFF10-\uFF19]+|(?:(?!\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul})[\p{L}\p{N}])+(?:[._\-\uFF0E](?:(?!\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul})[\p{L}\p{N}])+)*|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]|°[CcFf]|[%$¥€£℃‰\uFF05\uFF04\uFFE5]/gu

const SYMBOL_ONLY_PATTERN = /^(?:[%$¥€£℃‰]+|°[cf])$/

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

/** Extracts canonical signed numeric literals (NFKC + comma-stripped + leading decimals) for the Numeric Integrity Gate. */
export function extractCanonicalNumbers(text: string): string[] {
  const nfkc = text.normalize('NFKC').replace(/[\u2212\uFF0D]/g, '-')
  const collapsed = nfkc.replace(/(?<=\d),(?=\d{3}(?!\d))/g, '')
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

const UNIT_MARKER_REGEX = /°[cf]|[%‰$¥€£万亿]/g

function extractUnitMarkers(text: string): string[] {
  const nfkc = text.normalize('NFKC').toLowerCase()
  const matches = nfkc.match(UNIT_MARKER_REGEX)
  return matches ? [...matches] : []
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
  if (!multisetContains(extractCanonicalNumbers(matchedSourceText), claimedNums)) {
    return false
  }
  const claimedZhNums = extractChineseNumerals(extractionText)
  if (!multisetContains(extractChineseNumerals(matchedSourceText), claimedZhNums)) {
    return false
  }
  if (claimedNums.length > 0 || claimedZhNums.length > 0) {
    const claimedUnits = extractUnitMarkers(extractionText)
    if (!multisetContains(extractUnitMarkers(matchedSourceText), claimedUnits)) {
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
