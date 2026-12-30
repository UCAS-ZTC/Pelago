// Lightweight read-only Git repo context resolver for `git push` approval sheets and default-remote safety checks.
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import {
  extractShellGitPushTargetDir,
  isRealPathInsideWritableFoldersSync
} from './pelago-direct-git-push-dir'
import type { DirectReadScope } from './pelago-direct-plain-read'
import { safeReadOnlyGitConfigPrefix } from './pelago-direct-readonly-git-argv'

const execFileAsync = promisify(execFile)
const MAX_GIT_PARENT_WALK = 8
const GIT_DIFF_TIMEOUT_MS = 1_500

export type GitPushRepoContext = {
  repoRoot: string
  /** Map from remote name (e.g. `origin`) to its configured URL. */
  remotes: ReadonlyMap<string, string>
  /** True when any remote configures `pushurl` (redirects pushes away from fetch URL). */
  hasPushUrl: boolean
  /** True when any `[url "..."]` section configures `insteadOf` or `pushInsteadOf`. */
  hasInsteadOf: boolean
  /** True when `[remote]` configures `pushDefault`. */
  hasPushDefault: boolean
  currentBranch?: string
  /** Upstream remote configured for `currentBranch` in `[branch "<name>"]`, when present. */
  currentBranchUpstreamRemote?: string
  /** Upstream branch configured for `currentBranch` in `[branch "<name>"]`, when present. */
  currentBranchUpstreamBranch?: string
  /** Number of files changed compared to upstream, when determinable quickly. */
  unpushedFileCount?: number
}

type ParsedGitConfig = {
  remotes: Map<string, string>
  hasPushUrl: boolean
  hasInsteadOf: boolean
  hasPushDefault: boolean
  branchUpstreams: Map<string, { remote?: string; mergeBranch?: string }>
}

function parseGitConfig(configText: string): ParsedGitConfig {
  const remotes = new Map<string, string>()
  const branchUpstreams = new Map<string, { remote?: string; mergeBranch?: string }>()
  let hasPushUrl = false
  let hasInsteadOf = false
  let hasPushDefault = false
  let sectionKind: 'remote' | 'remote_global' | 'url' | 'branch' | null = null
  let sectionName = ''

  for (const rawLine of configText.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#') || line.startsWith(';')) {
      continue
    }
    if (line.startsWith('[')) {
      const remoteSec = /^\[remote\s+"([^"]+)"\]$/i.exec(line)
      const branchSec = /^\[branch\s+"([^"]+)"\]$/i.exec(line)
      const urlSec = /^\[url\s+"([^"]+)"\]$/i.exec(line)
      if (remoteSec?.[1]) {
        sectionKind = 'remote'
        sectionName = remoteSec[1]
      } else if (/^\[remote\]$/i.test(line)) {
        sectionKind = 'remote_global'
        sectionName = ''
      } else if (branchSec?.[1]) {
        sectionKind = 'branch'
        sectionName = branchSec[1]
      } else if (urlSec?.[1]) {
        sectionKind = 'url'
        sectionName = urlSec[1]
      } else {
        sectionKind = null
        sectionName = ''
      }
      continue
    }
    if (sectionKind === 'remote') {
      const urlMatch = /^url\s*=\s*(.+)$/i.exec(line)
      if (urlMatch?.[1] && !remotes.has(sectionName)) {
        remotes.set(sectionName, urlMatch[1].trim())
      }
      if (/^pushurl\s*=/i.test(line)) {
        hasPushUrl = true
      }
    } else if (sectionKind === 'remote_global') {
      if (/^pushDefault\s*=/i.test(line)) {
        hasPushDefault = true
      }
    } else if (sectionKind === 'url') {
      if (/^(?:push)?insteadOf\s*=/i.test(line)) {
        hasInsteadOf = true
      }
    } else if (sectionKind === 'branch' && sectionName) {
      const entry = branchUpstreams.get(sectionName) ?? {}
      const remMatch = /^remote\s*=\s*(.+)$/i.exec(line)
      if (remMatch?.[1]) {
        entry.remote = remMatch[1].trim()
      }
      const mergeMatch = /^merge\s*=\s*(.+)$/i.exec(line)
      if (mergeMatch?.[1]) {
        entry.mergeBranch = mergeMatch[1].trim().replace(/^refs\/heads\//i, '')
      }
      branchUpstreams.set(sectionName, entry)
    }
  }
  return { remotes, hasPushUrl, hasInsteadOf, hasPushDefault, branchUpstreams }
}

async function resolveGitDir(startDir: string): Promise<{ repoRoot: string; gitDir: string } | null> {
  let current = resolve(startDir)
  for (let depth = 0; depth < MAX_GIT_PARENT_WALK; depth += 1) {
    const dotGit = join(current, '.git')
    const configDirect = await readFile(join(dotGit, 'config'), 'utf8').catch(() => null)
    if (configDirect !== null) {
      return { repoRoot: current, gitDir: dotGit }
    }
    const gitFile = await readFile(dotGit, 'utf8').catch(() => null)
    if (gitFile !== null) {
      const match = /^gitdir:\s*(.+)$/im.exec(gitFile)
      if (match?.[1]) {
        const rawTarget = match[1].trim()
        const gitDir = isAbsolute(rawTarget) ? rawTarget : resolve(current, rawTarget)
        return { repoRoot: current, gitDir }
      }
    }
    const parent = dirname(current)
    if (parent === current) {
      break
    }
    current = parent
  }
  return null
}

async function readCommonGitConfig(gitDir: string): Promise<string | null> {
  const direct = await readFile(join(gitDir, 'config'), 'utf8').catch(() => null)
  if (direct !== null) {
    return direct
  }
  const commonDirText = await readFile(join(gitDir, 'commondir'), 'utf8').catch(() => null)
  if (!commonDirText?.trim()) {
    return null
  }
  const commonDir = resolve(gitDir, commonDirText.trim())
  return readFile(join(commonDir, 'config'), 'utf8').catch(() => null)
}

async function readHeadBranch(gitDir: string): Promise<string | undefined> {
  const head = await readFile(join(gitDir, 'HEAD'), 'utf8').catch(() => null)
  const match = head ? /^ref:\s*refs\/heads\/(.+)$/m.exec(head.trim()) : null
  return match?.[1]?.trim() || undefined
}

async function countUnpushedFiles(repoRoot: string): Promise<number | undefined> {
  const out = await execFileAsync(
    'git',
    [...safeReadOnlyGitConfigPrefix(), 'diff', '--no-ext-diff', '--no-textconv', '--name-only', '@{u}..HEAD'],
    {
      cwd: repoRoot,
      timeout: GIT_DIFF_TIMEOUT_MS,
      windowsHide: true
    }
  ).catch(() => null)
  if (!out?.stdout) {
    return undefined
  }
  const files = out.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  return files.length > 0 ? files.length : undefined
}

/** Resolves local git remote URLs, config redirects, active branch + upstream, and unpushed file count. */
export async function resolveGitPushRepoContext(
  launchDirectory: string | undefined,
  cwd?: string,
  options?: { command?: string; scope?: DirectReadScope }
): Promise<GitPushRepoContext | null> {
  if (!launchDirectory) {
    return null
  }
  const effectiveScope: DirectReadScope = options?.scope ?? { launchDirectory }
  let startDir = cwd?.trim() ? resolve(launchDirectory, cwd.trim()) : launchDirectory
  let requiresWritableCheck = false
  if (options?.command) {
    const extracted = extractShellGitPushTargetDir(options.command, launchDirectory, cwd)
    if (extracted?.explicit) {
      if (extracted.ambiguous) {
        return null
      }
      const checked = isRealPathInsideWritableFoldersSync(extracted.targetDir, effectiveScope)
      if (!checked.ok) {
        return null
      }
      startDir = checked.realDir
      requiresWritableCheck = true
    }
  }
  const found = await resolveGitDir(startDir).catch(() => null)
  if (!found) {
    return null
  }
  if (requiresWritableCheck && !isRealPathInsideWritableFoldersSync(found.repoRoot, effectiveScope).ok) {
    return null
  }
  const [configText, currentBranch, unpushedFileCount] = await Promise.all([
    readCommonGitConfig(found.gitDir),
    readHeadBranch(found.gitDir),
    countUnpushedFiles(found.repoRoot)
  ])
  if (configText === null) {
    return null
  }
  const parsed = parseGitConfig(configText)
  const upstream = currentBranch ? parsed.branchUpstreams.get(currentBranch) : undefined
  return {
    repoRoot: found.repoRoot,
    remotes: parsed.remotes,
    hasPushUrl: parsed.hasPushUrl,
    hasInsteadOf: parsed.hasInsteadOf,
    hasPushDefault: parsed.hasPushDefault,
    ...(currentBranch ? { currentBranch } : {}),
    ...(upstream?.remote ? { currentBranchUpstreamRemote: upstream.remote } : {}),
    ...(upstream?.mergeBranch ? { currentBranchUpstreamBranch: upstream.mergeBranch } : {}),
    ...(unpushedFileCount !== undefined ? { unpushedFileCount } : {})
  }
}
