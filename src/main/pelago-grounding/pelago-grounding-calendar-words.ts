// English words that stand for a number: months, weekdays, Roman numerals and counting words.

const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ')
const WEEKDAYS = 'mon tue wed thu fri sat sun'.split(' ')
const MONTH_RE =
  /^(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)$/i
const WEEKDAY_RE = /^(?:mon|tues|wednes|thurs|fri|satur|sun)days?$/i
const DAY_AFTER_MONTH_RE = /^\.?[ \t]{1,2}\d/
const DAY_BEFORE_MONTH_RE = /\d(?:st|nd|rd|th)?[ \t]$/i
const MONTH_PREPOSITION_RE =
  /(?<![a-z])(?:in|by|since|until|till|of|from|through|during|before|after|last|next)[ \t]$/i
const ROMAN_RE = /^(?:II|III|IV|VI|VII|VIII|IX|XI|XII|XIII|XIV|XV|I|V|X)$/
const ROMAN_CONTEXT_RE =
  /(?<![a-z])(?:phase|type|stage|part|class|level|grade|vol(?:ume)?\.?|chapter|section|article|tier|category|annex|appendix)[ \t]$/i
const ROMAN = 'I II III IV V VI VII VIII IX X XI XII XIII XIV XV'.split(' ')
const COUNTING_WORDS = new Map<string, string>([
  ['once', '~x1'],
  ['twice', '~x2'],
  ['thrice', '~x3'],
  ['half', '0.5'],
  ['dozen', '12'],
  ...[
    'double triple quadruple dozens hundreds thousands millions billions trillions',
    'thirds fourths fifths sixths sevenths eighths ninths tenths'
  ]
    .join(' ')
    .split(' ')
    .map((word) => [word, `~${word}`] as const)
])

/** Key of a word that names a number by itself, or null. `before` and `after` are its nearby text. */
export function numberWordKey(word: string, before: string, after: string): string | null {
  const lower = word.toLowerCase()
  const counting = COUNTING_WORDS.get(lower)
  if (counting) {
    return counting
  }
  if (WEEKDAY_RE.test(word)) {
    return `~day${WEEKDAYS.indexOf(lower.slice(0, 3))}`
  }
  if (ROMAN_RE.test(word)) {
    return word.length > 1 || ROMAN_CONTEXT_RE.test(before) ? String(ROMAN.indexOf(word) + 1) : null
  }
  if (!MONTH_RE.test(word)) {
    return null
  }
  const nextToDay = DAY_AFTER_MONTH_RE.test(after) || DAY_BEFORE_MONTH_RE.test(before)
  const capital = /^[A-Z]/.test(word)
  // "may" and "march" are also verbs, and short forms such as "mar" are also words.
  const isMonth =
    lower === 'may' || lower === 'march'
      ? capital && (nextToDay || MONTH_PREPOSITION_RE.test(before))
      : lower.length > 4 || nextToDay || (capital && MONTH_PREPOSITION_RE.test(before))
  return isMonth ? `~month${MONTHS.indexOf(lower.slice(0, 3)) + 1}` : null
}
