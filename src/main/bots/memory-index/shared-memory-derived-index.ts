// Live Shared Brain derived semantic memory coordinator (strictly read-only over MEMORY.md truth).
import { readdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import {
  ZTC_SHARED_FOLDER_NAME,
  ZTC_SHARED_MEMORY_FILE
} from '../../../shared/ztc-bots/ztc-shared-bot-contract'
import { botsRootFolder } from '../bot-home'
import { PelagoDerivedMemoryIndexStore } from './memory-derived-index-store'
import type {
  DerivedMemoryRebuildReport,
  DerivedMemorySearchOptions,
  DerivedMemorySearchResult,
  MemoryMarkdownSource
} from './memory-index-types'

const DERIVED_INDEX_DB_FILE = 'pelago-derived-memory.sqlite'
const openStores = new Map<string, PelagoDerivedMemoryIndexStore>()
const syncChains = new Map<string, Promise<unknown>>()

function resolveSharedDir(botsRoot: string = botsRootFolder()): string {
  return join(botsRoot, ZTC_SHARED_FOLDER_NAME)
}

function getOrOpenStore(botsRoot: string = botsRootFolder()): PelagoDerivedMemoryIndexStore {
  const key = resolve(botsRoot).toLowerCase()
  const existing = openStores.get(key)
  if (existing && !existing.isClosed) {
    return existing
  }
  const dbPath = join(resolveSharedDir(botsRoot), DERIVED_INDEX_DB_FILE)
  const store = PelagoDerivedMemoryIndexStore.open(dbPath)
  openStores.set(key, store)
  return store
}

async function serializeForRoot<T>(botsRoot: string, fn: () => Promise<T>): Promise<T> {
  const key = resolve(botsRoot).toLowerCase()
  const prev = syncChains.get(key) ?? Promise.resolve()
  const next = prev.catch(() => undefined).then(fn)
  syncChains.set(key, next)
  try {
    return await next
  } finally {
    if (syncChains.get(key) === next) {
      syncChains.delete(key)
    }
  }
}

/** Collects read-only Shared Brain Markdown sources (`_shared/MEMORY.md` + `_shared/memory/*.md`). */
export async function collectSharedBrainMemorySources(
  botsRoot: string = botsRootFolder()
): Promise<MemoryMarkdownSource[]> {
  const sharedDir = resolveSharedDir(botsRoot)
  const sources: MemoryMarkdownSource[] = [
    {
      sourceId: 'shared:MEMORY.md',
      scope: 'shared',
      filePath: join(sharedDir, ZTC_SHARED_MEMORY_FILE)
    }
  ]
  const topicDir = join(sharedDir, 'memory')
  try {
    const names = (await readdir(topicDir)).filter((n) => n.endsWith('.md')).toSorted()
    for (const name of names) {
      sources.push({
        sourceId: `shared:memory/${name}`,
        scope: 'shared',
        filePath: join(topicDir, name)
      })
    }
  } catch {
    // Topic directory may not exist yet; never create or mutate Markdown files here.
  }
  return sources
}

/** Auto-syncs the derived SQLite semantic index strictly read-only from `_shared/MEMORY.md` and topics. */
export async function syncSharedBrainDerivedMemoryIndex(
  options: { botsRoot?: string; dryRun?: boolean; signal?: AbortSignal } = {}
): Promise<DerivedMemoryRebuildReport> {
  const botsRoot = options.botsRoot ?? botsRootFolder()
  return serializeForRoot(botsRoot, async () => {
    const sources = await collectSharedBrainMemorySources(botsRoot)
    const store = getOrOpenStore(botsRoot)
    return store.rebuildFromMarkdownSources({
      sources,
      dryRun: options.dryRun,
      signal: options.signal
    })
  })
}

/**
 * Live Shared Brain hybrid semantic + BM25 + chronology search over read-only Markdown truth.
 * Auto-syncs derived index incrementally with 0-token local hashed embeddings and supports `dryRun` preview.
 */
export async function searchSharedBrainDerivedMemory(
  query: string,
  options: {
    botsRoot?: string
    limit?: number
    dryRun?: boolean
    orderBy?: DerivedMemorySearchOptions['orderBy']
    signal?: AbortSignal
  } = {}
): Promise<DerivedMemorySearchResult> {
  const botsRoot = options.botsRoot ?? botsRootFolder()
  return serializeForRoot(botsRoot, async () => {
    const sources = await collectSharedBrainMemorySources(botsRoot)
    const store = getOrOpenStore(botsRoot)
    await store.rebuildFromMarkdownSources({ sources, signal: options.signal })
    return store.search({
      query,
      scopes: ['shared'],
      limit: options.limit ?? 12,
      dryRun: options.dryRun,
      orderBy: options.orderBy ?? 'hybrid',
      signal: options.signal
    })
  })
}

export function closeSharedBrainDerivedMemoryIndexes(): void {
  for (const store of openStores.values()) {
    store.close()
  }
  openStores.clear()
}
