// Zero-shell Git helpers for local isolated branch merge preview, conflict pre-check, and porcelain worktree lookup.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { LocalBranchMergeChangedFile } from '../../../shared/git/local-branch-merge-types'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import { getDefaultBaseRefAsync } from '../refs/resolution/repo-default-base-ref'

export { detectNonMutatingMergeConflicts } from './local-branch-merge-conflict-check'

const execFileAsync = promisify(execFile)
const MAX_DIFF_FILES = 60
const GIT_TIMEOUT_MS = 25_000
const GIT_NULL_HOOKS_PATH = process.platform === 'win32' ? 'NUL' : '/dev/null'
const LOCAL_MERGE_GIT_PREFIX = [
  '-c',
  `core.hooksPath=${GIT_NULL_HOOKS_PATH}`,
  '-c',
  'core.fsmonitor=false',
  '-c',
  'core.quotePath=false',
  '-c',
  'core.sshCommand=false',
  '-c',
  'protocol.ext.allow=never',
  '-c',
  'commit.gpgsign=false'
] as const

export type GitRawResult = {
  ok: boolean
  exitCode: number
  stdout: string
  stderr: string
}

export async function runGitRaw(
  cwd: string,
  args: readonly string[],
  timeoutMs = GIT_TIMEOUT_MS,
  extraEnv?: NodeJS.ProcessEnv
): Promise<GitRawResult> {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...extraEnv,
    GIT_TERMINAL_PROMPT: '0',
    GIT_EDITOR: 'true'
  }
  try {
    const { stdout, stderr } = await execFileAsync(
      'git',
      [...LOCAL_MERGE_GIT_PREFIX, ...args],
      {
        cwd: windowsFsPath(cwd),
        encoding: 'utf8',
        timeout: timeoutMs,
        maxBuffer: 2 * 1024 * 1024,
        windowsHide: true,
        env
      }
    )
    return { ok: true, exitCode: 0, stdout: stdout ?? '', stderr: stderr ?? '' }
  } catch (err) {
    const e = err as { code?: number | string; stdout?: string; stderr?: string; message?: string }
    const exitCode = typeof e.code === 'number' ? e.code : 1
    return {
      ok: false,
      exitCode,
      stdout: typeof e.stdout === 'string' ? e.stdout : '',
      stderr: typeof e.stderr === 'string' ? e.stderr : e.message ?? 'git command failed'
    }
  }
}

export function isValidLocalBranchName(name: string): boolean {
  const trimmed = name.trim()
  if (!trimmed || trimmed.startsWith('-') || trimmed.length > 180) {
    return false
  }
  return !/[\0\r\n\t\s~^:?*[\]\\]|\.\.|@\{|\/\/|\/\.|\.$|\.lock$/.test(trimmed)
}

export async function localBranchExists(repoPath: string, branch: string): Promise<boolean> {
  if (!isValidLocalBranchName(branch)) {
    return false
  }
  const res = await runGitRaw(repoPath, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`])
  return res.ok
}

export async function hasGitCommitterIdentity(repoPath: string): Promise<boolean> {
  const res = await runGitRaw(repoPath, ['var', 'GIT_COMMITTER_IDENT'])
  return res.ok && res.stdout.trim().length > 0
}

function stripRemoteOriginPrefix(ref: string): string {
  const trimmed = ref.trim()
  if (trimmed.startsWith('refs/heads/')) {
    return trimmed.slice('refs/heads/'.length)
  }
  if (trimmed.startsWith('refs/remotes/origin/')) {
    return trimmed.slice('refs/remotes/origin/'.length)
  }
  if (trimmed.startsWith('origin/')) {
    return trimmed.slice('origin/'.length)
  }
  return trimmed
}

export async function resolveLocalTargetBranch(input: {
  repoPath: string
  requestedTarget?: string | null
  worktreeBaseRef?: string | null
  repoBaseRef?: string | null
}): Promise<string | null> {
  const candidates: string[] = []
  const push = (raw?: string | null) => {
    if (!raw?.trim()) {
      return
    }
    const clean = stripRemoteOriginPrefix(raw)
    if (clean && !candidates.includes(clean)) {
      candidates.push(clean)
    }
  }
  push(input.requestedTarget)
  push(input.worktreeBaseRef)
  push(input.repoBaseRef)
  const detectedDefault = await getDefaultBaseRefAsync(input.repoPath).catch(() => null)
  push(detectedDefault)
  push('main')
  push('master')

  for (const branch of candidates) {
    if (await localBranchExists(input.repoPath, branch)) {
      return branch
    }
  }
  return null
}

export type PorcelainWorktreeEntry = {
  path: string
  branch: string | null
  detached: boolean
  bare: boolean
  prunable: boolean
}

export async function listPorcelainWorktrees(repoPath: string): Promise<PorcelainWorktreeEntry[]> {
  const res = await runGitRaw(repoPath, ['worktree', 'list', '--porcelain'])
  if (!res.ok) {
    return []
  }
  const entries: PorcelainWorktreeEntry[] = []
  let current: PorcelainWorktreeEntry | null = null
  for (const rawLine of res.stdout.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) {
      if (current) {
        entries.push(current)
        current = null
      }
      continue
    }
    if (line.startsWith('worktree ')) {
      if (current) {
        entries.push(current)
      }
      current = {
        path: line.slice('worktree '.length).trim(),
        branch: null,
        detached: false,
        bare: false,
        prunable: false
      }
    } else if (current && line.startsWith('branch refs/heads/')) {
      current.branch = line.slice('branch refs/heads/'.length).trim()
    } else if (current && line === 'detached') {
      current.detached = true
    } else if (current && line === 'bare') {
      current.bare = true
    } else if (current && (line === 'prunable' || line.startsWith('prunable '))) {
      current.prunable = true
    }
  }
  if (current) {
    entries.push(current)
  }
  return entries
}

const MAX_DIRTY_FILE_PREVIEW = 50

export function parsePorcelainDirtyEntries(stdout: string): { count: number; files: string[] } {
  const lines = stdout
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.length > 0)
  const files: string[] = []
  const seen = new Set<string>()
  for (const line of lines) {
    if (files.length >= MAX_DIRTY_FILE_PREVIEW) {
      break
    }
    const rawPath = line.length > 3 ? line.slice(3) : ''
    const resolved = rawPath.includes(' -> ') ? (rawPath.split(' -> ').at(-1) ?? '') : rawPath
    const cleaned = resolved.replace(/^"|"$/g, '').trim()
    if (cleaned && !seen.has(cleaned)) {
      seen.add(cleaned)
      files.push(cleaned)
    }
  }
  return { count: lines.length, files }
}

export async function inspectDirtyEntries(
  checkoutPath: string
): Promise<{ count: number; files: string[] }> {
  const res = await runGitRaw(checkoutPath, ['status', '--porcelain', '--untracked-files=normal'])
  if (!res.ok) {
    return { count: -1, files: [] }
  }
  return parsePorcelainDirtyEntries(res.stdout)
}

export async function countDirtyEntries(checkoutPath: string): Promise<number> {
  return (await inspectDirtyEntries(checkoutPath)).count
}

export async function computeBranchDiffStats(
  repoPath: string,
  targetBranch: string,
  sourceBranch: string
): Promise<{
  aheadCount: number
  behindCount: number
  changedFileCount: number
  addedLines: number
  removedLines: number
  files: LocalBranchMergeChangedFile[]
}> {
  const targetRef = `refs/heads/${targetBranch}`
  const sourceRef = `refs/heads/${sourceBranch}`
  const [countsRes, numstat, statusRes] = await Promise.all([
    runGitRaw(repoPath, ['rev-list', '--left-right', '--count', `${targetRef}...${sourceRef}`]),
    runGitRaw(repoPath, ['diff', '--numstat', `${targetRef}...${sourceRef}`]),
    runGitRaw(repoPath, ['diff', '--name-status', `${targetRef}...${sourceRef}`])
  ])

  let behindCount = 0
  let aheadCount = 0
  if (countsRes.ok) {
    const parts = countsRes.stdout.trim().split(/\s+/)
    behindCount = Number.parseInt(parts[0] ?? '0', 10) || 0
    aheadCount = Number.parseInt(parts[1] ?? '0', 10) || 0
  }

  const statusByPath = new Map<string, string>()
  if (statusRes.ok) {
    for (const line of statusRes.stdout.split(/\r?\n/)) {
      const parts = line.split('\t')
      if (parts.length >= 2) {
        const code = (parts[0] ?? 'M').trim().slice(0, 1) || 'M'
        const filePath = (parts.at(-1) ?? '').trim()
        if (filePath) {
          statusByPath.set(filePath, code)
        }
      }
    }
  }

  let addedLines = 0
  let removedLines = 0
  let changedFileCount = 0
  const files: LocalBranchMergeChangedFile[] = []
  if (numstat.ok) {
    for (const line of numstat.stdout.split(/\r?\n/)) {
      if (!line.trim()) {
        continue
      }
      const parts = line.split('\t')
      if (parts.length < 3) {
        continue
      }
      const added = parts[0] === '-' ? 0 : Number.parseInt(parts[0]!, 10) || 0
      const removed = parts[1] === '-' ? 0 : Number.parseInt(parts[1]!, 10) || 0
      const relPath = parts.slice(2).join('\t').trim()
      if (!relPath) {
        continue
      }
      addedLines += added
      removedLines += removed
      changedFileCount += 1
      if (files.length < MAX_DIFF_FILES) {
        files.push({
          path: relPath,
          status: statusByPath.get(relPath) ?? 'M',
          addedLines: added,
          removedLines: removed
        })
      }
    }
  }
  return { aheadCount, behindCount, changedFileCount, addedLines, removedLines, files }
}
