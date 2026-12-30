// Path containment and read-target resolution for employee shell look commands.
import { posix } from 'node:path'
import {
  allLookFolders,
  type DirectReadScope,
  hasUnsafeWindowsSegment,
  pathMatchesAllowedFile,
  readableFolders
} from '../pelago-direct/pelago-direct-plain-read'
import { hasSensitiveExternalRelativePath } from '../pelago-direct/pelago-direct-readonly-allowlist'

function isAbsolutePath(path: string): boolean {
  return path.startsWith('/') || /^[a-z]:\//i.test(path)
}

export function isPathWithinFolder(path: string, folder: string): boolean {
  const root = posix.normalize(folder.trim().replaceAll('\\', '/')).replace(/\/+$/, '')
  const [a, b] = [path.toLowerCase(), root.toLowerCase()]
  return b !== '' && (a === b || a.startsWith(`${b}/`))
}

/** The full path a word names from `folder`, when it lies in a folder the employee may use; else null. */
export function pathInFolders(
  word: string,
  folder: string,
  folders: readonly string[]
): string | null {
  // `env:TOKEN`, `~/x`, `\\server\share`, `//server/share`, wildcards (`*`, `?`, `[...]`), trailing dots, reserved devices, and short names are unsafe.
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
    isAbsolutePath(slashed) ? slashed : `${folder.replaceAll('\\', '/')}/${slashed}`
  )
  return folders.some((entry) => isPathWithinFolder(path, entry)) ? path : null
}

/** Folders a look may name: own home, shared folders, subordinates, registered projects, and owner-named folders. */
export function lookFolders(scope: DirectReadScope): string[] {
  return allLookFolders(scope)
}

export function ownAndSharedFolders(scope: DirectReadScope): string[] {
  return [scope.launchDirectory ?? '', ...readableFolders(scope)].filter(Boolean)
}

export function resolveLookTarget(
  word: string,
  folder: string,
  scope: DirectReadScope,
  allowSingleFiles: boolean
): string | null {
  const ownDirs = ownAndSharedFolders(scope)
  const inOwn = pathInFolders(word, folder, ownDirs)
  if (inOwn !== null) {
    return inOwn
  }
  const extDirs = scope.actsForOwner === false ? [] : (scope.readonlyAllowedDirs ?? [])
  const inExt = pathInFolders(word, folder, extDirs)
  if (inExt !== null) {
    const matched = extDirs.find((dir) => isPathWithinFolder(inExt, dir))
    if (matched) {
      const root = posix.normalize(matched.trim().replaceAll('\\', '/')).replace(/\/+$/, '')
      const rel = inExt.length > root.length ? inExt.slice(root.length + 1) : ''
      if (rel && hasSensitiveExternalRelativePath(rel)) {
        return null
      }
    }
    return inExt
  }
  return allowSingleFiles ? pathMatchesAllowedFile(word, scope) : null
}
