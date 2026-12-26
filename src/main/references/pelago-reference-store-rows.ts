// SQLite schema & row mappers for PelagoReferenceStore.
import type {
  PelagoScratchKind,
  PelagoScratchPayload,
  PelagoScratchReference,
  PelagoTemporalIndexEntry,
  PelagoTemporalState
} from '../../shared/references/pelago-reference-contracts'
import { formatPelagoReferenceUri } from '../../shared/references/pelago-reference-uri'

export const REFERENCES_SCHEMA_V1 = `
CREATE TABLE IF NOT EXISTS pelago_scratch_references (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  label TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  session_id TEXT,
  workspace_id TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER,
  expired_at INTEGER,
  reminded_at INTEGER,
  cited_at INTEGER,
  cited_in_session_id TEXT,
  promoted_uri TEXT
);
CREATE INDEX IF NOT EXISTS idx_pelago_scratch_expires ON pelago_scratch_references(expires_at);
CREATE INDEX IF NOT EXISTS idx_pelago_scratch_created ON pelago_scratch_references(created_at DESC);

CREATE TABLE IF NOT EXISTS pelago_temporal_index (
  id TEXT PRIMARY KEY,
  reference_uri TEXT NOT NULL,
  session_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  source_hash TEXT NOT NULL,
  excerpt_quote TEXT NOT NULL,
  event_date TEXT,
  due_date TEXT,
  completed_date TEXT,
  state TEXT NOT NULL,
  recorded_at INTEGER NOT NULL,
  source_sent_at INTEGER NOT NULL,
  verified_verbatim INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_pelago_temporal_ref ON pelago_temporal_index(reference_uri);
CREATE INDEX IF NOT EXISTS idx_pelago_temporal_session ON pelago_temporal_index(session_id);
CREATE INDEX IF NOT EXISTS idx_pelago_temporal_event ON pelago_temporal_index(event_date);
CREATE INDEX IF NOT EXISTS idx_pelago_temporal_due ON pelago_temporal_index(due_date);
CREATE INDEX IF NOT EXISTS idx_pelago_temporal_completed ON pelago_temporal_index(completed_date);

CREATE TABLE IF NOT EXISTS pelago_reference_backlinks (
  reference_uri TEXT NOT NULL,
  source_session_id TEXT NOT NULL,
  source_message_id TEXT NOT NULL,
  label TEXT NOT NULL,
  cited_at INTEGER NOT NULL,
  PRIMARY KEY (reference_uri, source_session_id, source_message_id)
);
CREATE INDEX IF NOT EXISTS idx_pelago_backlinks_uri ON pelago_reference_backlinks(reference_uri, cited_at DESC);
`

export type RawScratchRow = {
  id: string
  kind: string
  label: string
  payload_json: string
  session_id: string | null
  workspace_id: string | null
  created_at: number
  expires_at: number | null
  expired_at: number | null
  reminded_at: number | null
  cited_at: number | null
  cited_in_session_id: string | null
  promoted_uri: string | null
}

export type RawTemporalRow = {
  id: string
  reference_uri: string
  session_id: string
  message_id: string
  source_hash: string
  excerpt_quote: string
  event_date: string | null
  due_date: string | null
  completed_date: string | null
  state: string
  recorded_at: number
  source_sent_at: number
  verified_verbatim: number
}

export type PelagoReferenceBacklink = {
  readonly referenceUri: string
  readonly sourceSessionId: string
  readonly sourceMessageId: string
  readonly label: string
  readonly citedAt: number
}

const VALID_SCRATCH_KINDS = new Set<PelagoScratchKind>(['text', 'file', 'web', 'image'])

function parsePayload(raw: string): PelagoScratchPayload {
  try {
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as PelagoScratchPayload)
      : {}
  } catch {
    return {}
  }
}

export function rowToScratch(row: RawScratchRow): PelagoScratchReference {
  const kind: PelagoScratchKind = VALID_SCRATCH_KINDS.has(row.kind as PelagoScratchKind)
    ? (row.kind as PelagoScratchKind)
    : 'text'
  return {
    id: row.id,
    uri: formatPelagoReferenceUri('scratch', row.id),
    kind,
    label: row.label,
    payload: parsePayload(row.payload_json),
    sessionId: row.session_id,
    workspaceId: row.workspace_id,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    expiredAt: row.expired_at,
    remindedAt: row.reminded_at,
    citedAt: row.cited_at,
    citedInSessionId: row.cited_in_session_id,
    promotedUri: row.promoted_uri
  }
}

export function rowToTemporal(row: RawTemporalRow): PelagoTemporalIndexEntry {
  return {
    id: row.id,
    referenceUri: row.reference_uri,
    sessionId: row.session_id,
    messageId: row.message_id,
    sourceHash: row.source_hash,
    excerptQuote: row.excerpt_quote,
    eventDate: row.event_date,
    dueDate: row.due_date,
    completedDate: row.completed_date,
    state: row.state as PelagoTemporalState,
    recordedAt: row.recorded_at,
    sourceSentAt: row.source_sent_at,
    verifiedVerbatim: row.verified_verbatim === 1
  }
}
