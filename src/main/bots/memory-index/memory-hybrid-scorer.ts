// Pure-TS BM25 + Float32Array cosine + memory-chronology hybrid ranker.
import type { DerivedMemorySearchHit } from './memory-index-types'
import { cosineSimilarityFloat32, tokenizeForMemorySearch } from './memory-local-embedder'
import { memoryQueryTerms } from './memory-query-terms'

export type IndexedMemoryCandidate = {
  entryId: string
  sourceId: string
  scope: 'shared' | 'department' | 'bot'
  filePath: string
  section: string
  lineStart: number
  lineEnd: number
  content: string
  timestampMs: number
  timestampSource: 'explicit' | 'inferred'
  embedding: Float32Array
}

export type HybridRankOptions = {
  query: string
  queryVector: Float32Array
  candidates: readonly IndexedMemoryCandidate[]
  limit: number
  vectorWeight: number
  bm25Weight: number
  recencyWeight: number
  orderBy: 'hybrid' | 'chronology_desc' | 'chronology_asc'
  /** Minimum raw cosine similarity required when a non-empty query has zero BM25 lexical matches. */
  minSemanticOnlyCosine?: number
}

const BM25_K1 = 1.5
const BM25_B = 0.75
// Default strict floor when BM25 = 0 so random hash collisions or unrelated text never pollute injection.
const DEFAULT_MIN_SEMANTIC_ONLY_COSINE = 0.42

const MEMORY_FILE_RE = /(?:^|[\\/])MEMORY\.md$/i

/** The title a MEMORY.md bears over all its entries ("Company memory") says nothing about one of them. */
function titleTokensOf(candidates: readonly IndexedMemoryCandidate[]): ReadonlyMap<string, ReadonlySet<string>> {
  const sections = new Map<string, string[]>()
  for (const { sourceId, filePath, section } of candidates) {
    if (MEMORY_FILE_RE.test(filePath)) {
      const seen = sections.get(sourceId) ?? []
      seen.push(section)
      sections.set(sourceId, seen)
    }
  }
  const titles = new Map<string, ReadonlySet<string>>()
  for (const [sourceId, [first, ...others]] of sections) {
    if (others.length > 0 && others.every((section) => section === first)) {
      titles.set(sourceId, new Set(tokenizeForMemorySearch(first!)))
    }
  }
  return titles
}

/** Ranks derived memory entries using BM25 lexical matching + Float32Array cosine + chronology recency. */
export function rankHybridMemoryCandidates(options: HybridRankOptions): DerivedMemorySearchHit[] {
  const { candidates, query, queryVector } = options
  if (candidates.length === 0) {
    return []
  }
  const queryTerms = memoryQueryTerms(query)
  const titleTokens = titleTokensOf(candidates)
  const docTokensList = candidates.map((c) => [
    ...tokenizeForMemorySearch(c.section).filter((token) => !titleTokens.get(c.sourceId)?.has(token)),
    ...tokenizeForMemorySearch(c.content)
  ])
  const totalDocs = candidates.length
  const avgDocLen = Math.max(
    1,
    docTokensList.reduce((acc, toks) => acc + toks.length, 0) / totalDocs
  )

  const docFreq = new Map<string, number>()
  const docTermCounts = docTokensList.map((toks) => {
    const counts = new Map<string, number>()
    for (const t of toks) {
      counts.set(t, (counts.get(t) ?? 0) + 1)
    }
    for (const uniqueTerm of counts.keys()) {
      docFreq.set(uniqueTerm, (docFreq.get(uniqueTerm) ?? 0) + 1)
    }
    return counts
  })

  let minTs = Number.POSITIVE_INFINITY
  let maxTs = Number.NEGATIVE_INFINITY
  for (const c of candidates) {
    if (c.timestampMs < minTs) { minTs = c.timestampMs }
    if (c.timestampMs > maxTs) { maxTs = c.timestampMs }
  }
  const tsSpan = Math.max(1, maxTs - minTs)

  const idfOf = new Map(
    queryTerms.map((term) => {
      const df = docFreq.get(term) ?? 0
      return [term, Math.log(1 + (totalDocs - df + 0.5) / (df + 0.5))] as const
    })
  )
  const queryWeight = Math.max(0.0001, [...idfOf.values()].reduce((acc, idf) => acc + idf, 0))

  const rawScored = candidates.map((c, idx) => {
    const counts = docTermCounts[idx]!
    const docLen = docTokensList[idx]!.length
    let bm25Raw = 0
    let matchedWeight = 0
    const matchedTerms: string[] = []
    for (const term of queryTerms) {
      const tf = counts.get(term) ?? 0
      if (tf <= 0) {
        continue
      }
      matchedTerms.push(term)
      const idf = idfOf.get(term)!
      matchedWeight += idf
      bm25Raw += idf * ((tf * (BM25_K1 + 1)) / (tf + BM25_K1 * (1 - BM25_B + BM25_B * (docLen / avgDocLen))))
    }
    const rawCosine = cosineSimilarityFloat32(queryVector, c.embedding)
    const vectorScore = Math.max(0, Math.min(1, (rawCosine + 1) / 2))
    const recencyScore = maxTs > minTs ? (c.timestampMs - minTs) / tsSpan : 0.5
    return {
      candidate: c,
      bm25Raw,
      coverage: matchedWeight / queryWeight,
      rawCosine,
      vectorScore,
      recencyScore,
      matchedTerms
    }
  })

  const minCosine = options.minSemanticOnlyCosine ?? DEFAULT_MIN_SEMANTIC_ONLY_COSINE
  const relevant =
    query.trim() !== ''
      ? rawScored.filter((s) => s.bm25Raw > 0 || s.rawCosine >= minCosine)
      : rawScored
  if (relevant.length === 0) {
    return []
  }

  const maxBm25 = Math.max(0.0001, ...relevant.map((s) => s.bm25Raw))
  const totalWeight = Math.max(0.0001, options.vectorWeight + options.bm25Weight + options.recencyWeight)
  const wVec = options.vectorWeight / totalWeight
  const wBm25 = options.bm25Weight / totalWeight
  const wRec = options.recencyWeight / totalWeight

  const hits: DerivedMemorySearchHit[] = relevant.map((s) => {
    // The best hit is not a full match by itself: it counts as much as it covers of what was asked.
    const bm25Score = s.bm25Raw > 0 ? Math.min(1, s.bm25Raw / maxBm25) * s.coverage : 0
    const hybridScore = Number(
      (s.vectorScore * wVec + bm25Score * wBm25 + s.recencyScore * wRec).toFixed(6)
    )
    return {
      entryId: s.candidate.entryId,
      sourceId: s.candidate.sourceId,
      scope: s.candidate.scope,
      filePath: s.candidate.filePath,
      section: s.candidate.section,
      lineStart: s.candidate.lineStart,
      lineEnd: s.candidate.lineEnd,
      content: s.candidate.content,
      timestampMs: s.candidate.timestampMs,
      timestampSource: s.candidate.timestampSource,
      bm25Score: Number(bm25Score.toFixed(6)),
      vectorScore: Number(s.vectorScore.toFixed(6)),
      recencyScore: Number(s.recencyScore.toFixed(6)),
      hybridScore,
      matchedTerms: s.matchedTerms
    }
  })

  if (options.orderBy === 'chronology_desc') {
    hits.sort((a, b) => b.timestampMs - a.timestampMs || b.hybridScore - a.hybridScore)
  } else if (options.orderBy === 'chronology_asc') {
    hits.sort((a, b) => a.timestampMs - b.timestampMs || b.hybridScore - a.hybridScore)
  } else {
    hits.sort((a, b) => b.hybridScore - a.hybridScore || b.timestampMs - a.timestampMs)
  }

  return hits.slice(0, Math.max(1, options.limit))
}
