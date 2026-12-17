// Deterministic polarity, negation, and antonym reversal detector for Model-Swap Eval scoring.

const ZH_NON_NEGATING_COMPOUNDS_RE =
  /不同|不动产|不锈钢|无缝|无限|未必|未知|不错|不少|不凡|不可逆|不俗|不菲|不论|不管|不仅|不但|不只|不断|不停|不时|不妨|不惜|不遗余力|不计其数|不胜枚举|不言而喻|不折不扣|不愧|不负|不俗|无可厚非|无懈可击|无微不至|无可挑剔|无与伦比|无独有偶|无庸置疑|毋庸置疑|非常|非洲|是否|否则/g

const EN_NEGATION_RE =
  /\b(?:not|no|never|none|nothing|neither|nor|without|cannot|can't|won't|wouldn't|shouldn't|couldn't|didn't|doesn't|don't|isn't|aren't|wasn't|weren't|hasn't|haven't|hadn't|fail|failed|fails|failing|deny|denied|denies|unable|refuse|refused)\b/gi

const ZH_NEGATION_RE =
  /没有|并非|绝非|并不|不会|不能|不可|不应|不得|无需|无须|否认|否定|否决|禁止|严禁|缺乏|[不未无非否]/g

type PolarityAxis = {
  readonly id: string
  readonly positive: RegExp
  readonly negative: RegExp
}

const POLARITY_AXES: readonly PolarityAxis[] = [
  {
    id: 'trend',
    positive:
      /增长|上涨|上升|攀升|扩张|提升|增加|回升|走高|\b(?:increase|increased|increasing|growth|grow|grew|growing|rise|rose|rising|upward|expand|expanded|surge|surged|higher)\b/gi,
    negative:
      /下降|下跌|下滑|收缩|减少|回落|走低|萎缩|暴跌|\b(?:decrease|decreased|decreasing|decline|declined|declining|drop|dropped|dropping|fall|fell|falling|downward|shrink|shrunk|plunge|plunged|lower)\b/gi
  },
  {
    id: 'profit',
    positive: /盈利|获利|顺差|盈余|\b(?:profit|profitable|profits|gain|gains|surplus)\b/gi,
    negative: /亏损|赤字|赔本|\b(?:loss|losses|unprofitable|deficit)\b/gi
  },
  {
    id: 'decision',
    positive:
      /通过|批准|同意|放行|采纳|录用|准予|\b(?:pass|passed|passing|approve|approved|accept|accepted|allow|allowed|permit|permitted|grant|granted)\b/gi,
    negative:
      /拒绝|驳回|否决|拦截|退回|终止|禁止|\b(?:fail|failed|failing|reject|rejected|deny|denied|block|blocked|forbid|forbidden|prohibit|prohibited)\b/gi
  },
  {
    id: 'trade',
    positive: /买入|增持|看涨|做多|推荐购买|\b(?:buy|overweight|bullish|long|outperform)\b/gi,
    negative: /卖出|减持|看跌|做空|清仓|\b(?:sell|underweight|bearish|short|underperform)\b/gi
  },
  {
    id: 'compliance',
    positive:
      /安全|合规|正常|有效|合格|达标|健康|成功|\b(?:safe|compliant|valid|healthy|normal|success|succeeded|qualified|eligible)\b/gi,
    negative:
      /危险|违规|异常|无效|不合格|未达标|风险极高|失败|\b(?:unsafe|noncompliant|violation|invalid|unhealthy|abnormal|failure|unqualified|ineligible|vulnerable)\b/gi
  },
  {
    id: 'stance',
    positive: /支持|建议|赞成|确认|有效|利好|\b(?:support|recommend|recommended|yes|true|positive|favorable)\b/gi,
    negative: /反对|避免|否决|取消|利空|\b(?:oppose|avoid|discourage|false|negative|unfavorable)\b/gi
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
