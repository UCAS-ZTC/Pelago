// SQL DDL, filter types, fact hashing, and row codecs for PelagoArtifactsStore.
import { createHash } from 'node:crypto'
import {
  PELAGO_ARTIFACT_PRODUCER_KINDS,
  PELAGO_ARTIFACT_SCHEMA_VERSION,
  PELAGO_VERIFICATION_VERDICTS,
  type PelagoArtifactModelUsage,
  type PelagoArtifactPart,
  type PelagoArtifactProducerKind,
  type PelagoArtifactSource,
  type PelagoGroundingSpan,
  type PelagoMemoryProvenanceRecord,
  type PelagoNumberMismatch,
  type PelagoVerificationSummary,
  type PelagoVerificationVerdict,
  type PelagoVerifiedArtifact,
  type PelagoVerifiedArtifactSummary
} from '../../../shared/ztc-bots/pelago-verified-artifact-contract'

export type PelagoArtifactsListFilter = {
  botId?: string
  sessionId?: string
  taskId?: string
  contextId?: string
  worktreeId?: string
  producerKind?: PelagoArtifactProducerKind
  verdict?: PelagoVerificationVerdict
  limit?: number
}

export type PelagoMemoryProvenanceLinkInput = {
  scopeKey: string
  factText: string
  artifactId: string
  spanIds?: readonly string[]
}

export const PELAGO_ARTIFACTS_SCHEMA = `
CREATE TABLE IF NOT EXISTS pelago_artifacts (
  artifact_id TEXT PRIMARY KEY,
  schema_version INTEGER NOT NULL DEFAULT 1,
  title TEXT NOT NULL,
  description TEXT,
  producer_kind TEXT NOT NULL,
  producer_bot_id TEXT,
  session_id TEXT,
  task_id TEXT,
  context_id TEXT,
  worktree_id TEXT,
  verdict TEXT NOT NULL,
  grounding_rate REAL NOT NULL DEFAULT 0,
  span_count INTEGER NOT NULL DEFAULT 0,
  source_labels_json TEXT NOT NULL DEFAULT '[]',
  sources_json TEXT NOT NULL DEFAULT '[]',
  parts_json TEXT NOT NULL DEFAULT '[]',
  spans_json TEXT NOT NULL DEFAULT '[]',
  verification_json TEXT NOT NULL,
  model_used_json TEXT,
  metadata_json TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  expires_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_pelago_artifacts_updated
  ON pelago_artifacts (updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_pelago_artifacts_bot
  ON pelago_artifacts (producer_bot_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_pelago_artifacts_task
  ON pelago_artifacts (task_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_pelago_artifacts_session
  ON pelago_artifacts (session_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS pelago_memory_provenance (
  scope_key TEXT NOT NULL,
  fact_hash TEXT NOT NULL,
  artifact_id TEXT NOT NULL,
  span_ids_json TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (scope_key, fact_hash)
);
CREATE INDEX IF NOT EXISTS idx_pelago_memory_prov_artifact
  ON pelago_memory_provenance (artifact_id);
`

/** Deterministic SHA-256 fingerprint matching `factKey` normalization (trimmed, collapsed whitespace, case-preserving). */
export function hashMemoryFactText(text: string): string {
  const normalized = text.trim().replace(/\s+/g, ' ')
  return createHash('sha256').update(normalized, 'utf8').digest('hex').slice(0, 32)
}

function isPlainObj(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseJsonRaw(raw: unknown): unknown {
  if (typeof raw !== 'string') {
    return null
  }
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

function parseJsonArray<T>(raw: unknown): T[] {
  const parsed = parseJsonRaw(raw)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: verified Array from validated DB writes.
  return Array.isArray(parsed) ? (parsed as T[]) : []
}

function parseStringArray(raw: unknown): string[] {
  const parsed = parseJsonRaw(raw)
  return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : []
}

function parseJsonRecord(raw: unknown): Record<string, unknown> | undefined {
  const parsed = parseJsonRaw(raw)
  return isPlainObj(parsed) ? parsed : undefined
}

const DEFAULT_VERIFICATION: PelagoVerificationSummary = {
  totalClaims: 0,
  groundedCount: 0,
  exactCount: 0,
  fuzzyCount: 0,
  ungroundedCount: 0,
  groundingRate: 0,
  schemaValid: true,
  verdict: 'unverified',
  ungroundedTexts: []
}

function isVerdict(value: unknown): value is PelagoVerificationVerdict {
  return (
    typeof value === 'string' &&
    PELAGO_VERIFICATION_VERDICTS.some((candidate) => candidate === value)
  )
}

function parseProducerKind(value: unknown): PelagoArtifactProducerKind {
  const str = typeof value === 'string' ? value : ''
  return PELAGO_ARTIFACT_PRODUCER_KINDS.find((candidate) => candidate === str) ?? 'user_manual'
}

function isNumberMismatch(value: unknown): value is PelagoNumberMismatch {
  const isNumberText = (text: unknown): boolean => text === null || typeof text === 'string'
  return (
    isPlainObj(value) &&
    typeof value.claimText === 'string' &&
    isNumberText(value.claimNumber) &&
    isNumberText(value.sourceNumber)
  )
}

function parseVerificationSummary(raw: unknown): PelagoVerificationSummary {
  const parsed = parseJsonRaw(raw)
  if (!isPlainObj(parsed)) {
    return DEFAULT_VERIFICATION
  }
  const numberMismatches = Array.isArray(parsed.numberMismatches)
    ? parsed.numberMismatches.filter(isNumberMismatch)
    : []
  return {
    totalClaims: typeof parsed.totalClaims === 'number' ? parsed.totalClaims : 0,
    groundedCount: typeof parsed.groundedCount === 'number' ? parsed.groundedCount : 0,
    exactCount: typeof parsed.exactCount === 'number' ? parsed.exactCount : 0,
    fuzzyCount: typeof parsed.fuzzyCount === 'number' ? parsed.fuzzyCount : 0,
    ungroundedCount: typeof parsed.ungroundedCount === 'number' ? parsed.ungroundedCount : 0,
    groundingRate: typeof parsed.groundingRate === 'number' ? parsed.groundingRate : 0,
    schemaValid: typeof parsed.schemaValid === 'boolean' ? parsed.schemaValid : true,
    verdict: isVerdict(parsed.verdict) ? parsed.verdict : 'unverified',
    ungroundedTexts: Array.isArray(parsed.ungroundedTexts)
      ? parsed.ungroundedTexts.filter((v): v is string => typeof v === 'string')
      : [],
    ...(numberMismatches.length > 0 ? { numberMismatches } : {})
  }
}

function parseModelUsage(raw: unknown): PelagoArtifactModelUsage | null {
  const parsed = parseJsonRecord(raw)
  if (!parsed) {
    return null
  }
  return {
    ...(typeof parsed.providerId === 'string' ? { providerId: parsed.providerId } : {}),
    ...(typeof parsed.modelId === 'string' ? { modelId: parsed.modelId } : {}),
    ...(typeof parsed.tier === 'string' ? { tier: parsed.tier } : {}),
    ...(typeof parsed.costUsd === 'number' && Number.isFinite(parsed.costUsd)
      ? { costUsd: parsed.costUsd }
      : {}),
    ...(typeof parsed.inputTokens === 'number' && Number.isFinite(parsed.inputTokens)
      ? { inputTokens: parsed.inputTokens }
      : {}),
    ...(typeof parsed.outputTokens === 'number' && Number.isFinite(parsed.outputTokens)
      ? { outputTokens: parsed.outputTokens }
      : {}),
    ...(typeof parsed.cachedInputTokens === 'number' && Number.isFinite(parsed.cachedInputTokens)
      ? { cachedInputTokens: parsed.cachedInputTokens }
      : {})
  }
}

function parseSchemaVersion(raw: unknown): number {
  const num = Number(raw)
  return Number.isInteger(num) && num >= 1 ? num : PELAGO_ARTIFACT_SCHEMA_VERSION
}

function stripSnapshots(sources: readonly PelagoArtifactSource[]): PelagoArtifactSource[] {
  return sources.map((source) => {
    const { snapshotText: _omitted, ...rest } = source
    return rest
  })
}

export function artifactRowToRecord(
  row: Record<string, unknown>,
  includeSnapshot = true
): PelagoVerifiedArtifact {
  const sources = parseJsonArray<PelagoArtifactSource>(row.sources_json).filter(isPlainObj)
  const metadata = parseJsonRecord(row.metadata_json)
  return {
    artifactId: String(row.artifact_id),
    schemaVersion: parseSchemaVersion(row.schema_version),
    title: String(row.title),
    description: typeof row.description === 'string' ? row.description : null,
    producerKind: parseProducerKind(row.producer_kind),
    producerBotId: typeof row.producer_bot_id === 'string' ? row.producer_bot_id : null,
    sessionId: typeof row.session_id === 'string' ? row.session_id : null,
    taskId: typeof row.task_id === 'string' ? row.task_id : null,
    contextId: typeof row.context_id === 'string' ? row.context_id : null,
    worktreeId: typeof row.worktree_id === 'string' ? row.worktree_id : null,
    sources: includeSnapshot ? sources : stripSnapshots(sources),
    parts: parseJsonArray<PelagoArtifactPart>(row.parts_json),
    spans: parseJsonArray<PelagoGroundingSpan>(row.spans_json),
    verification: parseVerificationSummary(row.verification_json),
    modelUsed: parseModelUsage(row.model_used_json),
    ...(metadata ? { metadata } : {}),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    expiresAt: typeof row.expires_at === 'number' ? row.expires_at : null
  }
}

export function artifactRowToSummary(row: Record<string, unknown>): PelagoVerifiedArtifactSummary {
  const metadata = parseJsonRecord(row.metadata_json)
  return {
    artifactId: String(row.artifact_id),
    schemaVersion: parseSchemaVersion(row.schema_version),
    title: String(row.title),
    description: typeof row.description === 'string' ? row.description : null,
    producerKind: parseProducerKind(row.producer_kind),
    producerBotId: typeof row.producer_bot_id === 'string' ? row.producer_bot_id : null,
    sessionId: typeof row.session_id === 'string' ? row.session_id : null,
    taskId: typeof row.task_id === 'string' ? row.task_id : null,
    contextId: typeof row.context_id === 'string' ? row.context_id : null,
    worktreeId: typeof row.worktree_id === 'string' ? row.worktree_id : null,
    verification: parseVerificationSummary(row.verification_json),
    modelUsed: parseModelUsage(row.model_used_json),
    ...(metadata ? { metadata } : {}),
    sourceLabels: parseStringArray(row.source_labels_json),
    spanCount: Number(row.span_count ?? 0),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    expiresAt: typeof row.expires_at === 'number' ? row.expires_at : null
  }
}

export function memoryProvenanceRowToRecord(
  row: Record<string, unknown>
): PelagoMemoryProvenanceRecord {
  const verification = parseVerificationSummary(row.verification_json)
  const labels = parseStringArray(row.source_labels_json)
  return {
    scopeKey: String(row.scope_key),
    factHash: String(row.fact_hash),
    artifactId: String(row.artifact_id),
    spanIds: parseStringArray(row.span_ids_json),
    verdict: verification.verdict,
    groundedCount: verification.groundedCount,
    totalClaims: verification.totalClaims,
    sourceLabel: labels[0] ?? null,
    createdAt: Number(row.created_at)
  }
}
