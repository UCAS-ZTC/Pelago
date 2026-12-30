// Shared no-shell read-only Git object & `--name-status -z` rename/copy inspector.
// Used by both non-Direct preflight (Antigravity/Codex) and Pelago Direct shell execution so
// blob tags, annotated blob tags, renames from secrets (`.env -> settings.txt`), and `-C` subdir paths
// are checked identically with zero shell invocation.
import { resolve } from 'node:path'
import {
  registeredProjectFolders,
  type RegisteredProjectScope
} from '../bots/pelago-registered-project-filter'
import {
  isSensitiveWorkspaceSecretPath,
  resolveSandboxedDirPath
} from './pelago-direct-path-sandbox'
import { type DirectReadScope, isProtectedDirectRead } from './pelago-direct-plain-read'
import { safeReadOnlyGitConfigPrefix } from './pelago-direct-readonly-git-argv'
import {
  inspectReadOnlyGitRepoSync,
  resolveReadOnlyGitTargetDir
} from './pelago-direct-readonly-git-repo'
import {
  buildSafeReadOnlyGitArgv,
  parseStrictReadOnlyGitCommand
} from './pelago-direct-readonly-shell'
import {
  buildGitNameStatusArgv,
  execGitNoShell,
  GIT_VALUE_TAKING_FLAGS,
  parseGitNameStatusZ,
  resolveGitOutputBaseDir,
  stripFlagsForUnfilteredRenameCheck
} from './pelago-direct-readonly-git-status-parse'

export { execGitNoShell, parseGitNameStatusZ, type NameStatusEntry } from './pelago-direct-readonly-git-status-parse'

const PREFLIGHT_MAX_FILES = 2_000

export type ReadOnlyGitContentInspection =
  | { kind: 'uncertain'; reason: string; isNonCommitObject?: boolean }
  | {
      kind: 'checked'
      sensitiveFiles: string[]
      taintedRenameTargets: string[]
      baseDir: string
    }

/** Verifies that EVERY non-flag arg before `--` that resolves to a git object dereferences to a `commit`. */
export async function verifyGitArgsAreCommits(
  beforeDd: readonly string[],
  prefix: readonly string[],
  targetDir: string
): Promise<
  { ok: true; nonRefArgs: Set<string>; peeledBeforeDd: string[] } | { ok: false; offendingArg: string }
> {
  const nonRefArgs = new Set<string>()
  const peeledBeforeDd: string[] = []
  const seen = new Set<string>()
  for (let i = 0; i < beforeDd.length; i += 1) {
    const arg = beforeDd[i]!
    if (arg.startsWith('-')) {
      peeledBeforeDd.push(arg)
      if (GIT_VALUE_TAKING_FLAGS.has(arg) && i + 1 < beforeDd.length) {
        i += 1
        peeledBeforeDd.push(beforeDd[i]!)
      }
      continue
    }
    const tokens = arg.includes('..') ? arg.split(/(\.{2,3})/) : [arg]
    let resolvedAnyPart = false
    const rebuilt: string[] = []
    for (const token of tokens) {
      if (!token || token === '..' || token === '...') {
        rebuilt.push(token)
        continue
      }
      const negPrefix = token.startsWith('^') ? '^' : ''
      const refName = negPrefix ? token.slice(1) : token
      if (!refName) {
        rebuilt.push(token)
        continue
      }
      if (seen.has(refName)) {
        resolvedAnyPart = true
        rebuilt.push(`${negPrefix}${refName}^{commit}`)
        continue
      }
      const objId = await execGitNoShell(
        [...prefix, '-C', targetDir, 'rev-parse', '--verify', '--quiet', `${refName}^{object}`],
        2_000
      )
      if (objId === null || !objId.trim()) {
        if (arg.includes('..')) {
          return { ok: false, offendingArg: arg }
        }
        rebuilt.push(token)
        continue
      }
      resolvedAnyPart = true
      const peeledType = await execGitNoShell(
        [...prefix, '-C', targetDir, 'cat-file', '-t', `${refName}^{}`],
        2_000
      )
      if (peeledType?.trim() !== 'commit') {
        return { ok: false, offendingArg: refName }
      }
      seen.add(refName)
      rebuilt.push(`${negPrefix}${refName}^{commit}`)
    }
    if (!resolvedAnyPart) {
      nonRefArgs.add(arg)
    }
    peeledBeforeDd.push(rebuilt.join(''))
  }
  return { ok: true, nonRefArgs, peeledBeforeDd }
}

function isPathProtectedInRepo(relPath: string, baseDir: string, scope: DirectReadScope): boolean {
  const absPath = resolve(baseDir, relPath)
  return isSensitiveWorkspaceSecretPath(relPath) || isProtectedDirectRead(absPath, scope)
}

/** Runs commit verification + `--name-status -z` (plus unfiltered rename check when path/filter-restricted). */
export async function inspectReadOnlyGitContentFiles(input: {
  sub: string
  beforeDd: readonly string[]
  afterDd: readonly string[]
  hasDd: boolean
  targetDir: string
  repoRoot: string
  filterNames: readonly string[]
  scope: DirectReadScope & { platform?: NodeJS.Platform }
}): Promise<ReadOnlyGitContentInspection> {
  const { sub, beforeDd, afterDd, hasDd, targetDir, repoRoot, filterNames, scope } = input
  const prefix = safeReadOnlyGitConfigPrefix(scope.platform ?? process.platform, filterNames)
  const baseDir = resolveGitOutputBaseDir(beforeDd, targetDir, repoRoot)
  if (!baseDir) {
    return { kind: 'uncertain', reason: 'unsafe --relative path' }
  }
  const refCheck = await verifyGitArgsAreCommits(beforeDd, prefix, targetDir)
  if (!refCheck.ok) {
    return {
      kind: 'uncertain',
      reason: `non-commit git object: ${refCheck.offendingArg}`,
      isNonCommitObject: true
    }
  }
  const fromDd = hasDd ? ['--', ...afterDd] : []
  const filteredStdout = await execGitNoShell(
    buildGitNameStatusArgv(prefix, targetDir, sub, refCheck.peeledBeforeDd, fromDd, false)
  )
  if (filteredStdout === null) {
    return { kind: 'uncertain', reason: 'git --name-status failed' }
  }
  const entries = parseGitNameStatusZ(filteredStdout)
  if (!entries || entries.length > PREFLIGHT_MAX_FILES) {
    return { kind: 'uncertain', reason: 'unparseable or oversized git --name-status output' }
  }

  const hasDiffFilter = beforeDd.some((a) => a === '--diff-filter' || a.startsWith('--diff-filter='))
  const needsUnfilteredRenameCheck = hasDd || refCheck.nonRefArgs.size > 0 || hasDiffFilter
  const taintedTargets = new Set<string>()
  const taintedList: string[] = []
  const addTainted = (path: string): void => {
    const key = path.toLowerCase()
    if (!taintedTargets.has(key)) {
      taintedTargets.add(key)
      taintedList.push(path)
    }
  }
  for (const entry of entries) {
    if (entry.oldPath && isPathProtectedInRepo(entry.oldPath, baseDir, scope)) {
      addTainted(entry.newPath)
    }
  }

  if (needsUnfilteredRenameCheck && entries.length > 0) {
    const cleanBefore = stripFlagsForUnfilteredRenameCheck(refCheck.peeledBeforeDd, refCheck.nonRefArgs)
    const unfilteredStdout = await execGitNoShell(
      buildGitNameStatusArgv(prefix, targetDir, sub, cleanBefore, [], true)
    )
    if (unfilteredStdout === null) {
      return { kind: 'uncertain', reason: 'unfiltered rename check failed' }
    }
    const unfilteredEntries = parseGitNameStatusZ(unfilteredStdout)
    if (!unfilteredEntries || unfilteredEntries.length > PREFLIGHT_MAX_FILES) {
      return { kind: 'uncertain', reason: 'unfiltered rename check exceeded limit' }
    }
    for (const entry of unfilteredEntries) {
      if (entry.oldPath && isPathProtectedInRepo(entry.oldPath, baseDir, scope)) {
        addTainted(entry.newPath)
      }
    }
  }

  const sensitive: string[] = []
  const seen = new Set<string>()
  const addSensitive = (p: string): void => {
    const key = p.toLowerCase()
    if (!seen.has(key)) {
      seen.add(key)
      sensitive.push(p)
    }
  }
  for (const entry of entries) {
    if (entry.oldPath && isPathProtectedInRepo(entry.oldPath, baseDir, scope)) {
      addSensitive(entry.oldPath)
      addSensitive(entry.newPath)
    } else if (isPathProtectedInRepo(entry.newPath, baseDir, scope)) {
      addSensitive(entry.newPath)
    } else if (taintedTargets.has(entry.newPath.toLowerCase())) {
      addSensitive(entry.newPath)
    }
  }
  return { kind: 'checked', sensitiveFiles: sensitive, taintedRenameTargets: taintedList, baseDir }
}

/** Pelago Direct shell-runner guard: rejects non-commit git objects and returns extra exclusions for renamed secrets. */
export async function resolveDirectReadOnlyGitGuard(input: {
  parsed: { sub: string; rest: readonly string[] }
  inspectDir: string
  repoRoot: string | null
  filterNames: readonly string[]
  scope: DirectReadScope & { platform?: NodeJS.Platform }
}): Promise<{ ok: true; exclusions: string[] } | { ok: false; reason: string }> {
  const { parsed, inspectDir, repoRoot, filterNames, scope } = input
  const isContentSub = parsed.sub === 'diff' || parsed.sub === 'show' || parsed.sub === 'log'
  const isSingleBlobSpec =
    parsed.sub === 'show' && parsed.rest.some((a) => !a.startsWith('-') && a.includes(':'))
  if (!isContentSub || isSingleBlobSpec || !repoRoot) {
    return { ok: true, exclusions: [] }
  }
  const ddIdx = parsed.rest.indexOf('--')
  const beforeDd = ddIdx === -1 ? parsed.rest : parsed.rest.slice(0, ddIdx)
  const afterDd = ddIdx === -1 ? [] : parsed.rest.slice(ddIdx + 1)
  const checked = await inspectReadOnlyGitContentFiles({
    sub: parsed.sub,
    beforeDd,
    afterDd,
    hasDd: ddIdx !== -1,
    targetDir: inspectDir,
    repoRoot,
    filterNames,
    scope
  })
  if (checked.kind === 'uncertain') {
    return { ok: false, reason: `Refusing read-only Git command: ${checked.reason}.` }
  }
  return {
    ok: true,
    exclusions: checked.taintedRenameTargets.map((tainted) => `:(top,exclude,literal)${tainted}`)
  }
}

export type SafeDirectReadOnlyGitResolution =
  | { kind: 'args'; args: string[] }
  | { kind: 'refused'; reason: string }

/** Resolves safe direct-git argv for Pelago Direct read-only Git commands, including non-commit & rename guards. */
export async function resolveSafeDirectReadOnlyGitArgs(
  command: string,
  dirPath: string,
  gitScope: RegisteredProjectScope & { launchDirectory: string; cwd?: string }
): Promise<SafeDirectReadOnlyGitResolution | null> {
  const parsed = parseStrictReadOnlyGitCommand(command, { ...gitScope, skipRepoConfigCheck: true })
  if (!parsed) {
    return null
  }
  const regDirs = registeredProjectFolders(gitScope)
  const dirSandboxOpts =
    regDirs.length > 0
      ? { ...gitScope, readonlyAllowedDirs: [...(gitScope.readonlyAllowedDirs ?? []), ...regDirs] }
      : gitScope
  const resolvedTargetDir = parsed.targetDir
    ? (await resolveSandboxedDirPath(gitScope.launchDirectory, parsed.targetDir, dirSandboxOpts)).dirPath
    : undefined
  const inspectDir = resolvedTargetDir ?? dirPath
  const implicitDir = parsed.matchedRoot
    ? null
    : resolveReadOnlyGitTargetDir(undefined, gitScope, gitScope.cwd ?? dirPath)
  const inspectRoot = parsed.matchedRoot ?? implicitDir?.matchedRoot ?? gitScope.launchDirectory
  const inspectRoots = parsed.allowedRoots ?? implicitDir?.allowedRoots ?? [gitScope.launchDirectory]
  const repoInfo = inspectReadOnlyGitRepoSync(inspectDir, inspectRoot, inspectRoots, {
    isExplicitC: Boolean(resolvedTargetDir)
  })
  if (!repoInfo.gitBoundarySafe || repoInfo.hasInclude) {
    throw new Error(
      'Refusing read-only Git command on a repository with unsafe .git boundary or include directives.'
    )
  }
  const guard = await resolveDirectReadOnlyGitGuard({
    parsed,
    inspectDir,
    repoRoot: repoInfo.repoRoot,
    filterNames: repoInfo.filterNames,
    scope: gitScope
  })
  if (!guard.ok) {
    return { kind: 'refused', reason: guard.reason }
  }
  const args = buildSafeReadOnlyGitArgv(command, {
    ...gitScope,
    ...(resolvedTargetDir ? { resolvedTargetDir } : {}),
    disableFilters: repoInfo.filterNames,
    ...(guard.exclusions.length > 0 ? { extraNegativePathspecs: guard.exclusions } : {})
  })
  return args ? { kind: 'args', args } : null
}
