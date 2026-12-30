// Resolves single-quoted whole-file shell writes into `write_file` targets strictly inside the employee's own folder.
import {
  type DirectReadScope,
  isEmployeeHome,
  isPlainEmployeeFile
} from '../pelago-direct/pelago-direct-plain-read'
import { pathInFolders } from './employee-shell-looks'
import {
  parseSingleQuotedShellFileWrite,
  type ParsedShellFileWrite
} from './employee-shell-file-write-parse'

export { parseSingleQuotedShellFileWrite, type ParsedShellFileWrite }

export type ResolvedOwnShellFileWrite = {
  /** Normalized absolute path inside the employee's own working folder. */
  path: string
  /** Optional trailing command after the write. */
  restCommand?: string
}

/** Identity and core memory files that must never be silently overwritten through a shell shortcut. */
const EMPLOYEE_IDENTITY_FILE_RE = /(?:^|[\\/])(?:bot\.json|(?:soul|agents|claude|memory|user)\.md)$/i

/** Resolves a single-quoted shell file write ONLY when it targets a plain non-identity file inside the employee's own folder. */
export function resolveOwnShellFileWrite(
  command: string,
  cwd: string | undefined,
  scope: DirectReadScope & { isIsolatedStep?: boolean; platform?: NodeJS.Platform }
): ResolvedOwnShellFileWrite | null {
  if (
    scope.actsForOwner !== true ||
    scope.isIsolatedStep === true ||
    !scope.launchDirectory ||
    !isEmployeeHome(scope.launchDirectory)
  ) {
    return null
  }
  const parsed = parseSingleQuotedShellFileWrite(command)
  if (!parsed || /[\\/]$/.test(parsed.path)) {
    return null
  }
  // PowerShell `@'...'@` is NOT a here-string in POSIX shells; single quotes inside the body break out as Bash code.
  if (parsed.style === 'powershell' && scope.platform !== undefined && scope.platform !== 'win32') {
    return null
  }
  const ownOnly = [scope.launchDirectory]
  const baseFolder = pathInFolders(cwd ?? '.', scope.launchDirectory, ownOnly)
  if (baseFolder === null) {
    return null
  }
  const resolvedPath = pathInFolders(parsed.path, baseFolder, ownOnly)
  if (
    resolvedPath === null ||
    resolvedPath.toLowerCase() === pathInFolders('.', scope.launchDirectory, ownOnly)?.toLowerCase()
  ) {
    return null
  }
  if (
    EMPLOYEE_IDENTITY_FILE_RE.test(resolvedPath.replace(/[. ]+$/, '')) ||
    !isPlainEmployeeFile(resolvedPath, { launchDirectory: scope.launchDirectory, actsForOwner: true })
  ) {
    return null
  }
  return {
    path: resolvedPath,
    ...(parsed.restCommand ? { restCommand: parsed.restCommand } : {})
  }
}
