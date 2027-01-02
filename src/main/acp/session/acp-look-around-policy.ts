// Shared read-only policy checks for ACP look-around sessions (permission answering and unasked
// tool-call verification).
import { posix } from 'node:path'
import {
  codexCommandShells,
  LOOK_AROUND_REFUSAL,
  lookAroundShellDecision,
  type ReadOnlySessionMode
} from '../../bots/bot-look-around-policy'
import type { EmployeeAction } from '../../employee-actions/employee-action'
import { pathsStayInside } from '../../employee-actions/employee-action-places'
import {
  pathInFolders,
  shellLook,
  showsFilesOfGit
} from '../../employee-actions/employee-shell-looks'
import { linkPreviewTarget } from '../../link-preview/link-preview-address-guard'
import {
  isProtectedDirectRead,
  type DirectReadScope
} from '../../pelago-direct/pelago-direct-plain-read'
import type { ToolCallUpdate } from '../generated/acp-protocol.generated'
import type { AcpCallFacts } from '../requests/acp-employee-action-reader'

export type LookAroundReadScope = DirectReadScope & { launchDirectory: string }

export type LookAroundActionDecision =
  | { decision: 'allow' }
  | { decision: 'deny'; reason: string }

const GIT_PART_RE = /^git(?:\.exe)?(?:\s|$)/i
const HARMLESS_STDERR_REDIRECT_RE = /\s2>(?:&1|\/dev\/null|\$null)(?=\s|\||$)/g

export function isAcpLookAround(launch: {
  readOnly?: ReadOnlySessionMode
  toolFree?: unknown
}): boolean {
  return launch.readOnly === 'look-around' && !launch.toolFree
}

export function allowedReadFolders(scope: LookAroundReadScope): string[] {
  return [
    scope.launchDirectory,
    ...(scope.writableAllowedDirs ?? []),
    ...(scope.readonlyAllowedDirs ?? []),
    ...(scope.subordinateHomes ?? []),
    ...(scope.sessionTempDirs ?? [])
  ]
}

export function scopeForPlaces(scope: LookAroundReadScope): LookAroundReadScope {
  const readonlyAllowedDirs = [
    ...(scope.readonlyAllowedDirs ?? []),
    ...(scope.subordinateHomes ?? []),
    ...(scope.sessionTempDirs ?? [])
  ]
  return {
    ...scope,
    ...(readonlyAllowedDirs.length > 0 ? { readonlyAllowedDirs } : {})
  }
}

/** A granted folder root (such as `~/.pelago/bots/<id>`) sits under `.pelago` by path, so check root
 *  equality before applying child-path secret matching to avoid blocking `cwd` or `Get-ChildItem .`. */
function isGrantedRootPath(normalizedPath: string, folders: readonly string[]): boolean {
  const target = normalizedPath.toLowerCase()
  return folders.some((folder) => {
    const root = posix.normalize(folder.trim().replaceAll('\\', '/')).replace(/\/+$/, '')
    return root !== '' && target === root.toLowerCase()
  })
}

export function pathAllowedInScope(rawPath: string, scope: LookAroundReadScope): boolean {
  const folders = allowedReadFolders(scope)
  const normalized = pathInFolders(rawPath, scope.launchDirectory, folders)
  if (normalized === null) {
    return false
  }
  return isGrantedRootPath(normalized, folders) || !isProtectedDirectRead(rawPath, scope)
}

export function pathsAllowedSynchronously(
  paths: readonly string[],
  scope: LookAroundReadScope
): boolean {
  return paths.length > 0 && paths.every((rawPath) => pathAllowedInScope(rawPath, scope))
}

export function isPureThinkCall(facts: AcpCallFacts, action: EmployeeAction): boolean {
  if (facts.kind !== 'think' || action.kind !== 'unclear') {
    return false
  }
  if ((facts.locations?.length ?? 0) > 0) {
    return false
  }
  if ((facts.content ?? []).some((entry) => entry.type === 'diff')) {
    return false
  }
  return true
}

/** Built-in web search and public http(s) web fetch only read and the host cannot stop them when
 *  an agent runs them without asking; when they do ask permission, `onPermission` still refuses them. */
export function isUnaskedWebRead(action: EmployeeAction): boolean {
  if (action.kind === 'search') {
    return true
  }
  return action.kind === 'fetch' && linkPreviewTarget(action.url) !== null
}

/** `shellLook` delegates git subcommands to Pelago Direct's reader, which relies on host-appended
 *  negative pathspecs; external look-around commands cannot be rewritten, so every git segment must
 *  still satisfy `lookAroundShellDecision`. */
function gitPartsRespectLookAround(command: string, platform: NodeJS.Platform): boolean {
  if (showsFilesOfGit(command)) {
    return false
  }
  const shells = codexCommandShells(platform)
  for (const rawPart of command.split(/;|&&|\r?\n/)) {
    const view = rawPart.replace(HARMLESS_STDERR_REDIRECT_RE, '').split('|', 1)[0]?.trim() ?? ''
    if (GIT_PART_RE.test(view) && lookAroundShellDecision(view, shells).decision !== 'allow') {
      return false
    }
  }
  return true
}

/** Returns the paths that must still pass `pathsStayInside` when a look-around command is allowed
 *  synchronously, or `null` when the command is refused. */
export function lookAroundCommandSyncPaths(
  action: Extract<EmployeeAction, { kind: 'command' }>,
  scope: LookAroundReadScope,
  platform: NodeJS.Platform = process.platform
): readonly string[] | null {
  if (action.cwd !== undefined && !pathAllowedInScope(action.cwd, scope)) {
    return null
  }
  const cwdPaths = action.cwd !== undefined ? [action.cwd] : []
  if (lookAroundShellDecision(action.command, codexCommandShells(platform)).decision === 'allow') {
    return cwdPaths
  }
  if (!gitPartsRespectLookAround(action.command, platform)) {
    return null
  }
  // Native Pelago Direct employees have built-in list_files/read_file; ACP agents on Windows use
  // Get-ChildItem/ls/type, so allow the same folder-inspection subset vetted by `shellLook`.
  const lookPaths = shellLook(action.command, action.cwd, {
    ...scope,
    platform,
    readOnlyMode: 'look-around'
  })
  if (lookPaths === null) {
    return null
  }
  if (!lookPaths.every((rawPath) => pathAllowedInScope(rawPath, scope))) {
    return null
  }
  return [...cwdPaths, ...lookPaths]
}

/** Evaluates a parsed ACP employee action against look-around's shared read-only policy. */
export async function evaluateLookAroundAction(
  action: EmployeeAction,
  scope: LookAroundReadScope,
  platform: NodeJS.Platform = process.platform
): Promise<LookAroundActionDecision> {
  const places = scopeForPlaces(scope)
  switch (action.kind) {
    case 'command': {
      const pathsToCheck = lookAroundCommandSyncPaths(action, scope, platform)
      if (pathsToCheck === null) {
        return { decision: 'deny', reason: LOOK_AROUND_REFUSAL }
      }
      if (pathsToCheck.length > 0 && !(await pathsStayInside(pathsToCheck, 'read', places))) {
        return { decision: 'deny', reason: LOOK_AROUND_REFUSAL }
      }
      return { decision: 'allow' }
    }
    case 'read': {
      if (
        !pathsAllowedSynchronously(action.paths, scope) ||
        !(await pathsStayInside(action.paths, 'read', places))
      ) {
        return { decision: 'deny', reason: LOOK_AROUND_REFUSAL }
      }
      return { decision: 'allow' }
    }
    case 'several': {
      if (action.actions.length === 0) {
        return { decision: 'deny', reason: LOOK_AROUND_REFUSAL }
      }
      for (const part of action.actions) {
        const partDecision = await evaluateLookAroundAction(part, scope, platform)
        if (partDecision.decision !== 'allow') {
          return { decision: 'deny', reason: LOOK_AROUND_REFUSAL }
        }
      }
      return { decision: 'allow' }
    }
    default:
      // Writes, deletes, web fetch/search, MCP tools and unrecognized actions are always refused.
      return { decision: 'deny', reason: LOOK_AROUND_REFUSAL }
  }
}

function hasNonEmptyValue(value: unknown): boolean {
  if (value === undefined || value === null) {
    return false
  }
  if (typeof value === 'string') {
    return value.trim().length > 0
  }
  if (Array.isArray(value)) {
    return value.some(hasNonEmptyValue)
  }
  if (typeof value === 'object') {
    return Object.values(value as Record<string, unknown>).some(hasNonEmptyValue)
  }
  return true
}

/** True when a non-pending, non-failed update carries actual execution output (ignoring preview
 *  edit diffs sent before permission is answered). */
export function hasToolOutput(
  update: Pick<ToolCallUpdate, 'status' | 'rawOutput' | 'content'>
): boolean {
  if (update.status === 'failed' || update.status === 'pending') {
    return false
  }
  if (hasNonEmptyValue(update.rawOutput)) {
    return true
  }
  return (update.content ?? []).some((entry) => {
    if (entry.type === 'terminal') {
      return true
    }
    if (entry.type !== 'content') {
      return false
    }
    return entry.content.type === 'text' ? entry.content.text.trim().length > 0 : true
  })
}
