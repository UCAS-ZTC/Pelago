// Layer 2 (0-Token) citation & numeric grounding validator against PelagoVerifiedArtifact and source texts.
import { getPresentationLayoutContract } from '../../shared/pelago-presentations/pelago-presentation-themes'
import type {
  PelagoPresentationLintIssue,
  PelagoPresentationSlideSpec,
  PelagoPresentationSpec
} from '../../shared/pelago-presentations/pelago-presentation-types'
import type { PelagoVerifiedArtifact } from '../../shared/ztc-bots/pelago-verified-artifact-contract'

// Matches standalone financial/metric numbers (excluding alphanumeric IDs like art_12ab34 or v2).
const NUMERIC_TOKEN_RE =
  /(?<![A-Za-z0-9_])(?:[$\u00a3\u00a5\u20ac]\s*)?-?\d{1,3}(?:,\d{3})*(?:\.\d+)?(?:\s?(?:%|x|X|K|M|B|T|k|m|b|ms|s|GB|MB|TB|bps|pp))?(?![A-Za-z0-9_])/g
const SIMPLE_YEAR_RE = /^(?:19\d{2}|20\d{2})$/
const SIMPLE_QUARTER_RE = /^Q[1-4]$/i
const WHITESPACE_RE = /\s+/g

export type GroundingSourceCorpus = {
  label: string
  text: string
}

export type GroundingLintContext = {
  artifacts?: readonly PelagoVerifiedArtifact[]
  sourceTexts?: readonly GroundingSourceCorpus[]
  strictGrounding?: boolean
}

export type GroundingLintSummary = {
  verifiedCitationCount: number
  ungroundedNumberCount: number
}

function normalizeForMatch(text: string): string {
  return text.toLowerCase().replace(WHITESPACE_RE, ' ').trim()
}

function canonicalNumberKeys(raw: string): string[] {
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

function extractSignificantNumbers(text: string): string[] {
  const out: string[] = []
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
    out.push(token)
  }
  return out
}

function collectSlideNumericTexts(slide: PelagoPresentationSlideSpec): string[] {
  const texts: string[] = []
  const isStructuralOnly = slide.layout === 'cover' || slide.layout === 'agenda'
  if (!isStructuralOnly) {
    texts.push(slide.title)
    if (slide.subtitle) {
      texts.push(slide.subtitle)
    }
  }
  for (const b of slide.bullets ?? []) {
    if (!isStructuralOnly) {
      texts.push(b)
    }
  }
  for (const b of slide.leftColumn?.bullets ?? []) {
    texts.push(b)
  }
  for (const b of slide.rightColumn?.bullets ?? []) {
    texts.push(b)
  }
  for (const kpi of slide.kpis ?? []) {
    texts.push(kpi.value)
    if (kpi.delta) {
      texts.push(kpi.delta)
    }
    if (kpi.detail) {
      texts.push(kpi.detail)
    }
  }
  if (slide.chart) {
    for (const s of slide.chart.series) {
      for (const v of s.values) {
        texts.push(String(v))
      }
    }
  }
  if (slide.table) {
    for (const row of slide.table.rows) {
      for (const cell of row) {
        texts.push(cell)
      }
    }
  }
  for (const item of slide.timeline ?? []) {
    if (item.detail) {
      texts.push(item.detail)
    }
  }
  if (slide.quote) {
    texts.push(slide.quote.text)
  }
  return texts
}

function buildGroundedCorpusIndex(ctx: GroundingLintContext): {
  hasCorpus: boolean
  artifactById: Map<string, PelagoVerifiedArtifact>
  groundedNumberKeys: Set<string>
  corpusTextsNormalized: string[]
} {
  const artifactById = new Map<string, PelagoVerifiedArtifact>()
  const groundedNumberKeys = new Set<string>()
  const corpusTextsNormalized: string[] = []

  const indexText = (text: string): void => {
    if (!text) {
      return
    }
    corpusTextsNormalized.push(normalizeForMatch(text))
    for (const match of text.matchAll(NUMERIC_TOKEN_RE)) {
      for (const key of canonicalNumberKeys(match[0])) {
        groundedNumberKeys.add(key)
      }
    }
  }

  for (const artifact of ctx.artifacts ?? []) {
    artifactById.set(artifact.artifactId, artifact)
    for (const span of artifact.spans) {
      if (span.alignmentStatus !== 'ungrounded') {
        indexText(span.extractionText)
        if (span.matchedText) {
          indexText(span.matchedText)
        }
      }
    }
    for (const src of artifact.sources) {
      if (src.snapshotText) {
        indexText(src.snapshotText)
      }
    }
  }
  for (const src of ctx.sourceTexts ?? []) {
    indexText(src.text)
  }

  return {
    hasCorpus: (ctx.artifacts?.length ?? 0) > 0 || (ctx.sourceTexts?.length ?? 0) > 0,
    artifactById,
    groundedNumberKeys,
    corpusTextsNormalized
  }
}

/** Validates slide citations and numeric claims deterministically (0-Token) against PelagoVerifiedArtifact & sources. */
export function lintPresentationGrounding(
  spec: PelagoPresentationSpec,
  ctx: GroundingLintContext,
  issues: PelagoPresentationLintIssue[]
): GroundingLintSummary {
  const index = buildGroundedCorpusIndex(ctx)
  const strict = ctx.strictGrounding !== false
  const severity = strict ? 'error' : 'warning'
  let verifiedCitationCount = 0
  let ungroundedNumberCount = 0

  for (const slide of spec.slides) {
    const contract = getPresentationLayoutContract(slide.layout)
    if (spec.design.requireCitations && contract.requiresCitation && slide.citations.length === 0) {
      issues.push({
        severity,
        code: 'missing_citations',
        message: `Slide "${slide.id}" (${slide.layout}) is missing mandatory source citations.`,
        slideId: slide.id,
        field: 'citations'
      })
    }

    for (const citation of slide.citations) {
      if (citation.artifactId) {
        const artifact = index.artifactById.get(citation.artifactId)
        if (!artifact) {
          if (index.hasCorpus) {
            issues.push({
              severity,
              code: 'unknown_citation_artifact',
              message: `Slide "${slide.id}" cites unknown artifactId "${citation.artifactId}".`,
              slideId: slide.id,
              field: 'citations'
            })
            continue
          }
          verifiedCitationCount += 1
          continue
        }
        if (citation.spanId) {
          const span = artifact.spans.find((s) => s.spanId === citation.spanId)
          if (!span || span.alignmentStatus === 'ungrounded') {
            issues.push({
              severity,
              code: 'ungrounded_citation_span',
              message: `Slide "${slide.id}" cites ungrounded or missing span "${citation.spanId}" on artifact "${citation.artifactId}".`,
              slideId: slide.id,
              field: 'citations'
            })
            continue
          }
        }
        const normClaim = normalizeForMatch(citation.claimText)
        const inArtifact =
          artifact.spans.some(
            (s) =>
              s.alignmentStatus !== 'ungrounded' &&
              (normalizeForMatch(s.extractionText).includes(normClaim) ||
                normClaim.includes(normalizeForMatch(s.extractionText)) ||
                (s.matchedText ? normalizeForMatch(s.matchedText).includes(normClaim) : false))
          ) ||
          artifact.sources.some(
            (src) => src.snapshotText && normalizeForMatch(src.snapshotText).includes(normClaim)
          )
        if (!inArtifact) {
          issues.push({
            severity,
            code: 'ungrounded_claim',
            message: `Slide "${slide.id}" citation claim "${citation.claimText.slice(0, 80)}" was not found in grounded artifact "${citation.artifactId}".`,
            slideId: slide.id,
            field: 'citations'
          })
          continue
        }
        verifiedCitationCount += 1
      } else if (index.hasCorpus) {
        const normClaim = normalizeForMatch(citation.claimText)
        const foundInCorpus = index.corpusTextsNormalized.some((txt) => txt.includes(normClaim))
        if (!foundInCorpus) {
          issues.push({
            severity: 'warning',
            code: 'citation_claim_unmatched',
            message: `Slide "${slide.id}" citation "${citation.claimText.slice(0, 80)}" could not be verbatim-matched in loaded source corpus.`,
            slideId: slide.id,
            field: 'citations'
          })
        } else {
          verifiedCitationCount += 1
        }
      } else {
        verifiedCitationCount += 1
      }
    }

    if (index.hasCorpus) {
      const seenNumbers = new Set<string>()
      for (const text of collectSlideNumericTexts(slide)) {
        for (const numToken of extractSignificantNumbers(text)) {
          const keys = canonicalNumberKeys(numToken)
          const dedupeKey = keys[0] ?? numToken
          if (seenNumbers.has(dedupeKey)) {
            continue
          }
          seenNumbers.add(dedupeKey)
          const grounded = keys.some((k) => index.groundedNumberKeys.has(k))
          if (!grounded) {
            ungroundedNumberCount += 1
            issues.push({
              severity,
              code: 'ungrounded_number',
              message: `Slide "${slide.id}" contains ungrounded number "${numToken}" not present in any verified artifact or source document.`,
              slideId: slide.id,
              field: 'numbers'
            })
          }
        }
      }
    }
  }

  return { verifiedCitationCount, ungroundedNumberCount }
}
