// Sanitized source snapshot & VerifiedArtifact record builders + 0-Token deterministic verification entry.
import { createHash, randomUUID } from 'node:crypto'
import { clampUtf8TextPrefix } from '../../shared/text/utf8-byte-limits'
import {
  PELAGO_ARTIFACT_MAX_SNAPSHOT_BYTES,
  PELAGO_ARTIFACT_MAX_SPANS,
  PELAGO_ARTIFACT_SCHEMA_VERSION,
  describeNumberDifference,
  type PelagoArtifactModelUsage,
  type PelagoArtifactPart,
  type PelagoArtifactProducerKind,
  type PelagoArtifactSource,
  type PelagoArtifactSourceKind,
  type PelagoClaimInput,
  type PelagoGroundingPolicy,
  type PelagoGroundingSpan,
  type PelagoVerifiedArtifact
} from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import { scrubDirectToolText } from '../pelago-direct/pelago-direct-output-sanitizer'
import {
  alignClaimsAgainstText,
  buildVerificationSummary,
  resolveAndDeduplicateSpans
} from './pelago-extraction-resolver'

import {
  scrubNumberDifference,
  scrubRecordDeep,
  scrubSourcePreservingLineNumbers,
  scrubSpanAttributes
} from './pelago-grounding-scrub'
import {
  annotateSpansWithDocumentLocations,
  type DocumentPageLineRange
} from './pelago-tabular-source-parser'

export { annotateSpansWithDocumentLocations } from './pelago-tabular-source-parser'

export type GroundingSourceInput = {
  kind: PelagoArtifactSourceKind
  label: string
  text: string
  workspacePath?: string
  absolutePath?: string
  worktreeId?: string
  url?: string
  fetchedAt?: number
  mediaType?: string
  pageCount?: number
  rawFileSha256?: string
  pageLineRanges?: readonly DocumentPageLineRange[]
  extractionMethod?: PelagoArtifactSource['extractionMethod']
  ocrModel?: string
  ocrPages?: readonly number[]
}

export type GroundingMetaInput = {
  title: string
  description?: string | null
  producerKind: PelagoArtifactProducerKind
  producerBotId?: string | null
  sessionId?: string | null
  taskId?: string | null
  contextId?: string | null
  worktreeId?: string | null
  groundingPolicy?: PelagoGroundingPolicy
  vaultSecrets?: readonly string[]
  metadata?: Record<string, unknown>
}

export type DeterministicVerifyRequest = GroundingMetaInput & {
  source: GroundingSourceInput
  claims: readonly PelagoClaimInput[]
  summaryText?: string
  structuredData?: Record<string, unknown>
}

export function sha256Text(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

export function buildSanitizedSource(
  input: GroundingSourceInput,
  vaultSecrets: readonly string[]
): { source: PelagoArtifactSource; scrubbedText: string } {
  const scrubbedText = scrubSourcePreservingLineNumbers(input.text, vaultSecrets)
  const snapshotText = clampUtf8TextPrefix(scrubbedText, PELAGO_ARTIFACT_MAX_SNAPSHOT_BYTES)
  const cleanLabel =
    scrubDirectToolText(input.label.trim(), vaultSecrets).slice(0, 200) || 'document'
  const safeUrl = (() => {
    if (!input.url?.trim()) {
      return undefined
    }
    try {
      const parsed = new URL(input.url.trim())
      if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && !parsed.username && !parsed.password) {
        return scrubDirectToolText(parsed.toString(), vaultSecrets).slice(0, 1_024)
      }
    } catch {
      return undefined
    }
    return undefined
  })()
  const source: PelagoArtifactSource = {
    sourceId: `src_${randomUUID().slice(0, 8)}`,
    kind: input.kind,
    label: cleanLabel,
    ...(input.workspacePath ? { workspacePath: input.workspacePath } : {}),
    ...(input.absolutePath ? { absolutePath: input.absolutePath } : {}),
    ...(input.worktreeId ? { worktreeId: input.worktreeId } : {}),
    ...(safeUrl ? { url: safeUrl } : {}),
    ...(typeof input.fetchedAt === 'number' && Number.isFinite(input.fetchedAt)
      ? { fetchedAt: input.fetchedAt }
      : {}),
    ...(input.mediaType ? { mediaType: input.mediaType } : {}),
    ...(input.pageCount !== undefined ? { pageCount: input.pageCount } : {}),
    ...(input.rawFileSha256 ? { rawFileSha256: input.rawFileSha256 } : {}),
    ...(input.extractionMethod ? { extractionMethod: input.extractionMethod } : {}),
    ...(input.ocrModel ? { ocrModel: scrubDirectToolText(input.ocrModel, vaultSecrets).slice(0, 140) } : {}),
    ...(input.ocrPages?.length ? { ocrPages: input.ocrPages.slice(0, 200) } : {}),
    contentSha256: sha256Text(input.text),
    charLength: scrubbedText.length,
    snapshotText
  }
  return { source, scrubbedText }
}

export function scrubGroundingSpans(
  spans: readonly PelagoGroundingSpan[],
  vaultSecrets: readonly string[]
): PelagoGroundingSpan[] {
  return spans.map((span) => {
    const cleanAttrs = scrubSpanAttributes(span.attributes, vaultSecrets)
    return {
      ...span,
      extractionClass: scrubDirectToolText(span.extractionClass, vaultSecrets),
      extractionText: scrubDirectToolText(span.extractionText, vaultSecrets),
      matchedText: span.matchedText ? scrubDirectToolText(span.matchedText, vaultSecrets) : null,
      ...(cleanAttrs ? { attributes: cleanAttrs } : {}),
      ...(span.numberDifference
        ? { numberDifference: scrubNumberDifference(span.numberDifference, vaultSecrets) }
        : {}),
      ...(span.contextBefore
        ? { contextBefore: scrubDirectToolText(span.contextBefore, vaultSecrets) }
        : {}),
      ...(span.contextAfter
        ? { contextAfter: scrubDirectToolText(span.contextAfter, vaultSecrets) }
        : {})
    }
  })
}

export function buildVerifiedArtifactRecord(args: {
  meta: GroundingMetaInput
  source: PelagoArtifactSource
  spans: PelagoGroundingSpan[]
  schemaValid: boolean
  modelUsed: PelagoArtifactModelUsage | null
  summaryText?: string
  structuredData?: Record<string, unknown>
}): PelagoVerifiedArtifact {
  const { meta, source, schemaValid, modelUsed } = args
  const vaultSecrets = meta.vaultSecrets ?? []
  const policy: PelagoGroundingPolicy = meta.groundingPolicy ?? 'annotate'
  // Compute objective verification metrics across ALL resolved spans before capping emitted spans.
  const verification = buildVerificationSummary(args.spans, schemaValid)
  const filteredSpans =
    policy === 'strict'
      ? args.spans.filter((span) => span.alignmentStatus !== 'ungrounded')
      : args.spans
  const emittedSpans = filteredSpans
    .slice(0, PELAGO_ARTIFACT_MAX_SPANS)
    .map((span, idx) => ({ ...span, spanId: `sp_${idx + 1}` }))

  const parts: PelagoArtifactPart[] = []
  const synthesizedSummary =
    args.summaryText?.trim() ||
    (emittedSpans.length > 0
      ? [
          `${meta.title} (${verification.groundedCount}/${verification.totalClaims} grounded)`,
          ...emittedSpans.slice(0, 40).map((s) => {
            const attrs =
              s.attributes && Object.keys(s.attributes).length > 0
                ? ` (${Object.entries(s.attributes)
                    .map(([k, v]) => `${k}=${Array.isArray(v) ? v.join(',') : String(v)}`)
                    .join(', ')})`
                : ''
            const why = s.numberDifference ? `: ${describeNumberDifference(s.numberDifference)}` : ''
            const tag = s.alignmentStatus === 'ungrounded' ? ` [ungrounded${why}]` : ''
            return `- [${s.extractionClass}]${tag} ${s.extractionText}${attrs}`
          })
        ].join('\n')
      : '')
  if (synthesizedSummary) {
    parts.push({
      kind: 'text',
      text: scrubDirectToolText(synthesizedSummary, vaultSecrets).slice(0, 8_000),
      mediaType: 'text/markdown'
    })
  }
  const cleanStructured =
    args.structuredData && typeof args.structuredData === 'object'
      ? scrubRecordDeep(args.structuredData, vaultSecrets)
      : undefined
  parts.push({
    kind: 'data',
    mediaType: 'application/json',
    data: {
      ...cleanStructured,
      groundingPolicy: policy,
      extractions: emittedSpans.map((span) => ({
        spanId: span.spanId,
        extractionClass: span.extractionClass,
        extractionText: span.extractionText,
        alignmentStatus: span.alignmentStatus,
        confidence: span.confidence,
        ...(span.numberDifference ? { numberDifference: span.numberDifference } : {}),
        charStart: span.charStart,
        charEnd: span.charEnd,
        lineStart: span.lineStart,
        lineEnd: span.lineEnd,
        ...(span.pageNumber != null ? { pageNumber: span.pageNumber } : {}),
        ...(span.rowNumber != null ? { rowNumber: span.rowNumber } : {}),
        ...(span.columnName ? { columnName: span.columnName } : {}),
        ...(span.attributes ? { attributes: span.attributes } : {})
      }))
    }
  })

  const cleanTitle =
    scrubDirectToolText(meta.title.trim(), vaultSecrets).slice(0, 160) || source.label
  const cleanDesc = meta.description?.trim()
    ? scrubDirectToolText(meta.description.trim(), vaultSecrets).slice(0, 500)
    : null
  const mergedMetadata: Record<string, unknown> | undefined =
    meta.metadata || (source.extractionMethod && source.extractionMethod !== 'text_layer')
      ? {
          ...meta.metadata,
          ...(source.extractionMethod && source.extractionMethod !== 'text_layer'
            ? {
                extractionMethod: source.extractionMethod,
                ...(source.ocrModel ? { ocrModel: source.ocrModel } : {}),
                ...(source.ocrPages?.length ? { ocrPageCount: source.ocrPages.length } : {})
              }
            : {})
        }
      : undefined
  const cleanMetadata =
    mergedMetadata && typeof mergedMetadata === 'object'
      ? scrubRecordDeep(mergedMetadata, vaultSecrets)
      : undefined

  const now = Date.now()
  return {
    artifactId: `art_${randomUUID().replace(/-/g, '').slice(0, 16)}`,
    schemaVersion: PELAGO_ARTIFACT_SCHEMA_VERSION,
    title: cleanTitle,
    description: cleanDesc,
    producerKind: meta.producerKind,
    producerBotId: meta.producerBotId ?? null,
    sessionId: meta.sessionId ?? null,
    taskId: meta.taskId ?? null,
    contextId: meta.contextId ?? null,
    worktreeId: meta.worktreeId ?? source.worktreeId ?? null,
    sources: [source],
    parts,
    spans: emittedSpans,
    verification,
    modelUsed,
    ...(cleanMetadata ? { metadata: cleanMetadata } : {}),
    createdAt: now,
    updatedAt: now,
    expiresAt: null
  }
}

/**
 * 0-Token deterministic verification path usable by ALL 24 agent harnesses (including external CLIs)
 * even when no Model Fabric provider is configured.
 */
export function verifyClaimsDeterministically(
  request: DeterministicVerifyRequest
): PelagoVerifiedArtifact {
  const vaultSecrets = request.vaultSecrets ?? []
  const { source, scrubbedText } = buildSanitizedSource(request.source, vaultSecrets)
  const rawSpans = alignClaimsAgainstText({
    fullSourceText: scrubbedText,
    claims: request.claims
  })
  const resolved = annotateSpansWithDocumentLocations(
    scrubGroundingSpans(resolveAndDeduplicateSpans(rawSpans), vaultSecrets),
    source,
    scrubbedText,
    request.source.pageLineRanges
  )
  return buildVerifiedArtifactRecord({
    meta: request,
    source,
    spans: resolved,
    schemaValid: true,
    modelUsed: null,
    summaryText: request.summaryText,
    structuredData: request.structuredData
  })
}
