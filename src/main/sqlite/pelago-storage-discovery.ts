// Async filesystem discovery for Pelago SQLite databases (zero sync fs on main event loop).
import { lstat, open, readdir } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import type { PelagoStorageDatabaseCategory } from '../../shared/ztc-bots/pelago-storage-reclaim-contract'
import { journalDomainDatabasePath } from '../native-chat/agent-session-journal/database/journal-host-database'
import { ztcSharedBotsFolder } from '../bots/ztc-shared/ztc-shared-bot-store'

const SQLITE_DB_FILE_RE = /\.(?:sqlite|sqlite3|db)$/i
const BACKUP_DB_FILE_RE = /\.backup(?:[.-][^\\/]+)*\.(?:sqlite|sqlite3|db)$/i
const EXCLUDED_OS_DB_NAMES = new Set(['thumbs.db', 'ehthumbs.db', 'ehthumbs_vista.db'])
const SQLITE_MAGIC_HEADER = Buffer.from('SQLite format 3\0', 'ascii')

export type PelagoDiscoveredDatabase = {
  path: string
  name: string
  category: PelagoStorageDatabaseCategory
  bytes?: number
}

export function classifyPelagoDatabaseCategory(fileName: string): PelagoStorageDatabaseCategory {
  const lower = fileName.toLowerCase()
  if (lower.includes('pelago-model-ledger')) {
    return 'model-routing'
  }
  if (lower.includes('pelago-org')) {
    return 'company-org'
  }
  if (lower.includes('pipeline')) {
    return 'pipelines'
  }
  if (lower.includes('artifact')) {
    return 'artifacts'
  }
  if (lower.includes('card')) {
    return 'cards'
  }
  if (lower.includes('session-search') || lower.includes('parse-cache')) {
    return 'search-index'
  }
  if (lower.includes('journal') || lower.includes('agent-session-domain')) {
    return 'session-journal'
  }
  if (lower.includes('profile-state')) {
    return 'profile-state'
  }
  if (lower.includes('orchestration')) {
    return 'orchestration'
  }
  if (
    lower.includes('bot-items') ||
    lower.includes('bot-work') ||
    lower.includes('ztc-events') ||
    lower.includes('im-bridge')
  ) {
    return 'bot-runtime'
  }
  return 'other'
}

async function hasSqliteMagicHeader(filePath: string): Promise<boolean> {
  let handle: Awaited<ReturnType<typeof open>> | null = null
  try {
    handle = await open(filePath, 'r')
    const header = Buffer.alloc(SQLITE_MAGIC_HEADER.length)
    const { bytesRead } = await handle.read(header, 0, SQLITE_MAGIC_HEADER.length, 0)
    return bytesRead === SQLITE_MAGIC_HEADER.length && header.equals(SQLITE_MAGIC_HEADER)
  } catch {
    return false
  } finally {
    await handle?.close().catch(() => {})
  }
}

function isEligibleDatabaseFileName(name: string): boolean {
  if (!SQLITE_DB_FILE_RE.test(name)) {
    return false
  }
  const lower = name.toLowerCase()
  if (EXCLUDED_OS_DB_NAMES.has(lower) || BACKUP_DB_FILE_RE.test(lower)) {
    return false
  }
  return true
}

async function addIfRegularSqliteFile(
  filePath: string,
  seen: Set<string>,
  out: PelagoDiscoveredDatabase[]
): Promise<void> {
  const canonical = resolve(filePath)
  const dedupKey = process.platform === 'win32' ? canonical.toLowerCase() : canonical
  if (seen.has(dedupKey)) {
    return
  }
  try {
    const info = await lstat(canonical)
    if (!info.isFile() || info.isSymbolicLink()) {
      return
    }
    const name = basename(canonical)
    if (!isEligibleDatabaseFileName(name)) {
      return
    }
    if (!(await hasSqliteMagicHeader(canonical))) {
      return
    }
    seen.add(dedupKey)
    out.push({
      path: canonical,
      name,
      category: classifyPelagoDatabaseCategory(name),
      bytes: info.size
    })
  } catch {
    // Missing or inaccessible file is skipped silently.
  }
}

async function scanDirectoryForSqliteFiles(
  dirPath: string,
  seen: Set<string>,
  out: PelagoDiscoveredDatabase[]
): Promise<void> {
  let entries
  try {
    entries = await readdir(dirPath, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    if (entry.isSymbolicLink() || !entry.isFile() || !isEligibleDatabaseFileName(entry.name)) {
      continue
    }
    await addIfRegularSqliteFile(join(dirPath, entry.name), seen, out)
  }
}

/**
 * Discovers all local Pelago SQLite databases across profile userData, AI Vault, session journal,
 * and shared bots directories using purely async filesystem APIs (never follows symlinks).
 */
export async function discoverPelagoSqliteDatabases(roots: {
  userDataPath: string
  botsRoot: string
}): Promise<PelagoDiscoveredDatabase[]> {
  const seen = new Set<string>()
  const out: PelagoDiscoveredDatabase[] = []

  const directDirs = [
    roots.userDataPath,
    join(roots.userDataPath, 'ai-vault'),
    ztcSharedBotsFolder(roots.botsRoot)
  ]
  for (const dir of directDirs) {
    await scanDirectoryForSqliteFiles(dir, seen, out)
  }

  // Also include the session journal DB even if stored in a subdirectory of userDataPath.
  await addIfRegularSqliteFile(journalDomainDatabasePath(roots.userDataPath), seen, out)

  // Inspect profile-scoped subdirectories (`profiles/<profileId>/*.sqlite|*.db`).
  const profilesRoot = join(roots.userDataPath, 'profiles')
  try {
    const profileDirs = await readdir(profilesRoot, { withFileTypes: true })
    for (const entry of profileDirs) {
      if (entry.isDirectory() && !entry.isSymbolicLink()) {
        await scanDirectoryForSqliteFiles(join(profilesRoot, entry.name), seen, out)
      }
    }
  } catch {
    // Profiles directory may not exist yet.
  }

  out.sort((a, b) => a.name.localeCompare(b.name) || a.path.localeCompare(b.path))
  return out
}
