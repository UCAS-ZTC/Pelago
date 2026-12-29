// Canonical form of ASCII and full-width numbers, including accounting and currency negatives.

const ACCOUNTING_PAREN_EXACT_RE =
  /^\(\s*(?:([$\u00a5\u20ac\u00a3])\s*(\d{1,3}(?:,\d{3})*(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+)|(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+\.\d+|\.\d+|(?!(?:19|20)\d\d\s*\))\d{3,}))\s*\)$/
const ACCOUNTING_PAREN_EXTRACT_RE =
  /\(\s*(?:([$\u00a5\u20ac\u00a3])\s*(\d{1,3}(?:,\d{3})*(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+)|(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+\.\d+|\.\d+|(?!(?:19|20)\d\d\s*\))\d{3,}))\s*\)/g
export const NEGATIVE_CURRENCY_EXACT_RE =
  /^-[$\u00a5\u20ac\u00a3]\s*(\d+(?:,\d{3}(?!\d))*(?:\.\d+)?|\.\d+)$/
const NEGATIVE_CURRENCY_EXTRACT_RE =
  /(?<![A-Za-z0-9.])-[$\u00a5\u20ac\u00a3]\s*(\d+(?:,\d{3}(?!\d))*(?:\.\d+)?|\.\d+)/g

/** Returns true only for genuine financial accounting-negative parentheses (currency, decimal, or thousands-grouped). */
export function isAccountingNegativeParen(raw: string): boolean {
  return ACCOUNTING_PAREN_EXACT_RE.test(raw.normalize('NFKC'))
}

// A loop, not /0+$/: that pattern is quadratic on a long run of zeros before another digit.
function stripTrailingZeros(digits: string): string {
  let end = digits.length
  while (end > 0 && digits.charCodeAt(end - 1) === 48) {
    end -= 1
  }
  return digits.slice(0, end)
}

export function canonicalizeAsciiNumber(raw: string): string {
  const signed = raw.startsWith('-')
  const unsigned = signed ? raw.slice(1) : raw
  const normalized = unsigned.startsWith('.') ? `0${unsigned}` : unsigned
  const [intRaw, fracRaw] = normalized.split('.')
  const normInt = (intRaw ?? '0').replace(/^0+(?=\d)/, '') || '0'
  const normFrac = stripTrailingZeros(fracRaw ?? '')
  const body = normFrac ? `${normInt}.${normFrac}` : normInt
  if (body === '0') {
    return '0'
  }
  return signed ? `-${body}` : body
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
