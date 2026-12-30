// Local `.git` / worktree / submodule boundary & config safety inspection for read-only `git` commands.
import { readdirSync, realpathSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { isDescendantOrEqual } from '../filesystem/local-file-io/filesystem-path-containment'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { inspectGitConfigText } from './pelago-direct-readonly-git-config'
import {
  allReadableGitFolders,
  hasNoSymlinkBetweenSync,
  lstatSafe,
  readSafeRegularFileSync,
  resolveReadOnlyGitTargetDir,
  resolveRealInsideRoots,
  type ResolvedReadOnlyGitDir,
  UNSAFE_RAW_DIR_RE
} from './pelago-direct-readonly-git-target'

export {
  allReadableGitFolders,
  inspectGitConfigText,
  resolveReadOnlyGitTargetDir,
  type ResolvedReadOnlyGitDir
}

const MAX_GIT_CONFIG_BYTES = 256 * 1024
const MAX_GIT_FILE_BYTES = 4 * 1024
const MAX_SUBMODULE_CONFIGS = 64
const MAX_SUBMODULE_DEPTH = 8

function sameRealPath(a: string, b: string): boolean {
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
}

function resolveGitDirFromDotGit(
  ownerDir: string,
  dotGit: string,
  realAllowedRoots: readonly string[],
  allowBidirectionalWorktree: boolean
): { gitDir: string; commonDir: string } | null {
  const info = lstatSafe(dotGit)
  if (info.status !== 'exists' || info.stat.isSymbolicLink()) { return null }
  let gitDir: string
  let externalWorktreeVerified = false
  if (info.stat.isDirectory()) {
    const checked = resolveRealInsideRoots(dotGit, realAllowedRoots)
    if (!checked) { return null }
    gitDir = checked
  } else if (info.stat.isFile()) {
    const rawFile = readSafeRegularFileSync(dotGit, MAX_GIT_FILE_BYTES)
    if (rawFile.status !== 'ok') { return null }
    const m = /^gitdir:[ \t]*([^\r\n]+)\r?\n?$/.exec(rawFile.content)
    if (!m || !m[1]?.trim() || /^[\\/]{2}/.test(m[1].trim())) { return null }
    const candidate = resolve(ownerDir, m[1].trim())
    const inside = resolveRealInsideRoots(candidate, realAllowedRoots)
    if (inside) {
      gitDir = inside
    } else if (allowBidirectionalWorktree) {
      const gInfo = lstatSafe(candidate)
      if (gInfo.status !== 'exists' || gInfo.stat.isSymbolicLink() || !gInfo.stat.isDirectory()) {
        return null
      }
      try {
        gitDir = resolve(realpathSync(windowsFsPath(candidate)))
        // Genuine linked worktrees always live under `<commonDir>/worktrees/<name>` and point back to `dotGit`.
        if (basename(dirname(gitDir)).toLowerCase() !== 'worktrees') { return null }
        const backRaw = readSafeRegularFileSync(join(gitDir, 'gitdir'), MAX_GIT_FILE_BYTES)
        if (backRaw.status !== 'ok') { return null }
        const backTarget = resolve(realpathSync(windowsFsPath(resolve(gitDir, backRaw.content.trim()))))
        const dotGitReal = resolve(realpathSync(windowsFsPath(dotGit)))
        if (!sameRealPath(backTarget, dotGitReal)) { return null }
        externalWorktreeVerified = true
      } catch {
        return null
      }
    } else {
      return null
    }
  } else {
    return null
  }
  let commonDir = gitDir
  const commonRaw = readSafeRegularFileSync(join(gitDir, 'commondir'), MAX_GIT_FILE_BYTES)
  if (commonRaw.status === 'error') { return null }
  if (commonRaw.status === 'ok') {
    const trimmed = commonRaw.content.trim()
    if (!trimmed || /^[\\/]{2}/.test(trimmed)) { return null }
    const candCommon = resolve(gitDir, trimmed)
    if (externalWorktreeVerified) {
      const cInfo = lstatSafe(candCommon)
      if (cInfo.status !== 'exists' || cInfo.stat.isSymbolicLink() || !cInfo.stat.isDirectory()) {
        return null
      }
      try {
        commonDir = resolve(realpathSync(windowsFsPath(candCommon)))
        if (!sameRealPath(resolve(gitDir, '..', '..'), commonDir) || !hasNoSymlinkBetweenSync(commonDir, gitDir)) {
          return null
        }
      } catch {
        return null
      }
    } else {
      const checkedCommon = resolveRealInsideRoots(candCommon, realAllowedRoots)
      if (!checkedCommon) { return null }
      commonDir = checkedCommon
    }
  } else if (externalWorktreeVerified) {
    return null
  }
  return { gitDir, commonDir }
}

export type RepoSafetyInspection = {
  safe: boolean
  gitBoundarySafe: boolean
  hasInclude: boolean
  hasRemoteCredentials: boolean
  hasCheckedConfig: boolean
  filterNames: string[]
  /** Realpath-verified Git working-tree root, or null when no repo was found or unsafe. */
  repoRoot: string | null
}

/** Verifies target directory symlinks, `.git` boundary containment, local configs, and submodules. */
export function inspectReadOnlyGitRepoSync(
  targetDir: string,
  matchedRoot: string,
  allowedRoots: readonly string[],
  _options?: { isExplicitC?: boolean }
): RepoSafetyInspection {
  const unsafe = (): RepoSafetyInspection => ({
    safe: false,
    gitBoundarySafe: false,
    hasInclude: false,
    hasRemoteCredentials: true,
    hasCheckedConfig: false,
    filterNames: [],
    repoRoot: null
  })
  const clean = (): RepoSafetyInspection => ({
    safe: true,
    gitBoundarySafe: true,
    hasInclude: false,
    hasRemoteCredentials: false,
    hasCheckedConfig: false,
    filterNames: [],
    repoRoot: null
  })
  const rootInfo = lstatSafe(matchedRoot)
  if (rootInfo.status === 'missing') { return clean() }
  if (rootInfo.status !== 'exists' || rootInfo.stat.isSymbolicLink()) { return unsafe() }
  let realRoot: string
  try { realRoot = resolve(realpathSync(windowsFsPath(matchedRoot))) } catch { return unsafe() }
  if (!hasNoSymlinkBetweenSync(matchedRoot, targetDir)) { return unsafe() }
  const targetInfo = lstatSafe(targetDir)
  if (targetInfo.status === 'missing') { return clean() }
  if (targetInfo.status !== 'exists' || targetInfo.stat.isSymbolicLink() || !targetInfo.stat.isDirectory()) {
    return unsafe()
  }
  let realTarget: string
  try { realTarget = resolve(realpathSync(windowsFsPath(targetDir))) } catch { return unsafe() }
  if (!isDescendantOrEqual(realTarget, realRoot)) { return unsafe() }
  const realAllowedRoots: string[] = []
  for (const r of allowedRoots) {
    try { realAllowedRoots.push(resolve(realpathSync(windowsFsPath(r)))) } catch { /* ignore */ }
  }
  if (realAllowedRoots.length === 0) { realAllowedRoots.push(realRoot) }

  let repoRoot: string | null = null
  let dotGitPath: string | null = null
  let cur = realTarget
  for (let depth = 0; depth < 64; depth += 1) {
    const candidate = join(cur, '.git')
    const info = lstatSafe(candidate)
    if (info.status === 'error') { return unsafe() }
    if (info.status === 'exists') {
      if (!realAllowedRoots.some((r) => isDescendantOrEqual(cur, r)) || info.stat.isSymbolicLink()) {
        return unsafe()
      }
      repoRoot = cur
      dotGitPath = candidate
      break
    }
    const parent = dirname(cur)
    if (parent === cur) { break }
    cur = parent
  }
  if (!repoRoot || !dotGitPath) { return clean() }
  const dirs = resolveGitDirFromDotGit(repoRoot, dotGitPath, realAllowedRoots, true)
  if (!dirs) { return unsafe() }

  const filterNames = new Set<string>()
  let safe = true
  let hasInclude = false
  let hasRemoteCredentials = false
  let hasCheckedConfig = false
  const root = repoRoot
  /** The only hook a look starts: git runs it when it writes its list of files anew. */
  const hasIndexHook = (hooksDir: string): boolean => {
    try {
      return readdirSync(windowsFsPath(hooksDir)).some((name) => /^post-index-change(?:\.|$)/i.test(name) && !/\.sample$/i.test(name))
    } catch (error) {
      return !(error instanceof Error && 'code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR'))
    }
  }
  const inspectConfigFile = (cfgPath: string, isPrimaryConfig = false): string[] | null => {
    const fileRes = readSafeRegularFileSync(cfgPath, MAX_GIT_CONFIG_BYTES)
    if (fileRes.status === 'missing') { return [] }
    if (fileRes.status !== 'ok') { safe = false; hasRemoteCredentials = true; return null }
    if (isPrimaryConfig) { hasCheckedConfig = true }
    const res = inspectGitConfigText(fileRes.content)
    if (!res.safe) { safe = false }
    if (res.hasRemoteCredentials) { hasRemoteCredentials = true }
    // `~/hooks` and `\\\\server\\hooks` are not looked into, so they count as unknown.
    if (res.hooksPath && (/^(?:~|[\\/]{2})/.test(res.hooksPath) || hasIndexHook(resolve(root, res.hooksPath)))) { safe = false }
    if (hasIndexHook(join(dirname(cfgPath), 'hooks'))) { safe = false }
    // A submodule names the folder it stands in; anything outside the project would be a look somewhere else.
    if (res.worktree && !isDescendantOrEqual(resolve(dirname(cfgPath), res.worktree), root)) { safe = false }
    if (res.hasInclude) { hasInclude = true }
    for (const f of res.filterNames) { filterNames.add(f) }
    return res.submodulePaths
  }

  inspectConfigFile(join(dirs.gitDir, 'config'), true)
  if (dirs.commonDir !== dirs.gitDir) { inspectConfigFile(join(dirs.commonDir, 'config'), true) }
  inspectConfigFile(join(dirs.gitDir, 'config.worktree'))

  let moduleConfigsSeen = 0
  const walkModules = (dir: string, depth: number): void => {
    if (depth > MAX_SUBMODULE_DEPTH || moduleConfigsSeen > MAX_SUBMODULE_CONFIGS) { safe = false; return }
    const info = lstatSafe(dir)
    if (info.status === 'missing') { return }
    if (info.status !== 'exists' || info.stat.isSymbolicLink() || !info.stat.isDirectory()) { safe = false; return }
    let entries: string[]
    try { entries = readdirSync(windowsFsPath(dir)) } catch { safe = false; return }
    for (const entry of entries) {
      const child = join(dir, entry)
      const cInfo = lstatSafe(child)
      if (cInfo.status !== 'exists' || cInfo.stat.isSymbolicLink()) { safe = false; return }
      if (entry === 'config' && cInfo.stat.isFile()) {
        moduleConfigsSeen += 1
        if (moduleConfigsSeen > MAX_SUBMODULE_CONFIGS) { safe = false; return }
        inspectConfigFile(child)
      } else if (cInfo.stat.isDirectory() && entry !== 'objects' && entry !== 'refs' && entry !== 'logs') {
        walkModules(child, depth + 1)
      }
    }
  }
  walkModules(join(dirs.commonDir, 'modules'), 0)

  const subPaths = inspectConfigFile(join(repoRoot, '.gitmodules'))
  for (const subRel of subPaths ?? []) {
    if (UNSAFE_RAW_DIR_RE.test(subRel) || subRel.startsWith('/') || subRel.startsWith('\\')) {
      safe = false
      continue
    }
    const subDir = resolve(repoRoot, subRel)
    if (!isDescendantOrEqual(subDir, repoRoot) || !hasNoSymlinkBetweenSync(repoRoot, subDir)) {
      safe = false
      continue
    }
    const subDotGit = join(subDir, '.git')
    if (lstatSafe(subDotGit).status === 'exists') {
      const subDirs = resolveGitDirFromDotGit(subDir, subDotGit, realAllowedRoots, false)
      if (!subDirs) {
        safe = false
      } else {
        inspectConfigFile(join(subDirs.gitDir, 'config'))
        if (subDirs.commonDir !== subDirs.gitDir) { inspectConfigFile(join(subDirs.commonDir, 'config')) }
      }
    }
  }
  return {
    safe,
    gitBoundarySafe: true,
    hasInclude,
    hasRemoteCredentials,
    hasCheckedConfig: hasCheckedConfig && !hasInclude,
    filterNames: [...filterNames],
    repoRoot
  }
}
