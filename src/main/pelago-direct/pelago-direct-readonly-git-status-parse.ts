// Pure parsers, argv builders, and no-shell git exec helper for read-only Git `--name-status -z` inspection.
import { execFile } from 'node:child_process'
import { resolve } from 'node:path'
import { promisify } from 'node:util'
import { isDescendantOrEqual } from '../filesystem/local-file-io/filesystem-path-containment'

const execFileAsync = promisify(execFile)
const PREFLIGHT_TIMEOUT_MS = 3_000
const PREFLIGHT_MAX_BUFFER = 512 * 1024

export async function execGitNoShell(
  argv: readonly string[],
  timeoutMs = PREFLIGHT_TIMEOUT_MS
): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync('git', [...argv], {
      timeout: timeoutMs,
      maxBuffer: PREFLIGHT_MAX_BUFFER,
      windowsHide: true,
      env: {
        ...process.env,
        // Only a look: it must not hold the repository's lock while the employee commits.
        GIT_OPTIONAL_LOCKS: '0',
        GIT_TERMINAL_PROMPT: '0',
        GIT_PAGER: 'cat',
        GIT_EXTERNAL_DIFF: ''
      }
    })
    return stdout
  } catch {
    return null
  }
}

export const GIT_VALUE_TAKING_FLAGS = new Set([
  '-n', '--max-count', '--skip', '--since', '--after', '--until', '--before',
  '--author', '--committer', '--grep', '--format', '--pretty', '--date',
  '--decorate', '-U', '--unified', '--diff-filter', '--abbrev', '--relative'
])

const RENAME_FILTER_STRIP_RE =
  /^(?:--diff-filter(?:=.*)?|--no-renames|-M\S*|--find-renames(?:=.*)?|-C\S*|--find-copies(?:=.*)?|--find-copies-harder|--break-rewrites(?:=.*)?|-B\S*)$/

export type NameStatusEntry = {
  status: string
  oldPath?: string
  newPath: string
}

/** Strictly parses `git ... --name-status -z` NUL-delimited output; returns null on malformed output. */
export function parseGitNameStatusZ(stdout: string): NameStatusEntry[] | null {
  const rawTokens = stdout.split('\0')
  const entries: NameStatusEntry[] = []
  let i = 0
  while (i < rawTokens.length) {
    const status = rawTokens[i]!.replace(/^\r?\n+|\r?\n+$/g, '')
    if (!status) {
      i += 1
      continue
    }
    if (/^[RC]\d*$/i.test(status)) {
      const oldPath = rawTokens[i + 1]
      const newPath = rawTokens[i + 2]
      if (!oldPath || !newPath) {
        return null
      }
      entries.push({ status, oldPath, newPath })
      i += 3
      continue
    }
    if (/^[AMDUTX]+$/i.test(status)) {
      const path = rawTokens[i + 1]
      if (!path) {
        return null
      }
      entries.push({ status, newPath: path })
      i += 2
      continue
    }
    return null
  }
  return entries
}

/** Resolves the base directory that git `--name-status` output paths are relative to (`repoRoot` unless `--relative`). */
export function resolveGitOutputBaseDir(
  beforeDd: readonly string[],
  targetDir: string,
  repoRoot: string
): string | null {
  let baseDir = repoRoot
  for (let i = 0; i < beforeDd.length; i += 1) {
    const arg = beforeDd[i]!
    if (arg === '--no-relative') {
      baseDir = repoRoot
      continue
    }
    if (arg === '--relative') {
      baseDir = targetDir
      continue
    }
    if (arg.startsWith('--relative=')) {
      const rel = arg.slice('--relative='.length).trim()
      if (!rel) {
        baseDir = targetDir
        continue
      }
      if (rel.startsWith('/') || rel.startsWith('\\') || rel.includes('..') || /^[A-Za-z]:/.test(rel)) {
        return null
      }
      const candidate = resolve(repoRoot, rel)
      if (!isDescendantOrEqual(candidate, repoRoot)) {
        return null
      }
      baseDir = candidate
    }
  }
  return baseDir
}

export function stripFlagsForUnfilteredRenameCheck(
  beforeDd: readonly string[],
  nonRefArgs: ReadonlySet<string>
): string[] {
  const out: string[] = []
  for (let i = 0; i < beforeDd.length; i += 1) {
    const arg = beforeDd[i]!
    if (arg === '--diff-filter') {
      i += 1
      continue
    }
    if (RENAME_FILTER_STRIP_RE.test(arg) || nonRefArgs.has(arg)) {
      continue
    }
    out.push(arg)
  }
  return out
}

export function buildGitNameStatusArgv(
  prefix: readonly string[],
  targetDir: string,
  sub: string,
  beforeArgs: readonly string[],
  fromDd: readonly string[],
  forceRenameDetect: boolean
): string[] {
  const detect = forceRenameDetect ? ['-M20%', '-C20%'] : ['-M', '-C']
  if (sub === 'diff') {
    return [...prefix, '-C', targetDir, 'diff', '--no-ext-diff', '--no-textconv', ...beforeArgs, ...detect, '--name-status', '-z', ...fromDd]
  }
  return [...prefix, '-C', targetDir, sub, '--no-ext-diff', '--no-textconv', ...beforeArgs, ...detect, '--format=', '-m', '--name-status', '-z', ...fromDd]
}
