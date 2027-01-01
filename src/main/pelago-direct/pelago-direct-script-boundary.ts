// Outside-folder, identity-file, and shell/PowerShell script boundary rules for ordinary work.
import { posix } from 'node:path'
import { isPathWithinFolderCaseAware } from '../bots/pelago-registered-project-filter'
import { isShortSleepCommand } from './pelago-cli-command-check'
import { fileArguments } from './pelago-direct-command-data'
import { programNeedsAnswer } from './pelago-direct-command-programs'
import { reachesProtectedPlace } from './pelago-direct-command-reach'
import { commandReadings, type ShellCommand } from './pelago-direct-command-words'
import { isOrdinaryDatabaseFile } from './pelago-direct-database-names'
import {
  type DirectReadScope,
  allLookFolders,
  hasShortNameSegment,
  hasUnsafeWindowsSegment,
  isEmployeeHome,
  isPlainEmployeeFile,
  isProtectedDirectRead,
  isProtectedPlace,
  pathMatchesAllowedFile
} from './pelago-direct-plain-read'
import { classifyProgramForOrdinaryWork, isOwnOrdinarySqliteDbArg } from './pelago-direct-program-classes'
import { isUnsafeShellSearch } from './pelago-direct-shell-search'
import { SINGLE_APPROVAL_WORDS } from './pelago-direct-single-approval-words'
import { isSensitiveWorkspaceSecretPath } from './pelago-direct-tool-registry'

export type ScriptContentCheckResult = {
  status: 'clean' | 'sensitive' | 'opaque'
  reason?: string
  localImports: string[]
  relativeImports: string[]
  hasDynamicImport: boolean
}

export const EMPLOYEE_IDENTITY_PATH_RE =
  /(?:^|[\\/])(?:bot\.json|(?:soul|agents|claude)\.md)(?:[. ]*)$/i
export const EMPLOYEE_MEMORY_PATH_RE =
  /(?:^|[\\/])(?:(?:memory|user)\.md|memory(?:[\\/].*)?)(?:[. ]*)$/i

const POWERSHELL_SCRIPT_SENSITIVE_PROGRAMS = new Set([
  'ri', 'rm', 'rmdir', 'rd', 'del', 'erase', 'remove-item', 'clc', 'clear-content',
  'iwr', 'irm', 'curl', 'wget', 'invoke-webrequest', 'invoke-restmethod',
  'iex', 'invoke-expression', 'icm', 'invoke-command', 'saps', 'start-process',
  'spps', 'stop-process', 'kill', 'spsv', 'stop-service', 'sasv', 'start-service',
  'sal', 'set-alias', 'nal', 'new-alias', 'sp', 'set-itemproperty', 'rp', 'remove-itemproperty',
  'sjb', 'start-job'
])
const MUTATING_FILE_PROGS = new Set([
  'mv', 'move', 'move-item', 'ren', 'rename-item', 'rni', 'mkdir', 'md', 'new-item', 'ni',
  'touch', 'set-content', 'sc', 'add-content', 'ac', 'out-file', 'tee', 'tee-object', 'chmod'
])
const COPY_FILE_PROGS = new Set(['cp', 'copy', 'copy-item', 'cpi'])
const CHANGE_DIR_PROGS = new Set(['cd', 'chdir', 'pushd', 'sl', 'set-location', 'push-location'])
const POP_DIR_PROGS = new Set(['popd', 'pop-location'])
const OS_ROOT_PREFIX_RE =
  /^\/(?:etc|proc|sys|root|home|Users|var|tmp|private|Library|System|mnt|opt|srv|boot|usr|bin|sbin|dev)(?:$|\/)/i
/** What `2>nul` and `2>$null` write to. */
const NOWHERE_RE = /^(?:nul|\$null|\/dev\/null|&\d)$/i
const URL_SCHEME_RE = /^[a-z][a-z0-9+.-]*:\/\//i

export function normPosixPath(raw: string): string {
  return posix.normalize(raw.trim().replaceAll('\\', '/')).replace(/\/+$/, '')
}

export function isInsideAnyFolder(candidate: string, folders: readonly string[]): boolean {
  return folders.some((folder) => isPathWithinFolderCaseAware(candidate, folder))
}

export function findMatchedRootFolder(resolvedPosix: string, folders: readonly string[]): string | null {
  for (const folder of folders) {
    if (isPathWithinFolderCaseAware(resolvedPosix, folder)) { return folder }
  }
  return null
}

export function writableScopeFolders(scope: DirectReadScope): string[] {
  return [scope.launchDirectory ?? '', ...(scope.writableAllowedDirs ?? [])].filter((dir) => dir.trim() !== '').map(normPosixPath)
}

/** True when `raw` names a secret, identity file, or path outside the employee's allowed folders. */
export function isSensitiveOrOutsidePathText(
  raw: string,
  cwd: string,
  scope: DirectReadScope,
  options: { writeOnly: boolean; strictPathArg: boolean }
): boolean {
  const trimmed = raw.trim()
  if (!trimmed || URL_SCHEME_RE.test(trimmed)) { return false }
  const slashed = trimmed.replaceAll('\\', '/')
  if (slashed === '/dev/null') { return false }
  if (/\s/.test(slashed) && !/^[a-z]:\//i.test(slashed) && !slashed.startsWith('/') && !slashed.includes('..') && !slashed.startsWith('~')) {
    return EMPLOYEE_IDENTITY_PATH_RE.test(slashed)
  }
  if (/^~(?:$|\/)|^\/\//.test(slashed) || hasShortNameSegment(slashed) || EMPLOYEE_IDENTITY_PATH_RE.test(slashed)) { return true }
  if (
    options.writeOnly &&
    (EMPLOYEE_MEMORY_PATH_RE.test(slashed) ||
      /[$%]|::|^\[.*\]/.test(slashed.replace(/^(?:\$pwd|%cd%)\//i, '')))
  ) {
    return true
  }
  const allowed = options.writeOnly ? writableScopeFolders(scope) : allLookFolders(scope)
  const isWinAbs = /^[a-z]:\//i.test(slashed)
  const homeRoot = scope.launchDirectory ? normPosixPath(scope.launchDirectory) : ''
  const homeParent = homeRoot ? posix.dirname(homeRoot) : ''
  // On Windows `/api/orders` is a web address or plain text, never a folder.
  const isPosixAbs =
    slashed.startsWith('/') &&
    (OS_ROOT_PREFIX_RE.test(slashed) ||
      (homeParent.length > 1 && slashed.toLowerCase().startsWith(`${homeParent.toLowerCase()}/`)) ||
      (process.platform !== 'win32' && /^\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+/.test(slashed)))
  const hasParentTraversal = /(?:^|\/)\.\.(?:$|\/)/.test(slashed)

  if (isWinAbs || isPosixAbs) {
    const resolved = normPosixPath(slashed)
    const matchedRoot = findMatchedRootFolder(resolved, allowed)
    if (matchedRoot) {
      const rel = resolved.slice(normPosixPath(matchedRoot).length).replace(/^\/+/, '')
      if (!rel) { return false }
      return options.writeOnly ? isProtectedPlace(resolved, scope) : isProtectedDirectRead(resolved, scope)
    }
    if (isProtectedPlace(resolved, scope)) { return true }
    if (!options.writeOnly && pathMatchesAllowedFile(trimmed, scope) !== null) { return false }
    return true
  }
  if (hasParentTraversal) {
    const resolved = normPosixPath(posix.join(normPosixPath(cwd || homeRoot || '.'), slashed))
    const matchedRoot = findMatchedRootFolder(resolved, allowed)
    if (matchedRoot) {
      const rel = resolved.slice(normPosixPath(matchedRoot).length).replace(/^\/+/, '')
      if (rel && (options.writeOnly ? isProtectedPlace(resolved, scope) : isProtectedDirectRead(resolved, scope))) {
        return true
      }
    } else {
      if (isProtectedPlace(resolved, scope)) { return true }
      if (isEmployeeHome(scope.launchDirectory)) { return true }
    }
  }
  if (options.strictPathArg && hasUnsafeWindowsSegment(slashed.replace(/^[a-z]:/i, ''))) { return true }
  const isOwnDatabase =
    isOrdinaryDatabaseFile(slashed) && isPlainEmployeeFile(posix.join(normPosixPath(cwd || homeRoot || '.'), slashed), scope)
  if (isSensitiveWorkspaceSecretPath(slashed) && !isOwnDatabase) {
    return !(!options.strictPathArg && slashed.toLowerCase() === 'credentials' && !slashed.includes('/'))
  }
  return false
}

/** Checks shell commands for outside-folder escapes, non-writable `git -C` / `cd`, and identity-file access. */
export function checkShellCommandsBoundary(
  commands: readonly ShellCommand[],
  scope: DirectReadScope,
  cwd?: string
): string | null {
  const home = scope.launchDirectory ? normPosixPath(scope.launchDirectory) : ''
  const writable = writableScopeFolders(scope)
  let curDir = cwd
    ? normPosixPath(
        cwd.startsWith('/') || /^[a-z]:\//i.test(cwd.replaceAll('\\', '/'))
          ? cwd
          : posix.join(home, cwd)
      )
    : home
  const stack: string[] = []

  for (const cmd of commands) {
    if (isUnsafeShellSearch(cmd)) { return 'unsafe_wide_search' }
    if ((cmd.program === 'sleep' || cmd.program === 'start-sleep') && !isShortSleepCommand([cmd.program, ...cmd.args].join(' '))) { return 'long_sleep' }
    if (POP_DIR_PROGS.has(cmd.program)) {
      curDir = stack.pop() ?? home
      continue
    }
    if (CHANGE_DIR_PROGS.has(cmd.program)) {
      const target = cmd.args.find((a) => !/^(?:-\w+|\/d)$/i.test(a))
      if (target && /^(?:%cd%|\$pwd)$/i.test(target.trim())) {
        continue
      }
      if (!target || /^[~%]|\$/.test(target)) { return 'outside_folder' }
      const nextDir = normPosixPath(
        target.startsWith('/') || /^[a-z]:\//i.test(target.replaceAll('\\', '/'))
          ? target
          : posix.join(curDir, target)
      )
      if (!isInsideAnyFolder(nextDir, writable)) { return 'outside_folder' }
      stack.push(curDir)
      curDir = nextDir
      continue
    }
    if (cmd.program === 'git') {
      for (let i = 0; i < cmd.args.length; i += 1) {
        if (cmd.args[i] === '-C' && cmd.args[i + 1]) {
          const rawDir = cmd.args[i + 1]!.replaceAll('\\', '/')
          const targetDir = normPosixPath(
            rawDir.startsWith('/') || /^[a-z]:\//i.test(rawDir) ? rawDir : posix.join(curDir, rawDir)
          )
          if (!isInsideAnyFolder(targetDir, writable)) { return 'outside_git_repo' }
          i += 1
        }
      }
    }
    for (const target of cmd.targets) {
      if (NOWHERE_RE.test(target)) { continue }
      if (isSensitiveOrOutsidePathText(target, curDir, scope, { writeOnly: true, strictPathArg: true })) {
        return 'outside_or_protected_redirect'
      }
    }
    // Whether a program is installed says nothing about anybody's files.
    if (cmd.program === 'test-path') { continue }
    const isMut = MUTATING_FILE_PROGS.has(cmd.program)
    const isCopy = COPY_FILE_PROGS.has(cmd.program)
    const fileArgs = fileArguments(cmd).filter((arg) => !arg.startsWith('-') && !/^\/[a-z]$/i.test(arg))
    if (
      (cmd.program === 'mv' ||
        cmd.program === 'move' ||
        cmd.program === 'move-item' ||
        cmd.program === 'ren' ||
        cmd.program === 'rename-item' ||
        cmd.program === 'rni') &&
      fileArgs.length < 2
    ) {
      return 'dynamic_move_target'
    }
    for (let i = 0; i < fileArgs.length; i += 1) {
      // `--data-binary @/a.txt`, `-F file=@/a.txt`: the sign says that a file is meant and is no part of its name.
      const rawArg = cmd.program === 'curl' ? fileArgs[i]!.replace(/^(?:[\w.-]+=)?@(?=.)/, '') : fileArgs[i]!
      const writeOnly = isMut || (isCopy && fileArgs.length >= 2 && i === fileArgs.length - 1)
      // PowerShell comma-joined lists (`'a','b'` -> `a,b`) reach here as one token; validate every item!
      const items = rawArg.split(',').map((p) => p.trim()).filter(Boolean)
      const isList = items.length > 1 && items.every((item) => /^(?:[a-z]:)?[\\/]/i.test(item))
      const parts = items.length > 1 && !isList ? [rawArg, ...items] : items.length === 1 ? [rawArg] : items
      for (const arg of parts) {
        // `HEAD~1` is a revision, no short name of a file.
        if (cmd.program === 'git' && /^[\w./@-]+[~^]\d*$/.test(arg)) { continue }
        if (isOwnOrdinarySqliteDbArg(cmd.program, arg, curDir, scope)) { continue }
        if (isSensitiveOrOutsidePathText(arg, curDir, scope, { writeOnly, strictPathArg: isMut || isCopy })) {
          return 'outside_or_protected_arg'
        }
      }
    }
  }
  return null
}

/** Checks a shell or PowerShell script body (without the 1200-char CLI-card cap). */
export function inspectShellScriptContent(
  source: string,
  cwd: string,
  scope: DirectReadScope,
  isPowerShell: boolean
): ScriptContentCheckResult {
  const rawPlain = source.replace(/["'\x60^\\]/g, '')
  if (SINGLE_APPROVAL_WORDS.some((re) => re.test(source) || re.test(rawPlain))) {
    return { status: 'sensitive', reason: 'shell_script_sensitive_word', localImports: [], relativeImports: [], hasDynamicImport: false }
  }
  const readings = commandReadings(source.trim())
  if (readings.length === 0) {
    return { status: 'opaque', reason: 'shell_script_unparseable', localImports: [], relativeImports: [], hasDynamicImport: false }
  }
  const relativeImports: string[] = []
  let hasDynamicImport = false
  let hasOpaqueCommand = false
  for (const { commands, text } of readings) {
    const plain = text.replace(/["'\x60^\\]/g, '')
    if (
      SINGLE_APPROVAL_WORDS.some((re) => re.test(text) || re.test(plain)) ||
      commands.some((cmd) => programNeedsAnswer(cmd, scope, cwd)) ||
      reachesProtectedPlace(commands, scope, cwd)
    ) {
      return { status: 'sensitive', reason: 'shell_script_sensitive_op', localImports: [], relativeImports: [], hasDynamicImport: false }
    }
    if (isPowerShell && commands.some((cmd) => POWERSHELL_SCRIPT_SENSITIVE_PROGRAMS.has(cmd.program))) {
      return { status: 'sensitive', reason: 'ps_script_sensitive_alias', localImports: [], relativeImports: [], hasDynamicImport: false }
    }
    const boundary = checkShellCommandsBoundary(commands, scope, cwd)
    if (boundary !== null) {
      return { status: 'sensitive', reason: boundary, localImports: [], relativeImports: [], hasDynamicImport: false }
    }
    for (const cmd of commands) {
      const cls = classifyProgramForOrdinaryWork(cmd, scope, cwd)
      if (cls === 'sensitive') {
        return { status: 'sensitive', reason: `shell_script_sensitive_prog:${cmd.program}`, localImports: [], relativeImports: [], hasDynamicImport: false }
      }
      if (cls === 'opaque' || cls === 'package_runner' || cls === 'make_runner') {
        hasOpaqueCommand = true
      }
      if ((cmd.program === 'source' || cmd.program === '.' || (isPowerShell && cmd.program === 'import-module')) && cmd.args[0]) {
        const target = cmd.args[0]
        if (/[$%]/.test(target)) { hasDynamicImport = true } else { relativeImports.push(target) }
      }
    }
  }
  return { status: hasDynamicImport || hasOpaqueCommand ? 'opaque' : 'clean', localImports: [], relativeImports, hasDynamicImport }
}
