// Deterministic polarity, negation, and antonym reversal detector for Model-Swap Eval scoring.

const ZH_NON_NEGATING_COMPOUNDS_RE =
  /\u4e0d\u540c|\u4e0d\u52a8\u4ea7|\u4e0d\u9508\u94a2|\u65e0\u7f1d|\u65e0\u9650|\u672a\u5fc5|\u672a\u77e5|\u4e0d\u9519|\u4e0d\u5c11|\u4e0d\u51e1|\u4e0d\u53ef\u9006|\u4e0d\u4fd7|\u4e0d\u83f2|\u4e0d\u8bba|\u4e0d\u7ba1|\u4e0d\u4ec5|\u4e0d\u4f46|\u4e0d\u53ea|\u4e0d\u65ad|\u4e0d\u505c|\u4e0d\u65f6|\u4e0d\u59a8|\u4e0d\u60dc|\u4e0d\u9057\u4f59\u529b|\u4e0d\u8ba1\u5176\u6570|\u4e0d\u80dc\u679a\u4e3e|\u4e0d\u8a00\u800c\u55bb|\u4e0d\u6298\u4e0d\u6263|\u4e0d\u6127|\u4e0d\u8d1f|\u4e0d\u4fd7|\u65e0\u53ef\u539a\u975e|\u65e0\u61c8\u53ef\u51fb|\u65e0\u5fae\u4e0d\u81f3|\u65e0\u53ef\u6311\u5254|\u65e0\u4e0e\u4f26\u6bd4|\u65e0\u72ec\u6709\u5076|\u65e0\u5eb8\u7f6e\u7591|\u6bcb\u5eb8\u7f6e\u7591|\u975e\u5e38|\u975e\u6d32|\u662f\u5426|\u5426\u5219/g

const EN_NEGATION_RE =
  /\b(?:not|no|never|none|nothing|neither|nor|without|cannot|can't|won't|wouldn't|shouldn't|couldn't|didn't|doesn't|don't|isn't|aren't|wasn't|weren't|hasn't|haven't|hadn't|fail|failed|fails|failing|deny|denied|denies|unable|refuse|refused)\b/gi

const ZH_NEGATION_RE =
  /\u6ca1\u6709|\u5e76\u975e|\u7edd\u975e|\u5e76\u4e0d|\u4e0d\u4f1a|\u4e0d\u80fd|\u4e0d\u53ef|\u4e0d\u5e94|\u4e0d\u5f97|\u65e0\u9700|\u65e0\u987b|\u5426\u8ba4|\u5426\u5b9a|\u5426\u51b3|\u7981\u6b62|\u4e25\u7981|\u7f3a\u4e4f|[\u4e0d\u672a\u65e0\u975e\u5426]/g

type PolarityAxis = {
  readonly id: string
  readonly positive: RegExp
  readonly negative: RegExp
}

const POLARITY_AXES: readonly PolarityAxis[] = [
  {
    id: 'trend',
    positive:
      /\u589e\u957f|\u4e0a\u6da8|\u4e0a\u5347|\u6500\u5347|\u6269\u5f20|\u63d0\u5347|\u589e\u52a0|\u56de\u5347|\u8d70\u9ad8|\b(?:increase|increased|increasing|growth|grow|grew|growing|rise|rose|rising|upward|expand|expanded|surge|surged|higher)\b/gi,
    negative:
      /\u4e0b\u964d|\u4e0b\u8dcc|\u4e0b\u6ed1|\u6536\u7f29|\u51cf\u5c11|\u56de\u843d|\u8d70\u4f4e|\u840e\u7f29|\u66b4\u8dcc|\b(?:decrease|decreased|decreasing|decline|declined|declining|drop|dropped|dropping|fall|fell|falling|downward|shrink|shrunk|plunge|plunged|lower)\b/gi
  },
  {
    id: 'profit',
    positive: /\u76c8\u5229|\u83b7\u5229|\u987a\u5dee|\u76c8\u4f59|\b(?:profit|profitable|profits|gain|gains|surplus)\b/gi,
    negative: /\u4e8f\u635f|\u8d64\u5b57|\u8d54\u672c|\b(?:loss|losses|unprofitable|deficit)\b/gi
  },
  {
    id: 'decision',
    positive:
      /\u901a\u8fc7|\u6279\u51c6|\u540c\u610f|\u653e\u884c|\u91c7\u7eb3|\u5f55\u7528|\u51c6\u4e88|\b(?:pass|passed|passing|approve|approved|accept|accepted|allow|allowed|permit|permitted|grant|granted)\b/gi,
    negative:
      /\u62d2\u7edd|\u9a73\u56de|\u5426\u51b3|\u62e6\u622a|\u9000\u56de|\u7ec8\u6b62|\u7981\u6b62|\b(?:fail|failed|failing|reject|rejected|deny|denied|block|blocked|forbid|forbidden|prohibit|prohibited)\b/gi
  },
  {
    id: 'trade',
    positive: /\u4e70\u5165|\u589e\u6301|\u770b\u6da8|\u505a\u591a|\u63a8\u8350\u8d2d\u4e70|\b(?:buy|overweight|bullish|long|outperform)\b/gi,
    negative: /\u5356\u51fa|\u51cf\u6301|\u770b\u8dcc|\u505a\u7a7a|\u6e05\u4ed3|\b(?:sell|underweight|bearish|short|underperform)\b/gi
  },
  {
    id: 'compliance',
    positive:
      /\u5b89\u5168|\u5408\u89c4|\u6b63\u5e38|\u6709\u6548|\u5408\u683c|\u8fbe\u6807|\u5065\u5eb7|\u6210\u529f|\b(?:safe|compliant|valid|healthy|normal|success|succeeded|qualified|eligible)\b/gi,
    negative:
      /\u5371\u9669|\u8fdd\u89c4|\u5f02\u5e38|\u65e0\u6548|\u4e0d\u5408\u683c|\u672a\u8fbe\u6807|\u98ce\u9669\u6781\u9ad8|\u5931\u8d25|\b(?:unsafe|noncompliant|violation|invalid|unhealthy|abnormal|failure|unqualified|ineligible|vulnerable)\b/gi
  },
  {
    id: 'stance',
    positive: /\u652f\u6301|\u5efa\u8bae|\u8d5e\u6210|\u786e\u8ba4|\u6709\u6548|\u5229\u597d|\b(?:support|recommend|recommended|yes|true|positive|favorable)\b/gi,
    negative: /\u53cd\u5bf9|\u907f\u514d|\u5426\u51b3|\u53d6\u6d88|\u5229\u7a7a|\b(?:oppose|avoid|discourage|false|negative|unfavorable)\b/gi
  }
]

const SIGNED_NUMBER_RE = /(?<![A-Za-z0-9_])([+-])\s*(\d+(?:,\d{3})*(?:\.\d+)?)\s*%?/g

function countMatches(text: string, re: RegExp): number {
  re.lastIndex = 0
  return text.match(re)?.length ?? 0
}

function stripNonNegatingCompounds(text: string): string {
  ZH_NON_NEGATING_COMPOUNDS_RE.lastIndex = 0
  return text.replace(ZH_NON_NEGATING_COMPOUNDS_RE, ' ')
}

function countNegations(text: string): number {
  const cleaned = stripNonNegatingCompounds(text)
  return countMatches(cleaned, EN_NEGATION_RE) + countMatches(cleaned, ZH_NEGATION_RE)
}

function extractSignedMagnitudeMap(text: string): Map<string, Set<'+' | '-'>> {
  const out = new Map<string, Set<'+' | '-'>>()
  SIGNED_NUMBER_RE.lastIndex = 0
  for (const match of text.matchAll(SIGNED_NUMBER_RE)) {
    const sign = match[1] === '-' ? '-' : '+'
    const mag = (match[2] ?? '').replace(/,/g, '')
    if (!mag || Number(mag) === 0) {
      continue
    }
    const normalized = String(Number(mag))
    const set = out.get(normalized) ?? new Set<'+' | '-'>()
    set.add(sign)
    out.set(normalized, set)
  }
  return out
}

function hasExplicitSignReversal(aText: string, bText: string): boolean {
  const aSigns = extractSignedMagnitudeMap(aText)
  const bSigns = extractSignedMagnitudeMap(bText)
  for (const [mag, signsA] of aSigns) {
    const signsB = bSigns.get(mag)
    if (!signsB) {
      continue
    }
    const aOnlyPos = signsA.has('+') && !signsA.has('-')
    const aOnlyNeg = signsA.has('-') && !signsA.has('+')
    const bOnlyPos = signsB.has('+') && !signsB.has('-')
    const bOnlyNeg = signsB.has('-') && !signsB.has('+')
    if ((aOnlyPos && bOnlyNeg) || (aOnlyNeg && bOnlyPos)) {
      return true
    }
  }
  return false
}

export type PolarityPenaltyResult = {
  readonly reversed: boolean
  readonly multiplier: number
  readonly maxCap: number
}

/**
 * Detects antonym/directional reversals, negation flips, and explicit numeric sign flips
 * between baseline and candidate texts so opposite conclusions cannot receive high match scores.
 */
export function evaluatePolarityConsistency(
  aText: string,
  bText: string,
  lexicalOverlap: number
): PolarityPenaltyResult {
  const aTrim = aText.trim()
  const bTrim = bText.trim()
  if (!aTrim || !bTrim) {
    return { reversed: false, multiplier: 1, maxCap: 1 }
  }

  let aNet = 0
  let bNet = 0
  let directAxisConflict = false
  let hasDirectionalWords = false

  for (const axis of POLARITY_AXES) {
    const aPos = countMatches(aTrim, axis.positive)
    const aNeg = countMatches(aTrim, axis.negative)
    const bPos = countMatches(bTrim, axis.positive)
    const bNeg = countMatches(bTrim, axis.negative)
    if (aPos + aNeg + bPos + bNeg > 0) {
      hasDirectionalWords = true
    }
    const aAxis = aPos - aNeg
    const bAxis = bPos - bNeg
    aNet += aAxis
    bNet += bAxis
    if ((aAxis > 0 && bAxis < 0) || (aAxis < 0 && bAxis > 0)) {
      directAxisConflict = true
    }
  }

  const aNegCount = countNegations(aTrim)
  const bNegCount = countNegations(bTrim)
  const negationParityFlipped = aNegCount % 2 !== bNegCount % 2
  const oneSideNegated = (aNegCount > 0) !== (bNegCount > 0)

  // Adjust net directional polarity when a side carries an odd number of negations.
  const aEffective = aNegCount % 2 === 1 ? -aNet : aNet
  const bEffective = bNegCount % 2 === 1 ? -bNet : bNet
  const netPolarityOpposite =
    (aEffective > 0 && bEffective < 0) || (aEffective < 0 && bEffective > 0)

  // High-overlap text with flipped negation (e.g. "建议通过审批" vs "不建议通过审批",
  // "Approve merge" vs "Do not approve merge") represents an inverted conclusion.
  const flippedHighOverlapNegation =
    (oneSideNegated || negationParityFlipped) && (lexicalOverlap >= 0.35 || hasDirectionalWords)

  const signFlipped = hasExplicitSignReversal(aTrim, bTrim)

  if (directAxisConflict || netPolarityOpposite || flippedHighOverlapNegation || signFlipped) {
    return { reversed: true, multiplier: 0.2, maxCap: 0.3 }
  }

  return { reversed: false, multiplier: 1, maxCap: 1 }
}
