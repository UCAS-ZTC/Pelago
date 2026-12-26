// SQLite WAL store for Pelago thread briefs and cross-thread topic proposals (auto_vacuum=INCREMENTAL, 0o600).
import type {
  PelagoThreadBrief,
  PelagoThreadBriefQuotedItem,
  PelagoThreadBriefRevision,
  PelagoTopicProposal,
  PelagoTopicProposalStatus
} from '../../../shared/references/pelago-reference-contracts'
import {
  openWalDatabase,
  shrinkAndReclaimIdleWalDatabase
} from '../../sqlite/open-wal-database'
import type SyncDatabase from '../../sqlite/sync-database'

const THREAD_BRIEF_SCHEMA_V1 = `
CREATE TABLE IF NOT EXISTS pelago_thread_briefs (
  thread_id TEXT PRIMARY KEY,
  topic TEXT NOT NULL,
  goal TEXT NOT NULL,
  objects_json TEXT NOT NULL,
  decisions_json TEXT NOT NULL,
  open_items_json TEXT NOT NULL,
  evidence_signature TEXT NOT NULL,
  material_len INTEGER NOT NULL,
  user_turns INTEGER NOT NULL,
  model_used TEXT,
  mode TEXT NOT NULL,
  revisions_json TEXT NOT NULL,
  dismissed_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pelago_thread_briefs_updated ON pelago_thread_briefs(updated_at DESC);

CREATE TABLE IF NOT EXISTS pelago_topic_proposals (
  proposal_id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  summary TEXT NOT NULL,
  focus TEXT NOT NULL,
  thread_ids_json TEXT NOT NULL,
  decisions_json TEXT NOT NULL,
  reason TEXT NOT NULL,
  evidence_signature TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL,
  revisions_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pelago_topic_proposals_status ON pelago_topic_proposals(status, updated_at DESC);
`

type RawBriefRow = {
  thread_id: string
  topic: string
  goal: string
  objects_json: string
  decisions_json: string
  open_items_json: string
  evidence_signature: string
  material_len: number
  user_turns: number
  model_used: string | null
  mode: string
  revisions_json: string
  dismissed_at: number | null
  created_at: number
  updated_at: number
}

type RawProposalRow = {
  proposal_id: string
  kind: string
  name: string
  summary: string
  focus: string
  thread_ids_json: string
  decisions_json: string
  reason: string
  evidence_signature: string
  status: string
  revisions_json: string
  created_at: number
  updated_at: number
}

function parseJsonArray<T>(raw: string): T[] {
  try {
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? (parsed as T[]) : []
  } catch {
    return []
  }
}

function rowToBrief(row: RawBriefRow): PelagoThreadBrief {
  return {
    threadId: row.thread_id,
    topic: row.topic,
    goal: row.goal,
    objects: parseJsonArray<string>(row.objects_json),
    decisions: parseJsonArray<PelagoThreadBriefQuotedItem>(row.decisions_json),
    openItems: parseJsonArray<PelagoThreadBriefQuotedItem>(row.open_items_json),
    evidenceSignature: row.evidence_signature,
    materialLen: row.material_len,
    userTurns: row.user_turns,
    modelUsed: row.model_used,
    mode: row.mode === 'llm' ? 'llm' : 'deterministic',
    revisions: parseJsonArray<PelagoThreadBriefRevision>(row.revisions_json),
    dismissedAt: row.dismissed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

function rowToProposal(row: RawProposalRow): PelagoTopicProposal {
  return {
    proposalId: row.proposal_id,
    kind: row.kind === 'link' ? 'link' : 'cluster',
    name: row.name,
    summary: row.summary,
    focus: row.focus,
    threadIds: parseJsonArray<string>(row.thread_ids_json),
    decisions: parseJsonArray<string>(row.decisions_json),
    reason: row.reason,
    evidenceSignature: row.evidence_signature,
    status: (row.status === 'dismissed' || row.status === 'accepted'
      ? row.status
      : 'open') as PelagoTopicProposalStatus,
    revisions: parseJsonArray<PelagoThreadBriefRevision>(row.revisions_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

export class PelagoThreadBriefStore {
  private closed = false

  private constructor(private readonly db: SyncDatabase) {}

  static open(path: string): PelagoThreadBriefStore {
    const db = openWalDatabase({
      path,
      schemaVersion: 1,
      migrate: (conn) => {
        conn.exec(THREAD_BRIEF_SCHEMA_V1)
      }
    })
    return new PelagoThreadBriefStore(db)
  }

  dispose(): void {
    if (!this.closed) {
      this.closed = true
      this.db.close()
    }
  }

  shrinkMemory(): void {
    if (!this.closed) {
      shrinkAndReclaimIdleWalDatabase(this.db)
    }
  }

  getBrief(threadId: string): PelagoThreadBrief | null {
    const row = this.db
      .prepare('SELECT * FROM pelago_thread_briefs WHERE thread_id = ?')
      .get(threadId) as RawBriefRow | undefined
    return row ? rowToBrief(row) : null
  }

  listBriefs(limit = 200): PelagoThreadBrief[] {
    const cap = Math.max(1, Math.min(500, Math.floor(limit)))
    const rows = this.db
      .prepare('SELECT * FROM pelago_thread_briefs ORDER BY updated_at DESC LIMIT ?')
      .all(cap) as RawBriefRow[]
    return rows.map(rowToBrief)
  }

  upsertBrief(brief: PelagoThreadBrief): PelagoThreadBrief {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO pelago_thread_briefs
          (thread_id, topic, goal, objects_json, decisions_json, open_items_json, evidence_signature, material_len, user_turns, model_used, mode, revisions_json, dismissed_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        brief.threadId,
        brief.topic,
        brief.goal,
        JSON.stringify(brief.objects),
        JSON.stringify(brief.decisions),
        JSON.stringify(brief.openItems),
        brief.evidenceSignature,
        brief.materialLen,
        brief.userTurns,
        brief.modelUsed,
        brief.mode,
        JSON.stringify(brief.revisions),
        brief.dismissedAt,
        brief.createdAt,
        brief.updatedAt
      )
    return this.getBrief(brief.threadId)!
  }

  getProposal(proposalId: string): PelagoTopicProposal | null {
    const row = this.db
      .prepare('SELECT * FROM pelago_topic_proposals WHERE proposal_id = ?')
      .get(proposalId) as RawProposalRow | undefined
    return row ? rowToProposal(row) : null
  }

  findProposalBySignature(signature: string): PelagoTopicProposal | null {
    const row = this.db
      .prepare('SELECT * FROM pelago_topic_proposals WHERE evidence_signature = ?')
      .get(signature) as RawProposalRow | undefined
    return row ? rowToProposal(row) : null
  }

  listProposals(options: { status?: PelagoTopicProposalStatus; limit?: number } = {}): PelagoTopicProposal[] {
    const cap = Math.max(1, Math.min(200, Math.floor(options.limit ?? 50)))
    const rows = options.status
      ? (this.db
          .prepare(
            'SELECT * FROM pelago_topic_proposals WHERE status = ? ORDER BY updated_at DESC LIMIT ?'
          )
          .all(options.status, cap) as RawProposalRow[])
      : (this.db
          .prepare('SELECT * FROM pelago_topic_proposals ORDER BY updated_at DESC LIMIT ?')
          .all(cap) as RawProposalRow[])
    return rows.map(rowToProposal)
  }

  upsertProposal(proposal: PelagoTopicProposal): PelagoTopicProposal {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO pelago_topic_proposals
          (proposal_id, kind, name, summary, focus, thread_ids_json, decisions_json, reason, evidence_signature, status, revisions_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        proposal.proposalId,
        proposal.kind,
        proposal.name,
        proposal.summary,
        proposal.focus,
        JSON.stringify(proposal.threadIds),
        JSON.stringify(proposal.decisions),
        proposal.reason,
        proposal.evidenceSignature,
        proposal.status,
        JSON.stringify(proposal.revisions),
        proposal.createdAt,
        proposal.updatedAt
      )
    return this.getProposal(proposal.proposalId)!
  }
}
