// Folder-containment and `cd` target helpers for read-only shell command redirection.
import { realpathSync } from 'node:fs'
import { posix, resolve } from 'node:path'
import {
  isPathWithinFolderCaseAware,
  registeredProjectFolders,
  type RegisteredProjectScope
} from '../bots/pelago-registered-project-filter'
import { isDescendantOrEqual } from '../filesystem/local-file-io/filesystem-path-containment'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { withReadableDrivePaths } from './pelago-direct-command-quotes'
import { tokenizeStrictSingleCommand } from './pelago-direct-command-tokenizer'
import { allLookFolders, hasUnsafeWindowsSegment } from './pelago-direct-plain-read'
import { hasSensitiveExternalRelativePath } from './pelago-direct-readonly-allowlist'
import { hasNoSymlinkBetweenSync, lstatSafe } from './pelago-direct-readonly-git-target'

const CD_PROGS = new Set(['cd', 'chdir', 'set-location', 'sl', 'pushd', 'push-location'])

function normalizeDir(raw: string): string {
  return posix.normalize(raw.trim().replaceAll('\\', '/')).replace(/\/+$/, '')
}

function dirKey(cleanPosix: string, platform?: NodeJS.Platform): string {
  return (platform ?? process.platform) === 'win32' || /^[a-z]:\//i.test(cleanPosix)
    ? cleanPosix.toLowerCase()
    : cleanPosix
}

function isExistingExternalPathSafeOnDisk(resolvedPosix: string, rootPosix: string): boolean {
  const rootInfo = lstatSafe(rootPosix)
  if (rootInfo.status === 'missing') { return true }
  if (rootInfo.status !== 'exists' || rootInfo.stat.isSymbolicLink() || !rootInfo.stat.isDirectory()) {
    return false
  }
  if (!hasNoSymlinkBetweenSync(rootPosix, resolvedPosix)) { return false }
  const targetInfo = lstatSafe(resolvedPosix)
  if (targetInfo.status === 'missing') { return true }
  if (targetInfo.status !== 'exists' || targetInfo.stat.isSymbolicLink()) { return false }
  try {
    const realRoot = resolve(realpathSync(windowsFsPath(rootPosix)))
    const realTarget = resolve(realpathSync(windowsFsPath(resolvedPosix)))
    return isDescendantOrEqual(realTarget, realRoot)
  } catch {
    return false
  }
}

export function isInsideLookFolders(
  arg: string,
  folders: readonly string[],
  externalOnlySet?: ReadonlySet<string>,
  options?: { platform?: NodeJS.Platform; currentCwd?: string; checkRelativeAsPath?: boolean }
): boolean {
  const path = posix.normalize(arg)
  if (path.split('/').includes('..') || /^[\\/]{2}/.test(arg)) {
    return false
  }
  const withoutDrive = path.replace(/^[a-z]:(?=\/)/i, '')
  if (withoutDrive.includes(':') || hasUnsafeWindowsSegment(withoutDrive.replace(/\/+$/, ''))) {
    return false
  }
  const isAbs = path.startsWith('/') || /^[a-z]:/i.test(path)
  if (!isAbs) {
    if (!options?.checkRelativeAsPath || !options.currentCwd) {
      return true
    }
    const baseClean = normalizeDir(options.currentCwd)
    const resolved = posix.normalize(`${baseClean}/${path}`)
    return isInsideLookFolders(resolved, folders, externalOnlySet, {
      platform: options.platform
    })
  }
  for (const folder of folders) {
    const root = normalizeDir(folder)
    if (!root || !isPathWithinFolderCaseAware(path, root, options?.platform)) {
      continue
    }
    const key = dirKey(root, options?.platform)
    if (externalOnlySet?.has(key)) {
      if (path.length > root.length) {
        const rel = path.slice(root.length + 1)
        if (hasSensitiveExternalRelativePath(rel)) {
          return false
        }
      }
      if (!isExistingExternalPathSafeOnDisk(path, root)) {
        return false
      }
    }
    return true
  }
  return false
}

export function resolveScopeLookDirs(
  scope: RegisteredProjectScope & { folders: readonly string[] }
): {
  dirs: string[]
  externalOnlySet: Set<string>
  listSearchDirs: string[]
  listSearchExternalOnlySet: Set<string>
} {
  const platform = scope.platform
  const base = new Set(
    [scope.launchDirectory ?? '', ...scope.folders]
      .filter(Boolean)
      .map((d) => dirKey(normalizeDir(d), platform))
  )
  const dirs: string[] = []
  const seen = new Set<string>()
  const externalOnlySet = new Set<string>()
  for (const raw of [...allLookFolders(scope), ...scope.folders]) {
    const clean = normalizeDir(raw)
    const key = dirKey(clean, platform)
    if (clean && !seen.has(key)) {
      seen.add(key)
      dirs.push(clean)
      if (!base.has(key)) {
        externalOnlySet.add(key)
      }
    }
  }
  const listSearchDirs = [...dirs]
  const listSearchExternalOnlySet = new Set(externalOnlySet)
  const seenList = new Set(seen)
  for (const raw of registeredProjectFolders(scope)) {
    const clean = normalizeDir(raw)
    const key = dirKey(clean, platform)
    if (clean && !seenList.has(key)) {
      seenList.add(key)
      listSearchDirs.push(clean)
      listSearchExternalOnlySet.add(key)
    }
  }
  return { dirs, externalOnlySet, listSearchDirs, listSearchExternalOnlySet }
}

export function resolveReadableCdTarget(
  view: string,
  currentCwd: string | undefined,
  dirs: readonly string[],
  externalOnlySet: ReadonlySet<string>,
  platform?: NodeJS.Platform
): string | null {
  const tokens = tokenizeStrictSingleCommand(withReadableDrivePaths(view))
  if (!tokens || tokens.length < 2 || tokens[0]!.wasQuoted) {
    return null
  }
  const prog = tokens[0]!.text.toLowerCase().replace(/\.exe$/, '')
  if (!CD_PROGS.has(prog)) {
    return null
  }
  const rest = tokens.slice(1)
  let rawDir: string | null = null
  if (rest.length === 1) {
    rawDir = rest[0]!.text
  } else if (
    rest.length === 2 &&
    !rest[0]!.wasQuoted &&
    (((prog === 'cd' || prog === 'chdir') && /^\/d$/i.test(rest[0]!.text)) ||
      /^-(?:literal)?path$/i.test(rest[0]!.text))
  ) {
    rawDir = rest[1]!.text
  }
  if (!rawDir || rawDir.startsWith('-') || /^~|^[\\/]{2}|[*?[\]]/.test(rawDir)) {
    return null
  }
  const slashed = rawDir.replaceAll('\\', '/')
  const isAbs = slashed.startsWith('/') || /^[a-z]:\//i.test(slashed)
  const resolved = posix.normalize(
    isAbs ? slashed : currentCwd ? `${currentCwd.replaceAll('\\', '/')}/${slashed}` : slashed
  )
  return isInsideLookFolders(resolved, dirs, externalOnlySet, { platform }) ? resolved : null
}
