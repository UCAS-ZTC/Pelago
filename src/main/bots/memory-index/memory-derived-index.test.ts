// Tests for W2-09 Read-Only Derived Hybrid Semantic Memory (Float32Array cosine + BM25 + chronology + Dry-Run).
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { searchZtcSharedMemory } from '../ztc-shared/ztc-shared-bot-store'
import {
  closeSharedBrainDerivedMemoryIndexes,
  searchSharedBrainDerivedMemory,
  syncSharedBrainDerivedMemoryIndex
} from './shared-memory-derived-index'
import { PelagoDerivedMemoryIndexStore } from './memory-derived-index-store'
import {
  cosineSimilarityFloat32,
  createLocalHashedEmbeddingProvider,
  createModelRoutingEmbeddingProvider
} from './memory-local-embedder'
import { extractMemoryChronologyTimestamp } from './memory-markdown-parser'

const tempDirs: string[] = []

afterEach(async () => {
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true }).catch(() => undefined)
  }
})

function sha256(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex')
}

describe('W2-09 Read-Only Derived Hybrid Semantic Memory', () => {
  it('builds a read-only SQLite BLOB Float32Array + BM25 hybrid index with Dry-Run preview and NEVER mutates MEMORY.md', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pelago-mem-idx-'))
    tempDirs.push(dir)
    const memoryPath = join(dir, 'MEMORY.md')
    const dbPath = join(dir, 'derived-memory-index.sqlite')

    const originalMarkdown = [
      '# Company Memory',
      '',
      '## 2026-12-01 Architecture Decisions',
      '- All outbound IM attachments must pass recursive ZIP and PDF secret scanning.',
      '- Release policy requires public URL verification via verify-release-feed.mjs.',
      '',
      '## 2026-12-18 Incident Lessons',
      '- [2026-12-18 09:30] Model Routing Center must purge keys atomically when provider baseUrl origin changes.',
      '- [2026-12-24 16:00] \u6253\u5305 orcad \u5fc5\u987b\u4fdd\u6301 100% ASCII \u6b63\u5219\u4e14\u96f6 electron \u5bfc\u5165\u3002',
      ''
    ].join('\n')

    await writeFile(memoryPath, originalMarkdown, 'utf8')
    const bytesBefore = await readFile(memoryPath)
    const hashBefore = sha256(bytesBefore)

    const store = PelagoDerivedMemoryIndexStore.open(dbPath, createLocalHashedEmbeddingProvider(256))
    try {
      // 1. Dry-Run rebuild previews exact diff without writing any rows to SQLite.
      const dryRebuild = await store.rebuildFromMarkdownSources({
        sources: [{ sourceId: 'shared', scope: 'shared', filePath: memoryPath }],
        dryRun: true
      })
      expect(dryRebuild.dryRun).toBe(true)
      expect(dryRebuild.markdownSourcesReadOnly).toBe(true)
      expect(dryRebuild.added).toBe(4)
      expect(dryRebuild.estimatedEmbeddingTokens).toBe(0) // 0-token offline local embedder!
      expect(store.getStats().entryCount).toBe(0)

      // 2. Live rebuild populates SQLite BLOB embeddings.
      const liveRebuild = await store.rebuildFromMarkdownSources({
        sources: [{ sourceId: 'shared', scope: 'shared', filePath: memoryPath }],
        dryRun: false
      })
      expect(liveRebuild.dryRun).toBe(false)
      expect(liveRebuild.added).toBe(4)
      expect(liveRebuild.removed).toBe(0)
      expect(store.getStats().entryCount).toBe(4)

      // 3. Re-running rebuild with unchanged Markdown is idempotent (0 added, 4 unchanged).
      const noopRebuild = await store.rebuildFromMarkdownSources({
        sources: [{ sourceId: 'shared', scope: 'shared', filePath: memoryPath }]
      })
      expect(noopRebuild.added).toBe(0)
      expect(noopRebuild.updated).toBe(0)
      expect(noopRebuild.unchanged).toBe(4)

      // 4. Hybrid English search hits the exact target entry first + supports Dry-Run preview.
      const drySearch = await store.search({
        query: 'provider baseUrl origin purge keys',
        limit: 3,
        dryRun: true
      })
      expect(drySearch.dryRun).toBe(true)
      expect(drySearch.hits[0]?.content).toContain('baseUrl origin changes')
      expect(drySearch.hits[0]!.bm25Score).toBeGreaterThan(0)
      expect(drySearch.hits[0]!.vectorScore).toBeGreaterThan(0.5)
      expect(drySearch.estimatedInjectedTokens).toBeGreaterThan(0)

      // 5. Offline CJK bigram + BM25 search hits Chinese entry accurately with 0 tokens.
      const cjkSearch = await store.search({
        query: 'orcad \u6b63\u5219 electron \u5bfc\u5165',
        limit: 2
      })
      expect(cjkSearch.hits[0]?.content).toContain('orcad')
      expect(cjkSearch.hits[0]?.content).toContain('ASCII')

      // 6. `memory-chronology` orders latest-first and oldest-first accurately.
      const descTimeline = store.listChronology({ direction: 'desc' })
      expect(descTimeline).toHaveLength(4)
      expect(descTimeline[0]!.timestampMs).toBeGreaterThan(descTimeline[1]!.timestampMs)
      expect(descTimeline[0]!.content).toContain('orcad')

      const ascTimeline = store.listChronology({ direction: 'asc' })
      expect(ascTimeline[0]!.timestampMs).toBeLessThan(ascTimeline.at(-1)!.timestampMs)
    } finally {
      store.close()
    }

    // 7. Source-of-truth `MEMORY.md` MUST remain 100% untouched byte-for-byte!
    const bytesAfter = await readFile(memoryPath)
    expect(sha256(bytesAfter)).toBe(hashBefore)
    expect(bytesAfter.toString('utf8')).toBe(originalMarkdown)
  })

  it('extracts ISO and CJK dates for chronology and falls back gracefully from Model Routing Center embedder to offline local embedder', async () => {
    expect(extractMemoryChronologyTimestamp('[2026-12-20 08:15] Checkpoint')).toBe(
      Date.UTC(2026, 11, 20, 8, 15, 0)
    )
    expect(extractMemoryChronologyTimestamp('2026\u5e7412\u670825\u65e5 \u590d\u76d8')).toBe(
      Date.UTC(2026, 11, 25, 0, 0, 0)
    )

    const remoteFail = vi.fn(async () => {
      throw new Error('offline')
    })
    const provider = createModelRoutingEmbeddingProvider({
      id: 'mrc-embed-test',
      dimensions: 128,
      embedRemote: remoteFail,
      fallbackToLocal: true
    })
    const [v1, v2] = await provider.embed([
      'SQLite WAL incremental auto vacuum',
      'SQLite WAL incremental vacuum storage'
    ])
    expect(remoteFail).toHaveBeenCalledOnce()
    expect(v1?.length).toBe(128)
    expect(cosineSimilarityFloat32(v1!, v2!)).toBeGreaterThan(0.5)
  })

  it('wires Derived Semantic Memory live into Shared Brain search with read-only MEMORY.md and Dry-Run preview', async () => {
    const botsRoot = await mkdtemp(join(tmpdir(), 'pelago-shared-brain-mem-'))
    const sharedDir = join(botsRoot, '_shared')
    await mkdir(join(sharedDir, 'memory'), { recursive: true })
    const memoryPath = join(sharedDir, 'MEMORY.md')
    const originalMarkdown = [
      '# Shared Memory',
      '- [2026-12-20] Always run privacy guard across full commit history before publishing releases.',
      '- [2026-12-25] Model Routing Center routes heterogeneous reviewers across distinct providers.'
    ].join('\n')
    await writeFile(memoryPath, originalMarkdown, 'utf8')
    try {
      const drySync = await syncSharedBrainDerivedMemoryIndex({ botsRoot, dryRun: true })
      expect(drySync.dryRun).toBe(true)
      expect(drySync.markdownSourcesReadOnly).toBe(true)
      expect(drySync.estimatedEmbeddingTokens).toBe(0)

      const preview = await searchSharedBrainDerivedMemory('privacy guard release history', {
        botsRoot,
        dryRun: true
      })
      expect(preview.dryRun).toBe(true)
      expect(preview.hits.length).toBeGreaterThan(0)
      expect(preview.hits[0]?.content).toContain('privacy guard')

      // searchZtcSharedMemory seamlessly integrates derived semantic search without touching MEMORY.md.
      const liveMatches = await searchZtcSharedMemory('heterogeneous reviewers', undefined, botsRoot)
      expect(liveMatches.some((m) => m.line.includes('Model Routing Center'))).toBe(true)
      expect(await readFile(memoryPath, 'utf8')).toBe(originalMarkdown)
    } finally {
      closeSharedBrainDerivedMemoryIndexes()
      await rm(botsRoot, { recursive: true, force: true }).catch(() => undefined)
    }
  })
})
