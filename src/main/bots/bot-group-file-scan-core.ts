// Symlink-safe, secret-filtered directory scanner shared by War Room channel and department deliverable zones.
import type { Stats } from 'node:fs'
import { lstat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, parse, posix, resolve } from 'node:path'
import { PELAGO_DATA_DIR_NAMES } from '../../shared/app-lifecycle/pelago-data-places'
import type { BotGroupSharedFileEntry, BotGroupSharedFileZone } from '../../shared/bots/bot-group'
import { openDirectory, type DirectoryHandle } from '../../shared/open-directory'
import { isDescendantOrEqual } from '../filesystem/local-file-io/filesystem-path-containment'
import { assertNoSymlinkBetween } from '../pelago-direct/pelago-direct-path-primitives'
import { hasSensitiveExternalRelativePath } from '../pelago-direct/pelago-direct-readonly-allowlist'
import { realpathAcrossWslDriveMount, windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'

export const MAX_SCAN_DEPTH = 4
export const MAX_VISITED_ENTRIES = 500
export const MAX_RAW_ENTRIES = 2_000
export const DEFAULT_FILE_LIMIT = 50
export const MAX_FILE_LIMIT = 200
export const MTIME_TOLERANCE_MS = 1_000

const IGNORED_DIRECTORY_NAMES = new Set([
  'node_modules',
  '__pycache__',
  '.git',
  ...PELAGO_DATA_DIR_NAMES
])
const EXTRA_SENSITIVE_FILE_NAMES = new Set([
  'credentials.json',
  'credentials.yml',
  'credentials.yaml',
  'secret.json',
  'secrets.json',
  'secrets.yml',
  'secrets.yaml',
  'service-account.json',
  'service_account.json',
  'token.json',
  'tokens.json',
  'kubeconfig',
  'bot.json'
])
const EXTRA_SENSITIVE_SUFFIXES = [
  '.env',
  '.sqlite-wal',
  '.sqlite-shm',
  '.sqlite-journal',
  '.sqlite3-wal',
  '.sqlite3-shm',
  '.sqlite3-journal',
  '.db-wal',
  '.db-shm',
  '.db-journal',
  '.tfstate',
  '.tfstate.backup'
]
const SAFE_ENV_TEMPLATE_NAMES = new Set(['.env.example', '.env.sample', '.env.template', 'env.example', 'env.sample'])

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) {
      return true
    }
  }
  return false
}

export function isSafeSingleFolderSegment(value: string): boolean {
  return (
    value.length > 0 &&
    !hasControlChars(value) &&
    !value.startsWith('.') &&
    !value.includes('..') &&
    !value.includes('/') &&
    !value.includes('\\') &&
    !value.includes(':')
  )
}

export function isStrictAbsolutePath(raw: string): boolean {
  if (!raw || hasControlChars(raw)) {
    return false
  }
  // Reject UNC (`\\server`, `//server`) and Windows device namespace (`\\?\`, `\\.\`, `/?/`).
  if (/^(?:[/\\]{2}|[/\\][.?][/\\])/.test(raw)) {
    return false
  }
  if (process.platform === 'win32') {
    if (!/^[A-Za-z]:[\\/]/.test(raw)) {
      return false
    }
    // Reject Windows Alternate Data Streams (any colon after the drive prefix).
    return !raw.slice(2).includes(':')
  }
  return isAbsolute(raw) && raw.startsWith('/')
}

function isExtraSensitiveFileName(name: string): boolean {
  const lower = name.toLowerCase()
  if (SAFE_ENV_TEMPLATE_NAMES.has(lower)) {
    return false
  }
  return (
    EXTRA_SENSITIVE_FILE_NAMES.has(lower) ||
    lower.startsWith('client_secret') ||
    /\.env(?:\.[a-z0-9_-]+)+$/i.test(lower) ||
    EXTRA_SENSITIVE_SUFFIXES.some((suffix) => lower.endsWith(suffix))
  )
}

function isSafeEntryName(name: string): boolean {
  if (!name || hasControlChars(name)) {
    return false
  }
  if (name.includes(':') || name.includes('/') || name.includes('\\')) {
    return false
  }
  if (name === '.' || name === '..' || name.startsWith('.')) {
    return false
  }
  return true
}

export function canonicalPathKey(value: string): string {
  const norm = resolve(value)
  return process.platform === 'win32' ? norm.toLowerCase() : norm
}

export function sameCanonicalPath(a: string, b: string): boolean {
  return canonicalPathKey(a) === canonicalPathKey(b)
}

export async function resolveCanonicalDirectory(
  rawPath: string,
  mustStayInsideRealRoot?: string | null
): Promise<string | null> {
  const trimmed = rawPath.trim()
  if (!isStrictAbsolutePath(trimmed)) {
    return null
  }
  const abs = resolve(windowsFsPath(trimmed))
  try {
    if (mustStayInsideRealRoot) {
      if (!isDescendantOrEqual(abs, mustStayInsideRealRoot)) {
        return null
      }
      await assertNoSymlinkBetween(mustStayInsideRealRoot, abs)
    } else {
      const fsRoot = parse(abs).root
      if (!fsRoot || sameCanonicalPath(abs, fsRoot)) {
        return null
      }
    }
    const info = await lstat(windowsFsPath(abs))
    if (info.isSymbolicLink() || !info.isDirectory()) {
      return null
    }
    const real = resolve(await realpathAcrossWslDriveMount(windowsFsPath(abs)))
    if (mustStayInsideRealRoot && !isDescendantOrEqual(real, mustStayInsideRealRoot)) {
      return null
    }
    if (sameCanonicalPath(real, dirname(real))) {
      return null
    }
    const realHome = await realpathAcrossWslDriveMount(windowsFsPath(resolve(homedir())))
      .then(resolve)
      .catch(() => resolve(homedir()))
    if (sameCanonicalPath(real, realHome)) {
      return null
    }
    const realInfo = await lstat(windowsFsPath(real))
    return realInfo.isDirectory() && !realInfo.isSymbolicLink() ? real : null
  } catch {
    return null
  }
}

export type ScannedZoneFile = {
  entry: BotGroupSharedFileEntry
  canonicalPath: string
}

export async function scanConfinedDirectoryFiles(
  rootDir: string,
  options: {
    sinceMs?: number
    includeFullPath: boolean
    zone: BotGroupSharedFileZone
    zoneLabel?: string
    departmentId?: string
    excludeSubdirs?: readonly string[]
  }
): Promise<{ files: ScannedZoneFile[]; truncated: boolean }> {
  const sinceCutoff =
    options.sinceMs !== undefined ? options.sinceMs - MTIME_TOLERANCE_MS : undefined
  const excludedTopDirs = new Set(
    (options.excludeSubdirs ?? []).map((item) => item.trim().toLowerCase()).filter(Boolean)
  )
  const collected: ScannedZoneFile[] = []
  let visited = 0
  let rawScanned = 0
  let truncated = false

  const walk = async (dirPath: string, relPrefix: string, depth: number): Promise<void> => {
    if (depth > MAX_SCAN_DEPTH || visited >= MAX_VISITED_ENTRIES || rawScanned >= MAX_RAW_ENTRIES) {
      truncated = true
      return
    }
    let dir: DirectoryHandle
    try {
      dir = await openDirectory(windowsFsPath(dirPath))
    } catch {
      return
    }
    try {
      for await (const entry of dir) {
        rawScanned += 1
        if (visited >= MAX_VISITED_ENTRIES || rawScanned > MAX_RAW_ENTRIES) {
          truncated = true
          return
        }
        const name = String(entry.name)
        if (
          !isSafeEntryName(name) ||
          IGNORED_DIRECTORY_NAMES.has(name.toLowerCase()) ||
          (depth === 0 && excludedTopDirs.has(name.toLowerCase()))
        ) {
          continue
        }
        if (entry.isSymbolicLink()) {
          continue
        }
        const relPosix = relPrefix ? posix.join(relPrefix, name) : name
        if (isExtraSensitiveFileName(name) || hasSensitiveExternalRelativePath(relPosix)) {
          continue
        }
        visited += 1
        const candidatePath = resolve(join(dirPath, name))
        if (!isDescendantOrEqual(candidatePath, rootDir)) {
          continue
        }
        let st: Stats
        try {
          st = await lstat(windowsFsPath(candidatePath))
        } catch {
          continue
        }
        if (st.isSymbolicLink()) {
          continue
        }
        if (st.isDirectory()) {
          if (depth < MAX_SCAN_DEPTH) {
            const realSubdir = await realpathAcrossWslDriveMount(windowsFsPath(candidatePath))
              .then(resolve)
              .catch(() => null)
            if (!realSubdir || !isDescendantOrEqual(realSubdir, rootDir)) {
              continue
            }
            await walk(realSubdir, relPosix, depth + 1)
          } else {
            truncated = true
          }
          continue
        }
        if (!st.isFile()) {
          continue
        }
        const updatedAt = Math.round(st.mtimeMs)
        if (sinceCutoff !== undefined && updatedAt < sinceCutoff) {
          continue
        }
        collected.push({
          canonicalPath: candidatePath,
          entry: {
            relativePath: relPosix,
            name,
            sizeBytes: st.size,
            updatedAt,
            zone: options.zone,
            ...(options.zoneLabel ? { zoneLabel: options.zoneLabel } : {}),
            ...(options.departmentId ? { departmentId: options.departmentId } : {}),
            ...(options.includeFullPath ? { fullPath: candidatePath } : {})
          }
        })
      }
    } finally {
      await dir.close().catch(() => undefined)
    }
  }

  await walk(rootDir, '', 0)
  return { files: collected, truncated }
}
