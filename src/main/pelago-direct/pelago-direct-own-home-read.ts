// Which reads need the owner's approval. An employee's home sits at `.orca/bots/<folder>`, so by path alone
// every file it owns looks like a protected `.orca` file, its own profile and notes included.
import { posix } from 'node:path'
import { isSensitiveWorkspaceSecretPath } from './pelago-direct-tool-registry'

const BOT_HOME_ROOT_RE = /(?:^|\/)\.orca\/bots\/[^/]+$/i

export type DirectReadScope = {
  /** The session's workspace root. */
  launchDirectory?: string
  /** False for external triggers, which keep the full path rules. */
  actsForOwner?: boolean
}

function posixPath(raw: string): string {
  return posix.normalize(raw.trim().replaceAll('\\', '/')).replace(/\/+$/, '')
}

function isAbsolutePath(path: string): boolean {
  return path.startsWith('/') || /^[a-z]:\//i.test(path)
}

/** The path inside the session's own employee home; null when it is elsewhere or the session has no such home. */
function ownHomeRelativePath(rawPath: string, launchDirectory: string | undefined): string | null {
  const home = launchDirectory ? posixPath(launchDirectory) : ''
  if (!isAbsolutePath(home) || !BOT_HOME_ROOT_RE.test(home)) {
    return null
  }
  const path = posixPath(rawPath)
  const relative = !isAbsolutePath(path)
    ? path
    : path.toLowerCase().startsWith(`${home.toLowerCase()}/`)
      ? path.slice(home.length + 1)
      : null
  return relative === null || relative === '' || relative.split('/').includes('..')
    ? null
    : relative
}

/** An ordinary file in the employee's own home: no dot-file or dot-folder on the way, and no secret name. */
export function isPlainOwnHomeRead(rawPath: string, scope: DirectReadScope): boolean {
  if (scope.actsForOwner === false) {
    return false
  }
  const relative = ownHomeRelativePath(rawPath, scope.launchDirectory)
  return (
    relative !== null &&
    !relative.split('/').some((segment) => segment.trim().startsWith('.')) &&
    !isSensitiveWorkspaceSecretPath(relative)
  )
}

/** Without a scope this is the plain path rule. */
export function isProtectedDirectRead(rawPath: string, scope: DirectReadScope = {}): boolean {
  return isSensitiveWorkspaceSecretPath(rawPath) && !isPlainOwnHomeRead(rawPath, scope)
}
