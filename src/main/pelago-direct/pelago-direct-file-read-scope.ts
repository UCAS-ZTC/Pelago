// Folder-containment and `cd` target helpers for read-only shell command redirection.
import { posix } from 'node:path'
import { withReadableDrivePaths } from './pelago-direct-command-quotes'
import { tokenizeStrictSingleCommand } from './pelago-direct-command-tokenizer'
import {
  allLookFolders,
  type DirectReadScope,
  hasUnsafeWindowsSegment
} from './pelago-direct-plain-read'
import { hasSensitiveExternalRelativePath } from './pelago-direct-readonly-allowlist'

export function isInsideLookFolders(
  arg: string,
  folders: readonly string[],
  externalOnlySet?: ReadonlySet<string>
): boolean {
  const path = posix.normalize(arg)
  if (path.split('/').includes('..') || /^[\\/]{2}/.test(arg)) {
    return false
  }
  const withoutDrive = path.replace(/^[a-z]:(?=\/)/i, '')
  if (withoutDrive.includes(':') || hasUnsafeWindowsSegment(withoutDrive.replace(/\/+$/, ''))) {
    return false
  }
  if (!path.startsWith('/') && !/^[a-z]:/i.test(path)) {
    return true
  }
  const folded = path.toLowerCase()
  for (const folder of folders) {
    const root = posix
      .normalize(folder.trim().replaceAll('\\', '/'))
      .replace(/\/+$/, '')
      .toLowerCase()
    if (root !== '' && (folded === root || folded.startsWith(`${root}/`))) {
      if (externalOnlySet?.has(root) && folded.length > root.length) {
        const rel = path.slice(root.length + 1)
        if (hasSensitiveExternalRelativePath(rel)) {
          return false
        }
      }
      return true
    }
  }
  return false
}

export function resolveScopeLookDirs(
  scope: DirectReadScope & { folders: readonly string[] }
): {
  dirs: string[]
  externalOnlySet: Set<string>
} {
  const base = new Set(
    [scope.launchDirectory ?? '', ...scope.folders]
      .filter(Boolean)
      .map((d) => posix.normalize(d.trim().replaceAll('\\', '/')).replace(/\/+$/, '').toLowerCase())
  )
  const dirs: string[] = []
  const seen = new Set<string>()
  const externalOnlySet = new Set<string>()
  for (const raw of [...allLookFolders(scope), ...scope.folders]) {
    const clean = posix.normalize(raw.trim().replaceAll('\\', '/')).replace(/\/+$/, '')
    const key = clean.toLowerCase()
    if (clean && !seen.has(key)) {
      seen.add(key)
      dirs.push(clean)
      if (!base.has(key)) {
        externalOnlySet.add(key)
      }
    }
  }
  return { dirs, externalOnlySet }
}

export function resolveReadableCdTarget(
  view: string,
  currentCwd: string | undefined,
  dirs: readonly string[],
  externalOnlySet: ReadonlySet<string>
): string | null {
  const tokens = tokenizeStrictSingleCommand(withReadableDrivePaths(view))
  if (!tokens || tokens.length < 2 || tokens[0]!.wasQuoted) {
    return null
  }
  const prog = tokens[0]!.text.toLowerCase().replace(/\.exe$/, '')
  if (prog !== 'cd' && prog !== 'set-location') {
    return null
  }
  const rest = tokens.slice(1)
  let rawDir: string | null = null
  if (rest.length === 1) {
    rawDir = rest[0]!.text
  } else if (
    rest.length === 2 &&
    !rest[0]!.wasQuoted &&
    /^-(?:literal)?path$/i.test(rest[0]!.text)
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
  return isInsideLookFolders(resolved, dirs, externalOnlySet) ? resolved : null
}
