// Async TTL and size-cap pruning for the session-isolated Pelago Direct overflow store (W1-02).
import { readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { OVERFLOW_META_SUFFIX, safeCompanionMetaForPrune } from './pelago-direct-overflow-safety'

export const DEFAULT_OVERFLOW_TTL_MS = 24 * 60 * 60 * 1000
const MAX_FILES_PER_SESSION = 64
const MAX_TOTAL_OVERFLOW_FILES = 256
const MAX_TOTAL_OVERFLOW_BYTES = 100 * 1024 * 1024
const PRUNE_THROTTLE_MS = 60_000

const lastPruneByBase = new Map<string, number>()

type EntryInfo = { fullPath: string; mtimeMs: number; size: number }

/** Deletes expired overflow files/session directories and enforces file-count and total-byte caps. */
export async function pruneOverflowBaseDir(
  baseDir: string,
  options: {
    ttlMs?: number
    nowMs?: number
    maxFilesPerSession?: number
    maxTotalFiles?: number
    maxTotalBytes?: number
  } = {}
): Promise<{ removedFiles: number; removedDirs: number }> {
  const ttlMs = Math.max(0, options.ttlMs ?? DEFAULT_OVERFLOW_TTL_MS)
  const nowMs = options.nowMs ?? Date.now()
  const cutoff = nowMs - ttlMs
  const maxPerSession = Math.max(1, options.maxFilesPerSession ?? MAX_FILES_PER_SESSION)
  const maxTotalFiles = Math.max(1, options.maxTotalFiles ?? MAX_TOTAL_OVERFLOW_FILES)
  const maxTotalBytes = Math.max(1024, options.maxTotalBytes ?? MAX_TOTAL_OVERFLOW_BYTES)
  let removedFiles = 0
  let removedDirs = 0

  const dirEntries = await readdir(baseDir, { withFileTypes: true }).catch(() => null)
  if (!dirEntries) {
    return { removedFiles, removedDirs }
  }
  const survivors: EntryInfo[] = []

  const removeWithMeta = async (fullPath: string): Promise<void> => {
    await rm(fullPath, { force: true }).catch(() => undefined)
    const metaPath = safeCompanionMetaForPrune(fullPath)
    if (metaPath) {
      await rm(metaPath, { force: true }).catch(() => undefined)
    }
  }

  for (const dirEntry of dirEntries) {
    if (!dirEntry.isDirectory()) {
      continue
    }
    const sessionDir = join(baseDir, dirEntry.name)
    const files = await readdir(sessionDir, { withFileTypes: true }).catch(() => [])
    const txtNames = new Set(files.filter((f) => f.name.endsWith('.txt')).map((f) => f.name))
    const keptInSession: EntryInfo[] = []
    for (const file of files) {
      const fullPath = join(sessionDir, file.name)
      if (file.name.endsWith(OVERFLOW_META_SUFFIX)) {
        const companionTxt = `${file.name.slice(0, -OVERFLOW_META_SUFFIX.length)}.txt`
        if (!txtNames.has(companionTxt)) {
          await rm(fullPath, { force: true }).catch(() => undefined)
        }
        continue
      }
      const info = await stat(fullPath).catch(() => null)
      if (!info || !info.isFile()) {
        continue
      }
      if (info.mtimeMs < cutoff) {
        await removeWithMeta(fullPath)
        removedFiles += 1
      } else {
        keptInSession.push({ fullPath, mtimeMs: info.mtimeMs, size: info.size })
      }
    }
    if (keptInSession.length > maxPerSession) {
      keptInSession.sort((a, b) => a.mtimeMs - b.mtimeMs)
      const excess = keptInSession.splice(0, keptInSession.length - maxPerSession)
      for (const item of excess) {
        await removeWithMeta(item.fullPath)
        removedFiles += 1
      }
    }
    if (keptInSession.length === 0) {
      await rm(sessionDir, { recursive: true, force: true }).catch(() => undefined)
      removedDirs += 1
    } else {
      survivors.push(...keptInSession)
    }
  }

  let totalBytes = survivors.reduce((acc, item) => acc + item.size, 0)
  if (survivors.length > maxTotalFiles || totalBytes > maxTotalBytes) {
    survivors.sort((a, b) => a.mtimeMs - b.mtimeMs)
    let remaining = survivors.length
    for (const item of survivors) {
      if (remaining <= maxTotalFiles && totalBytes <= maxTotalBytes) {
        break
      }
      await removeWithMeta(item.fullPath)
      removedFiles += 1
      remaining -= 1
      totalBytes -= item.size
    }
  }
  return { removedFiles, removedDirs }
}

export function scheduleOpportunisticOverflowPrune(baseDir: string, ttlMs: number): void {
  const now = Date.now()
  const last = lastPruneByBase.get(baseDir) ?? 0
  if (now - last < PRUNE_THROTTLE_MS) {
    return
  }
  lastPruneByBase.set(baseDir, now)
  void pruneOverflowBaseDir(baseDir, { ttlMs, nowMs: now }).catch(() => undefined)
}
