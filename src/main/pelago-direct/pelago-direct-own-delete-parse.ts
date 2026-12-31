// Shared strict parser for plain own-home file deletes (`Remove-Item -LiteralPath "a","b" -Force`)
// optionally followed by read-only directory listing or `Write-Output "... $(Test-Path '<own-file>')"`.
// Used identically by Pelago Direct (redirects to delete_file), Antigravity, and Codex (snapshot + run).
import { lstatSync, realpathSync } from 'node:fs'
import { posix } from 'node:path'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { withReadableDrivePaths } from './pelago-direct-command-quotes'
import { tokenizeStrictSingleCommand } from './pelago-direct-command-tokenizer'
import { pathInFolders } from './pelago-direct-path-in-folders'
import {
  type DirectReadScope,
  hasUnsafeWindowsSegment,
  isEmployeeHome,
  isProtectedDirectRead,
  readableFolders
} from './pelago-direct-plain-read'
import { isSensitiveWorkspaceSecretPath } from './pelago-direct-tool-registry'

const DELETE_PROGS = new Set(['rm', 'del', 'erase', 'unlink', 'remove-item'])
const DELETE_BOOL_FLAGS = new Set(['-f', '-v', '-fv', '-vf', '--force', '-force', '/f', '/q'])
const DELETE_PATH_FLAGS = new Set(['-path', '-literalpath'])
const DELETE_ERROR_FLAGS = new Set(['-erroraction', '-ea'])
const ERROR_ACTION_VALUES = new Set(['silentlycontinue', 'ignore', 'stop', 'continue'])
const KEPT_OWN_RE = /^(?:(?:soul|agents|claude|memory|user)\.md|bot\.json|memory(?:\/.*)?)$/i

const WRITE_OUTPUT_TEST_PATH_RE =
  /^write-output[ \t]+"([^"`$<>|;&\r\n]{0,120})\$\([ \t]*test-path(?:[ \t]+-(?:literalpath|path))?[ \t]+'([^'\r\n]{1,400})'[ \t]*\)([^"`$<>|;&\r\n]{0,120})"$/i

export type ParsedOwnDeleteChain = {
  files: string[]
  opens: string[]
}

/** True ONLY for an ordinary regular-path candidate strictly inside the employee's OWN home folder (never `_shared`). */
export function isPlainOwnHomeFile(rawPath: string, scope: DirectReadScope): boolean {
  if (scope.actsForOwner === false || !scope.launchDirectory || !isEmployeeHome(scope.launchDirectory)) {
    return false
  }
  if (rawPath !== rawPath.trim() || /^[\\/]{2}/.test(rawPath)) {
    return false
  }
  const home = posix.normalize(scope.launchDirectory.trim().replaceAll('\\', '/')).replace(/\/+$/, '')
  const slashed = posix.normalize(rawPath.trim().replaceAll('\\', '/')).replace(/\/+$/, '')
  const isAbs = slashed.startsWith('/') || /^[a-z]:\//i.test(slashed)
  const rel = isAbs
    ? slashed.toLowerCase().startsWith(`${home.toLowerCase()}/`)
      ? slashed.slice(home.length + 1)
      : null
    : slashed
  if (!rel || rel === '.' || rel === '..' || rel.includes(':')) {
    return false
  }
  if (rel.split('/').some((seg) => seg === '..' || seg.trim().startsWith('.'))) {
    return false
  }
  if (hasUnsafeWindowsSegment(rel) || KEPT_OWN_RE.test(rel) || isSensitiveWorkspaceSecretPath(rel)) {
    return false
  }
  return true
}

/** Rejects existing symlinks or directories inside `home`; allows missing files (already deleted / idempotent). */
function isSafeExistingOwnRegularFileSync(resolvedPosix: string, homePosix: string): boolean {
  const normHome = posix.normalize(homePosix).replace(/\/+$/, '')
  const normPath = posix.normalize(resolvedPosix).replace(/\/+$/, '')
  if (!normPath.toLowerCase().startsWith(`${normHome.toLowerCase()}/`)) {
    return false
  }
  const rel = normPath.slice(normHome.length + 1)
  let cur = normHome
  const segs = rel.split('/').filter(Boolean)
  for (let i = 0; i < segs.length; i += 1) {
    cur = `${cur}/${segs[i]!}`
    try {
      const st = lstatSync(windowsFsPath(cur))
      if (st.isSymbolicLink()) {
        return false
      }
      if (i < segs.length - 1 ? !st.isDirectory() : !st.isFile()) {
        return false
      }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | null)?.code
      if (code === 'ENOENT') {
        return true
      }
      return false
    }
  }
  try {
    const realHome = posix.normalize(realpathSync(windowsFsPath(normHome)).replaceAll('\\', '/')).replace(/\/+$/, '')
    const realFile = posix.normalize(realpathSync(windowsFsPath(normPath)).replaceAll('\\', '/')).replace(/\/+$/, '')
    return realFile.toLowerCase().startsWith(`${realHome.toLowerCase()}/`)
  } catch {
    return true
  }
}

/** Splits top-level `;` and `&&` outside single/double quotes; returns null on unclosed quotes, newlines, or backticks. */
function splitDeleteChain(command: string): string[] | null {
  if (!command || /[\r\n\x60]/.test(command)) {
    return null
  }
  const parts: string[] = []
  let start = 0
  let quote: "'" | '"' | null = null
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i]!
    if (quote !== null) {
      if (ch === quote) {
        quote = null
      }
      continue
    }
    if (ch === "'" || ch === '"') {
      quote = ch
      continue
    }
    if (ch === ';') {
      parts.push(command.slice(start, i).trim())
      start = i + 1
    } else if (ch === '&' && command[i + 1] === '&') {
      parts.push(command.slice(start, i).trim())
      start = i + 2
      i += 1
    }
  }
  if (quote !== null) {
    return null
  }
  parts.push(command.slice(start).trim())
  return parts.some((p) => p === '') ? null : parts
}

/** Parses one standalone delete command strictly targeting plain own-home files. */
export function parseSingleOwnPlainDelete(
  part: string,
  cwd: string | undefined,
  scope: DirectReadScope
): string[] | null {
  if (scope.actsForOwner !== true || !scope.launchDirectory || !isEmployeeHome(scope.launchDirectory)) {
    return null
  }
  const trimmed = part.trim()
  if (!trimmed || /[*?[\]$%<>|&\r\n\x60]/.test(trimmed)) {
    return null
  }
  const tokens = tokenizeStrictSingleCommand(withReadableDrivePaths(trimmed), {
    allowQuotedCommaLists: true
  })
  if (!tokens || tokens.length < 2 || tokens[0]!.wasQuoted) {
    return null
  }
  const program = tokens[0]!.text.toLowerCase().replace(/\.exe$/, '')
  if (!DELETE_PROGS.has(program)) {
    return null
  }
  const pathWords: string[] = []
  let endOfFlags = false
  let afterPathFlag = false
  for (let i = 1; i < tokens.length; i += 1) {
    const tok = tokens[i]!
    const low = tok.text.toLowerCase()
    if (!endOfFlags && !tok.wasQuoted) {
      if (tok.text === '--') {
        endOfFlags = true
        afterPathFlag = false
        continue
      }
      if (DELETE_BOOL_FLAGS.has(low)) {
        afterPathFlag = false
        continue
      }
      if (DELETE_PATH_FLAGS.has(low)) {
        if (i + 1 >= tokens.length) {
          return null
        }
        afterPathFlag = true
        continue
      }
      if (DELETE_ERROR_FLAGS.has(low)) {
        const next = tokens[i + 1]
        if (!next || next.wasQuoted || !ERROR_ACTION_VALUES.has(next.text.toLowerCase())) {
          return null
        }
        afterPathFlag = false
        i += 1
        continue
      }
      if (tok.text.startsWith('-') || /^\/[a-z]$/i.test(tok.text)) {
        return null
      }
    }
    if (!endOfFlags && !afterPathFlag && tok.text.startsWith('-')) {
      return null
    }
    if ((!tok.wasQuoted && tok.text.includes(',')) || tok.text.startsWith('~') || /(?:^|[\\/])\.\.(?:$|[\\/])/.test(tok.text)) {
      return null
    }
    afterPathFlag = false
    pathWords.push(tok.text)
  }
  if (pathWords.length === 0) {
    return null
  }
  const home = posix.normalize(scope.launchDirectory.trim().replaceAll('\\', '/')).replace(/\/+$/, '')
  const folder = pathInFolders(cwd ?? '.', scope.launchDirectory, [scope.launchDirectory])
  if (folder === null) {
    return null
  }
  const resolved: string[] = []
  for (const word of pathWords) {
    const abs = pathInFolders(word, folder, [scope.launchDirectory])
    if (
      abs === null ||
      !isPlainOwnHomeFile(abs, scope) ||
      !isSafeExistingOwnRegularFileSync(abs, home)
    ) {
      return null
    }
    resolved.push(abs)
  }
  return resolved
}

/** Recognizes `Write-Output "label: $(Test-Path '<own-or-readable-file>')"` with zero extra expansion. */
function parseWriteOutputTestPathProbe(
  part: string,
  cwd: string | undefined,
  scope: DirectReadScope
): string | null {
  const m = WRITE_OUTPUT_TEST_PATH_RE.exec(part.trim())
  if (!m || !scope.launchDirectory) {
    return null
  }
  const rawTarget = m[2]!.trim()
  if (!rawTarget || /[*?$%`<>|;&\r\n]/.test(rawTarget) || /(?:^|[\\/])\.\.(?:$|[\\/])/.test(rawTarget)) {
    return null
  }
  const allowed = [scope.launchDirectory, ...readableFolders(scope)].filter(Boolean)
  const folder = pathInFolders(cwd ?? '.', scope.launchDirectory, allowed)
  if (!folder) {
    return null
  }
  const resolved = pathInFolders(rawTarget, folder, allowed)
  return resolved && !isProtectedDirectRead(resolved, scope) ? resolved : null
}

/**
 * Parses a plain own-home file delete command optionally followed by read-only listing or
 * `Write-Output "... $(Test-Path '<own-file>')"`. Returns null if ANY target or tail segment is unsafe.
 */
export function parseOwnPlainFileDeleteChain(
  command: string,
  cwd: string | undefined,
  scope: DirectReadScope,
  checkReadOnlyTail?: (part: string, cwd: string | undefined, scope: DirectReadScope) => string[] | null
): ParsedOwnDeleteChain | null {
  const parts = splitDeleteChain(command.trim())
  if (!parts || parts.length === 0) {
    return null
  }
  const files = parseSingleOwnPlainDelete(parts[0]!, cwd, scope)
  if (!files || files.length === 0) {
    return null
  }
  const opens: string[] = []
  for (let i = 1; i < parts.length; i += 1) {
    const tail = parts[i]!
    const probe = parseWriteOutputTestPathProbe(tail, cwd, scope)
    if (probe !== null) {
      opens.push(probe)
      continue
    }
    const looked = checkReadOnlyTail?.(tail, cwd, scope) ?? null
    if (looked !== null) {
      opens.push(...looked)
      continue
    }
    return null
  }
  return { files, opens }
}
