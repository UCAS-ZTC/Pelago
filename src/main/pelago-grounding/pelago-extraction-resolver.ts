// Multi-pass overlap resolver, context slicer, ordered claim aligner, and verification summary builder.
import {
  PELAGO_ARTIFACT_CONTEXT_CHARS,
  PELAGO_ARTIFACT_MAX_SPANS,
  type PelagoAlignmentStatus,
  type PelagoClaimInput,
  type PelagoGroundingSpan,
  type PelagoNumberMismatch,
  type PelagoSpanAttributeValue,
  type PelagoVerificationSummary,
  type PelagoVerificationVerdict
} from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import { parseRawExtractionClaims } from './pelago-extraction-json-parser'
import { computeLineStarts, offsetToLineColumn } from './pelago-grounding-tokenizer'
import { alignExtractionToSource, buildSourceAlignmentIndex } from './pelago-word-aligner'

export { parseRawExtractionClaims }

const STATUS_PRIORITY: Record<PelagoAlignmentStatus, number> = {
  exact: 4,
  greater: 3,
  lesser: 2,
  fuzzy: 1,
  ungrounded: 0
}

function spanIoU(aStart: number, aEnd: number, bStart: number, bEnd: number): number {
  const interStart = Math.max(aStart, bStart)
  const interEnd = Math.min(aEnd, bEnd)
  if (interEnd <= interStart) {
    return 0
  }
  const inter = interEnd - interStart
  const union = aEnd - aStart + (bEnd - bStart) - inter
  return union > 0 ? inter / union : 0
}

function mergeAttributes(
  primary: Record<string, PelagoSpanAttributeValue> | undefined,
  secondary: Record<string, PelagoSpanAttributeValue> | undefined
): Record<string, PelagoSpanAttributeValue> | undefined {
  if (!primary && !secondary) {
    return undefined
  }
  return { ...secondary, ...primary }
}

/** Deduplicates overlapping spans from chunk overlap or multi-pass scans (`exact > greater/lesser > fuzzy`). */
export function resolveAndDeduplicateSpans(
  spans: readonly PelagoGroundingSpan[]
): PelagoGroundingSpan[] {
  const grounded: PelagoGroundingSpan[] = []
  const ungrounded: PelagoGroundingSpan[] = []
  const seenUngrounded = new Map<string, number>()

  for (const span of spans) {
    if (span.alignmentStatus === 'ungrounded' || span.charStart === null || span.charEnd === null) {
      const key = `${span.extractionClass.toLowerCase()}::${span.extractionText.trim().toLowerCase()}`
      const seenAt = seenUngrounded.get(key)
      if (seenAt === undefined) {
        seenUngrounded.set(key, ungrounded.length)
        ungrounded.push(span)
      } else if (span.numberDifference && !ungrounded[seenAt]!.numberDifference) {
        ungrounded[seenAt] = span
      }
      continue
    }

    let merged = false
    for (let i = 0; i < grounded.length; i += 1) {
      const existing = grounded[i]!
      if (
        existing.sourceIndex !== span.sourceIndex ||
        existing.charStart === null ||
        existing.charEnd === null
      ) {
        continue
      }
      const sameClass =
        existing.extractionClass.toLowerCase() === span.extractionClass.toLowerCase()
      const iou = spanIoU(existing.charStart, existing.charEnd, span.charStart, span.charEnd)
      if (!sameClass || iou < 0.7) {
        continue
      }
      const candidateWins =
        STATUS_PRIORITY[span.alignmentStatus] > STATUS_PRIORITY[existing.alignmentStatus] ||
        (STATUS_PRIORITY[span.alignmentStatus] === STATUS_PRIORITY[existing.alignmentStatus] &&
          (span.confidence > existing.confidence + 0.001 ||
            (Math.abs(span.confidence - existing.confidence) <= 0.001 &&
              span.charEnd - span.charStart > existing.charEnd - existing.charStart)))
      if (candidateWins) {
        const mergedAttrs = mergeAttributes(span.attributes, existing.attributes)
        grounded[i] = { ...span, ...(mergedAttrs ? { attributes: mergedAttrs } : {}) }
      } else {
        const mergedAttrs = mergeAttributes(existing.attributes, span.attributes)
        grounded[i] = { ...existing, ...(mergedAttrs ? { attributes: mergedAttrs } : {}) }
      }
      merged = true
      break
    }
    if (!merged) {
      grounded.push(span)
    }
  }

  grounded.sort((a, b) => {
    if (a.sourceIndex !== b.sourceIndex) {
      return a.sourceIndex - b.sourceIndex
    }
    return (a.charStart ?? 0) - (b.charStart ?? 0)
  })

  // Suppress ungrounded spans from chunk boundaries when an overlapping chunk grounded the same claim.
  const groundedNormTexts = new Set<string>()
  for (const span of grounded) {
    groundedNormTexts.add(span.extractionText.trim().toLowerCase())
    if (span.matchedText) {
      groundedNormTexts.add(span.matchedText.trim().toLowerCase())
    }
  }
  const remainingUngrounded = ungrounded.filter(
    (span) => !groundedNormTexts.has(span.extractionText.trim().toLowerCase())
  )

  return [...grounded, ...remainingUngrounded]
    .slice(0, PELAGO_ARTIFACT_MAX_SPANS * 4)
    .map((span, idx) => ({ ...span, spanId: `sp_${idx + 1}` }))
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff
}

function sliceSurroundingContext(
  fullText: string,
  charStart: number,
  charEnd: number
): { contextBefore?: string; contextAfter?: string } {
  let beforeStart = Math.max(0, charStart - PELAGO_ARTIFACT_CONTEXT_CHARS)
  if (
    beforeStart > 0 &&
    beforeStart < charStart &&
    isLowSurrogate(fullText.charCodeAt(beforeStart)) &&
    isHighSurrogate(fullText.charCodeAt(beforeStart - 1))
  ) {
    beforeStart += 1
  }
  let afterEnd = Math.min(fullText.length, charEnd + PELAGO_ARTIFACT_CONTEXT_CHARS)
  if (
    afterEnd > charEnd &&
    afterEnd < fullText.length &&
    isHighSurrogate(fullText.charCodeAt(afterEnd - 1)) &&
    isLowSurrogate(fullText.charCodeAt(afterEnd))
  ) {
    afterEnd -= 1
  }
  const contextBefore = fullText.slice(beforeStart, charStart)
  const contextAfter = fullText.slice(charEnd, afterEnd)
  return {
    ...(contextBefore ? { contextBefore } : {}),
    ...(contextAfter ? { contextAfter } : {})
  }
}

/** Aligns an ordered batch of claims against a document (or chunk slice at `baseCharOffset`). */
export function alignClaimsAgainstText(args: {
  fullSourceText: string
  sliceText?: string
  baseCharOffset?: number
  sourceIndex?: number
  claims: readonly PelagoClaimInput[]
  lineStarts?: readonly number[]
}): PelagoGroundingSpan[] {
  const { fullSourceText, claims } = args
  const baseCharOffset = args.baseCharOffset ?? 0
  const sliceText = args.sliceText ?? fullSourceText
  const sourceIndex = args.sourceIndex ?? 0
  const lineStarts = args.lineStarts ?? computeLineStarts(fullSourceText)
  const alignIndex = buildSourceAlignmentIndex(sliceText)

  let cursor = 0
  const spans: PelagoGroundingSpan[] = []
  for (let i = 0; i < claims.length; i += 1) {
    const claim = claims[i]!
    const res = alignExtractionToSource(alignIndex, claim.extractionText, cursor)
    cursor = res.nextTokenCursor
    if (res.alignmentStatus === 'ungrounded' || res.charStart === null || res.charEnd === null) {
      spans.push({
        spanId: `sp_${i + 1}`,
        sourceIndex,
        extractionClass: claim.extractionClass,
        extractionText: claim.extractionText,
        charStart: null,
        charEnd: null,
        lineStart: null,
        lineEnd: null,
        colStart: null,
        matchedText: null,
        alignmentStatus: 'ungrounded',
        confidence: 0,
        ...(res.numberDifference ? { numberDifference: res.numberDifference } : {}),
        ...(claim.attributes ? { attributes: claim.attributes } : {})
      })
      continue
    }
    const globalStart = baseCharOffset + res.charStart
    const globalEnd = baseCharOffset + res.charEnd
    const startLc = offsetToLineColumn(lineStarts, globalStart)
    const endLc = offsetToLineColumn(lineStarts, Math.max(globalStart, globalEnd - 1))
    const context = sliceSurroundingContext(fullSourceText, globalStart, globalEnd)
    spans.push({
      spanId: `sp_${i + 1}`,
      sourceIndex,
      extractionClass: claim.extractionClass,
      extractionText: claim.extractionText,
      charStart: globalStart,
      charEnd: globalEnd,
      lineStart: startLc.line,
      lineEnd: endLc.line,
      colStart: startLc.col,
      matchedText: fullSourceText.slice(globalStart, globalEnd),
      alignmentStatus: res.alignmentStatus,
      confidence: res.confidence,
      ...(claim.attributes ? { attributes: claim.attributes } : {}),
      ...context
    })
  }
  return spans
}

/** Computes objective 0-Token verification metrics used by cards, UI badges, and Phase 2 Maker-Checker gates. */
export function buildVerificationSummary(
  spans: readonly PelagoGroundingSpan[],
  schemaValid = true
): PelagoVerificationSummary {
  const totalClaims = spans.length
  let exactCount = 0
  let fuzzyCount = 0
  let groundedCount = 0
  let ungroundedCount = 0
  const ungroundedTexts: string[] = []
  const numberMismatches: PelagoNumberMismatch[] = []

  for (const span of spans) {
    if (span.alignmentStatus === 'ungrounded') {
      ungroundedCount += 1
      if (ungroundedTexts.length < 15) {
        ungroundedTexts.push(span.extractionText.slice(0, 200))
      }
      if (span.numberDifference && numberMismatches.length < 15) {
        numberMismatches.push({
          claimText: span.extractionText.slice(0, 200),
          ...span.numberDifference
        })
      }
    } else {
      groundedCount += 1
      if (span.alignmentStatus === 'exact') {
        exactCount += 1
      } else {
        fuzzyCount += 1
      }
    }
  }

  const groundingRate = totalClaims > 0 ? Number((groundedCount / totalClaims).toFixed(4)) : 0
  let verdict: PelagoVerificationVerdict
  if (totalClaims === 0) {
    verdict = 'unverified'
  } else if (ungroundedCount === 0 && schemaValid) {
    verdict = 'verified'
  } else if (groundedCount > 0) {
    verdict = 'partial'
  } else {
    verdict = 'ungrounded'
  }

  return {
    totalClaims,
    groundedCount,
    exactCount,
    fuzzyCount,
    ungroundedCount,
    groundingRate,
    schemaValid,
    verdict,
    ungroundedTexts,
    ...(numberMismatches.length > 0 ? { numberMismatches } : {})
  }
}
