// Which files are an employee's ordinary working files, and which reads need the owner's approval. Employee homes and the company's shared folders all sit under
// `.orca/bots`, so by path alone every file in them looks like a protected `.orca` file.
import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, posix, resolve } from 'node:path'
import { isStarterSoul } from '../../shared/bot-soul'
import type { ExternalWriteScope } from '../bots/owner-named-places/owner-named-write-policy'
import { isSecretWorkFile } from './pelago-direct-database-names'
import { isSensitiveWorkspaceSecretPath } from './pelago-direct-tool-registry'

const BOT_HOME_ROOT_RE = /(?:^|\/)\.orca\/bots\/[^/]+$/i
/** Read-only grants also list whole registered projects, so only the company's own folders count here. */
const SHARED_READONLY_FOLDER_RE =
  /(?:^|\/)\.orca\/bots\/(?:_shared\/(?:deliverables|exports|skills)|_departments\/[^/]+\/deliverables)(?:\/[^/]+)*$/i

export type DirectReadScope = {
  /** The session's workspace root. */
  launchDirectory?: string
  /** The employee whose session it is. */
  botId?: string
  /** The engine they work on. */
  agent?: string
  /** False for external triggers, which keep the full path rules. */
  actsForOwner?: boolean
  /** Folders the host granted this session for reading only. */
  readonlyAllowedDirs?: readonly string[]
  /** Exact canonical regular file paths granted for reading only (e.g. attachments, owner-named files). */
  readonlyAllowedFiles?: readonly string[]
  /** Homes of the employees below a manager, granted for reading only. They are listed here by the host and
   *  never told by their path: the same folder may also be granted as somebody's project. */
  subordinateHomes?: readonly string[]
  /** Shared deliverable folders, where the session already writes without asking. */
  writableAllowedDirs?: readonly string[]
  /** Owner-named & chat-approved external write places (strictly separate from `writableAllowedDirs`). */
  externalWriteScope?: ExternalWriteScope
  /** Owner-registered local projects and their worktrees (live from host, never employee-supplied). */
  registeredProjectDirs?: readonly string[]
  /** Per-conversation scratch folders granted only to this engine turn (e.g. Antigravity's scratch dir). */
  sessionTempDirs?: readonly string[]
  /** True when host records prove `targetSessionId` is this employee's own session or same-matter sub-agent. */
  canReadOwnAgentSession?: (targetSessionId: string) => boolean
}

/** Extracts the shared `DirectReadScope` fields from a larger runtime/dispatch context. */
export function pickDirectReadScope(ctx: DirectReadScope): DirectReadScope {
  return {
    launchDirectory: ctx.launchDirectory,
    botId: ctx.botId,
    agent: ctx.agent,
    actsForOwner: ctx.actsForOwner,
    readonlyAllowedDirs: ctx.readonlyAllowedDirs,
    readonlyAllowedFiles: ctx.readonlyAllowedFiles,
    subordinateHomes: ctx.subordinateHomes,
    writableAllowedDirs: ctx.writableAllowedDirs,
    externalWriteScope: ctx.externalWriteScope,
    registeredProjectDirs: ctx.registeredProjectDirs,
    sessionTempDirs: ctx.sessionTempDirs,
    canReadOwnAgentSession: ctx.canReadOwnAgentSession
  }
}

function posixPath(raw: string): string {
  return posix.normalize(raw.trim().replaceAll('\\', '/')).replace(/\/+$/, '')
}

const isAbsolutePath = (path: string): boolean => path.startsWith('/') || /^[a-z]:\//i.test(path)

function relativeInside(path: string, folder: string): string | null {
  return isAbsolutePath(folder) && path.toLowerCase().startsWith(`${folder.toLowerCase()}/`)
    ? path.slice(folder.length + 1)
    : null
}

/** True for an employee's own working folder, as opposed to a project or a coding worktree. */
export function isEmployeeHome(folder: string | undefined): boolean {
  const home = folder ? posixPath(folder) : ''
  return isAbsolutePath(home) && BOT_HOME_ROOT_RE.test(home)
}

/** The shared company folders this session may read; none for external triggers. */
export function sharedReadFolders(scope: DirectReadScope): string[] {
  if (scope.actsForOwner === false) {
    return []
  }
  return [
    ...(scope.writableAllowedDirs ?? []).map(posixPath),
    ...(scope.readonlyAllowedDirs ?? [])
      .map(posixPath)
      .filter((folder) => SHARED_READONLY_FOLDER_RE.test(folder))
  ]
}

/** A folder of the company, as opposed to somebody's project that is granted for reading. */
export const isCompanySharedFolder = (folder: string): boolean => SHARED_READONLY_FOLDER_RE.test(posixPath(folder))

/** All folders whose ordinary files this session may read without asking: the shared ones and, for a manager,
 *  the homes of the employees below them. Changing anything in those homes is another matter. */
export function readableFolders(scope: DirectReadScope): string[] {
  return scope.actsForOwner === false
    ? []
    : [
        ...sharedReadFolders(scope),
        ...(scope.subordinateHomes ?? []).map(posixPath),
        ...(scope.sessionTempDirs ?? []).map(posixPath)
      ]
}

/** All readable directories for read-only looks, including registered projects and owner-named folders. */
export function allLookFolders(scope: DirectReadScope): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  const candidates =
    scope.actsForOwner === false
      ? [scope.launchDirectory ?? '']
      : [
          scope.launchDirectory ?? '',
          ...readableFolders(scope),
          ...(scope.readonlyAllowedDirs ?? [])
        ]
  for (const raw of candidates) {
    const clean = raw ? posixPath(raw) : ''
    const key = clean.toLowerCase()
    if (clean && !seen.has(key)) {
      seen.add(key)
      out.push(clean)
    }
  }
  return out
}

/** Returns the normalized path when `rawPath` exactly matches a non-sensitive entry in `readonlyAllowedFiles`. */
export function pathMatchesAllowedFile(rawPath: string, scope: DirectReadScope): string | null {
  if (
    scope.actsForOwner === false ||
    !scope.readonlyAllowedFiles?.length ||
    rawPath !== rawPath.trim() ||
    UNC_PREFIX_RE.test(rawPath) ||
    /(?:^|[\\/])\.\.(?:$|[\\/])/.test(rawPath)
  ) {
    return null
  }
  const withoutDrive = rawPath.replace(/^[a-z]:(?=[\\/])/i, '')
  if (withoutDrive.includes(':') || hasUnsafeWindowsSegment(withoutDrive.replace(/[\\/]+$/, ''))) {
    return null
  }
  const path = posixPath(rawPath)
  if (!isAbsolutePath(path) || isSensitiveWorkspaceSecretPath(path)) {
    return null
  }
  const lower = path.toLowerCase()
  for (const allowed of scope.readonlyAllowedFiles) {
    if (!allowed) {
      continue
    }
    const allowedNorm = posixPath(allowed)
    if (isAbsolutePath(allowedNorm) && allowedNorm.toLowerCase() === lower) {
      return path
    }
  }
  return null
}

const UNC_PREFIX_RE = /^[\\/]{2}/
const RESERVED_WIN_DEVICE_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i

/** Windows also opens `.env` as `ENV~1`, so such a name says nothing about the file behind it. */
export function hasShortNameSegment(path: string): boolean {
  return path.split('/').some((segment) => /^[^~]{0,6}~\d/.test(segment))
}

/** True when any path segment uses Windows reserved device names, trailing dots/spaces, or 8.3 short names. */
export function hasUnsafeWindowsSegment(path: string): boolean {
  return path
    .replaceAll('\\', '/')
    .split('/')
    .some((segment) => {
      if (!segment || segment === '.') {
        return false
      }
      if (/[. ]$/.test(segment)) {
        return true
      }
      return RESERVED_WIN_DEVICE_RE.test(segment.trim()) || /^[^~]{0,6}~\d/.test(segment)
    })
}

/** The path relative to the employee's own home, or to one of `folders`; null when elsewhere. */
function grantedRelativePath(
  rawPath: string,
  scope: DirectReadScope,
  folders: readonly string[]
): string | null {
  if (rawPath !== rawPath.trim() || UNC_PREFIX_RE.test(rawPath)) {
    return null
  }
  const path = posixPath(rawPath)
  const home = scope.launchDirectory ? posixPath(scope.launchDirectory) : ''
  if (isEmployeeHome(home)) {
    const inHome = isAbsolutePath(path) ? relativeInside(path, home) : path
    if (inHome !== null) {
      return inHome
    }
  }
  for (const folder of folders) {
    const inFolder = relativeInside(path, folder)
    if (inFolder !== null) {
      return inFolder
    }
  }
  return null
}

/** An ordinary file in the employee's own home or a shared company folder: no dot-file or dot-folder on the
 *  way, no short name, and no secret name. */
export function isPlainEmployeeFile(rawPath: string, scope: DirectReadScope): boolean {
  return isPlainFileIn(rawPath, scope, sharedReadFolders(scope))
}

/** The same for reading, where a manager's look into the homes below them counts too. */
export function isPlainReadableFile(rawPath: string, scope: DirectReadScope): boolean {
  return isPlainFileIn(rawPath, scope, readableFolders(scope))
}

/** Ordinary file path allowed in Pelago CLI file flags: own home, writable shared folders, and (for reading)
 *  this conversation's own temporary scratch folder. */
export function isPlainCommandFilePath(
  rawPath: string,
  scope: DirectReadScope,
  mode: 'read' | 'write' = 'read'
): boolean {
  const folders =
    scope.actsForOwner === false
      ? []
      : [
          ...(scope.writableAllowedDirs ?? []).map(posixPath),
          ...(mode === 'read' ? (scope.sessionTempDirs ?? []).map(posixPath) : [])
        ]
  return isPlainFileIn(rawPath, scope, folders)
}

/** Ordinary file path allowed for `pelago bot doc read --file`: own home, worktree, shared company
 *  folders, subordinate homes, conversation scratch, and registered read-only projects. */
export function isPlainReadOnlyCommandPath(rawPath: string, scope: DirectReadScope): boolean {
  if (scope.actsForOwner !== true || rawPath !== rawPath.trim() || UNC_PREFIX_RE.test(rawPath)) {
    return false
  }
  if (isPlainReadableFile(rawPath, scope) || pathMatchesAllowedFile(rawPath, scope) !== null) {
    return true
  }
  if (isProtectedDirectRead(rawPath, scope)) {
    return false
  }
  const path = posixPath(rawPath)
  const home = scope.launchDirectory ? posixPath(scope.launchDirectory) : ''
  let rel: string | null = null
  if (home && isAbsolutePath(home) && !isEmployeeHome(home)) {
    rel = isAbsolutePath(path) ? relativeInside(path, home) : path
  }
  if (rel === null) {
    for (const folder of (scope.readonlyAllowedDirs ?? []).map(posixPath)) {
      const candidate = relativeInside(path, folder)
      if (candidate !== null) {
        rel = candidate
        break
      }
    }
  }
  return (
    rel !== null &&
    rel !== '' &&
    !rel.split('/').some((segment) => segment === '..' || segment.trim().startsWith('.')) &&
    !hasUnsafeWindowsSegment(rel) &&
    !rel.includes(':') &&
    !isSensitiveWorkspaceSecretPath(rel)
  )
}

function isPlainFileIn(
  rawPath: string,
  scope: DirectReadScope,
  folders: readonly string[]
): boolean {
  if (scope.actsForOwner === false) {
    return false
  }
  const relative = grantedRelativePath(rawPath, scope, folders)
  return (
    relative !== null &&
    relative !== '' &&
    !relative.split('/').some((segment) => segment.trim().startsWith('.')) &&
    !hasUnsafeWindowsSegment(relative) &&
    // `server.pem::$DATA` opens `server.pem`.
    !relative.includes(':') &&
    !isSecretWorkFile(relative)
  )
}

/** True when a link inside a shared folder's path leads to a secret or to somebody's own files. */
export function isSecretBehindLink(realPath: string): boolean {
  const path = posixPath(realPath)
  const inCompany = /\/\.orca\/bots\/(.+)$/i.exec(path)?.[1]
  return inCompany === undefined
    ? isSensitiveWorkspaceSecretPath(path)
    : !/^_(?:shared|departments)\//i.test(inCompany) || isSecretWorkFile(inCompany)
}

/** An ordinary file of an employee working for the owner in their own home, not in a coding worktree. */
export function isOwnWorkingFile(
  rawPath: string,
  scope: DirectReadScope & { isBotSession?: boolean; isStructuredWorkerSession?: boolean }
): boolean {
  return (
    scope.isBotSession === true &&
    scope.isStructuredWorkerSession !== true &&
    scope.actsForOwner === true &&
    isPlainEmployeeFile(rawPath, scope)
  )
}

const OWN_RULES_FILE_RE = /(?:^|[\\/])(?:bot\.json|(?:soul|agents|claude)\.md)$/i

/** Whether the path is a new employee's SOUL.md with nothing but Pelago's starter line in it. The rules of the first
 *  day tell them to fill it in, so the first text is no change to who they are. */
function isUnwrittenSoul(rawPath: string, { launchDirectory }: DirectReadScope): boolean {
  if (!launchDirectory || !/(?:^|[\\/])soul\.md$/i.test(rawPath.trim())) {
    return false
  }
  const path = resolve(launchDirectory, rawPath.trim())
  if (dirname(path) !== resolve(launchDirectory)) {
    return false
  }
  try {
    const info = lstatSync(path)
    if (info.isSymbolicLink() || !info.isFile()) {
      return false
    }
    if (dirname(realpathSync(path)) !== realpathSync(launchDirectory)) {
      return false
    }
    return isStarterSoul(readFileSync(path, 'utf8'))
  } catch {
    return false
  }
}

/** What an employee may write without asking whatever their permission is: their notes, their memory and
 *  their work, but not the files that say who they are and what they may do. */
export function isOwnFreeWrite(
  rawPath: string,
  scope: DirectReadScope & { isBotSession?: boolean; isStructuredWorkerSession?: boolean }
): boolean {
  const trimmed = rawPath.trim().replace(/[. ]+$/, '')
  return (
    isOwnWorkingFile(rawPath, scope) &&
    (!OWN_RULES_FILE_RE.test(trimmed) || isUnwrittenSoul(rawPath, scope))
  )
}

/** Without a scope this is the plain path rule. */
export function isProtectedDirectRead(rawPath: string, scope: DirectReadScope = {}): boolean {
  return isSensitiveWorkspaceSecretPath(rawPath) && !isPlainReadableFile(rawPath, scope)
}

/** True for a place where a command or a change needs an answer of its own, also when reading there is fine. */
export function isProtectedPlace(rawPath: string, scope: DirectReadScope): boolean {
  const scratch = scope.actsForOwner === false ? [] : (scope.sessionTempDirs ?? []).map(posixPath)
  return (
    isSensitiveWorkspaceSecretPath(rawPath) &&
    !isPlainEmployeeFile(rawPath, scope) &&
    // The chat's own temporary folder lies in Pelago's data folder, which is protected as a whole.
    !(scratch.length > 0 && isPlainFileIn(rawPath, scope, scratch))
  )
}
