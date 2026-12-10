// Sanitized source snapshot & VerifiedArtifact record builders + 0-Token deterministic verification entry.
import { createHash, randomUUID } from 'node:crypto'
import { clampUtf8TextPrefix } from '../../shared/text/utf8-byte-limits'
import {
  PELAGO_ARTIFACT_MAX_SNAPSHOT_BYTES,
  PELAGO_ARTIFACT_MAX_SPANS,
  PELAGO_ARTIFACT_SCHEMA_VERSION,
  type PelagoArtifactModelUsage,
  type PelagoArtifactPart,
  type PelagoArtifactProducerKind,
  type PelagoArtifactSource,
  type PelagoArtifactSourceKind,
  type PelagoClaimInput,
  type PelagoGroundingPolicy,
  type PelagoGroundingSpan,
  type PelagoSpanAttributeValue,
  type PelagoVerifiedArtifact
} from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import { scrubDirectToolText } from '../pelago-direct/pelago-direct-output-sanitizer'
import {
  alignClaimsAgainstText,
  buildVerificationSummary,
  resolveAndDeduplicateSpans
} from './pelago-extraction-resolver'

export type GroundingSourceInput = {
  kind: PelagoArtifactSourceKind
  label: string
  text: string
  workspacePath?: string
  absolutePath?: string
  worktreeId?: string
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

/** Scrubs secrets line-by-line (plus multi-line PEM blocks preserving newline counts) so lineStart/lineEnd match disk files. */
function scrubSourcePreservingLineNumbers(text: string, vaultSecrets: readonly string[]): string {
  const pemPreserved = text.replace(
    /-----BEGIN [A-Z0-9 ]+PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]+PRIVATE KEY-----/g,
    (match) => {
      const nlCount = (match.match(/\n/g) ?? []).length
      return `[REDACTED_PRIVATE_KEY]${'\n'.repeat(nlCount)}`
    }
  )
  return pemPreserved
    .split('\n')
    .map((line) => scrubDirectToolText(line, vaultSecrets))
    .join('\n')
}

function scrubRecordDeep(
  rec: Record<string, unknown>,
  vaultSecrets: readonly string[],
  depth = 0
): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (depth > 6) {
    return out
  }
  let count = 0
  for (const [k, v] of Object.entries(rec)) {
    if (count >= 100) {
      break
    }
    out[scrubDirectToolText(k, vaultSecrets)] = scrubUnknownDeep(v, vaultSecrets, depth + 1)
    count += 1
  }
  return out
}

function scrubUnknownDeep(value: unknown, vaultSecrets: readonly string[], depth = 0): unknown {
  if (depth > 6 || value === null || value === undefined) {
    return value
  }
  if (typeof value === 'string') {
    return scrubDirectToolText(value, vaultSecrets)
  }
  if (typeof value !== 'object') {
    return value
  }
  if (Array.isArray(value)) {
    return value.slice(0, 200).map((item) => scrubUnknownDeep(item, vaultSecrets, depth + 1))
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: verified non-null non-array object.
  return scrubRecordDeep(value as Record<string, unknown>, vaultSecrets, depth)
}

function scrubSpanAttributes(
  attrs: Record<string, PelagoSpanAttributeValue> | undefined,
  vaultSecrets: readonly string[]
): Record<string, PelagoSpanAttributeValue> | undefined {
  if (!attrs) {
    return undefined
  }
  const out: Record<string, PelagoSpanAttributeValue> = {}
  for (const [k, v] of Object.entries(attrs)) {
    const cleanKey = scrubDirectToolText(k, vaultSecrets)
    out[cleanKey] = typeof v === 'string' ? scrubDirectToolText(v, vaultSecrets) : v
  }
  return out
}

export function buildSanitizedSource(
  input: GroundingSourceInput,
  vaultSecrets: readonly string[]
): { source: PelagoArtifactSource; scrubbedText: string } {
  const scrubbedText = scrubSourcePreservingLineNumbers(input.text, vaultSecrets)
  const snapshotText = clampUtf8TextPrefix(scrubbedText, PELAGO_ARTIFACT_MAX_SNAPSHOT_BYTES)
  const cleanLabel =
    scrubDirectToolText(input.label.trim(), vaultSecrets).slice(0, 200) || 'document'
  const source: PelagoArtifactSource = {
    sourceId: `src_${randomUUID().slice(0, 8)}`,
    kind: input.kind,
    label: cleanLabel,
    ...(input.workspacePath ? { workspacePath: input.workspacePath } : {}),
    ...(input.absolutePath ? { absolutePath: input.absolutePath } : {}),
    ...(input.worktreeId ? { worktreeId: input.worktreeId } : {}),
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
  if (args.summaryText?.trim()) {
    parts.push({
      kind: 'text',
      text: scrubDirectToolText(args.summaryText.trim(), vaultSecrets),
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
        charStart: span.charStart,
        charEnd: span.charEnd,
        lineStart: span.lineStart,
        lineEnd: span.lineEnd,
        ...(span.attributes ? { attributes: span.attributes } : {})
      }))
    }
  })

  const cleanTitle =
    scrubDirectToolText(meta.title.trim(), vaultSecrets).slice(0, 160) || source.label
  const cleanDesc = meta.description?.trim()
    ? scrubDirectToolText(meta.description.trim(), vaultSecrets).slice(0, 500)
    : null
  const cleanMetadata =
    meta.metadata && typeof meta.metadata === 'object'
      ? scrubRecordDeep(meta.metadata, vaultSecrets)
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
  const resolved = scrubGroundingSpans(resolveAndDeduplicateSpans(rawSpans), vaultSecrets)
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
