// Read-only derived SQLite WAL Float32Array + BM25 hybrid semantic memory index over Markdown MEMORY.md truth.
// Strict invariant: NEVER creates, writes, or modifies any MEMORY.md file.
import { openWalDatabase, runInWalTransaction, shrinkAndReclaimIdleWalDatabase } from '../../sqlite/open-wal-database'
import type SyncDatabase from '../../sqlite/sync-database'
import { rankHybridMemoryCandidates, type IndexedMemoryCandidate } from './memory-hybrid-scorer'
import type {
  DerivedMemoryIndexStats,
  DerivedMemoryRebuildOptions,
  DerivedMemoryRebuildReport,
  DerivedMemoryScope,
  DerivedMemorySearchOptions,
  DerivedMemorySearchResult,
  MemoryEmbeddingProvider,
  ParsedMemoryEntry
} from './memory-index-types'
import {
  createLocalHashedEmbeddingProvider,
  float32ArrayToSqliteBlob,
  sqliteBlobToFloat32Array
} from './memory-local-embedder'
import {
  loadMemoryMarkdownSourceReadOnly,
  sortMemoryEntriesChronologically
} from './memory-markdown-parser'

const DERIVED_MEMORY_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS pelago_derived_memory_entries (
  entry_id TEXT PRIMARY KEY, source_id TEXT NOT NULL, scope TEXT NOT NULL,
  file_path TEXT NOT NULL, section TEXT NOT NULL, line_start INTEGER NOT NULL,
  line_end INTEGER NOT NULL, content TEXT NOT NULL, content_hash TEXT NOT NULL,
  timestamp_ms INTEGER NOT NULL, timestamp_source TEXT NOT NULL, line_order INTEGER NOT NULL,
  provider_id TEXT NOT NULL, dimensions INTEGER NOT NULL, embedding_blob BLOB NOT NULL,
  indexed_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pelago_mem_source ON pelago_derived_memory_entries(source_id);
CREATE INDEX IF NOT EXISTS idx_pelago_mem_scope_ts ON pelago_derived_memory_entries(scope, timestamp_ms DESC);
CREATE TABLE IF NOT EXISTS pelago_derived_memory_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`

type ExistingEntryRow = { entry_id: string; content_hash: string; provider_id: string }
type StoredMemoryRow = {
  entry_id: string; source_id: string; scope: DerivedMemoryScope; file_path: string; section: string
  line_start: number; line_end: number; content: string; timestamp_ms: number
  timestamp_source: 'explicit' | 'inferred'; line_order: number; embedding_blob: Uint8Array | Buffer
}

const estimateTokens = (text: string): number => (text ? Math.max(1, Math.ceil(Buffer.byteLength(text, 'utf8') / 4)) : 0)

export class PelagoDerivedMemoryIndexStore {
  private closed = false

  private constructor(
    private readonly db: SyncDatabase,
    private readonly provider: MemoryEmbeddingProvider
  ) {}

  static open(
    dbPath: string,
    provider: MemoryEmbeddingProvider = createLocalHashedEmbeddingProvider()
  ): PelagoDerivedMemoryIndexStore {
    const db = openWalDatabase({
      path: dbPath,
      schemaVersion: 1,
      migrate: (conn) => { conn.exec(DERIVED_MEMORY_SCHEMA_SQL) }
    })
    return new PelagoDerivedMemoryIndexStore(db, provider)
  }

  get isClosed(): boolean { return this.closed }
  close(): void { if (!this.closed) { this.closed = true; this.db.close() } }
  shrinkMemory(): void { if (!this.closed) { shrinkAndReclaimIdleWalDatabase(this.db) } }

  /** Synchronizes derived SQLite index from read-only Markdown MEMORY.md sources (supports dryRun). */
  async rebuildFromMarkdownSources(options: DerivedMemoryRebuildOptions): Promise<DerivedMemoryRebuildReport> {
    if (this.closed) { throw new Error('Derived memory index store is closed.') }
    const allEntries: ParsedMemoryEntry[] = (
      await Promise.all(options.sources.map((src) => loadMemoryMarkdownSourceReadOnly(src)))
    ).flat()
    const existingRows = this.db
      .prepare('SELECT entry_id, content_hash, provider_id FROM pelago_derived_memory_entries')
      .all() as ExistingEntryRow[]
    const existingMap = new Map(existingRows.map((r) => [r.entry_id, r]))
    const nextIds = new Set(allEntries.map((e) => e.entryId))

    const toEmbed: ParsedMemoryEntry[] = []
    let added = 0
    let updated = 0
    let unchanged = 0
    for (const entry of allEntries) {
      const prev = existingMap.get(entry.entryId)
      if (!prev) { added += 1; toEmbed.push(entry) }
      else if (prev.content_hash !== entry.contentHash || prev.provider_id !== this.provider.id) { updated += 1; toEmbed.push(entry) }
      else { unchanged += 1 }
    }
    const toRemoveIds = existingRows.filter((r) => !nextIds.has(r.entry_id)).map((r) => r.entry_id)
    const estimatedEmbeddingTokens = this.provider.isLocalZeroToken
      ? 0
      : toEmbed.reduce((acc, e) => acc + estimateTokens(`${e.section}\n${e.content}`), 0)

    const report: DerivedMemoryRebuildReport = {
      dryRun: Boolean(options.dryRun),
      providerId: this.provider.id,
      dimensions: this.provider.dimensions,
      totalEntries: allEntries.length,
      added,
      updated,
      removed: toRemoveIds.length,
      unchanged,
      estimatedEmbeddingTokens,
      sourceFilesScanned: options.sources.length,
      markdownSourcesReadOnly: true
    }
    if (options.dryRun) { return report }

    const vectors = toEmbed.length > 0
      ? await this.provider.embed(toEmbed.map((e) => `${e.section}\n${e.content}`), options.signal)
      : []
    const now = Date.now()
    runInWalTransaction(this.db, () => {
      const delStmt = this.db.prepare('DELETE FROM pelago_derived_memory_entries WHERE entry_id = ?')
      for (const id of toRemoveIds) { delStmt.run(id) }
      const upsertStmt = this.db.prepare(
        `INSERT INTO pelago_derived_memory_entries
         (entry_id, source_id, scope, file_path, section, line_start, line_end, content, content_hash,
          timestamp_ms, timestamp_source, line_order, provider_id, dimensions, embedding_blob, indexed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(entry_id) DO UPDATE SET
           source_id=excluded.source_id, scope=excluded.scope, file_path=excluded.file_path,
           section=excluded.section, line_start=excluded.line_start, line_end=excluded.line_end,
           content=excluded.content, content_hash=excluded.content_hash,
           timestamp_ms=excluded.timestamp_ms, timestamp_source=excluded.timestamp_source,
           line_order=excluded.line_order, provider_id=excluded.provider_id,
           dimensions=excluded.dimensions, embedding_blob=excluded.embedding_blob, indexed_at=excluded.indexed_at`
      )
      for (let i = 0; i < toEmbed.length; i += 1) {
        const e = toEmbed[i]!
        const vec = vectors[i]!
        upsertStmt.run(
          e.entryId, e.sourceId, e.scope, e.filePath, e.section, e.lineStart, e.lineEnd,
          e.content, e.contentHash, e.timestampMs, e.timestampSource, e.lineOrder,
          this.provider.id, vec.length, float32ArrayToSqliteBlob(vec), now
        )
      }
      this.db.prepare('INSERT OR REPLACE INTO pelago_derived_memory_meta (key, value) VALUES (?, ?)').run('last_indexed_at', String(now))
    })
    return report
  }

  /** Hybrid BM25 + Float32Array cosine + memory-chronology search (supports `dryRun: true` preview). */
  async search(options: DerivedMemorySearchOptions): Promise<DerivedMemorySearchResult> {
    if (this.closed) { throw new Error('Derived memory index store is closed.') }
    const query = options.query.trim()
    const filters: string[] = []
    const params: string[] = []
    if (options.scopes?.length) {
      filters.push(`scope IN (${options.scopes.map(() => '?').join(', ')})`)
      params.push(...options.scopes)
    }
    if (options.sourceIds?.length) {
      filters.push(`source_id IN (${options.sourceIds.map(() => '?').join(', ')})`)
      params.push(...options.sourceIds)
    }
    const where = filters.length > 0 ? `WHERE ${filters.join(' AND ')}` : ''
    const rows = this.db
      .prepare(
        `SELECT entry_id, source_id, scope, file_path, section, line_start, line_end, content,
                timestamp_ms, timestamp_source, line_order, embedding_blob
         FROM pelago_derived_memory_entries ${where}`
      )
      .all(...params) as StoredMemoryRow[]

    const [queryVector] = await this.provider.embed([query || ' '], options.signal)
    const candidates: IndexedMemoryCandidate[] = rows.map((r) => ({
      entryId: r.entry_id, sourceId: r.source_id, scope: r.scope, filePath: r.file_path,
      section: r.section, lineStart: r.line_start, lineEnd: r.line_end, content: r.content,
      timestampMs: r.timestamp_ms, timestampSource: r.timestamp_source,
      embedding: sqliteBlobToFloat32Array(r.embedding_blob)
    }))
    const hits = rankHybridMemoryCandidates({
      query,
      queryVector: queryVector ?? new Float32Array(this.provider.dimensions),
      candidates,
      limit: options.limit ?? 8,
      vectorWeight: options.vectorWeight ?? 0.55,
      bm25Weight: options.bm25Weight ?? 0.35,
      recencyWeight: options.recencyWeight ?? 0.1,
      orderBy: options.orderBy ?? 'hybrid',
      minSemanticOnlyCosine: this.provider.isLocalZeroToken ? 0.45 : 0.3
    })
    return {
      dryRun: Boolean(options.dryRun),
      query,
      providerId: this.provider.id,
      totalCandidates: candidates.length,
      estimatedInjectedTokens: hits.reduce((acc, h) => acc + estimateTokens(`[${h.section}] ${h.content}`), 0),
      hits
    }
  }

  /** Lists indexed memory entries strictly ordered by `memory-chronology` (read-only). */
  listChronology(options: { direction?: 'asc' | 'desc'; limit?: number; scope?: DerivedMemoryScope } = {}) {
    if (this.closed) { return [] }
    const where = options.scope ? 'WHERE scope = ?' : ''
    const rows = this.db
      .prepare(
        `SELECT entry_id, source_id, scope, file_path, section, line_start, line_end, content,
                timestamp_ms, timestamp_source, line_order
         FROM pelago_derived_memory_entries ${where}`
      )
      .all(...(options.scope ? [options.scope] : [])) as Omit<StoredMemoryRow, 'embedding_blob'>[]
    const mapped = rows.map((r) => ({
      entryId: r.entry_id, sourceId: r.source_id, scope: r.scope, filePath: r.file_path,
      section: r.section, lineStart: r.line_start, lineEnd: r.line_end, content: r.content,
      timestampMs: r.timestamp_ms, timestampSource: r.timestamp_source, lineOrder: r.line_order
    }))
    return sortMemoryEntriesChronologically(mapped, options.direction ?? 'desc').slice(0, Math.max(1, options.limit ?? 50))
  }

  getStats(): DerivedMemoryIndexStats {
    if (this.closed) {
      return { entryCount: 0, sourceCount: 0, providerId: this.provider.id, dimensions: this.provider.dimensions, lastIndexedAt: null }
    }
    const counts = this.db
      .prepare('SELECT COUNT(*) AS entries, COUNT(DISTINCT source_id) AS sources FROM pelago_derived_memory_entries')
      .get() as { entries: number; sources: number }
    const meta = this.db
      .prepare("SELECT value FROM pelago_derived_memory_meta WHERE key = 'last_indexed_at'")
      .get() as { value?: string } | undefined
    return {
      entryCount: counts?.entries ?? 0,
      sourceCount: counts?.sources ?? 0,
      providerId: this.provider.id,
      dimensions: this.provider.dimensions,
      lastIndexedAt: meta?.value ? Number(meta.value) || null : null
    }
  }
}
