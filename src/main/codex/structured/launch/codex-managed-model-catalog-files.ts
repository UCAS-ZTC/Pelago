// Content-addressed atomic file persistence and periodic cleanup for managed Codex model catalogs.
import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { BoundedMap } from '../../../../shared/collections/bounded-map'

export const CODEX_MANAGED_CATALOG_SUBDIR = 'codex-model-catalogs'
const CATALOG_FILE_PREFIX = 'catalog-'
const CATALOG_FILE_SUFFIX = '.json'
const PRUNE_INTERVAL_MS = 30 * 60 * 1000
const UNUSED_CATALOG_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000
const STALE_TMP_MAX_AGE_MS = 5 * 60 * 1000
const MAX_RETAINED_UNUSED_FILES = 32

const recentlyUsedFiles = new BoundedMap<string, number>({ maxEntries: 64 })
const lastPruneByDir = new Map<string, number>()

export function resetCodexManagedCatalogFilesStateForTests(): void {
  recentlyUsedFiles.clear()
  lastPruneByDir.clear()
}

/** Writes `json` to a content-addressed file via temp+rename, reusing any identical existing file. */
export async function writeCodexManagedCatalogFile(
  stateDirectory: string,
  contentHash: string,
  json: string
): Promise<string> {
  if (!isAbsolute(stateDirectory)) {
    throw new Error('stateDirectory must be an absolute path')
  }
  const dir = join(stateDirectory, CODEX_MANAGED_CATALOG_SUBDIR)
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const fileName = `${CATALOG_FILE_PREFIX}${contentHash.slice(0, 24)}${CATALOG_FILE_SUFFIX}`
  const targetPath = join(dir, fileName)
  recentlyUsedFiles.set(fileName, Date.now())

  try {
    const existing = await readFile(targetPath, 'utf8')
    if (existing === json) {
      return targetPath
    }
  } catch {
    // Missing or unreadable target; write atomically below.
  }

  const tmpPath = `${targetPath}.${process.pid}.${randomUUID()}.tmp`
  try {
    await writeFile(tmpPath, json, { encoding: 'utf8', mode: 0o600 })
    await rename(tmpPath, targetPath)
  } catch (error) {
    await unlink(tmpPath).catch(() => undefined)
    throw error
  }
  return targetPath
}

/** Removes unused old catalog files and stale temp files without failing callers. */
export async function pruneUnusedCodexManagedCatalogs(
  stateDirectory: string,
  options: {
    now?: number
    maxAgeMs?: number
    maxRetainedUnused?: number
    activeFileNames?: ReadonlySet<string>
  } = {}
): Promise<number> {
  const dir = join(stateDirectory, CODEX_MANAGED_CATALOG_SUBDIR)
  const now = options.now ?? Date.now()
  const maxAgeMs = options.maxAgeMs ?? UNUSED_CATALOG_MAX_AGE_MS
  const maxRetainedUnused = options.maxRetainedUnused ?? MAX_RETAINED_UNUSED_FILES
  let entries: string[]
  try {
    entries = await readdir(dir)
  } catch {
    return 0
  }
  let removed = 0
  const unusedCatalogs: { name: string; mtimeMs: number }[] = []
  for (const name of entries) {
    const fullPath = join(dir, name)
    let info
    try {
      info = await stat(fullPath)
    } catch {
      continue
    }
    if (!info.isFile()) {
      continue
    }
    if (name.endsWith('.tmp')) {
      if (now - info.mtimeMs >= STALE_TMP_MAX_AGE_MS) {
        await unlink(fullPath).catch(() => undefined)
        removed += 1
      }
      continue
    }
    if (!name.startsWith(CATALOG_FILE_PREFIX) || !name.endsWith(CATALOG_FILE_SUFFIX)) {
      continue
    }
    if (options.activeFileNames?.has(name) || recentlyUsedFiles.has(name)) {
      continue
    }
    if (now - info.mtimeMs >= maxAgeMs) {
      await unlink(fullPath).catch(() => undefined)
      removed += 1
    } else {
      unusedCatalogs.push({ name, mtimeMs: info.mtimeMs })
    }
  }
  if (unusedCatalogs.length > maxRetainedUnused) {
    unusedCatalogs.sort((a, b) => b.mtimeMs - a.mtimeMs)
    for (const extra of unusedCatalogs.slice(maxRetainedUnused)) {
      await unlink(join(dir, extra.name)).catch(() => undefined)
      removed += 1
    }
  }
  return removed
}

export function maybeScheduleCodexCatalogPrune(stateDirectory: string): void {
  const now = Date.now()
  const last = lastPruneByDir.get(stateDirectory) ?? 0
  if (now - last < PRUNE_INTERVAL_MS) {
    return
  }
  lastPruneByDir.set(stateDirectory, now)
  void pruneUnusedCodexManagedCatalogs(stateDirectory, { now }).catch(() => undefined)
}
