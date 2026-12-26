// Contracts for Pelago Read-Only Derived Hybrid Semantic Memory over Markdown MEMORY.md truth.

export type DerivedMemoryScope = 'shared' | 'department' | 'bot'

export type MemoryMarkdownSource = {
  /** Stable logical source key (e.g. `shared`, `dept:eng`, `bot:chief`). */
  sourceId: string
  scope: DerivedMemoryScope
  /** Absolute path to the human-auditable `MEMORY.md` file (read-only; NEVER mutated by the index). */
  filePath: string
  /** Optional pre-loaded Markdown content (for dry-run previews or tests without extra disk reads). */
  contentOverride?: string
  /** Optional file mtime fallback in epoch ms when an entry carries no explicit date marker. */
  fallbackTimestampMs?: number
}

export type ParsedMemoryEntry = {
  entryId: string
  sourceId: string
  scope: DerivedMemoryScope
  filePath: string
  section: string
  lineStart: number
  lineEnd: number
  content: string
  contentHash: string
  /** Explicit or inferred chronology timestamp (epoch ms) for `memory-chronology` ordering. */
  timestampMs: number
  /** Whether timestamp came from an explicit date tag/heading (`explicit`) or file/order fallback (`inferred`). */
  timestampSource: 'explicit' | 'inferred'
  /** Monotonic position inside the source file for tie-breaking identical timestamps. */
  lineOrder: number
}

export type MemoryEmbeddingProvider = {
  readonly id: string
  readonly dimensions: number
  readonly isLocalZeroToken: boolean
  embed(texts: readonly string[], signal?: AbortSignal): Promise<Float32Array[]>
}

export type DerivedMemoryRebuildOptions = {
  sources: readonly MemoryMarkdownSource[]
  /** When true, computes the exact add/update/remove plan without writing SQLite or mutating any files. */
  dryRun?: boolean
  signal?: AbortSignal
}

export type DerivedMemoryRebuildReport = {
  dryRun: boolean
  providerId: string
  dimensions: number
  totalEntries: number
  added: number
  updated: number
  removed: number
  unchanged: number
  estimatedEmbeddingTokens: number
  sourceFilesScanned: number
  /** Always true: the derived index strictly never mutates Markdown source-of-truth files. */
  markdownSourcesReadOnly: true
}

export type DerivedMemorySearchOptions = {
  query: string
  limit?: number
  scopes?: readonly DerivedMemoryScope[]
  sourceIds?: readonly string[]
  /** Weighting overrides (defaults: vector 0.55, bm25 0.35, chronology recency 0.10). */
  vectorWeight?: number
  bm25Weight?: number
  recencyWeight?: number
  /** Ordering mode: `'hybrid'` (relevance + chronology) or `'chronology_desc'` / `'chronology_asc'`. */
  orderBy?: 'hybrid' | 'chronology_desc' | 'chronology_asc'
  /** Dry-Run preview returns full score breakdown & estimated context tokens without mutating stats. */
  dryRun?: boolean
  signal?: AbortSignal
}

export type DerivedMemorySearchHit = {
  entryId: string
  sourceId: string
  scope: DerivedMemoryScope
  filePath: string
  section: string
  lineStart: number
  lineEnd: number
  content: string
  timestampMs: number
  timestampSource: 'explicit' | 'inferred'
  bm25Score: number
  vectorScore: number
  recencyScore: number
  hybridScore: number
  matchedTerms: string[]
}

export type DerivedMemorySearchResult = {
  dryRun: boolean
  query: string
  providerId: string
  totalCandidates: number
  estimatedInjectedTokens: number
  hits: DerivedMemorySearchHit[]
}

export type DerivedMemoryIndexStats = {
  entryCount: number
  sourceCount: number
  providerId: string
  dimensions: number
  lastIndexedAt: number | null
}
