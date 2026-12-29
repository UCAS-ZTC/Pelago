// Argument parsing and result formatting helpers for `extract_grounded` (keeps main executor <= 300 lines).
import type {
  PelagoClaimInput,
  PelagoSpanAttributeValue,
  PelagoVerifiedArtifact
} from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import type { DocumentPageLineRange } from '../pelago-grounding/pelago-tabular-source-parser'

const FORBIDDEN_ATTR_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

function isPlainObj(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readStringField(obj: Record<string, unknown>, keys: readonly string[]): string {
  for (const key of keys) {
    const val = obj[key]
    if (typeof val === 'string' && val.trim()) {
      return val.trim()
    }
  }
  return ''
}

export function parseExtractClassesArg(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) {
    return undefined
  }
  const items = raw
    .filter((entry): entry is string => typeof entry === 'string')
    .map((entry) => entry.trim().slice(0, 64))
    .filter(Boolean)
    .slice(0, 24)
  return items.length > 0 ? items : undefined
}

function parseAttributesArg(raw: unknown): Record<string, PelagoSpanAttributeValue> | undefined {
  if (!isPlainObj(raw)) {
    return undefined
  }
  const out: Record<string, PelagoSpanAttributeValue> = {}
  let count = 0
  for (const [k, v] of Object.entries(raw)) {
    const key = k.trim().slice(0, 64)
    if (!key || FORBIDDEN_ATTR_KEYS.has(key)) {
      continue
    }
    let val: PelagoSpanAttributeValue | undefined
    if (typeof v === 'string') {
      val = v.slice(0, 1_000)
    } else if (typeof v === 'number' && Number.isFinite(v)) {
      val = v
    } else if (typeof v === 'boolean' || v === null) {
      val = v
    }
    if (val !== undefined) {
      Object.defineProperty(out, key, {
        value: val,
        enumerable: true,
        writable: true,
        configurable: true
      })
      count += 1
    }
    if (count >= 20) {
      break
    }
  }
  return count > 0 ? out : undefined
}

export function parseExtractClaimsArg(raw: unknown): PelagoClaimInput[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) {
    return undefined
  }
  const out: PelagoClaimInput[] = []
  for (const entry of raw) {
    if (!isPlainObj(entry)) {
      continue
    }
    const extractionClass =
      readStringField(entry, ['extractionClass', 'extraction_class', 'class', 'type']) || 'claim'
    const extractionText = readStringField(entry, [
      'extractionText',
      'extraction_text',
      'text',
      'quote'
    ])
    if (extractionClass && extractionText) {
      const attributes = parseAttributesArg(entry.attributes)
      out.push({
        extractionClass: extractionClass.slice(0, 64),
        extractionText: extractionText.slice(0, 4_000),
        ...(attributes ? { attributes } : {})
      })
    }
    if (out.length >= 200) {
      break
    }
  }
  return out.length > 0 ? out : undefined
}

/** Restores persisted `pageLineRanges` metadata from a saved web PDF snapshot artifact if valid. */
export function parseMetadataPageLineRanges(
  metadata: Record<string, unknown> | undefined
): DocumentPageLineRange[] | undefined {
  const raw = metadata?.pageLineRanges
  if (!Array.isArray(raw) || raw.length === 0) {
    return undefined
  }
  const out: DocumentPageLineRange[] = []
  for (const entry of raw) {
    if (!isPlainObj(entry)) {
      continue
    }
    const page = entry.page
    const lineStart = entry.lineStart
    const lineEnd = entry.lineEnd
    if (
      typeof page === 'number' &&
      Number.isInteger(page) &&
      page >= 1 &&
      typeof lineStart === 'number' &&
      Number.isInteger(lineStart) &&
      lineStart >= 1 &&
      typeof lineEnd === 'number' &&
      Number.isInteger(lineEnd) &&
      lineEnd >= lineStart
    ) {
      out.push({ page, lineStart, lineEnd })
    }
    if (out.length >= 200) {
      break
    }
  }
  return out.length > 0 ? out : undefined
}

export function formatDirectExtractResult(
  artifact: PelagoVerifiedArtifact,
  opts?: { truncated?: boolean; truncationWarning?: string }
): string {
  const primary = artifact.sources[0]
  const payload = {
    pelagoGroundedExtract: true,
    artifactId: artifact.artifactId,
    title: artifact.title,
    sourceKind: primary?.kind ?? 'inline_text',
    sourceLabel: primary?.label ?? artifact.title,
    ...(primary?.url ? { sourceUrl: primary.url } : {}),
    ...(primary?.extractionMethod && primary.extractionMethod !== 'text_layer'
      ? {
          extractionMethod: primary.extractionMethod,
          ...(primary.ocrModel ? { ocrModel: primary.ocrModel } : {}),
          ...(primary.ocrPages?.length ? { ocrPages: primary.ocrPages } : {})
        }
      : {}),
    ...(opts?.truncated ? { truncated: true } : {}),
    ...(opts?.truncationWarning ? { truncationWarning: opts.truncationWarning } : {}),
    workspacePath: primary?.workspacePath ?? null,
    verification: artifact.verification,
    spans: artifact.spans.slice(0, 80).map((span) => ({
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
  return JSON.stringify(payload, null, 2)
}
