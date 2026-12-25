// Pure POSIX-quoted SSH git command runner and porcelain/diff parsers for ssh-branch-merge.ts.
import type {
  LocalBranchMergeBlockedCode,
  LocalBranchMergeChangedFile,
  LocalBranchMergePreviewResult
} from '../../../shared/git/local-branch-merge-types'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import type { SshConnection } from '../../ssh/connection/ssh-connection'
import { execCommand, isSshCommandExitError } from '../../ssh/remote-exec/remote-exec-command'
import { connectRegisteredSshTarget, getSshConnectionManager } from '../../ssh/targets/ssh-target-registry'
import type { GitRawResult, PorcelainWorktreeEntry } from './local-branch-merge-helpers'

const SSH_GIT_TIMEOUT_MS = 25_000
const MAX_DIFF_FILES = 60
const SSH_GIT_PREFIX = [
  '-c',
  'core.hooksPath=/dev/null',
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

export async function requireSshMergeConnection(targetId: string): Promise<SshConnection> {
  const existing = getSshConnectionManager()?.getConnection(targetId)
  if (existing && existing.getState().status === 'connected') {
    return existing
  }
  await connectRegisteredSshTarget(targetId, { automatic: true, plainFallback: true })
  const connected = getSshConnectionManager()?.getConnection(targetId)
  if (!connected || connected.getState().status !== 'connected') {
    throw new Error(`SSH connection "${targetId}" is not connected.`)
  }
  return connected
}

export async function runSshGitRaw(
  conn: SshConnection,
  cwd: string,
  args: readonly string[]
): Promise<GitRawResult> {
  const cmd = `cd ${quotePosixShell(cwd)} && GIT_TERMINAL_PROMPT=0 GIT_EDITOR=true git ${[...SSH_GIT_PREFIX, ...args].map(quotePosixShell).join(' ')}`
  let stderr = ''
  try {
    const stdout = await execCommand(conn, cmd, {
      timeoutMs: SSH_GIT_TIMEOUT_MS,
      onStderr: (chunk) => {
        stderr += chunk
      }
    })
    return { ok: true, exitCode: 0, stdout, stderr }
  } catch (err) {
    const exitCode = isSshCommandExitError(err) ? err.exitCode : 1
    const stdout = isSshCommandExitError(err) ? err.stdout : ''
    const errMsg = stderr || (err instanceof Error ? err.message : String(err))
    return { ok: false, exitCode, stdout, stderr: errMsg }
  }
}

export function stripSshOriginRef(ref: string): string {
  const t = ref.trim()
  if (t.startsWith('refs/heads/')) { return t.slice('refs/heads/'.length) }
  if (t.startsWith('refs/remotes/origin/')) { return t.slice('refs/remotes/origin/'.length) }
  if (t.startsWith('origin/')) { return t.slice('origin/'.length) }
  return t
}

export function parseSshPorcelainWorktrees(stdout: string): PorcelainWorktreeEntry[] {
  const entries: PorcelainWorktreeEntry[] = []
  let current: PorcelainWorktreeEntry | null = null
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) {
      if (current) { entries.push(current); current = null }
      continue
    }
    if (line.startsWith('worktree ')) {
      if (current) { entries.push(current) }
      current = { path: line.slice('worktree '.length).trim(), branch: null, detached: false, bare: false, prunable: false }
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
  if (current) { entries.push(current) }
  return entries
}

export function parseSshConflictFiles(stdout: string): string[] {
  const conflicts = new Set<string>()
  for (const line of stdout.split(/\r?\n/)) {
    const m = /^CONFLICT \([^)]*\):.*?\bin\s+(.+?)\s*$/.exec(line.trim())
    if (m?.[1]) { conflicts.add(m[1].trim()) }
  }
  return [...conflicts].slice(0, 20)
}

export function parseSshDiffNumstat(
  numstatRes: GitRawResult,
  nameStatusRes: GitRawResult
): { addedLines: number; removedLines: number; changedFileCount: number; files: LocalBranchMergeChangedFile[] } {
  const statusByPath = new Map<string, string>()
  if (nameStatusRes.ok) {
    for (const line of nameStatusRes.stdout.split(/\r?\n/)) {
      const parts = line.split('\t')
      if (parts.length >= 2) {
        const filePath = (parts.at(-1) ?? '').trim()
        if (filePath) { statusByPath.set(filePath, (parts[0] ?? 'M').trim().slice(0, 1) || 'M') }
      }
    }
  }
  let addedLines = 0
  let removedLines = 0
  let changedFileCount = 0
  const files: LocalBranchMergeChangedFile[] = []
  if (numstatRes.ok) {
    for (const line of numstatRes.stdout.split(/\r?\n/)) {
      const parts = line.split('\t')
      if (parts.length < 3) { continue }
      const added = parts[0] === '-' ? 0 : Number.parseInt(parts[0]!, 10) || 0
      const removed = parts[1] === '-' ? 0 : Number.parseInt(parts[1]!, 10) || 0
      const relPath = parts.slice(2).join('\t').trim()
      if (!relPath) { continue }
      addedLines += added
      removedLines += removed
      changedFileCount += 1
      if (files.length < MAX_DIFF_FILES) {
        files.push({ path: relPath, status: statusByPath.get(relPath) ?? 'M', addedLines: added, removedLines: removed })
      }
    }
  }
  return { addedLines, removedLines, changedFileCount, files }
}

export function baseSshPreviewFail(
  input: { worktreeId: string; repoPath: string; targetBranch?: string | null },
  blockedCode: LocalBranchMergeBlockedCode,
  blockedReason: string,
  partial?: Partial<LocalBranchMergePreviewResult>
): LocalBranchMergePreviewResult {
  return {
    ok: true,
    worktreeId: input.worktreeId,
    repoPath: input.repoPath,
    sourceBranch: '',
    targetBranch: input.targetBranch?.trim() ?? '',
    targetCheckoutPath: null,
    sourceClean: true,
    sourceDirtyCount: 0,
    targetClean: true,
    targetDirtyCount: 0,
    aheadCount: 0,
    behindCount: 0,
    changedFileCount: 0,
    addedLines: 0,
    removedLines: 0,
    files: [],
    hasConflicts: false,
    conflictFiles: [],
    canMerge: false,
    blockedCode,
    blockedReason,
    ...partial
  }
}
