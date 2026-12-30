// Strict own-file-delete validator for Python (`os.remove`/`os.unlink`/`Path.unlink`) and Node (`fs.unlinkSync`/`rmSync`).
import { existsSync } from 'node:fs'
import { posix } from 'node:path'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { extractNodeEvalCommand, inspectOwnDeleteNodeSource } from './pelago-direct-node-delete'
import { pathInFolders } from './pelago-direct-path-in-folders'
import {
  type DirectReadScope,
  hasUnsafeWindowsSegment,
  isEmployeeHome,
  isPlainEmployeeFile
} from './pelago-direct-plain-read'
import { inspectOwnDeletePythonSource } from './pelago-direct-python-check'
import { extractPythonCommand } from './pelago-direct-python-extract'
import {
  allAllowedReadFolders,
  checkReadOnlyPythonTargetSync,
  findMatchedRoot,
  type ReadOnlyPythonCommandScope
} from './pelago-direct-python-fs-check'
import {
  hasUncontrolledPythonEnv,
  isShadowedPythonFolder,
  isSymlinkFreeInsideRootSync,
  isWindowsPythonBatShim
} from './pelago-direct-python-zip-check'

const MAX_SCRIPT_DELETE_FILES = 30
/** Who the employee is and what it remembers may never be cleared away automatically. */
const PROTECTED_OWN_DELETE_RE = /^(?:(?:soul|agents|claude|memory|user)\.md|bot\.json|memory\/.*)$/i
const SCRIPT_DELETE_CANDIDATE_RE = /^\s*(?:python3?|py|node)(?:\.exe)?(?:\s|$)/i

export type OwnScriptDeleteResult = {
  /** Existing regular files inside the employee's own home to be deleted (empty when all targets are already absent). */
  files: string[]
  /** Any additional files/folders inspected read-only by the same script. */
  opens: string[]
}

/** True when a command invokes Python or Node so `ownFileDeleteRedirect` never falls through to loose shell heuristics. */
export function isPythonOrNodeDeleteCandidateCommand(command: string): boolean {
  return SCRIPT_DELETE_CANDIDATE_RE.test(command)
}

const SAFE_NODE_OPTION_FLAG_RE = /^--max-(?:old|semi)-space-size=\d+$/

function hasUncontrolledNodeEnv(env: Readonly<Record<string, string | undefined>>): boolean {
  // Only `NODE_OPTIONS` can preload code before `-e` runs; core builtins (`fs`, `node:fs`, `path`, `node:path`)
  // always resolve ahead of `NODE_PATH` (which pnpm/dev shims routinely populate).
  for (const [key, val] of Object.entries(env)) {
    if (!val || !val.trim()) { continue }
    if (key.toUpperCase() === 'NODE_OPTIONS') {
      const tokens = val.trim().split(/\s+/)
      if (tokens.some((tok) => !SAFE_NODE_OPTION_FLAG_RE.test(tok))) {
        return true
      }
    }
  }
  return false
}

function resolveLogicalOwnDeleteTarget(
  rawTarget: string,
  effectiveCwd: string,
  home: string,
  homeNorm: string
): string | null {
  if (!rawTarget || /[*?]/.test(rawTarget) || /^[\\/]{2}/.test(rawTarget)) {
    return null
  }
  const slashed = rawTarget.replaceAll('\\', '/')
  if (hasUnsafeWindowsSegment(slashed.replace(/^[a-z]:/i, ''))) {
    return null
  }
  const resolvedPosix = pathInFolders(rawTarget, effectiveCwd, [home])
  if (!resolvedPosix || !resolvedPosix.toLowerCase().startsWith(`${homeNorm.toLowerCase()}/`)) {
    return null
  }
  // Scope strictly to the employee's own home (no shared deliverable or project directories).
  if (!isPlainEmployeeFile(resolvedPosix, { launchDirectory: home, actsForOwner: true })) {
    return null
  }
  const relCleaned = resolvedPosix
    .slice(homeNorm.length + 1)
    .split('/')
    .map((seg) => seg.replace(/[. ]+$/, ''))
    .join('/')
  if (!relCleaned || PROTECTED_OWN_DELETE_RE.test(relCleaned)) {
    return null
  }
  return resolvedPosix
}

function validateDeleteTargetsOnDisk(
  rawDeletes: readonly string[],
  effectiveCwd: string,
  home: string,
  homeNorm: string
): string[] | null {
  if (rawDeletes.length === 0 || rawDeletes.length > MAX_SCRIPT_DELETE_FILES) {
    return null
  }
  const existing: string[] = []
  for (const rawTarget of rawDeletes) {
    const resolvedPosix = resolveLogicalOwnDeleteTarget(rawTarget, effectiveCwd, home, homeNorm)
    if (!resolvedPosix) { return null }
    const fsCheck = isSymlinkFreeInsideRootSync(home, resolvedPosix)
    if (!fsCheck.ok) { return null }
    if (fsCheck.stat) {
      if (!fsCheck.stat.isFile()) { return null }
      if (!existing.includes(resolvedPosix)) { existing.push(resolvedPosix) }
    }
  }
  return existing
}

/** Validates Python (`os.remove`/`os.unlink`/`Path.unlink`) or Node (`fs.unlinkSync`/`rmSync`) own-file cleanup scripts. */
export function ownFilesOfScriptDelete(
  command: string,
  cwd: string | undefined,
  scope: ReadOnlyPythonCommandScope
): OwnScriptDeleteResult | null {
  if (scope.actsForOwner !== true || !isEmployeeHome(scope.launchDirectory)) {
    return null
  }
  const home = scope.launchDirectory!
  const homeNorm = posix.normalize(home.trim().replaceAll('\\', '/')).replace(/\/+$/, '')
  const platform = scope.platform ?? process.platform
  const env = scope.env ?? process.env
  const effectiveCwd = pathInFolders(cwd ?? scope.cwd ?? '.', home, [home])
  if (!effectiveCwd || !isSymlinkFreeInsideRootSync(home, effectiveCwd).ok) {
    return null
  }
  const allowedReadFolders = allAllowedReadFolders(scope)

  const pyExtracted = extractPythonCommand(command, { platform, knownShell: scope.knownShell })
  if (pyExtracted) {
    // WinPS 5.1 drops inner double quotes inside single quotes / here-strings; never allow for deletion.
    if (pyExtracted.hasInnerDoubleQuote && (pyExtracted.quoting === 'single' || pyExtracted.quoting === 'herestring')) {
      return null
    }
    if (hasUncontrolledPythonEnv(env)) { return null }
    if (
      platform === 'win32' &&
      (pyExtracted.hasCmdMetachar || pyExtracted.hasInnerDoubleQuote) &&
      isWindowsPythonBatShim(pyExtracted.binary, env)
    ) {
      return null
    }
    const analyzed = inspectOwnDeletePythonSource(pyExtracted.code)
    if (!analyzed) { return null }
    if (isShadowedPythonFolder(windowsFsPath(effectiveCwd), analyzed.hasImport, scope.extraShadowNames)) {
      return null
    }
    const files = validateDeleteTargetsOnDisk(analyzed.deletes, effectiveCwd, home, homeNorm)
    if (files === null) { return null }
    const opens: string[] = []
    for (const target of analyzed.targets) {
      const okPath = checkReadOnlyPythonTargetSync(target, effectiveCwd, allowedReadFolders, scope, analyzed.usesXml)
      if (okPath === null) { return null }
      if (!opens.includes(okPath)) { opens.push(okPath) }
    }
    return { files, opens }
  }

  const nodeExtracted = extractNodeEvalCommand(command, { platform, knownShell: scope.knownShell })
  if (nodeExtracted) {
    if (nodeExtracted.hasInnerDoubleQuote && (nodeExtracted.quoting === 'single' || nodeExtracted.quoting === 'herestring')) {
      return null
    }
    if (hasUncontrolledNodeEnv(env)) { return null }
    if (platform === 'win32' && nodeExtracted.hasCmdMetachar && isWindowsPythonBatShim(nodeExtracted.binary, env)) {
      return null
    }
    const analyzed = inspectOwnDeleteNodeSource(nodeExtracted.code)
    if (!analyzed) { return null }
    const files = validateDeleteTargetsOnDisk(analyzed.deletes, effectiveCwd, home, homeNorm)
    if (files === null) { return null }
    const opens: string[] = []
    for (const rawOpen of analyzed.opens) {
      const okPath = checkReadOnlyPythonTargetSync(
        { path: rawOpen, kind: 'stat' },
        effectiveCwd,
        allowedReadFolders,
        scope,
        false
      )
      if (okPath === null) { return null }
      if (!opens.includes(okPath)) { opens.push(okPath) }
    }
    return { files, opens }
  }

  return null
}

/** Static-plus-optional-fs check used by `isOwnFileDeleteCommand` (supports synthetic paths in unit tests). */
export function isStaticOwnScriptDeleteCommand(command: string, scope: DirectReadScope): boolean {
  if (scope.actsForOwner !== true || !isEmployeeHome(scope.launchDirectory)) {
    return false
  }
  const home = scope.launchDirectory!
  if (existsSync(windowsFsPath(home))) {
    return ownFilesOfScriptDelete(command, undefined, scope) !== null
  }
  const homeNorm = posix.normalize(home.trim().replaceAll('\\', '/')).replace(/\/+$/, '')
  const allowedReadFolders = allAllowedReadFolders(scope)
  const py = extractPythonCommand(command)
  if (py) {
    if (py.hasInnerDoubleQuote && (py.quoting === 'single' || py.quoting === 'herestring')) { return false }
    const analyzed = inspectOwnDeletePythonSource(py.code)
    if (!analyzed || analyzed.deletes.length > MAX_SCRIPT_DELETE_FILES) { return false }
    return (
      analyzed.deletes.every((p) => resolveLogicalOwnDeleteTarget(p, homeNorm, home, homeNorm) !== null) &&
      analyzed.targets.every((t) => {
        const resolved = pathInFolders(t.path, homeNorm, allowedReadFolders)
        return Boolean(resolved && findMatchedRoot(resolved, allowedReadFolders))
      })
    )
  }
  const node = extractNodeEvalCommand(command)
  if (node) {
    if (node.hasInnerDoubleQuote && (node.quoting === 'single' || node.quoting === 'herestring')) { return false }
    const analyzed = inspectOwnDeleteNodeSource(node.code)
    if (!analyzed || analyzed.deletes.length > MAX_SCRIPT_DELETE_FILES) { return false }
    return (
      analyzed.deletes.every((p) => resolveLogicalOwnDeleteTarget(p, homeNorm, home, homeNorm) !== null) &&
      analyzed.opens.every((p) => {
        const resolved = pathInFolders(p, homeNorm, allowedReadFolders)
        return Boolean(resolved && findMatchedRoot(resolved, allowedReadFolders))
      })
    )
  }
  return false
}
