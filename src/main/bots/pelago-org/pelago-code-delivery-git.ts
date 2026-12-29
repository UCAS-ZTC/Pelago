// NUL-delimited safe git diff/status & bounded symlink-safe untracked line counter for code delivery summaries.
import { execFile } from 'node:child_process'
import { constants as fsConstants } from 'node:fs'
import { lstat, open } from 'node:fs/promises'
import { resolve } from 'node:path'
import { promisify } from 'node:util'
import type { PelagoCodeDeliveryFileStatus } from '../../../shared/ztc-bots/pelago-code-delivery-contract'
import { isDescendantOrEqual } from '../../filesystem/local-file-io/filesystem-path-containment'
import { assertNoSymlinkBetween } from '../../pelago-direct/pelago-direct-path-primitives'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'

const execFileAsync = promisify(execFile)

const NULL_HOOKS_PATH = process.platform === 'win32' ? 'NUL' : '/dev/null'
const GIT_SAFE_PREFIX = [
  '-c',
  'core.fsmonitor=false',
  '-c',
  'core.quotePath=false',
  '-c',
  `core.hooksPath=${NULL_HOOKS_PATH}`,
  '-c',
  'core.symlinks=false',
  '-c',
  'core.pager=cat',
  '-c',
  'core.sshCommand=false',
  '-c',
  'protocol.ext.allow=never',
  '-c',
  'filter.lfs.smudge=',
  '-c',
  'filter.lfs.process=',
  '-c',
  'core.attributesFile=',
  '--no-optional-locks'
]
const GIT_TIMEOUT_MS = 8_000
const GIT_MAX_BUFFER = 4 * 1024 * 1024
const MAX_UNTRACKED_COUNT_BYTES = 512 * 1024

function buildSanitizedGitEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    GIT_TERMINAL_PROMPT: '0',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_NO_REPLACE_OBJECTS: '1'
  }
  const allowKeys = [
    'PATH',
    'Path',
    'HOME',
    'USERPROFILE',
    'HOMEDRIVE',
    'HOMEPATH',
    'SYSTEMROOT',
    'SystemRoot',
    'COMSPEC',
    'ComSpec',
    'TEMP',
    'TMP',
    'TMPDIR',
    'LANG',
    'LC_ALL'
  ]
  for (const key of allowKeys) {
    const val = process.env[key]
    if (val !== undefined) {
      env[key] = val
    }
  }
  return env
}

export function stripBranchPrefix(raw: string): string {
  return raw.trim().replace(/^refs\/heads\//, '')
}

export function normalizeRelPath(p: string): string {
  return p.replaceAll('\\', '/').trim()
}

const LINE_ENDINGS_KNOWN_MS = 60_000
const lineEndingsByFolder = new Map<string, { args: readonly string[]; until: number }>()

/** How this folder's checkout ends lines, as Git itself answers. The environment above leaves out the system's
 *  settings, where Git for Windows keeps it, and without it every line of a changed file counts as changed. */
async function lineEndingArgs(cwd: string): Promise<readonly string[]> {
  const known = lineEndingsByFolder.get(cwd)
  if (known && known.until > Date.now()) {
    return known.args
  }
  const { GIT_CONFIG_NOSYSTEM: _noSystem, ...env } = buildSanitizedGitEnv()
  const system = process.env.GIT_CONFIG_SYSTEM
  // Exits with 1 when nobody set it.
  const answer = await execFileAsync('git', ['config', '--get', 'core.autocrlf'], {
    cwd: windowsFsPath(cwd),
    timeout: GIT_TIMEOUT_MS,
    encoding: 'utf8',
    env: { ...env, ...(system ? { GIT_CONFIG_SYSTEM: system } : {}) }
  }).catch(() => null)
  const value = answer?.stdout.trim().toLowerCase() ?? ''
  const args = ['true', 'input', 'false'].includes(value) ? ['-c', `core.autocrlf=${value}`] : []
  if (lineEndingsByFolder.size > 200) {
    lineEndingsByFolder.clear()
  }
  lineEndingsByFolder.set(cwd, { args, until: Date.now() + LINE_ENDINGS_KNOWN_MS })
  return args
}

export async function runGitSafeWithStderr(
  cwd: string,
  args: readonly string[]
): Promise<{ ok: true; stdout: string } | { ok: false; stderr: string }> {
  try {
    const { stdout } = await execFileAsync('git', [...GIT_SAFE_PREFIX, ...(await lineEndingArgs(cwd)), ...args], {
      cwd: windowsFsPath(cwd),
      timeout: GIT_TIMEOUT_MS,
      maxBuffer: GIT_MAX_BUFFER,
      encoding: 'utf8',
      env: buildSanitizedGitEnv()
    })
    return { ok: true, stdout }
  } catch (err) {
    const stderr =
      err && typeof err === 'object' && 'stderr' in err && typeof err.stderr === 'string'
        ? err.stderr.trim()
        : err instanceof Error
          ? err.message
          : 'git command failed'
    return { ok: false, stderr }
  }
}

export async function runGitSafe(cwd: string, args: readonly string[]): Promise<string | null> {
  const res = await runGitSafeWithStderr(cwd, args)
  return res.ok ? res.stdout : null
}

export function parseNulNumstat(raw: string): Map<string, { added: number; removed: number }> {
  const out = new Map<string, { added: number; removed: number }>()
  const tokens = raw.split('\0')
  for (let i = 0; i < tokens.length; i += 1) {
    const rec = tokens[i]!
    if (!rec) {
      continue
    }
    const firstTab = rec.indexOf('\t')
    const secondTab = firstTab !== -1 ? rec.indexOf('\t', firstTab + 1) : -1
    if (firstTab === -1 || secondTab === -1) {
      continue
    }
    const addedRaw = rec.slice(0, firstTab)
    const removedRaw = rec.slice(firstTab + 1, secondTab)
    let pathRaw = rec.slice(secondTab + 1)
    if (pathRaw === '') {
      // Rename/copy record under `git diff -z --numstat -M`: `\0<old>\0<new>\0`.
      const newPath = tokens[i + 2]
      i += 2
      pathRaw = newPath ?? ''
    }
    const rel = normalizeRelPath(pathRaw)
    if (!rel || addedRaw === '-' || removedRaw === '-') {
      continue
    }
    const added = Number.parseInt(addedRaw, 10)
    const removed = Number.parseInt(removedRaw, 10)
    if (Number.isFinite(added) && Number.isFinite(removed) && added >= 0 && removed >= 0) {
      out.set(rel, { added, removed })
    }
  }
  return out
}

function mapGitStatusCode(code: string): PelagoCodeDeliveryFileStatus {
  const first = code.charAt(0).toUpperCase()
  if (first === 'A' || first === 'C') {
    return 'added'
  }
  if (first === 'D') {
    return 'deleted'
  }
  if (first === 'R') {
    return 'renamed'
  }
  return 'modified'
}

export function parseNulNameStatus(raw: string): Map<string, PelagoCodeDeliveryFileStatus> {
  const out = new Map<string, PelagoCodeDeliveryFileStatus>()
  const tokens = raw.split('\0')
  for (let i = 0; i < tokens.length; i += 1) {
    const code = tokens[i]!
    if (!code) {
      continue
    }
    const status = mapGitStatusCode(code)
    const first = code.charAt(0).toUpperCase()
    if (first === 'R' || first === 'C') {
      const newPath = normalizeRelPath(tokens[i + 2] ?? '')
      i += 2
      if (newPath) {
        out.set(newPath, status)
      }
    } else {
      const path = normalizeRelPath(tokens[i + 1] ?? '')
      i += 1
      if (path) {
        out.set(path, status)
      }
    }
  }
  return out
}

export function parseNulUntrackedPaths(raw: string): string[] {
  const out: string[] = []
  const tokens = raw.split('\0')
  for (let i = 0; i < tokens.length; i += 1) {
    const entry = tokens[i]!
    if (entry.length < 4) {
      continue
    }
    const xy = entry.slice(0, 2)
    const path = normalizeRelPath(entry.slice(3))
    if (xy[0] === 'R' || xy[0] === 'C') {
      i += 1
    }
    if (xy === '??' && path) {
      out.push(path)
    }
  }
  return out
}

export async function countUntrackedFileLinesSafe(
  realWorktreeRoot: string,
  relPath: string
): Promise<number | undefined> {
  const target = resolve(realWorktreeRoot, relPath)
  if (!isDescendantOrEqual(target, realWorktreeRoot)) {
    return undefined
  }
  const safe = await assertNoSymlinkBetween(realWorktreeRoot, target)
    .then(() => true)
    .catch(() => false)
  if (!safe) {
    return undefined
  }
  const fsTarget = windowsFsPath(target)
  const st = await lstat(fsTarget).catch(() => null)
  if (!st || st.isSymbolicLink() || !st.isFile() || st.size > MAX_UNTRACKED_COUNT_BYTES) {
    return undefined
  }
  if (st.size === 0) {
    return 0
  }
  const openFlags = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0)
  const handle = await open(fsTarget, openFlags).catch(() => null)
  if (!handle) {
    return undefined
  }
  try {
    const fdStat = await handle.stat()
    if (!fdStat.isFile() || fdStat.size > MAX_UNTRACKED_COUNT_BYTES) {
      return undefined
    }
    const buf = Buffer.allocUnsafe(fdStat.size)
    let offset = 0
    while (offset < fdStat.size) {
      const { bytesRead } = await handle.read(buf, offset, fdStat.size - offset, offset)
      if (bytesRead <= 0) {
        break
      }
      offset += bytesRead
    }
    const slice = buf.subarray(0, offset)
    if (slice.includes(0)) {
      return undefined
    }
    const text = slice.toString('utf8')
    return text.length === 0 ? 0 : text.replace(/\r?\n$/, '').split(/\r?\n/).length
  } catch {
    return undefined
  } finally {
    await handle.close().catch(() => undefined)
  }
}

export async function resolveCurrentBranch(
  worktreePath: string,
  compareRef?: string
): Promise<string> {
  const abbrev = await runGitSafe(worktreePath, ['rev-parse', '--abbrev-ref', 'HEAD'])
  const cleanedAbbrev = abbrev ? stripBranchPrefix(abbrev) : ''
  if (cleanedAbbrev && cleanedAbbrev !== 'HEAD') {
    return cleanedAbbrev
  }
  const sym = await runGitSafe(worktreePath, ['symbolic-ref', '--short', 'HEAD'])
  const cleanedSym = sym ? stripBranchPrefix(sym) : ''
  if (cleanedSym) {
    return cleanedSym
  }
  const fromCompare = compareRef ? stripBranchPrefix(compareRef) : ''
  if (fromCompare && fromCompare !== 'HEAD') {
    return fromCompare
  }
  const shortHead = await runGitSafe(worktreePath, ['rev-parse', '--short', 'HEAD'])
  return shortHead?.trim() ? `detached@${shortHead.trim()}` : ''
}
