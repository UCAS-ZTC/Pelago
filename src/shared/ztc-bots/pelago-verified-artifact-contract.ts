// Shared domain contracts for Pelago Unified Tasks & Verified Artifacts (forward-compatible across Phase 1–3).
import type { PelagoDelegationStatus } from './pelago-delegation-contract'

export const PELAGO_ARTIFACT_SCHEMA_VERSION = 1 as const

/** Canonical A2A-compatible task lifecycle states shared across delegations, pipelines, and remote agents. */
export const PELAGO_TASK_STATES = [
  'submitted',
  'working',
  'input-required',
  'completed',
  'failed',
  'canceled'
] as const
export type PelagoTaskState = (typeof PELAGO_TASK_STATES)[number]

/** Maps existing PelagoDelegationStatus onto canonical PelagoTaskState without DB migration. */
export function mapDelegationStatusToTaskState(status: PelagoDelegationStatus): PelagoTaskState {
  switch (status) {
    case 'assigned':
      return 'submitted'
    case 'in_progress':
    case 'submitted':
    case 'rejected':
      return 'working'
    case 'escalated':
    case 'stalled':
      return 'input-required'
    case 'accepted':
      return 'completed'
    case 'failed':
      return 'failed'
    case 'canceled':
      return 'canceled'
  }
}

export const PELAGO_ALIGNMENT_STATUSES = [
  'exact',
  'greater',
  'lesser',
  'fuzzy',
  'ungrounded'
] as const
export type PelagoAlignmentStatus = (typeof PELAGO_ALIGNMENT_STATUSES)[number]

export const PELAGO_VERIFICATION_VERDICTS = [
  'verified',
  'partial',
  'ungrounded',
  'unverified'
] as const
export type PelagoVerificationVerdict = (typeof PELAGO_VERIFICATION_VERDICTS)[number]

export const PELAGO_ARTIFACT_PRODUCER_KINDS = [
  'pelago_direct',
  'bot_cli',
  'user_manual',
  'pipeline_step',
  'a2a_remote'
] as const
export type PelagoArtifactProducerKind = (typeof PELAGO_ARTIFACT_PRODUCER_KINDS)[number]

export const PELAGO_ARTIFACT_SOURCE_KINDS = [
  'file',
  'inline_text',
  'chat_message',
  'card',
  'web_page'
] as const
export type PelagoArtifactSourceKind = (typeof PELAGO_ARTIFACT_SOURCE_KINDS)[number]

export const PELAGO_GROUNDING_POLICIES = ['annotate', 'strict'] as const
export type PelagoGroundingPolicy = (typeof PELAGO_GROUNDING_POLICIES)[number]

export const PELAGO_EXTRACTION_METHODS = ['text_layer', 'vision_ocr', 'mixed'] as const
export type PelagoExtractionMethod = (typeof PELAGO_EXTRACTION_METHODS)[number]

export type PelagoArtifactPart =
  | {
      kind: 'text'
      text: string
      mediaType?: string
      metadata?: Record<string, unknown>
    }
  | {
      kind: 'data'
      data: Record<string, unknown>
      mediaType?: string
      metadata?: Record<string, unknown>
    }
  | {
      kind: 'file'
      uri: string
      filename?: string
      mediaType?: string
      sha256?: string
      metadata?: Record<string, unknown>
    }

export type PelagoArtifactSource = {
  sourceId: string
  kind: PelagoArtifactSourceKind
  label: string
  workspacePath?: string
  absolutePath?: string
  worktreeId?: string
  /** Public HTTP(S) URL for `web_page` evidence snapshots. */
  url?: string
  /** Epoch ms when the web snapshot was fetched. */
  fetchedAt?: number
  contentSha256: string
  /** For binary documents (e.g. PDF), SHA-256 of raw file bytes on disk for accurate freshness checks. */
  rawFileSha256?: string
  mediaType?: string
  pageCount?: number
  /** How text was obtained for binary docs (`text_layer`, `vision_ocr`, or `mixed` scanned+text pages). */
  extractionMethod?: PelagoExtractionMethod
  /** Vision model identifier (e.g. `provider/model`) when Vision OCR extracted scanned PDF pages. */
  ocrModel?: string
  /** 1-based page numbers that were transcribed via Vision OCR. */
  ocrPages?: number[]
  charLength: number
  /** Bounded scrubbed snapshot so Company Mode, Remote Hosts, and Mobile can highlight without local disk access. */
  snapshotText?: string
}

export type PelagoSpanAttributeValue = string | number | boolean | null

/**
 * Why a claim was refused although a close passage exists: a number, a unit, or a negating or opposite word
 * differs from the source. The two fields keep their first names because stored results have them.
 */
export type PelagoNumberDifference = {
  /** What the two fields hold; absent in results stored when only numbers were compared. */
  kind?: 'number' | 'unit' | 'wording'
  /** The number or word as written in the claim; null when the claim leaves it out. */
  claimNumber: string | null
  /** The number or word as written in the source; null when the source passage has none. */
  sourceNumber: string | null
}

export type PelagoNumberMismatch = PelagoNumberDifference & { claimText: string }

/** Plain-words reason for agents and the CLI; the app translates the two numbers itself. */
export function describeNumberDifference(difference: PelagoNumberDifference): string {
  const { claimNumber, sourceNumber } = difference
  if (claimNumber !== null && sourceNumber !== null) {
    return `the claim says "${claimNumber}", the source says "${sourceNumber}"`
  }
  return claimNumber !== null
    ? `the claim says "${claimNumber}", which this passage of the source does not say`
    : `the source also says "${sourceNumber}", which the claim leaves out`
}

export type PelagoGroundingSpan = {
  spanId: string
  sourceIndex: number
  extractionClass: string
  extractionText: string
  /** Inclusive UTF-16 code-unit offset into the raw source text (null when ungrounded). */
  charStart: number | null
  /** Exclusive UTF-16 code-unit offset into the raw source text (null when ungrounded). */
  charEnd: number | null
  /** 1-based start line number (null when ungrounded). */
  lineStart: number | null
  /** 1-based end line number (null when ungrounded). */
  lineEnd: number | null
  /** 1-based start column in UTF-16 code units (null when ungrounded). */
  colStart: number | null
  /** 1-based page number when grounded against a PDF document. */
  pageNumber?: number | null
  /** 1-based row number and column header name when grounded against CSV/TSV. */
  rowNumber?: number | null
  columnName?: string | null
  /** Verbatim slice from source[charStart..charEnd] (null when ungrounded). */
  matchedText: string | null
  alignmentStatus: PelagoAlignmentStatus
  /** 0..1 deterministic confidence score (1.0 exact, 0.9 greater/lesser, LCS ratio fuzzy, 0 ungrounded). */
  confidence: number
  /** Present on an ungrounded span when only a number, unit or negating word separates it from the source. */
  numberDifference?: PelagoNumberDifference
  attributes?: Record<string, PelagoSpanAttributeValue>
  contextBefore?: string
  contextAfter?: string
}

export type PelagoVerificationSummary = {
  totalClaims: number
  groundedCount: number
  exactCount: number
  fuzzyCount: number
  ungroundedCount: number
  /** Ratio groundedCount / totalClaims in [0, 1]; 0 when totalClaims === 0. */
  groundingRate: number
  schemaValid: boolean
  verdict: PelagoVerificationVerdict
  /** Capped preview of ungrounded claim texts for UI alerts and Phase 2 Loop feedback. */
  ungroundedTexts: string[]
  /** Capped list of the ungrounded claims that differ from the source in one number, unit or word. */
  numberMismatches?: PelagoNumberMismatch[]
}

export type PelagoArtifactModelUsage = {
  providerId?: string
  modelId?: string
  tier?: string
  costUsd?: number
  inputTokens?: number
  outputTokens?: number
  cachedInputTokens?: number
}

export type PelagoVerifiedArtifact = {
  artifactId: string
  schemaVersion: number
  title: string
  description: string | null
  producerKind: PelagoArtifactProducerKind
  producerBotId: string | null
  sessionId: string | null
  taskId: string | null
  contextId: string | null
  worktreeId: string | null
  sources: PelagoArtifactSource[]
  parts: PelagoArtifactPart[]
  spans: PelagoGroundingSpan[]
  verification: PelagoVerificationSummary
  modelUsed: PelagoArtifactModelUsage | null
  metadata?: Record<string, unknown>
  createdAt: number
  updatedAt: number
  expiresAt: number | null
}

/** Compact summary returned by list queries without dragging full snapshotText payloads. */
export type PelagoVerifiedArtifactSummary = Omit<
  PelagoVerifiedArtifact,
  'sources' | 'parts' | 'spans'
> & {
  sourceLabels: string[]
  spanCount: number
}

/** Lightweight evidence pointer attached to Live Cards, drill-downs, and Shared Brain memory entries. */
export type ZtcEvidenceRef = {
  artifactId: string
  spanIds?: string[]
  label?: string
  verdict?: PelagoVerificationVerdict
}

export const PELAGO_MEMORY_PROVENANCE_SCOPES = ['shared', 'department', 'bot'] as const
export type PelagoMemoryProvenanceScopeKind = (typeof PELAGO_MEMORY_PROVENANCE_SCOPES)[number]

export type PelagoMemoryProvenanceRecord = {
  scopeKey: string
  factHash: string
  artifactId: string
  spanIds: string[]
  verdict: PelagoVerificationVerdict
  groundedCount: number
  totalClaims: number
  sourceLabel: string | null
  createdAt: number
}

/** Single-claim input accepted by the 0-Token deterministic verification path. */
export type PelagoClaimInput = {
  extractionClass: string
  extractionText: string
  attributes?: Record<string, PelagoSpanAttributeValue>
}

/** Names a source that is text handed over in the call, not a file. */
export const INLINE_TEXT_SOURCE_LABEL = 'inline-text'

export const PELAGO_ARTIFACT_ID_PATTERN = /^[a-z0-9][a-z0-9._:-]{0,79}$/i
export const PELAGO_ARTIFACT_MAX_SOURCE_BYTES = 512 * 1024
export const PELAGO_ARTIFACT_MAX_SNAPSHOT_BYTES = 256 * 1024
export const PELAGO_ARTIFACT_MAX_SPANS = 500
export const PELAGO_ARTIFACT_MAX_CHUNKS = 40
export const PELAGO_ARTIFACT_CONTEXT_CHARS = 120
