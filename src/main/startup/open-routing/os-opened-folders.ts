import { stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// Bound runaway argv so folder paths cannot occupy memory for the entire session.
export const MAX_PENDING_OS_OPENED_FOLDERS = 16

const NON_FILE_URL_SCHEME_RE = /^[A-Za-z][A-Za-z0-9+.-]+:/
// Windows Explorer `"%V"` on a drive root expands to `"D:\"` where `\"` escapes the closing quote,
// causing CommandLineToArgvW to deliver `D:"` (or `D:" --flag`).
const WIN_ESCAPED_DRIVE_ROOT_RE = /^([A-Za-z]:)[\\/]*["'](?:\s+.*)?$/
const WIN_DRIVE_ROOT_RE = /^[A-Za-z]:\\$/
const WIN_UNC_ROOT_RE = /^\\\\[^\\]+\\[^\\]+\\?$/

export type OsOpenedFolderParseOptions = {
  platform?: NodeJS.Platform
  skipExecutablePath?: string
  ignoredPaths?: readonly string[]
}

function dedupKeyForPath(normalized: string, platform: NodeJS.Platform): string {
  return platform === 'win32' ? normalized.toLowerCase() : normalized
}

function stripTrailingSeparatorsPreservingRoot(
  normalized: string,
  platform: NodeJS.Platform
): string {
  if (platform === 'win32') {
    if (WIN_DRIVE_ROOT_RE.test(normalized)) {
      return normalized
    }
    if (WIN_UNC_ROOT_RE.test(normalized)) {
      return normalized.endsWith('\\') ? normalized : `${normalized}\\`
    }
    return normalized.replace(/\\+$/, '')
  }
  if (normalized === '/') {
    return '/'
  }
  return normalized.replace(/\/+$/, '')
}

/**
 * Normalizes a single argv token into an absolute local folder path candidate, or `null` if the
 * argument is a flag, non-file URL, or relative path. Recovers Windows drive-root quote-escape
 * artifacts (`D:"`, `D:\"`, `D:\.`) cleanly.
 */
export function normalizeOsOpenedFolderArgument(
  rawArgument: string,
  platform: NodeJS.Platform = process.platform
): string | null {
  const trimmed = rawArgument.trim()
  if (!trimmed || trimmed.startsWith('-')) {
    return null
  }
  const pathApi = platform === 'win32' ? path.win32 : path.posix
  let candidate = trimmed

  if (candidate.startsWith('file://')) {
    try {
      candidate = fileURLToPath(candidate, { windows: platform === 'win32' })
    } catch {
      return null
    }
  } else if (platform === 'win32') {
    const escapedDrive = WIN_ESCAPED_DRIVE_ROOT_RE.exec(candidate)
    if (escapedDrive) {
      candidate = `${escapedDrive[1]}\\`
    } else {
      // Unwrap accidental surrounding quotes or a stray trailing quote from escaped trailing `\`.
      if (candidate.startsWith('"') && candidate.endsWith('"') && candidate.length >= 2) {
        candidate = candidate.slice(1, -1)
      } else if (candidate.endsWith('"')) {
        candidate = candidate.slice(0, -1)
      }
      if (NON_FILE_URL_SCHEME_RE.test(candidate)) {
        return null
      }
    }
  } else if (NON_FILE_URL_SCHEME_RE.test(candidate)) {
    return null
  }

  if (!pathApi.isAbsolute(candidate)) {
    return null
  }
  const normalized = pathApi.normalize(candidate)
  return stripTrailingSeparatorsPreservingRoot(normalized, platform)
}

/** Extracts deduplicated absolute path candidates from process/second-instance `argv`. */
export function folderPathCandidatesFromArguments(
  argv: readonly string[],
  options: OsOpenedFolderParseOptions = {}
): string[] {
  const platform = options.platform ?? process.platform
  const ignored = new Set<string>()
  for (const rawIgnored of [options.skipExecutablePath, ...(options.ignoredPaths ?? [])]) {
    if (!rawIgnored) {
      continue
    }
    const normalizedIgnored = normalizeOsOpenedFolderArgument(rawIgnored, platform)
    if (normalizedIgnored) {
      ignored.add(dedupKeyForPath(normalizedIgnored, platform))
    }
  }

  const seen = new Set<string>()
  const paths: string[] = []
  for (const rawArgument of argv) {
    const normalized = normalizeOsOpenedFolderArgument(rawArgument, platform)
    if (!normalized) {
      continue
    }
    const key = dedupKeyForPath(normalized, platform)
    if (ignored.has(key) || seen.has(key)) {
      continue
    }
    seen.add(key)
    paths.push(normalized)
  }
  return paths
}

/** Buffers OS-requested folder opens until the renderer listener mounts after startup restore. */
export class OsOpenedFolderState {
  private pending: string[] = []

  capture(
    argv: readonly string[],
    publish?: () => void,
    options?: OsOpenedFolderParseOptions
  ): boolean {
    return this.add(folderPathCandidatesFromArguments(argv, options), publish)
  }

  consume(): string[] {
    const pending = this.pending
    this.pending = []
    return pending
  }

  /** Puts an undelivered batch back at the front so the next renderer mount still receives it. */
  restore(folderPaths: readonly string[]): void {
    this.pending = [...folderPaths, ...this.pending].slice(0, MAX_PENDING_OS_OPENED_FOLDERS)
  }

  private add(folderPaths: readonly string[], publish?: () => void): boolean {
    if (folderPaths.length === 0) {
      return false
    }
    const merged = [...this.pending]
    for (const folderPath of folderPaths) {
      if (merged.length >= MAX_PENDING_OS_OPENED_FOLDERS) {
        break
      }
      if (!merged.includes(folderPath)) {
        merged.push(folderPath)
      }
    }
    this.pending = merged.slice(0, MAX_PENDING_OS_OPENED_FOLDERS)
    publish?.()
    return true
  }
}

/** Verifies each candidate resolves to an existing directory on disk (silently drops files and missing paths). */
export async function resolveOsOpenedFolders(
  folderPaths: readonly string[],
  options: OsOpenedFolderParseOptions = {}
): Promise<string[]> {
  const candidates = folderPathCandidatesFromArguments(folderPaths, options).slice(
    0,
    MAX_PENDING_OS_OPENED_FOLDERS
  )
  if (candidates.length === 0) {
    return []
  }
  const directories: string[] = []
  for (const folderPath of candidates) {
    try {
      if ((await stat(folderPath)).isDirectory()) {
        directories.push(folderPath)
      }
    } catch {
      // Missing, inaccessible, or non-directory arguments are ignored safely.
    }
  }
  return directories
}

// Module-scoped host state keeps folder open-routing decoupled from main-process-state.ts.
export const osOpenedFolders = new OsOpenedFolderState()

let osFolderOpenListenerReady = false

export function isOsFolderOpenListenerReady(): boolean {
  return osFolderOpenListenerReady
}

export function setOsFolderOpenListenerReady(ready: boolean): void {
  osFolderOpenListenerReady = ready
}

type FolderTargetWindow = {
  isDestroyed: () => boolean
  webContents: {
    isDestroyed: () => boolean
    send: (channel: string, payload: string[]) => void
  }
}

/** Pushes buffered OS-opened folders once the renderer listener is ready; restores on failure. */
export function publishOsOpenedFoldersToWindow(
  targetWindow: FolderTargetWindow | null | undefined,
  options?: OsOpenedFolderParseOptions
): void {
  if (!osFolderOpenListenerReady || !targetWindow || targetWindow.isDestroyed()) {
    return
  }
  const folderPaths = osOpenedFolders.consume()
  if (folderPaths.length === 0) {
    return
  }
  void resolveOsOpenedFolders(folderPaths, options)
    .then((directories) => {
      if (targetWindow.isDestroyed() || targetWindow.webContents.isDestroyed()) {
        osOpenedFolders.restore(folderPaths)
        return
      }
      if (directories.length > 0) {
        targetWindow.webContents.send('ui:openFolders', directories)
      }
    })
    .catch((error) => {
      osOpenedFolders.restore(folderPaths)
      console.warn('[os-open] Failed to resolve OS-opened folders:', error)
    })
}
