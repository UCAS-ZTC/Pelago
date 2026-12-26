// Zero-dependency CJK pre-tokenizer built on V8/ICU Intl.Segmenter + CJK bigrams.
// Pure ASCII/English/code identifiers (e.g. `foo_bar.ts`, `C++`, `src/a/b.ts`) bypass
// segmentation completely so SQLite FTS5 `unicode61 tokenchars '_.-/+'` stays 100% intact.

const HAS_CJK_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u
const CJK_RUN_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/gu
// Matches non-CJK characters that SQLite FTS5 `unicode61 tokenchars '_.-/+'` treats as part of a token.
const NON_CJK_TOKEN_CHAR_RE = /[\p{L}\p{N}\p{M}\p{Co}_./+-]/u
const NON_CJK_WORD_RE = /[\p{L}\p{N}\p{M}\p{Co}_./+-]+/gu
const HAS_WORD_CHAR_RE = /[\p{L}\p{N}\p{Co}]/u

type WordSegmenter = {
  segment(input: string): Iterable<{ segment: string; isWordLike?: boolean }>
}

let cachedSegmenter: WordSegmenter | null | undefined

function getCjkSegmenter(): WordSegmenter | null {
  if (cachedSegmenter !== undefined) {
    return cachedSegmenter
  }
  try {
    cachedSegmenter =
      typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
        ? new Intl.Segmenter('zh-CN', { granularity: 'word' })
        : null
  } catch {
    cachedSegmenter = null
  }
  return cachedSegmenter
}

/** Fast check for Chinese / Japanese Kana runs that lack whitespace word boundaries. */
export function containsCjk(text: string): boolean {
  return HAS_CJK_RE.test(text)
}

/** Segments a contiguous CJK run into dictionary words via built-in `Intl.Segmenter('zh-CN')`. */
export function segmentCjkRun(run: string): string[] {
  if (!run) {
    return []
  }
  const segmenter = getCjkSegmenter()
  if (!segmenter) {
    return [...run]
  }
  const segments: string[] = []
  for (const part of segmenter.segment(run)) {
    if (part.segment.length > 0 && part.isWordLike !== false) {
      segments.push(part.segment)
    }
  }
  return segments.length > 0 ? segments : [...run]
}

function isNonCjkTokenChar(char: string | undefined): boolean {
  return char !== undefined && !HAS_CJK_RE.test(char) && NON_CJK_TOKEN_CHAR_RE.test(char)
}

/**
 * Inserts spaces around `Intl.Segmenter` word segments inside CJK runs and at CJK↔ASCII token
 * boundaries while leaving pure English, code paths, and symbols (`foo_bar.ts`, `C++`) untouched.
 */
export function segmentCjkText(text: string): string {
  if (!text || !HAS_CJK_RE.test(text)) {
    return text
  }
  let out = ''
  let lastIndex = 0
  CJK_RUN_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = CJK_RUN_RE.exec(text)) !== null) {
    const start = match.index
    const run = match[0]
    const end = start + run.length
    if (start > lastIndex) {
      out += text.slice(lastIndex, start)
    }
    const needLeadingSpace = start > 0 && isNonCjkTokenChar(text[start - 1])
    const needTrailingSpace = end < text.length && isNonCjkTokenChar(text[end])
    const segmented = segmentCjkRun(run).join(' ')
    if (needLeadingSpace) {
      out += ' '
    }
    out += segmented
    if (needTrailingSpace) {
      out += ' '
    }
    lastIndex = end
  }
  if (lastIndex < text.length) {
    out += text.slice(lastIndex)
  }
  return out
}

/**
 * Extracts deduplicated CJK bigrams and multi-character dictionary words from CJK runs in `text`.
 * Combined with `segmentCjkText()`, this guarantees 100% recall for arbitrary 2+ char domain
 * compounds (e.g. `模型路由中心`, `工作区`, `数据库`, `超时排查`) even across segmenter splits.
 */
export function extractCjkBigramTerms(text: string, limit = 4000): string[] {
  if (!text || limit <= 0 || !HAS_CJK_RE.test(text)) {
    return []
  }
  const out: string[] = []
  const seen = new Set<string>()
  const push = (term: string): boolean => {
    if (seen.has(term)) {
      return false
    }
    seen.add(term)
    out.push(term)
    return out.length >= limit
  }

  CJK_RUN_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = CJK_RUN_RE.exec(text)) !== null) {
    const run = match[0]
    const chars = [...run]
    if (chars.length < 2) {
      continue
    }
    // Emit overlapping CJK bigrams across the entire contiguous run.
    for (let i = 0; i < chars.length - 1; i += 1) {
      if (push(`${chars[i]}${chars[i + 1]}`)) {
        return out
      }
    }
    // Also preserve multi-char dictionary words (3+ chars like `上下文`, `乒乓球`).
    for (const seg of segmentCjkRun(run)) {
      if ([...seg].length >= 3 && push(seg)) {
        return out
      }
    }
  }
  return out
}

/** Space-joined CJK bigram shadow text suitable for an FTS5 shadow column. */
export function cjkShadowText(text: string, limit = 4000): string {
  if (!text || limit <= 0 || !HAS_CJK_RE.test(text)) {
    return ''
  }
  return extractCjkBigramTerms(text, limit).join(' ')
}

function matchSingleCharCjkSlice(lowerLine: string, chars: readonly string[]): number {
  const k = chars.length
  if (k === 0) {
    return 1
  }
  if (k === 1) {
    return lowerLine.includes(chars[0]!) ? 2 : 0
  }
  if (k === 2) {
    return lowerLine.includes(`${chars[0]}${chars[1]}`) ? 6 : 0
  }
  // For 3+ consecutive single-char segments (e.g. `超时排查` -> ['超','时','排','查']),
  // every character must appear AND enough adjacent bigrams must match so scattered unrelated
  // characters cannot produce false positives while split compounds (`超时` + `排查`) still match.
  for (const ch of chars) {
    if (!lowerLine.includes(ch)) {
      return 0
    }
  }
  let nonOverlappingHits = 0
  let nonOverlappingTotal = 0
  for (let i = 0; i + 1 < k; i += 2) {
    nonOverlappingTotal += 1
    if (lowerLine.includes(`${chars[i]}${chars[i + 1]}`)) {
      nonOverlappingHits += 1
    }
  }
  if (nonOverlappingTotal > 0 && nonOverlappingHits === nonOverlappingTotal) {
    return 4 * nonOverlappingHits
  }
  const seenBigrams = new Set<string>()
  let bigramHits = 0
  for (let i = 0; i < k - 1; i += 1) {
    const bigram = `${chars[i]}${chars[i + 1]}`
    if (!seenBigrams.has(bigram)) {
      seenBigrams.add(bigram)
      if (lowerLine.includes(bigram)) {
        bigramHits += 1
      }
    }
  }
  const requiredBigrams = Math.floor(k / 2)
  return bigramHits >= requiredBigrams ? 3 * bigramHits : 0
}

function scoreCjkRunAgainstLine(lowerLine: string, run: string): number {
  if (lowerLine.includes(run)) {
    return 20 + [...run].length
  }
  const segments = segmentCjkRun(run)
  let score = 0
  let singleRun: string[] = []
  const flushSingles = (): boolean => {
    if (singleRun.length === 0) {
      return true
    }
    const sliceScore = matchSingleCharCjkSlice(lowerLine, singleRun)
    singleRun = []
    if (sliceScore <= 0) {
      return false
    }
    score += sliceScore
    return true
  }

  for (const seg of segments) {
    const chars = [...seg]
    if (chars.length === 1) {
      singleRun.push(chars[0]!)
      continue
    }
    if (!flushSingles()) {
      return 0
    }
    if (lowerLine.includes(seg)) {
      score += 8
    } else {
      // Fallback: if segmenter merged a 3+ char word that appeared split differently in the line,
      // require bigram coverage across that segment.
      const fallback = matchSingleCharCjkSlice(lowerLine, chars)
      if (fallback <= 0) {
        return 0
      }
      score += fallback
    }
  }
  if (!flushSingles()) {
    return 0
  }
  return score
}

/**
 * Scores a shared-memory line against a user or bot query with full CJK word/bigram + mixed
 * ASCII/code-symbol recall. Returns `0` when the line does not match; higher scores rank better.
 */
export function scoreSharedMemoryLineMatch(line: string, query: string): number {
  const trimmedQuery = query.trim().normalize('NFC').toLowerCase()
  if (!trimmedQuery) {
    return 0
  }
  const lowerLine = line.normalize('NFC').toLowerCase()
  if (!lowerLine) {
    return 0
  }
  // Exact substring match always qualifies with highest relevance.
  if (lowerLine.includes(trimmedQuery)) {
    return 100 + trimmedQuery.length
  }
  if (!HAS_CJK_RE.test(trimmedQuery)) {
    const terms = trimmedQuery.split(/\s+/).filter((term) => term.length > 0)
    if (terms.length === 0) {
      return 0
    }
    return terms.every((term) => lowerLine.includes(term)) ? 20 + terms.length * 5 : 0
  }

  let totalScore = 0
  let matchedAnyGroup = false

  // 1. Every non-CJK word token (Latin, Cyrillic, Greek, accented scripts, code symbols like
  // `TypeScript`, `foo_bar.ts`, `v0.1.32`) must appear verbatim; ignore standalone punctuation.
  const strippedCjk = trimmedQuery.replace(CJK_RUN_RE, ' ')
  NON_CJK_WORD_RE.lastIndex = 0
  let nonCjkMatch: RegExpExecArray | null
  while ((nonCjkMatch = NON_CJK_WORD_RE.exec(strippedCjk)) !== null) {
    const token = nonCjkMatch[0]
    if (!HAS_WORD_CHAR_RE.test(token)) {
      continue
    }
    if (!lowerLine.includes(token)) {
      return 0
    }
    matchedAnyGroup = true
    totalScore += 10
  }

  // 2. Every CJK run must match either verbatim or via dictionary words + bigram coverage.
  CJK_RUN_RE.lastIndex = 0
  let cjkMatch: RegExpExecArray | null
  while ((cjkMatch = CJK_RUN_RE.exec(trimmedQuery)) !== null) {
    const runScore = scoreCjkRunAgainstLine(lowerLine, cjkMatch[0])
    if (runScore <= 0) {
      return 0
    }
    matchedAnyGroup = true
    totalScore += runScore
  }

  return matchedAnyGroup ? totalScore : 0
}

/** True when a shared-memory line satisfies `query` (CJK word/bigram + ASCII symbol aware). */
export function matchesSharedMemoryLine(line: string, query: string): boolean {
  return scoreSharedMemoryLineMatch(line, query) > 0
}
