// Pure path-containment check against a list of allowed folders (rejects traversal, UNC, globs, ADS, short names, devices).
import { posix } from 'node:path'
import { hasUnsafeWindowsSegment } from './pelago-direct-plain-read'

function isAbsolutePosixOrWin(path: string): boolean {
  return path.startsWith('/') || /^[a-z]:\//i.test(path)
}

function withinFolder(path: string, folder: string, platform?: NodeJS.Platform): boolean {
  const root = posix.normalize(folder.trim().replaceAll('\\', '/')).replace(/\/+$/, '')
  if (!root) {
    return false
  }
  const fold = (platform ?? process.platform) === 'win32' || /^[a-z]:\//i.test(path) || /^[a-z]:\//i.test(root)
  const [a, b] = fold ? [path.toLowerCase(), root.toLowerCase()] : [path, root]
  return a === b || a.startsWith(`${b}/`)
}

/** The full POSIX-normalized path a word names from `folder`, when it lies inside `folders`; else null. */
export function pathInFolders(
  word: string,
  folder: string,
  folders: readonly string[],
  platform?: NodeJS.Platform
): string | null {
  if (
    /^~|^[\\/]{2}|[*?[\]]/.test(word) ||
    word.replace(/^[a-z]:(?=[\\/])/i, '').includes(':') ||
    /(?:^|[\\/])\.\.(?:$|[\\/])/.test(word) ||
    hasUnsafeWindowsSegment(word.replace(/^[a-z]:/i, '').replace(/[\\/]+$/, ''))
  ) {
    return null
  }
  const slashed = word.replaceAll('\\', '/')
  const path = posix.normalize(
    isAbsolutePosixOrWin(slashed) ? slashed : `${folder.replaceAll('\\', '/')}/${slashed}`
  )
  return folders.some((entry) => withinFolder(path, entry, platform)) ? path : null
}
