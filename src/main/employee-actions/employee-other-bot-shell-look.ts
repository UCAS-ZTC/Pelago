// Refuses read-only shell commands that browse the folder of all employees or another employee's private folder directly
// (without popping a `secret` approval sheet), while leaving all secrets, mutating, and uncertain commands untouched.
import { posix } from 'node:path'
import { folderInForcePattern } from '../data-places/folder-in-force-pattern'
import { programNeedsAnswer } from '../pelago-direct/pelago-direct-command-programs'
import { reachesProtectedPlace } from '../pelago-direct/pelago-direct-command-reach'
import { commandReadings } from '../pelago-direct/pelago-direct-command-words'
import {
  allLookFolders,
  hasShortNameSegment,
  hasUnsafeWindowsSegment,
  isEmployeeHome,
  isProtectedDirectRead,
  sharedReadFolders,
  type DirectReadScope
} from '../pelago-direct/pelago-direct-plain-read'
import { runsPipedCode } from '../pelago-direct/pelago-direct-shell-script-boundary'
import { SINGLE_APPROVAL_WORDS } from '../pelago-direct/pelago-direct-single-approval-words'
import { isSensitiveWorkspaceSecretPath } from '../pelago-direct/pelago-direct-tool-registry'
import { isPathWithinFolder, pathInFolders } from './employee-shell-look-paths'
import { shellLook, showsFilesOfGit } from './employee-shell-looks'

type OtherBotLookScope = DirectReadScope & {
  isStructuredWorkerSession?: boolean
  isIsolatedStep?: boolean
  platform?: NodeJS.Platform
}

const MAX_LOOK_COMMAND_LENGTH = 1200
const DISCARD_TARGETS = new Set(['/dev/null', '$null', 'nul', '&1'])
const botsRootOfHomeRe = folderInForcePattern(
  (dir) => new RegExp(String.raw`^(.*\/${dir}\/bots)\/[^/]+$`, 'i')
)
const SECRET_CMD_RE =
  /(?:^|[\s;&|("'\x60/\\{=])(?:printenv|cmdkey|get-credential|convertfrom-securestring|security|vault|op|pass|gpg|env)(?:\.(?:exe|cmd|bat|ps1))?(?=$|[\s;&|)"'\x60}])|(?:^|\s)env:(?=$|[\s;|)\\*])|\/proc\/[^\s/]+\/environ\b|\$env:\w*(?:api_?key|token|secret|passw(?:or)?d|credential)|\$\{?[A-Z0-9_]*(?:API_?KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIALS?)(?![A-Za-z])/i
const HIDDEN_EXEC_RE =
  /(?:^|[\s;&|("'\x60/\\{=])(?:eval|iex|invoke-expression|mshta|rundll32|regsvr32)(?:\.(?:exe|cmd|bat|ps1))?(?=$|[\s;&|)"'\x60}])|\b(?:powershell|pwsh)\b[^;&|\n]*\s[-/]e(?:c|n\w*)?\s|\bfrombase64string\b|\bbase64\b[^|\n]*\s(?:-d|--decode)\b/i
const SECRET_HINT_RE =
  /(?:\.env\b|\.pem\b|\.key\b|\.p12\b|\.pfx\b|\.kdbx\b|\.sqlite\d?\b|\.db\b|\.enc\b|vault|credential|secret|passw(?:or)?d|token|id_rsa|id_ed25519|auth\.json|bot-tool-credentials|\.ssh\b|\.aws\b|\.kube\b|\.gnupg\b)/i
const PARENT_TRAVERSAL_RE = /(?:^|[\s"'\\/;,=])\.\.(?:$|[\s"'\\/;,)])/
const EXPANSION_CHAR_RE = /[$\x60%!^]/
const DISCARD_STDERR_NULL_RE = /\b2>\s*\$null(?=$|[\s|;])/gi

const POWERSHELL_WRAPPER_RE =
  /^(?:"[^"]*[\\/](?:powershell|pwsh)\.exe"|'[^']*[\\/](?:powershell|pwsh)\.exe'|(?:[a-z]:)?[^\s'"]*?(?:powershell|pwsh)(?:\.exe)?)(?:\s+-(?:NoLogo|NoProfile|NonInteractive))*\s+-(?:Command|c)\s+([\s\S]+)$/i
const CMD_WRAPPER_RE =
  /^(?:"[^"]*[\\/]cmd\.exe"|'[^']*[\\/]cmd\.exe'|(?:[a-z]:)?[^\s'"]*?cmd(?:\.exe)?)(?:\s+\/[dsq])*\s+\/c\s+([\s\S]+)$/i
const POSIX_WRAPPER_RE = /^(?:\/[^\s'"\\]*\/)?(?:ba|z)?sh(?:\.exe)?\s+-l?c\s+([\s\S]+)$/i

function toPosixTrimmed(raw: string): string {
  return posix.normalize(raw.trim().replaceAll('\\', '/')).replace(/\/+$/, '')
}

function dedupeDirKey(dir: string): string {
  const norm = toPosixTrimmed(dir)
  return process.platform === 'win32' ? norm.toLowerCase() : norm
}

function uniqueSharedDirs(
  home: string,
  lists: readonly (readonly string[] | undefined)[]
): string[] {
  const seen = new Set<string>()
  if (home) {
    seen.add(dedupeDirKey(home))
  }
  const out: string[] = []
  for (const list of lists) {
    for (const raw of list ?? []) {
      const trimmed = raw.trim()
      if (!trimmed) {
        continue
      }
      const key = dedupeDirKey(trimmed)
      if (!seen.has(key)) {
        seen.add(key)
        out.push(trimmed)
      }
    }
  }
  return out
}

/** Plain-language direct refusal naming the employee's own folder and shared deliverable folders. */
export function formatOtherEmployeeFolderRefusal(scope: DirectReadScope): string {
  const home = scope.launchDirectory?.trim() ?? ''
  const shared = uniqueSharedDirs(home, [scope.writableAllowedDirs, sharedReadFolders(scope)])
  const homeText = home ? `your own folder ("${home}")` : 'your own folder'
  const sharedText =
    shared.length > 0
      ? ` and the shared deliverable folder${shared.length === 1 ? '' : 's'} (${shared.map((dir) => `"${dir}"`).join(', ')})`
      : ''
  return `Nothing was run. Other employees' folders are private, so you cannot browse or read them. Look in ${homeText}${sharedText} instead, and ask a colleague directly if you need one of their files.`
}

/** Unwraps at most one unambiguous quoted shell wrapper (`powershell -Command "..."`, `cmd /c "..."`, `bash -c "..."`). */
function unwrapSafeSingleShellWrapper(trimmed: string): { inner: string; wasWrapped: boolean } | null {
  const match =
    POWERSHELL_WRAPPER_RE.exec(trimmed) ??
    CMD_WRAPPER_RE.exec(trimmed) ??
    POSIX_WRAPPER_RE.exec(trimmed)
  if (!match) {
    return { inner: trimmed, wasWrapped: false }
  }
  const rest = match[1]!.trimEnd()
  if (rest.length < 2) {
    return null
  }
  const quote = rest[0]
  if ((quote !== '"' && quote !== "'") || rest.at(-1) !== quote) {
    return null
  }
  const body = rest.slice(1, -1)
  // Reject any nested matching quote, control char, or shell expansion marker so trailing/split commands never unwrap.
  if (
    body.includes(quote) ||
    /[\0\r\n]/.test(body) ||
    EXPANSION_CHAR_RE.test(body.replace(DISCARD_STDERR_NULL_RE, ''))
  ) {
    return null
  }
  return { inner: body.trim(), wasWrapped: true }
}

function escapeForReplace(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function stripKnownRoots(text: string, roots: readonly string[]): string {
  let out = text
  for (const root of roots) {
    if (!root) {
      continue
    }
    const variants = [root, root.replaceAll('/', '\\')]
    for (const variant of variants) {
      out = out.replace(new RegExp(escapeForReplace(variant), 'gi'), '<ROOT>')
    }
  }
  return out
}

function hasUnsafeCommandSyntax(text: string, knownRoots: readonly string[]): boolean {
  const withoutNullStderr = text.replace(DISCARD_STDERR_NULL_RE, '')
  if (
    /[\0\r\n]/.test(withoutNullStderr) ||
    EXPANSION_CHAR_RE.test(withoutNullStderr) ||
    PARENT_TRAVERSAL_RE.test(withoutNullStderr)
  ) {
    return true
  }
  const masked = stripKnownRoots(withoutNullStderr, knownRoots)
  if (SECRET_HINT_RE.test(masked)) {
    return true
  }
  return masked
    .split(/[\s"'=,;()|&<>]+/)
    .some((piece) => piece.length > 0 && hasShortNameSegment(piece.replaceAll('\\', '/')))
}

function readingsArePureReadOnly(
  command: string,
  scope: OtherBotLookScope,
  cwd: string | undefined,
  botsRootScope?: OtherBotLookScope
): boolean {
  const readings = commandReadings(command)
  if (readings.length === 0) {
    return false
  }
  for (const reading of readings) {
    const plain = reading.text.replace(/["'\x60^\\]/g, '')
    if (
      SECRET_CMD_RE.test(reading.text) ||
      SECRET_CMD_RE.test(plain) ||
      HIDDEN_EXEC_RE.test(reading.text) ||
      HIDDEN_EXEC_RE.test(plain) ||
      SINGLE_APPROVAL_WORDS.some((pattern) => pattern.test(reading.text) || pattern.test(plain))
    ) {
      return false
    }
    for (const cmd of reading.commands) {
      if (
        cmd.changesVariable === true ||
        runsPipedCode(cmd) ||
        programNeedsAnswer(cmd, scope, cwd) ||
        cmd.targets.some((target) => !DISCARD_TARGETS.has(target.trim().toLowerCase()))
      ) {
        return false
      }
    }
    // Defense in depth: once the folder of all employees itself is treated as non-protected, the command must touch ZERO other protected places.
    if (botsRootScope && reachesProtectedPlace(reading.commands, botsRootScope, cwd)) {
      return false
    }
  }
  return true
}

function isPlainPathInsideBotsRoot(
  candidate: string,
  botsRoot: string,
  platform: NodeJS.Platform | undefined
): boolean {
  const norm = toPosixTrimmed(candidate)
  if (!isPathWithinFolder(norm, botsRoot, platform)) {
    return false
  }
  const rel = norm.length > botsRoot.length ? norm.slice(botsRoot.length + 1) : ''
  if (!rel) {
    return true
  }
  const segments = rel.split('/').filter(Boolean)
  const first = segments[0] ?? ''
  // Restrict to the folder of all employees itself and individual employee homes (not unauthorized `_departments`/`_shared` folders or `bot.json` config).
  if (first.startsWith('_')) {
    return false
  }
  return (
    !rel.includes(':') &&
    !hasUnsafeWindowsSegment(rel) &&
    !segments.some((seg) => seg === '..' || seg.trim().startsWith('.') || seg.trim().toLowerCase() === 'bot.json') &&
    !isSensitiveWorkspaceSecretPath(rel)
  )
}

/**
 * Returns a direct refusal reason ONLY when `command` is a strictly read-only file/folder look whose sole
 * blocked target is the folder of all employees or another employee's non-secret folder. Returns `null` for everything else
 * so allowed looks still run and secrets/mutating/uncertain commands keep existing protection unchanged.
 */
export function otherEmployeeFolderShellLookRefusal(
  command: string,
  cwd: string | undefined,
  scope: OtherBotLookScope
): string | null {
  if (
    scope.actsForOwner !== true ||
    scope.isStructuredWorkerSession === true ||
    scope.isIsolatedStep === true ||
    !isEmployeeHome(scope.launchDirectory)
  ) {
    return null
  }
  const homeNorm = toPosixTrimmed(scope.launchDirectory!)
  const botsRoot = botsRootOfHomeRe().exec(homeNorm)?.[1]
  if (!botsRoot) {
    return null
  }
  const trimmed = command.trim()
  if (!trimmed || trimmed.length > MAX_LOOK_COMMAND_LENGTH) {
    return null
  }
  const unwrapped = unwrapSafeSingleShellWrapper(trimmed)
  if (!unwrapped || !unwrapped.inner) {
    return null
  }
  const knownRoots = [homeNorm, botsRoot, ...(scope.writableAllowedDirs ?? []).map(toPosixTrimmed)]
  if (
    hasUnsafeCommandSyntax(unwrapped.inner, knownRoots) ||
    (unwrapped.wasWrapped && hasUnsafeCommandSyntax(trimmed, knownRoots))
  ) {
    return null
  }
  const botsRootScope: OtherBotLookScope = {
    ...scope,
    sessionTempDirs: [...(scope.sessionTempDirs ?? []), botsRoot]
  }
  if (
    !readingsArePureReadOnly(trimmed, scope, cwd) ||
    !readingsArePureReadOnly(unwrapped.inner, scope, cwd, botsRootScope)
  ) {
    return null
  }
  if (showsFilesOfGit(unwrapped.inner) || shellLook(unwrapped.inner, cwd, scope) !== null) {
    return null
  }
  const seen = shellLook(unwrapped.inner, cwd, botsRootScope)
  if (!seen || seen.length === 0) {
    return null
  }
  const allowed = allLookFolders(scope)
  let sawOtherBotPlace = false
  for (const rawPath of seen) {
    const insideAllowed = pathInFolders(rawPath, homeNorm, allowed, scope.platform) !== null
    if (insideAllowed) {
      if (isProtectedDirectRead(rawPath, scope) || hasUnsafeWindowsSegment(rawPath)) {
        return null
      }
      continue
    }
    if (!isPlainPathInsideBotsRoot(rawPath, botsRoot, scope.platform)) {
      return null
    }
    sawOtherBotPlace = true
  }
  return sawOtherBotPlace ? formatOtherEmployeeFolderRefusal(scope) : null
}
