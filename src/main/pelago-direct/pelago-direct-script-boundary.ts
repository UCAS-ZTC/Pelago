// Outside-folder, identity-file, and shell/PowerShell script boundary rules for ordinary work.
import { posix } from 'node:path'
import { isPathWithinFolderCaseAware } from '../bots/pelago-registered-project-filter'
import { isShortSleepCommand } from './pelago-cli-command-check'
import { fileArguments } from './pelago-direct-command-data'
import { programNeedsAnswer } from './pelago-direct-command-programs'
import { reachesProtectedPlace } from './pelago-direct-command-reach'
import { commandReadings, type ShellCommand } from './pelago-direct-command-words'
import {
  type DirectReadScope,
  allLookFolders,
  hasShortNameSegment,
  hasUnsafeWindowsSegment,
  isEmployeeHome,
  isProtectedDirectRead,
  isProtectedPlace,
  pathMatchesAllowedFile
} from './pelago-direct-plain-read'
import { classifyProgramForOrdinaryWork, isOwnOrdinarySqliteDbArg } from './pelago-direct-program-classes'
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
  'mv', 'move', 'move-item', 'rename-item', 'rni', 'mkdir', 'md', 'new-item', 'ni',
  'touch', 'set-content', 'sc', 'add-content', 'ac', 'out-file', 'tee', 'tee-object', 'chmod'
])
const CHANGE_DIR_PROGS = new Set(['cd', 'chdir', 'pushd', 'sl', 'set-location', 'push-location'])
const POP_DIR_PROGS = new Set(['popd', 'pop-location'])
const OS_ROOT_PREFIX_RE =
  /^\/(?:etc|proc|sys|root|home|Users|var|tmp|private|Library|System|mnt|opt|srv|boot|usr|bin|sbin|dev)(?:$|\/)/i
/** What `2>nul` and `2>$null` write to. */
const NOWHERE_RE = /^(?:nul|\$null|\/dev\/null|&\d)$/i
const URL_SCHEME_RE = /^[a-z][a-z0-9+.-]*:\/\//i

const SEARCH_PROGS = new Set(['rg', 'grep', 'egrep', 'fgrep'])
const UNSAFE_SEARCH_FLAG_RE = /^(?:-[a-z]*[vLR][a-z]*|--invert-match|--follow|--dereference-recursive|--hidden|--no-ignore|--pre(?:=|$)|--hostname-bin(?:=|$)|-[a-z]*u[a-z]*u)$/i
const SEARCH_SECRET_WORD_RE = /pass|pwd|secret|token|credential|key|auth|bearer|private|\u5bc6|\u53e3\u4ee4/iu
const SEARCH_PLAIN_EXTS = new Set(
  'md mdx markdown rst adoc csv tsv html htm css scss less vue svelte ts tsx mts cts js jsx mjs cjs typescript javascript py python go rs rust java kt kotlin swift c h cc cpp hpp cs csharp rb ruby php sql'.split(' ')
)
const SEARCH_GLOB_RE = /^(!?)(?:\*\*\/)?(?:[\w-]+\/)*\*\.(?:\{([a-z0-9,]+)\}|([a-z0-9]+))$/i

/** Blocks wide/recursive `grep`/`rg` searches that can leak `.env`, `bot.json`, `SOUL.md`, or secret lines. */
function isUnsafeShellSearch(cmd: ShellCommand): boolean {
  if (!SEARCH_PROGS.has(cmd.program)) { return false }
  const args = cmd.args
  let listsFiles = false
  let namesOnly = false
  let plainKinds = false
  const pos: string[] = []
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i]!
    if (!a.startsWith('-')) { pos.push(a); continue }
    if (UNSAFE_SEARCH_FLAG_RE.test(a) || (cmd.program !== 'rg' && /^-[a-z]*S[a-z]*$/.test(a))) { return true }
    if (a === '--files' && cmd.program === 'rg') { listsFiles = true; continue }
    if (/^-[a-z]*[lc][a-z]*$|^--(?:files-with-matches|count|count-matches)$/i.test(a)) { namesOnly = true; continue }
    if (a === '-g' || a === '--glob' || a === '-t' || a === '--type') {
      const val = args[i + 1] ?? ''
      i += 1
      if (a === '-t' || a === '--type') {
        if (!SEARCH_PLAIN_EXTS.has(val.toLowerCase())) { return true }
        plainKinds = true
      } else {
        const m = SEARCH_GLOB_RE.exec(val)
        if (!m || !(m[2] ?? m[3] ?? '').split(',').every((k) => SEARCH_PLAIN_EXTS.has(k.toLowerCase()))) { return true }
        if (!m[1]) { plainKinds = true }
      }
      continue
    }
    if (a === '-e' || a === '--regexp' || a === '-m' || a === '-A' || a === '-B' || a === '-C' || a === '--max-count' || a === '--max-depth' || a === '--context') {
      if ((a === '-e' || a === '--regexp') && SEARCH_SECRET_WORD_RE.test(args[i + 1] ?? '')) { return true }
      i += 1
    }
  }
  if (listsFiles) { return false }
  const hasExplicitPat = args.some((a) => a === '-e' || a === '--regexp')
  const pattern = hasExplicitPat ? '' : (pos.shift() ?? '')
  if (pattern && SEARCH_SECRET_WORD_RE.test(pattern)) { return true }
  const inNamedFiles = pos.length > 0 && pos.every((p) => /[^\\/.][^\\/]*\.[a-z0-9]+$/i.test(p))
  return !(namesOnly || plainKinds || inNamedFiles)
}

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
  if (options.writeOnly && (EMPLOYEE_MEMORY_PATH_RE.test(slashed) || /[$%]/.test(slashed.replace(/^(?:\$pwd|%cd%)\//i, '')))) { return true }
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
  if (isSensitiveWorkspaceSecretPath(slashed)) {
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
    for (const arg of fileArguments(cmd)) {
      if (arg.startsWith('-') || /^\/[a-z]$/i.test(arg)) { continue }
      if (isOwnOrdinarySqliteDbArg(cmd.program, arg, curDir, scope)) { continue }
      if (isSensitiveOrOutsidePathText(arg, curDir, scope, { writeOnly: isMut, strictPathArg: isMut })) {
        return 'outside_or_protected_arg'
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
