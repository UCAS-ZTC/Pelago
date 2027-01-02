// Synchronous session-scoped check for Pelago Direct's own overflow files (used by sync policy/governance gates).
import { lstatSync, realpathSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { isDescendantOrEqual } from '../filesystem/local-file-io/filesystem-path-containment'
import { isChatRecordPath } from './chat-folding/chat-record-path'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import {
  resolveDefaultOverflowBaseDir,
  toSafeOverflowSessionId
} from './pelago-direct-overflow-store'

function safeRealpathSync(target: string): string | null {
  try {
    return realpathSync(target)
  } catch {
    return null
  }
}

/**
 * True ONLY when `rawPath` is a symlink-free regular `.txt` overflow file directly inside
 * the active `sessionId`'s own overflow directory. Fails closed on any other session, symlink, or error.
 */
export function isOwnSessionOverflowFilePathSync(
  sessionId: string | undefined,
  rawPath: string,
  overflowBaseDir?: string
): boolean {
  const sid = sessionId?.trim()
  const cleaned = rawPath.trim()
  // The record of a chat is no file; whose chats a turn may read is settled where it is read.
  if (sid && isChatRecordPath(cleaned)) {
    return true
  }
  if (!sid || !cleaned || cleaned.includes('\0') || !isAbsolute(cleaned)) {
    return false
  }
  try {
    const baseAbs = resolve(windowsFsPath(resolveDefaultOverflowBaseDir(overflowBaseDir)))
    const realBase = safeRealpathSync(baseAbs) ?? baseAbs
    const candidateAbs = resolve(windowsFsPath(cleaned))
    const realCandidate = safeRealpathSync(candidateAbs)
    if (!realCandidate) {
      return false
    }
    const ownSessionDir = join(realBase, toSafeOverflowSessionId(sid))
    const realOwnDir = safeRealpathSync(ownSessionDir) ?? ownSessionDir
    if (!isDescendantOrEqual(realCandidate, realOwnDir)) {
      return false
    }
    const rel = relative(realOwnDir, realCandidate)
    if (!rel || rel === '.' || rel === '..' || rel.includes('/') || rel.includes('\\') || !rel.endsWith('.txt')) {
      return false
    }
    // Check directory + file entries without following symlinks.
    const dirInfo = lstatSync(windowsFsPath(realOwnDir))
    if (dirInfo.isSymbolicLink() || !dirInfo.isDirectory()) {
      return false
    }
    const fileInfo = lstatSync(windowsFsPath(join(realOwnDir, rel)))
    return !fileInfo.isSymbolicLink() && fileInfo.isFile()
  } catch {
    return false
  }
}
