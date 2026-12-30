// The polarity gate: a claim is refused when a negation or an opposite in it differs from the source passage.
import type { PelagoNumberDifference } from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import { ENGLISH_OPPOSITES, ENGLISH_POLARITY_PATTERNS } from './pelago-grounding-polarity-words-en'
import { CHINESE_POLARITY_WORDS } from './pelago-grounding-polarity-words-zh'

/**
 * `strict` words must be on both sides. `number` words are strict next to a number and optional elsewhere.
 * `optional` words may be missing on one side, but never face their opposite.
 */
export type PolarityMode = 'strict' | 'number' | 'optional'

export type PolarityTerm = {
  /** Meanings; two terms agree when they share one. `axis:side` keys conflict with the other side of the axis. */
  keys: readonly string[]
  isStrict: boolean
  raw: string
  start: number
  end: number
  /** For `unsupported`: the word without its negative prefix, which the other side uses. */
  counterpart?: string
}

const ENGLISH_RULES = [
  ...ENGLISH_POLARITY_PATTERNS,
  ...ENGLISH_OPPOSITES.flatMap(([first, second], pair) => [
    [[`en${pair}:0`], 'optional', first] as const,
    [[`en${pair}:1`], 'optional', second] as const
  ])
]
const ENGLISH_RE = new RegExp(
  `(?<![A-Za-z0-9_'\u2019])(?:${ENGLISH_RULES.map(([, , pattern]) => `(${pattern})`).join('|')})(?![A-Za-z0-9_])`,
  'gi'
)
const CHINESE_CANDIDATE_RE = new RegExp(`[${[...CHINESE_POLARITY_WORDS.keys()].join('')}]`, 'g')
const NUMERAL =
  '0-9\uff10-\uff19\u96f6\u4e00\u4e8c\u4e24\u5169\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d\u5341\u767e\u5343\u4e07\u842c\u4ebf\u5104\u51e0\u5e7e\u6570\u6578'
// One character that compares or moves a number only when it stands right before that number.
const BEFORE_NUMBER_RE = new RegExp(
  `(?<![\u589e\u4e0a\u4e0b\u63d0\u665a\u65e9])(?:(\u8d85|\u903e|\u7a81\u7834)|([\u589e\u5347\u6da8\u6f32])|([\u51cf\u6e1b\u964d\u8dcc]))(?=[\u4e86\u81f3\u5230\u7ea6\u7d04\u8fd1]{0,3} ?[+\\-\u2212]?[$\u00a5\uffe5\u20ac]?[${NUMERAL}])`,
  'g'
)
const AFTER_NUMBER_RE = new RegExp(
  `(?<=[${NUMERAL}%\uff05]\\p{Script=Han}{0,3})(?:(\u4ee5\u4e0a)|(\u4ee5\u4e0b|\u4ee5\u5185|\u4ee5\u5167))(?!\u6d77)`,
  'gu'
)
const CHINESE_NUMBER_NEAR_RE = new RegExp(`^[^\uff0c\u3002\uff1b,.;\\n]{0,4}[${NUMERAL}]`)
const ENGLISH_NUMBER_NEAR_RE = /^[^.,;\n]{0,24}?\d/
const NUMBER_RIGHT_AFTER_RE = new RegExp(`^[\u4e86\u7ea6\u7d04\u8fd1 ]{0,2}[${NUMERAL}]`)

function isStrictHere(mode: PolarityMode, near: RegExp, text: string, end: number): boolean {
  return mode === 'strict' || (mode === 'number' && near.test(text.slice(end, end + 32)))
}

function readChineseTerms(text: string, terms: PolarityTerm[]): void {
  let pos = 0
  while (pos < text.length) {
    CHINESE_CANDIDATE_RE.lastIndex = pos
    const start = CHINESE_CANDIDATE_RE.exec(text)?.index
    if (start === undefined) {
      return
    }
    const entry = CHINESE_POLARITY_WORDS.get(text[start]!)!.find(
      ({ word, notBefore, notAfter }) =>
        text.startsWith(word, start) &&
        !notBefore.includes(text[start + word.length] ?? ' ') &&
        !notAfter.includes(text[start - 1] ?? ' ')
    )
    pos = start + (entry?.word.length ?? 1)
    if (entry && entry.keys.length > 0) {
      // `\u4e0d\u5230 5%` and `\u4e0d\u8db3 5%` are limits; without a number they are plain negations.
      const isLimit =
        /^\u4e0d[\u5230\u8db3]$/.test(entry.word) &&
        NUMBER_RIGHT_AFTER_RE.test(text.slice(pos, pos + 4))
      terms.push({
        keys: isLimit ? ['level:below'] : entry.keys,
        isStrict: isStrictHere(entry.mode, CHINESE_NUMBER_NEAR_RE, text, pos),
        raw: entry.word,
        start,
        end: pos
      })
    }
  }
}

function pushMatches(
  text: string,
  pattern: RegExp,
  keys: readonly string[],
  terms: PolarityTerm[]
): void {
  for (const match of text.matchAll(pattern)) {
    const key = keys[match.slice(1).findIndex((group) => group !== undefined)]!
    const start = match.index
    terms.push({ keys: [key], isStrict: true, raw: match[0], start, end: start + match[0].length })
  }
}

/** Lists the negations and opposites of a text in order, in linear time. */
export function extractPolarityTerms(text: string): PolarityTerm[] {
  const terms: PolarityTerm[] = []
  readChineseTerms(text, terms)
  pushMatches(text, BEFORE_NUMBER_RE, ['level:above', 'direction:up', 'direction:down'], terms)
  pushMatches(text, AFTER_NUMBER_RE, ['level:above', 'level:below'], terms)
  for (const match of text.matchAll(ENGLISH_RE)) {
    const rule = ENGLISH_RULES[match.slice(1).findIndex((group) => group !== undefined)]!
    const end = match.index + match[0].length
    if (rule[0].length > 0) {
      terms.push({
        keys: rule[0],
        isStrict: isStrictHere(rule[1], ENGLISH_NUMBER_NEAR_RE, text, end),
        raw: match[0],
        start: match.index,
        end
      })
    }
  }
  // Two rules can meet on the same characters; the longer reading stands.
  return withoutOverlaps(terms)
}

function withoutOverlaps(terms: readonly PolarityTerm[]): PolarityTerm[] {
  const kept: PolarityTerm[] = []
  for (const term of terms.toSorted((x, y) => x.start - y.start || y.end - x.end)) {
    if (term.start >= (kept.at(-1)?.end ?? 0)) {
      kept.push(term)
    }
  }
  return kept
}

function agree(a: PolarityTerm, b: PolarityTerm): boolean {
  return a.keys.some((key) => b.keys.includes(key))
}

function isOpposite(a: PolarityTerm, b: PolarityTerm): boolean {
  return a.keys.some((key) => {
    const [axis, side] = key.split(':')
    return (
      side !== undefined && b.keys.some((other) => other.startsWith(`${axis}:`) && other !== key)
    )
  })
}

const MAX_COMPARED_TERMS = 48

/** Terms of each side that are left when the longest common sequence of agreeing terms is taken out. */
function leftovers(
  claim: readonly PolarityTerm[],
  source: readonly PolarityTerm[]
): [PolarityTerm[], PolarityTerm[]] {
  const a = claim.slice(0, MAX_COMPARED_TERMS)
  const b = source.slice(0, MAX_COMPARED_TERMS)
  const best = Array.from({ length: a.length + 1 }, () => new Uint8Array(b.length + 1))
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      best[i]![j] = agree(a[i]!, b[j]!)
        ? best[i + 1]![j + 1]! + 1
        : Math.max(best[i + 1]![j]!, best[i]![j + 1]!)
    }
  }
  const claimLeft = claim.slice(MAX_COMPARED_TERMS)
  const sourceLeft = source.slice(MAX_COMPARED_TERMS)
  let i = 0
  let j = 0
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && agree(a[i]!, b[j]!)) {
      i += 1
      j += 1
    } else if (j >= b.length || (i < a.length && best[i + 1]![j]! >= best[i]![j + 1]!)) {
      claimLeft.push(a[i]!)
      i += 1
    } else {
      sourceLeft.push(b[j]!)
      j += 1
    }
  }
  return [claimLeft, sourceLeft]
}

/** The first negation or opposite on which claim and source differ, with its counterpart where there is one. */
export function findPolarityDifference(
  claim: readonly PolarityTerm[],
  source: readonly PolarityTerm[],
  nearby: readonly PolarityTerm[] = []
): PelagoNumberDifference | null {
  const [claimLeft, sourceLeft] = leftovers(claim, source)
  const difference = (
    claimed: PolarityTerm | undefined,
    found: PolarityTerm | undefined
  ): PelagoNumberDifference => ({
    kind: 'wording',
    claimNumber: claimed?.raw ?? found?.counterpart ?? null,
    sourceNumber: found?.raw ?? claimed?.counterpart ?? null
  })
  for (const claimed of claimLeft) {
    // The opposite can stand just outside the matched words, because it is the one word that did not match.
    const opposite = [...sourceLeft, ...nearby].find((term) => isOpposite(claimed, term))
    if (opposite) {
      return difference(claimed, opposite)
    }
  }
  const claimed = claimLeft.find((term) => term.isStrict)
  if (claimed) {
    return difference(
      claimed,
      sourceLeft.find((term) => term.isStrict)
    )
  }
  const found = sourceLeft.find((term) => term.isStrict)
  return found ? difference(undefined, found) : null
}

const CLAUSE_BREAK_RE =
  /[\u3002\uff01\uff1f!?.;\uff1b\n,\uff0c\uff1a:()\uff08\uff09[\]]|\b(?:and|but|while|whereas)\b/gi
const LEADING_CHARS = 20
const NEGATES_WHAT_FOLLOWS: ReadonlySet<string> = new Set(
  'not never maybe rarely hard accept:no allow:no truth:no'.split(' ')
)
// `\u6765\u4e0d\u4e86`: the negation of a verb can stand behind it.
const NEGATED_AFTERWARDS_RE = /^\p{Script=Han}{0,2}\u4e0d(?=[\u4e86\u6210\u51fa\u52a8\u52d5])/u
const NEARBY_CHARS = 8

/** The source terms that decide the meaning of a span: those in it, and a negation of the same clause before it. */
export function polarityTermsAround(
  sourceText: string,
  terms: readonly PolarityTerm[],
  start: number,
  end: number
): { leading: PolarityTerm[]; inside: PolarityTerm[]; nearby: PolarityTerm[] } {
  let clauseStart = Math.max(0, start - LEADING_CHARS)
  const prefix = sourceText.slice(clauseStart, start)
  for (const match of prefix.matchAll(CLAUSE_BREAK_RE)) {
    clauseStart = Math.max(0, start - LEADING_CHARS) + match.index + match[0].length
  }
  const leading: PolarityTerm[] = []
  const inside: PolarityTerm[] = []
  const nearby: PolarityTerm[] = []
  const spanEnd =
    end + (NEGATED_AFTERWARDS_RE.exec(sourceText.slice(end, end + 4))?.[0].length ?? 0)
  const clauseEnd =
    end + sourceText.slice(end, end + NEARBY_CHARS).split(CLAUSE_BREAK_RE)[0]!.length
  for (let index = firstTermEndingAfter(terms, clauseStart); index < terms.length; index += 1) {
    const term = terms[index]!
    if (term.start >= Math.max(spanEnd, clauseEnd)) {
      break
    }
    if (term.start >= spanEnd) {
      nearby.push(term)
    } else if (term.end > start) {
      inside.push(term)
    } else if (
      term.start >= clauseStart &&
      term.keys.some((key) => NEGATES_WHAT_FOLLOWS.has(key))
    ) {
      leading.push(term)
    } else if (start - term.end <= NEARBY_CHARS && term.start >= clauseStart) {
      nearby.push(term)
    }
  }
  return { leading, inside, nearby }
}

function firstTermEndingAfter(terms: readonly PolarityTerm[], offset: number): number {
  let low = 0
  let high = terms.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (terms[middle]!.end <= offset) {
      low = middle + 1
    } else {
      high = middle
    }
  }
  return low
}

const NEGATIVE_PREFIX_RE = /(?<![a-z])(?:un|dis|in|im|il|ir|non-?)([a-z]{4,})/gi

function englishWords(text: string): Set<string> {
  return new Set(text.toLowerCase().match(/[a-z]+/g) ?? [])
}

/**
 * Adds a negation for each word such as `unsupported` whose positive form stands on the other side only.
 * The other side decides: `interest` and `important` are no negations of anything a text would say.
 */
export function withPrefixedNegations(
  terms: readonly PolarityTerm[],
  text: string,
  offset: number,
  otherText: string
): readonly PolarityTerm[] {
  const matches = [...text.matchAll(NEGATIVE_PREFIX_RE)]
  if (matches.length === 0) {
    return terms
  }
  const own = englishWords(text)
  const others = englishWords(otherText)
  const added = matches.flatMap((match): PolarityTerm[] => {
    const word = match[0].toLowerCase()
    const stem = match[1]!.toLowerCase()
    if (!others.has(stem) || own.has(stem) || others.has(word)) {
      return []
    }
    const start = offset + match.index
    return [
      {
        keys: ['not'],
        isStrict: true,
        raw: match[0],
        start,
        end: start + word.length,
        counterpart: stem
      }
    ]
  })
  return added.length === 0 ? terms : withoutOverlaps([...added, ...terms])
}
