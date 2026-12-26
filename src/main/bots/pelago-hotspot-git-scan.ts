// Safe fixed-argv `git log` scanner for 30-day workspace commit hotspots (zero shell interpolation).
import { runProcess } from '@orca/process-host'
import { READONLY_GIT_NEGATIVE_PATHSPECS } from '../pelago-direct/pelago-direct-readonly-shell'
import { resolveTrustedSystemGitProgram } from '../pelago-direct/pelago-direct-shell-helpers'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'

export type HotspotCommitRecord = {
  sha: string
  timestampSec: number
  author: string
  files: string[]
}

/** Parses fixed-format `git log --format=@@@%H|%at|%an --name-only` stdout into commit records. */
export function parseGitHotspotLogOutput(rawStdout: string): HotspotCommitRecord[] {
  const commits: HotspotCommitRecord[] = []
  let current: HotspotCommitRecord | null = null
  for (const rawLine of rawStdout.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) {
      continue
    }
    if (line.startsWith('@@@')) {
      const [sha = '', tsRaw = '0', author = 'unknown'] = line.slice(3).split('|')
      const timestampSec = Number.isFinite(Number(tsRaw)) ? Math.floor(Number(tsRaw)) : 0
      current = { sha: sha.trim(), timestampSec, author: author.trim() || 'unknown', files: [] }
      commits.push(current)
      continue
    }
    if (current) {
      current.files.push(line.replaceAll('\\', '/'))
    }
  }
  return commits
}

/** Builds safe fixed-argv `git log` arguments (zero shell interpolation; enforces sensitive-file exclusion pathspecs). */
export function buildHotspotGitLogArgv(days = 30, maxCommits = 400): string[] {
  const clampedDays = Math.max(1, Math.min(365, Math.floor(Number.isFinite(days) ? days : 30)))
  const clampedMax = Math.max(10, Math.min(2000, Math.floor(Number.isFinite(maxCommits) ? maxCommits : 400)))
  return [
    'log',
    `--since=${clampedDays} days ago`,
    `--max-count=${clampedMax}`,
    '--no-merges',
    '--name-only',
    '--format=@@@%H|%at|%an',
    '--',
    '.',
    ...READONLY_GIT_NEGATIVE_PATHSPECS
  ]
}

/** Runs safe fixed-argv `git log` inside `workspaceDir` to retrieve commit history. */
export async function scanWorkspaceGitHotspotCommits(options: {
  workspaceDir: string
  days?: number
  maxCommits?: number
  timeoutMs?: number
  signal?: AbortSignal
}): Promise<HotspotCommitRecord[]> {
  const gitProgram = await resolveTrustedSystemGitProgram()
  const argv = buildHotspotGitLogArgv(options.days ?? 30, options.maxCommits ?? 400)
  const res = await runProcess(
    {
      program: gitProgram,
      args: argv,
      cwd: windowsFsPath(options.workspaceDir),
      timeoutMs: options.timeoutMs ?? 15_000,
      maxOutputBytes: 1024 * 1024,
      signal: options.signal
    },
    'head'
  )
  return res.code === 0 ? parseGitHotspotLogOutput(res.stdout) : []
}
