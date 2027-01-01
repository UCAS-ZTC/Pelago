// Layer 2 (0-Token) citation & numeric grounding validator against PelagoVerifiedArtifact and source texts.
import { getPresentationLayoutContract } from '../../shared/pelago-presentations/pelago-presentation-themes'
import type {
  PelagoPresentationLintIssue,
  PelagoPresentationSlideSpec,
  PelagoPresentationSpec
} from '../../shared/pelago-presentations/pelago-presentation-types'
import type { PelagoVerifiedArtifact } from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import { notInOwnersWords } from './pelago-presentation-owner-order'
import {
  canonicalNumberKeys,
  extractSignificantNumbers,
  isRoundingOf,
  measure,
  NUMERIC_TOKEN_RE,
  type MeasuredNumber
} from './pelago-presentation-numbers'

const WHITESPACE_RE = /\s+/g

export type GroundingSourceCorpus = {
  label: string
  text: string
}

export type GroundingLintContext = {
  artifacts?: readonly PelagoVerifiedArtifact[]
  sourceTexts?: readonly GroundingSourceCorpus[]
  strictGrounding?: boolean
  /** What the owner himself wrote about this work. */
  ownerWords?: readonly string[]
}

export type GroundingLintSummary = {
  /** Found in a source that was given; one that nobody could look up is not counted. */
  verifiedCitationCount: number
  ungroundedNumberCount: number
}

function normalizeForMatch(text: string): string {
  return text.toLowerCase().replace(WHITESPACE_RE, ' ').trim()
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
  measured: MeasuredNumber[]
  corpusTextsNormalized: string[]
} {
  const artifactById = new Map<string, PelagoVerifiedArtifact>()
  const groundedNumberKeys = new Set<string>()
  const measured: MeasuredNumber[] = []
  const corpusTextsNormalized: string[] = []

  const indexNumbers = (text: string): void => {
    for (const match of text.matchAll(NUMERIC_TOKEN_RE)) {
      for (const key of canonicalNumberKeys(match[0])) {
        groundedNumberKeys.add(key)
      }
      const number = measure(match[0])
      if (number) {
        measured.push(number)
      }
    }
  }
  const indexText = (text: string): void => {
    if (text) {
      corpusTextsNormalized.push(normalizeForMatch(text))
      indexNumbers(text)
    }
  }
  // A number of the owner's is grounded, but his words prove nothing about what a cited source says.
  ctx.ownerWords?.forEach(indexNumbers)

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
    measured,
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
      const owner = ctx.ownerWords ?? []
      const outside = owner.length > 0 ? notInOwnersWords(slide, owner) : null
      if (outside === null || outside.length > 0) {
        const named = outside?.slice(0, 3).map((text) => `"${text.slice(0, 60)}"`).join(', ')
        issues.push({
          severity,
          code: 'missing_citations',
          message: `Slide "${slide.id}" (${slide.layout}) is missing mandatory source citations${named ? `: not in the owner's order: ${named}` : ''}.`,
          slideId: slide.id,
          field: 'citations'
        })
      }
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
          }
          // Without a source at hand nothing was looked up, so it does not count as verified.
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
      }
    }

    if (index.hasCorpus) {
      const seenNumbers = new Set<string>()
      for (const text of collectSlideNumericTexts(slide)) {
        for (const { token: numToken, scale } of extractSignificantNumbers(text)) {
          const keys = canonicalNumberKeys(numToken)
          const dedupeKey = `${keys[0] ?? numToken}*${scale}`
          if (seenNumbers.has(dedupeKey)) {
            continue
          }
          seenNumbers.add(dedupeKey)
          const shown = measure(numToken)
          const grounded =
            keys.some((k) => index.groundedNumberKeys.has(k)) ||
            (shown !== null && index.measured.some((source) => isRoundingOf(shown, source, scale)))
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
