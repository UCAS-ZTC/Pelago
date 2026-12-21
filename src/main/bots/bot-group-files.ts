// Confined, symlink-safe shared file scanner for War Room / bot group home workspaces.
import { lstat, opendir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, parse, posix, resolve } from 'node:path'
import type { BotGroup, BotGroupSharedFileEntry } from '../../shared/bots/bot-group'
import { isDescendantOrEqual } from '../filesystem/local-file-io/filesystem-path-containment'
import { assertNoSymlinkBetween } from '../pelago-direct/pelago-direct-path-primitives'
import { hasSensitiveExternalRelativePath } from '../pelago-direct/pelago-direct-readonly-allowlist'
import { realpathAcrossWslDriveMount, windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { botHomeFolder, botsRootFolder } from './bot-home'

const MAX_SCAN_DEPTH = 4
const MAX_VISITED_ENTRIES = 500
const MAX_RAW_ENTRIES = 2_000
const DEFAULT_FILE_LIMIT = 50
const MAX_FILE_LIMIT = 200
const MTIME_TOLERANCE_MS = 1_000

const IGNORED_DIRECTORY_NAMES = new Set(['node_modules', '__pycache__', '.git', '.orca'])
const EXTRA_SENSITIVE_FILE_NAMES = new Set([
  'credentials.json',
  'secret.json',
  'secrets.json',
  'service-account.json',
  'token.json',
  'tokens.json',
  'kubeconfig',
  'bot.json'
])
const EXTRA_SENSITIVE_SUFFIXES = [
  '.env',
  '.sqlite-wal',
  '.sqlite-shm',
  '.sqlite3-wal',
  '.sqlite3-shm',
  '.db-wal',
  '.db-shm',
  '.tfstate',
  '.tfstate.backup'
]

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) {
      return true
    }
  }
  return false
}

function isSafeSingleFolderSegment(value: string): boolean {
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

function isStrictAbsolutePath(raw: string): boolean {
  if (!raw || hasControlChars(raw)) {
    return false
  }
  // Reject UNC (`\\server`, `//server`) and Windows device namespace (`\\?\`, `\\.\`, `/?/`).
  if (/^(?:[/\\]{2}|[/\\][.?][/\\])/.test(raw)) {
    return false
  }
  if (process.platform === 'win32') {
    return /^[A-Za-z]:[\\/]/.test(raw)
  }
  return isAbsolute(raw) && raw.startsWith('/')
}

function isExtraSensitiveFileName(name: string): boolean {
  const lower = name.toLowerCase()
  return (
    EXTRA_SENSITIVE_FILE_NAMES.has(lower) ||
    lower.startsWith('client_secret') ||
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

function sameCanonicalPath(a: string, b: string): boolean {
  const normA = resolve(a)
  const normB = resolve(b)
  return process.platform === 'win32'
    ? normA.toLowerCase() === normB.toLowerCase()
    : normA === normB
}

async function resolveCanonicalDirectory(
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
      // Walk all ancestor components from volume/filesystem root to block intermediate junctions/symlinks.
      const fsRoot = parse(abs).root
      if (!fsRoot || sameCanonicalPath(abs, fsRoot)) {
        return null
      }
      await assertNoSymlinkBetween(fsRoot, abs)
    }
    const info = await lstat(windowsFsPath(abs))
    if (info.isSymbolicLink() || !info.isDirectory()) {
      return null
    }
    const real = resolve(await realpathAcrossWslDriveMount(windowsFsPath(abs)))
    if (mustStayInsideRealRoot && !isDescendantOrEqual(real, mustStayInsideRealRoot)) {
      return null
    }
    // Never scan filesystem roots or the user's bare home directory.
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

/** Resolves the canonical on-disk directory backing a War Room's shared workspace, or null if unavailable/unsafe. */
export async function resolveBotGroupFolderPath(
  runtime: Pick<Partial<OrcaRuntimeService>, 'listFolderWorkspaces'>,
  group: Pick<BotGroup, 'folder' | 'folderWorkspaceId'>
): Promise<string | null> {
  let realBotsRoot: string | null = null
  try {
    realBotsRoot = resolve(
      await realpathAcrossWslDriveMount(windowsFsPath(resolve(botsRootFolder())))
    )
  } catch {
    realBotsRoot = null
  }

  if (group.folderWorkspaceId) {
    const fw = runtime.listFolderWorkspaces?.().find((entry) => entry.id === group.folderWorkspaceId)
    if (fw) {
      // Fail closed on archived or retained workspaces instead of falling through to `group.folder`.
      if (fw.isArchived || fw.orcadRetained) {
        return null
      }
      if (fw.folderPath?.trim()) {
        const candidate = fw.folderPath.trim()
        const insideBotsRoot =
          realBotsRoot !== null &&
          isStrictAbsolutePath(candidate) &&
          isDescendantOrEqual(resolve(windowsFsPath(candidate)), realBotsRoot)
        const resolved = await resolveCanonicalDirectory(
          candidate,
          insideBotsRoot ? realBotsRoot : null
        )
        if (resolved && realBotsRoot && sameCanonicalPath(resolved, realBotsRoot)) {
          return null
        }
        return resolved
      }
    }
  }
  const safeFolder = group.folder?.trim() ?? ''
  if (!isSafeSingleFolderSegment(safeFolder) || !realBotsRoot) {
    return null
  }
  try {
    const candidate = botHomeFolder({ folder: safeFolder })
    const resolved = await resolveCanonicalDirectory(candidate, realBotsRoot)
    if (resolved && sameCanonicalPath(resolved, realBotsRoot)) {
      return null
    }
    return resolved
  } catch {
    return null
  }
}

export type BotGroupSharedFilesResult = {
  files: BotGroupSharedFileEntry[]
  truncated: boolean
  folderExists: boolean
}

/** Lists non-sensitive, non-symlink files inside a War Room's canonical shared workspace folder. */
export async function listBotGroupSharedFilesForGroup(
  runtime: Pick<Partial<OrcaRuntimeService>, 'listFolderWorkspaces'>,
  group: Pick<BotGroup, 'folder' | 'folderWorkspaceId'>,
  options?: {
    limit?: number
    sinceMs?: number
    includeFullPath?: boolean
  }
): Promise<BotGroupSharedFilesResult> {
  const rootDir = await resolveBotGroupFolderPath(runtime, group)
  if (!rootDir) {
    return { files: [], truncated: false, folderExists: false }
  }
  const limit = Math.max(
    1,
    Math.min(MAX_FILE_LIMIT, Math.floor(options?.limit ?? DEFAULT_FILE_LIMIT))
  )
  const sinceCutoff =
    options?.sinceMs !== undefined ? options.sinceMs - MTIME_TOLERANCE_MS : undefined
  const includeFullPath = options?.includeFullPath === true

  const collected: BotGroupSharedFileEntry[] = []
  let visited = 0
  let rawScanned = 0
  let truncated = false

  const walk = async (dirPath: string, relPrefix: string, depth: number): Promise<void> => {
    if (depth > MAX_SCAN_DEPTH || visited >= MAX_VISITED_ENTRIES || rawScanned >= MAX_RAW_ENTRIES) {
      truncated = true
      return
    }
    let dir: import('node:fs').Dir
    try {
      dir = await opendir(windowsFsPath(dirPath))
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
        if (!isSafeEntryName(name) || IGNORED_DIRECTORY_NAMES.has(name.toLowerCase())) {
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
        let st: import('node:fs').Stats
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
            // Re-verify canonical realpath before descending to defeat subdir symlink/junction TOCTOU.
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
          relativePath: relPosix,
          name,
          sizeBytes: st.size,
          updatedAt,
          ...(includeFullPath ? { fullPath: candidatePath } : {})
        })
      }
    } finally {
      await dir.close().catch(() => undefined)
    }
  }

  await walk(rootDir, '', 0)
  collected.sort(
    (left, right) =>
      right.updatedAt - left.updatedAt || left.relativePath.localeCompare(right.relativePath)
  )
  const overLimit = collected.length > limit
  return {
    files: collected.slice(0, limit),
    truncated: truncated || overLimit,
    folderExists: true
  }
}
