// Extra safe read-only `gh search` chains (`||` / `2>&1`) and `pelago <view> --json > <new-own-file>` checks.
import { lstat } from 'node:fs/promises'
import { realpathSync } from 'node:fs'
import { dirname, extname, resolve } from 'node:path'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import type { PelagoWebAccessPolicy } from '../../shared/ztc-bots/pelago-web-access-policy'
import {
  codexCommandShells,
  lookAroundCommandRefusal,
  type ReadOnlySessionMode
} from '../bots/bot-look-around-policy'
import {
  chainParts,
  characterRefusal,
  powerShellWordRefusal,
  TRAILING_REDIRECT,
  trimBlanks,
  windowsLauncherWordRefusal,
  words
} from '../bots/bot-look-around-shell-syntax'
import { isAutoRunOrExecutableWriteTarget } from '../bots/owner-named-places/owner-named-write-policy'
import { isDescendantOrEqual, isENOENT } from '../filesystem/local-file-io/filesystem-path-containment'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { withReadableDrivePaths } from './pelago-direct-command-quotes'
import { tokenizeStrictSingleCommand } from './pelago-direct-command-tokenizer'
import { canUseReadOnlyGh } from './pelago-direct-gh-read'
import { pathInFolders } from './pelago-direct-path-in-folders'
import { resolveSandboxedWritePath } from './pelago-direct-path-sandbox'
import {
  type DirectReadScope,
  isEmployeeHome,
  isPlainEmployeeFile
} from './pelago-direct-plain-read'
import { hasNoSymlinkBetweenSync, lstatSafe } from './pelago-direct-readonly-git-target'
import { EMPLOYEE_IDENTITY_PATH_RE, EMPLOYEE_MEMORY_PATH_RE } from './pelago-direct-script-boundary'
import { DIRECT_SCRIPT_EXTS } from './pelago-direct-script-io'

export type OwnCliExtraScope = DirectReadScope & {
  platform?: NodeJS.Platform
  readOnlyMode?: ReadOnlySessionMode | null
  governancePolicy?: PelagoGovernancePolicy
  isStructuredWorkerSession?: boolean
  isIsolatedStep?: boolean
  webAccessPolicy?: PelagoWebAccessPolicy
  secrets?: readonly string[]
}

const GH_SEARCH_READ_SUBS = new Set(['prs', 'issues', 'repos', 'commits'])
const GH_REFUSED_ARG_RE =
  /^--(method|input|field|raw-field|output|out|file|dir|clobber|download|archive|watch|hostname)(?:=|$)|^-[^-]*[XfFoD]/
const GITHUB_REPO_RE = /^(?:github\.com\/)?[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/
const GITHUB_URL_RE = /^https:\/\/github\.com\//

function ghSearchPartAllowed(
  part: string,
  shell: 'bash' | 'powershell',
  platform?: NodeJS.Platform
): boolean {
  const parsed = words(part.replace(TRAILING_REDIRECT[shell], ''))
  if (!parsed || parsed.length < 3) { return false }
  const isWin = (platform ?? process.platform) === 'win32'
  const wordRefusal =
    (shell === 'powershell' ? powerShellWordRefusal(parsed) : null) ??
    (shell === 'powershell' || isWin ? windowsLauncherWordRefusal(parsed) : null)
  if (wordRefusal !== null) { return false }
  const [program, sub, kind, ...args] = parsed.map((w) => w.text)
  if (
    parsed[0]!.quoted ||
    parsed[1]!.quoted ||
    parsed[2]!.quoted ||
    program !== 'gh' ||
    sub !== 'search' ||
    !GH_SEARCH_READ_SUBS.has(kind!)
  ) {
    return false
  }
  return args.every((word, idx) => {
    if (GH_REFUSED_ARG_RE.test(word)) { return false }
    const prev = args[idx - 1]
    if ((word === '-R' || word === '--repo') && args[idx + 1] === undefined) { return false }
    if (prev === '-R' || prev === '--repo') { return GITHUB_REPO_RE.test(word) }
    if (word.startsWith('--repo=')) { return GITHUB_REPO_RE.test(word.slice('--repo='.length)) }
    if (word === '--web' || word.startsWith('--web=') || (/^-[^-]*[Rw]/.test(word) && word !== '-R')) {
      return false
    }
    return !word.includes('://') || GITHUB_URL_RE.test(word)
  })
}

/**
 * True for read-only `gh` commands (including `gh search prs|issues|repos|commits`) optionally joined
 * with `||` / `&&` / `;` and ending in `2>&1`, under company web-access policy allowing GitHub.
 * Never active in strict (`approval`) mode, read-only modes, or non-owner turns.
 */
export function isReadOnlyGhSearchOrChain(raw: string, scope: OwnCliExtraScope): boolean {
  if (
    scope.actsForOwner !== true ||
    scope.governancePolicy === 'approval' ||
    scope.readOnlyMode != null ||
    !canUseReadOnlyGh(scope, raw)
  ) {
    return false
  }
  const trimmed = trimBlanks(raw)
  if (!trimmed || characterRefusal(trimmed) !== null) { return false }
  const parts = chainParts(trimmed)
  if (parts.length === 0 || parts.some((p) => !p)) { return false }
  const shells = codexCommandShells(scope.platform)
  let sawSearch = false
  for (const part of parts) {
    const isPlainGh = shells.every(
      (shell) => /^gh[ \t]/.test(part) && lookAroundCommandRefusal(part, shell) === null
    )
    if (isPlainGh) { continue }
    if (!shells.every((shell) => ghSearchPartAllowed(part, shell, scope.platform))) { return false }
    sawSearch = true
  }
  return sawSearch
}

function splitSingleStdoutRedirect(command: string): { left: string; targetRaw: string } | null {
  if (!command || command.length > 4_096 || /[\r\n\x60]|\$\(|\$\{/.test(command)) { return null }
  let quote: "'" | '"' | null = null
  let gtIndex = -1
  let leftEnd = -1
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i]!
    const next = command[i + 1] ?? ''
    if (quote !== null) {
      if (ch === quote) { quote = null }
      else if (quote === '"' && ch === '\\' && (next === '"' || next === '\\')) { i += 1 }
      continue
    }
    if (ch === "'" || ch === '"') { quote = ch; continue }
    if (ch === ';' || ch === '|' || ch === '&' || ch === '<') { return null }
    if (ch === '>') {
      if (gtIndex !== -1 || next === '>' || next === '&') { return null }
      const prev = i > 0 ? command[i - 1]! : ''
      if (prev === '2' && (i === 1 || /[ \t]/.test(command[i - 2]!))) { return null }
      const hasFd1 = prev === '1' && (i === 1 || /[ \t]/.test(command[i - 2]!))
      leftEnd = hasFd1 ? i - 1 : i
      gtIndex = i
    }
  }
  if (quote !== null || gtIndex === -1) { return null }
  const left = command.slice(0, leftEnd).trim()
  const targetRaw = command.slice(gtIndex + 1).trim()
  return left && targetRaw ? { left, targetRaw } : null
}

function hasSymlinkFreeExistingAncestor(home: string, targetPath: string): boolean {
  if (!hasNoSymlinkBetweenSync(home, targetPath)) { return false }
  const homeInfo = lstatSafe(home)
  if (homeInfo.status === 'missing') { return true }
  if (homeInfo.status !== 'exists' || homeInfo.stat.isSymbolicLink() || !homeInfo.stat.isDirectory()) {
    return false
  }
  try {
    const realHome = resolve(realpathSync(windowsFsPath(home)))
    let cur = resolve(windowsFsPath(dirname(targetPath)))
    for (let depth = 0; depth < 32; depth += 1) {
      const info = lstatSafe(cur)
      if (info.status === 'exists') {
        if (info.stat.isSymbolicLink() || !info.stat.isDirectory()) { return false }
        return isDescendantOrEqual(resolve(realpathSync(windowsFsPath(cur))), realHome)
      }
      if (info.status === 'error') { return false }
      const parent = dirname(cur)
      if (parent === cur) { return false }
      cur = parent
    }
  } catch {
    return false
  }
  return false
}

export type OwnCliJsonRedirectMatch = {
  leftCommand: string
  opens: string[]
  writePath: string
}

/**
 * Matches `pelago <read-only-view> --json > <new-plain-file-in-own-folder>` outside strict mode.
 * Never overwrites existing files, never writes scripts/identity/memory/secret files, and never
 * activates in strict (`approval`), read-only, non-owner, or isolated worker contexts.
 */
export function matchOwnCliJsonRedirectToNewFile(
  command: string,
  cwd: string | undefined,
  scope: OwnCliExtraScope,
  readViewFiles: (leftCmd: string, readScope: OwnCliExtraScope) => string[] | null
): OwnCliJsonRedirectMatch | null {
  if (
    scope.actsForOwner !== true ||
    (scope.governancePolicy !== 'balanced' && scope.governancePolicy !== 'autonomous') ||
    scope.readOnlyMode != null ||
    scope.isStructuredWorkerSession === true ||
    scope.isIsolatedStep === true ||
    !scope.launchDirectory ||
    !isEmployeeHome(scope.launchDirectory)
  ) {
    return null
  }
  const split = splitSingleStdoutRedirect(command.trim())
  if (!split) { return null }
  const leftTokens = tokenizeStrictSingleCommand(withReadableDrivePaths(split.left), {
    allowDoubleQuoteEscapes: true,
    allowSingleQuotedJson: true
  })
  if (
    !leftTokens ||
    leftTokens.length < 2 ||
    leftTokens[0]!.wasQuoted ||
    !/^(?:pelago|orca|orca-dev)$/i.test(leftTokens[0]!.text) ||
    !leftTokens.some((tok) => !tok.wasQuoted && tok.text === '--json')
  ) {
    return null
  }
  const opens = readViewFiles(split.left, scope)
  if (opens === null) { return null }
  const targetTokens = tokenizeStrictSingleCommand(withReadableDrivePaths(split.targetRaw))
  if (!targetTokens || targetTokens.length !== 1) { return null }
  const rawTarget = targetTokens[0]!.text
  if (!rawTarget || /[\\/]$/.test(rawTarget)) { return null }
  const ownOnly = [scope.launchDirectory]
  const baseDir = pathInFolders(cwd ?? '.', scope.launchDirectory, ownOnly, scope.platform)
  if (!baseDir) { return null }
  const resolvedPath = pathInFolders(rawTarget, baseDir, ownOnly, scope.platform)
  const homeNorm = pathInFolders('.', scope.launchDirectory, ownOnly, scope.platform)
  if (!resolvedPath || !homeNorm || resolvedPath.toLowerCase() === homeNorm.toLowerCase()) {
    return null
  }
  const ext = extname(resolvedPath).toLowerCase()
  const relTarget = resolvedPath.slice(homeNorm.length + 1)
  if (
    !relTarget ||
    EMPLOYEE_IDENTITY_PATH_RE.test(relTarget) ||
    EMPLOYEE_MEMORY_PATH_RE.test(relTarget) ||
    Boolean(DIRECT_SCRIPT_EXTS[ext]) ||
    isAutoRunOrExecutableWriteTarget(relTarget, { platform: scope.platform }) ||
    !isPlainEmployeeFile(resolvedPath, { launchDirectory: scope.launchDirectory, actsForOwner: true }) ||
    lstatSafe(resolvedPath).status !== 'missing' ||
    !hasSymlinkFreeExistingAncestor(scope.launchDirectory, resolvedPath)
  ) {
    return null
  }
  return { leftCommand: split.left, opens, writePath: resolvedPath }
}

/** Async TOCTOU re-check before Pelago Direct executes a matched `pelago <view> --json > <new-file>`. */
export async function verifyOwnCliJsonRedirectTarget(
  writePath: string,
  launchDirectory: string
): Promise<string | null> {
  try {
    const resolved = await resolveSandboxedWritePath(launchDirectory, writePath)
    const existing = await lstat(windowsFsPath(resolved.targetPath)).catch((err: unknown) =>
      isENOENT(err) ? null : Promise.reject(err)
    )
    if (existing !== null) {
      return `Nothing was run. "${resolved.displayPath}" already exists; write to a new filename instead.`
    }
    return null
  } catch (error) {
    return `Nothing was run. ${error instanceof Error ? error.message : 'Redirect target is not allowed.'}`
  }
}
