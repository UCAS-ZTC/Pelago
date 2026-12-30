// Path containment and read-target resolution for employee shell look commands.
import { posix } from 'node:path'
import {
  isPathWithinFolderCaseAware,
  registeredProjectFolders,
  type RegisteredProjectScope
} from '../bots/pelago-registered-project-filter'
import { pathInFolders } from '../pelago-direct/pelago-direct-path-in-folders'
import {
  allLookFolders,
  type DirectReadScope,
  pathMatchesAllowedFile,
  readableFolders
} from '../pelago-direct/pelago-direct-plain-read'
import { hasSensitiveExternalRelativePath } from '../pelago-direct/pelago-direct-readonly-allowlist'

export function isPathWithinFolder(
  path: string,
  folder: string,
  platform?: NodeJS.Platform
): boolean {
  return isPathWithinFolderCaseAware(path, folder, platform)
}

export { pathInFolders }

/** Folders a look may name: own home, shared folders, subordinates, and owner-named folders. */
export function lookFolders(scope: DirectReadScope): string[] {
  return allLookFolders(scope)
}

export function ownAndSharedFolders(scope: DirectReadScope): string[] {
  return [scope.launchDirectory ?? '', ...readableFolders(scope)].filter(Boolean)
}

function resolveInExternalList(
  word: string,
  folder: string,
  dirs: readonly string[],
  platform?: NodeJS.Platform
): string | null {
  if (dirs.length === 0) {
    return null
  }
  const resolved = pathInFolders(word, folder, dirs, platform)
  if (resolved === null) {
    return null
  }
  const matched = dirs.find((dir) => isPathWithinFolder(resolved, dir, platform))
  if (matched) {
    const root = posix.normalize(matched.trim().replaceAll('\\', '/')).replace(/\/+$/, '')
    const rel = resolved.length > root.length ? resolved.slice(root.length + 1) : ''
    if (rel && hasSensitiveExternalRelativePath(rel)) {
      return null
    }
  }
  return resolved
}

export function resolveLookTarget(
  word: string,
  folder: string,
  scope: RegisteredProjectScope,
  allowSingleFiles: boolean,
  allowRegisteredProjects = false
): string | null {
  const ownDirs = ownAndSharedFolders(scope)
  const inOwn = pathInFolders(word, folder, ownDirs, scope.platform)
  if (inOwn !== null) {
    return inOwn
  }
  const extDirs = scope.actsForOwner === false ? [] : (scope.readonlyAllowedDirs ?? [])
  const inExt = resolveInExternalList(word, folder, extDirs, scope.platform)
  if (inExt !== null) {
    return inExt
  }
  if (allowRegisteredProjects) {
    const inReg = resolveInExternalList(word, folder, registeredProjectFolders(scope), scope.platform)
    if (inReg !== null) {
      return inReg
    }
  }
  return allowSingleFiles ? pathMatchesAllowedFile(word, scope) : null
}
