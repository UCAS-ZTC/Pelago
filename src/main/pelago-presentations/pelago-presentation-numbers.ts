// The numbers in a text: which of them count, and when one is only the other rounded.
// Matches standalone financial/metric numbers (excluding alphanumeric IDs like art_12ab34 or v2).
export const NUMERIC_TOKEN_RE =
  /(?<![A-Za-z0-9_])(?:[$\u00a3\u00a5\u20ac]\s*)?-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:\s?(?:%|x|X|K|M|B|T|k|m|b|ms|s|GB|MB|TB|bps|pp))?(?![A-Za-z0-9_])/g
const SIMPLE_YEAR_RE = /^(?:19\d{2}|20\d{2})$/
const SIMPLE_QUARTER_RE = /^Q[1-4]$/i

export function canonicalNumberKeys(raw: string): string[] {
  const cleaned = raw.trim().replace(/,/g, '')
  const stripped = cleaned.replace(/^[$\u00a3\u00a5\u20ac\s]+/, '').replace(/\s+/g, '').toLowerCase()
  const core = stripped.replace(/(?:%|x|k|m|b|t|ms|s|gb|mb|tb|bps|pp)$/i, '')
  const keys = new Set<string>()
  if (stripped) {
    keys.add(stripped)
  }
  if (core && core !== stripped) {
    keys.add(core)
  }
  const asNum = Number(core)
  if (Number.isFinite(asNum)) {
    keys.add(String(asNum))
  }
  return [...keys]
}

export type MeasuredNumber = { value: number; unit: string; decimals: number }

const UNIT_RE = /(?:%|x|k|m|b|t|ms|s|gb|mb|tb|bps|pp)$/i
/** "3.02\u4e07" is 30,200; the unit stands behind the number, so the pattern above does not hold it. */
const CHINESE_SCALE: Readonly<Record<string, number>> = { '\u4e07': 10_000, '\u4ebf': 100_000_000, '\u5104': 100_000_000, '\u842c': 10_000 }

export function measure(token: string): MeasuredNumber | null {
  const plain = token.replace(/[,\s$\u00a3\u00a5\u20ac]/g, '')
  const unit = UNIT_RE.exec(plain)?.[0].toLowerCase() ?? ''
  const digits = plain.slice(0, plain.length - unit.length)
  const value = Number(digits)
  return digits && Number.isFinite(value)
    ? { value, unit, decimals: digits.split('.')[1]?.length ?? 0 }
    : null
}

/** A slide may round what the source says more exactly (65.4% -> 65%), never the other way round. */
export function isRoundingOf(shown: MeasuredNumber, source: MeasuredNumber, scale: number): boolean {
  if (shown.unit !== source.unit || (scale === 1 && source.decimals <= shown.decimals)) {
    return false
  }
  const step = 10 ** -shown.decimals
  return Math.abs(source.value / scale - shown.value) <= step / 2 + 1e-9
}

export function extractSignificantNumbers(text: string): { token: string; scale: number }[] {
  const out: { token: string; scale: number }[] = []
  for (const match of text.matchAll(NUMERIC_TOKEN_RE)) {
    const token = match[0].trim()
    if (!token) {
      continue
    }
    const bare = token.replace(/,/g, '')
    // Ignore isolated single-digit list ordinals like "1" or "2" unless decorated with unit/currency/percent/decimal.
    if (/^\d$/.test(bare)) {
      continue
    }
    // Ignore bare calendar years like 2025/2026 inside prose unless paired with decimals/units.
    if (SIMPLE_YEAR_RE.test(bare) || SIMPLE_QUARTER_RE.test(bare)) {
      continue
    }
    out.push({ token, scale: CHINESE_SCALE[text.slice(match.index + match[0].length).trimStart()[0] ?? ''] ?? 1 })
  }
  return out
}
