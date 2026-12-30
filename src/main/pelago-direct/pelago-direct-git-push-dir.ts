// Git `-C` / `cd &&` working-directory resolution (realpath-checked inside writable folders) and local-folder remote naming.
import { realpathSync, statSync } from 'node:fs'
import { posix, resolve } from 'node:path'
import { isDescendantOrEqual } from '../filesystem/local-file-io/filesystem-path-containment'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { commandReadings, type ShellCommand } from './pelago-direct-command-words'
import type { DirectReadScope } from './pelago-direct-plain-read'

const DYNAMIC_TOKEN_RE = /[$%`*?[\]{}()<>]/
const CD_PROGRAMS = new Set(['cd', 'chdir', 'set-location', 'sl', 'pushd', 'push-location'])
const CD_IGNORE_FLAGS = new Set(['-l', '-p', '--', '/d', '-path', '-literalpath'])
const GIT_GLOBAL_OPTS_WITH_VAL = new Set([
  '-c', '-C', '--git-dir', '--work-tree', '--namespace', '--config-env', '--attr-source', '--super-prefix'
])
const GIT_DISALLOWED_OVERRIDE_RE = /^(?:-c(?:.*)?|--(?:git-dir|work-tree|config-env)(?:=.*)?)$/

function hasDynamicToken(value: string): boolean {
  return !value.trim() || DYNAMIC_TOKEN_RE.test(value)
}

/** Extracts the single static target folder from a `cd`/`Set-Location`/`sl`/`pushd` command, or null if dynamic/ambiguous. */
export function extractCdTargetDir(cmd: ShellCommand): string | null {
  if (!CD_PROGRAMS.has(cmd.program)) {
    return null
  }
  const positionals: string[] = []
  for (const arg of cmd.args) {
    if (CD_IGNORE_FLAGS.has(arg.toLowerCase())) {
      continue
    }
    if (arg.startsWith('-')) {
      return null
    }
    positionals.push(arg)
  }
  if (positionals.length !== 1) {
    return null
  }
  const target = positionals[0]!.trim()
  if (!target || target === '-' || target.startsWith('~') || hasDynamicToken(target)) {
    return null
  }
  return target
}

export function isCdCommand(cmd: ShellCommand): boolean {
  return CD_PROGRAMS.has(cmd.program)
}

export type ParsedGitGlobalDirFlags = {
  dirs: string[]
  hasDisallowedOverride: boolean
  hasDynamicDashC: boolean
  subIndex: number
}

/** Parses leading `git` global options, stacking `-C` values sequentially while keeping `-c`/`--git-dir`/`--work-tree` standalone. */
export function extractGitDashCDirs(args: readonly string[]): ParsedGitGlobalDirFlags {
  const dirs: string[] = []
  let hasDisallowedOverride = false
  let hasDynamicDashC = false
  let idx = 0
  while (idx < args.length && args[idx]!.startsWith('-')) {
    const flag = args[idx]!
    if (GIT_DISALLOWED_OVERRIDE_RE.test(flag)) {
      hasDisallowedOverride = true
    }
    if (flag === '-C') {
      const next = args[idx + 1]
      if (!next || hasDynamicToken(next)) {
        hasDynamicDashC = true
      } else {
        dirs.push(next)
      }
      idx += 2
      continue
    }
    if (flag.startsWith('-C') && flag.length > 2) {
      const attached = flag.slice(2)
      if (hasDynamicToken(attached)) {
        hasDynamicDashC = true
      } else {
        dirs.push(attached)
      }
      idx += 1
      continue
    }
    idx += GIT_GLOBAL_OPTS_WITH_VAL.has(flag) ? 2 : 1
  }
  return { dirs, hasDisallowedOverride, hasDynamicDashC, subIndex: idx }
}

/** Resolves a stack of relative/absolute folder steps starting from `baseDir`. */
export function applyChainedDirs(baseDir: string, dirs: readonly string[]): string {
  let current = resolve(baseDir)
  for (const step of dirs) {
    current = resolve(current, step)
  }
  return current
}

/** Verifies via `realpathSync` that `candidateDir` exists as a directory strictly inside the employee's writable folders. */
export function isRealPathInsideWritableFoldersSync(
  candidateDir: string,
  scope: DirectReadScope | undefined
): { ok: true; realDir: string } | { ok: false } {
  if (!scope || !candidateDir.trim()) {
    return { ok: false }
  }
  const rawRoots = [scope.launchDirectory ?? '', ...(scope.writableAllowedDirs ?? [])]
    .map((dir) => dir.trim())
    .filter(Boolean)
  if (rawRoots.length === 0) {
    return { ok: false }
  }
  let realCandidate: string
  try {
    const stat = statSync(windowsFsPath(candidateDir))
    if (!stat.isDirectory()) {
      return { ok: false }
    }
    realCandidate = resolve(realpathSync(windowsFsPath(candidateDir)))
  } catch {
    return { ok: false }
  }
  for (const root of rawRoots) {
    try {
      const realRoot = resolve(realpathSync(windowsFsPath(root)))
      if (isDescendantOrEqual(realCandidate, realRoot)) {
        return { ok: true, realDir: realCandidate }
      }
    } catch {
      // Skip roots that do not exist on disk.
    }
  }
  return { ok: false }
}

/** Extracts the effective repo directory of a `git [-C ...] push` or `cd <dir> && git push` shell command. */
export function extractShellGitPushTargetDir(
  command: string,
  launchDirectory: string,
  cwd?: string
): { targetDir: string; explicit: boolean; ambiguous: boolean } | null {
  const readings = commandReadings(command)
  if (readings.length === 0) {
    return null
  }
  const baseDir = cwd?.trim() ? resolve(launchDirectory, cwd.trim()) : resolve(launchDirectory)
  let foundTarget: string | null = null
  let foundExplicit = false
  let foundAmbiguous = false
  for (const reading of readings) {
    let curDir = baseDir
    let hadCd = false
    let cdAmbiguous = false
    for (let i = 0; i < reading.commands.length; i += 1) {
      const cmd = reading.commands[i]!
      if (isCdCommand(cmd)) {
        const nextBefore = reading.commands[i + 1]?.before ?? ''
        const cdTarget = extractCdTargetDir(cmd)
        if (cdTarget && nextBefore.endsWith('&&')) {
          curDir = resolve(curDir, cdTarget)
          hadCd = true
        } else {
          cdAmbiguous = true
        }
        continue
      }
      if (cmd.program !== 'git') {
        continue
      }
      const parsed = extractGitDashCDirs(cmd.args)
      const sub = (cmd.args[parsed.subIndex] ?? '').toLowerCase()
      const rest = cmd.args.slice(parsed.subIndex + 1)
      const isPush = sub === 'push' || ((sub === 'subtree' || sub === 'lfs') && rest.includes('push'))
      if (!isPush) {
        continue
      }
      const explicit = hadCd || parsed.dirs.length > 0
      const ambiguous = cdAmbiguous || parsed.hasDisallowedOverride || parsed.hasDynamicDashC
      const targetDir = applyChainedDirs(curDir, parsed.dirs)
      if (foundTarget === null) {
        foundTarget = targetDir
        foundExplicit = explicit
        foundAmbiguous = ambiguous
      } else if (foundTarget !== targetDir || foundExplicit !== explicit || ambiguous) {
        foundAmbiguous = true
      }
    }
  }
  return foundTarget === null
    ? null
    : { targetDir: foundTarget, explicit: foundExplicit, ambiguous: foundAmbiguous }
}

/** Parses a local-folder or `file://` git remote URL into its plain folder name and canonical scope key. */
export function parseLocalRemoteInfo(
  rawUrl: string,
  repoRoot?: string
): { folderName: string; display: string; canonicalKey: string } | null {
  const trimmed = rawUrl.trim()
  if (!trimmed) {
    return null
  }
  if (/^(?:https?|ssh|git|ftp):\/\//i.test(trimmed) || /^(?:git@|ssh:\/\/git@)/i.test(trimmed)) {
    return null
  }
  let fsPath = trimmed
  if (/^file:\/\//i.test(trimmed)) {
    try {
      const u = new URL(trimmed)
      const rawPath = decodeURIComponent(u.pathname)
      fsPath = /^\/[A-Za-z]:\//.test(rawPath) ? rawPath.slice(1) : rawPath
    } catch {
      return null
    }
  } else if (
    !/^[A-Za-z]:[\\/]/.test(trimmed) &&
    !trimmed.startsWith('/') &&
    !trimmed.startsWith('./') &&
    !trimmed.startsWith('../') &&
    !trimmed.startsWith('.\\') &&
    !trimmed.startsWith('..\\') &&
    !trimmed.includes('/') &&
    !trimmed.includes('\\')
  ) {
    return null
  }
  const slashed = fsPath.replaceAll('\\', '/').replace(/\/+$/, '')
  if (!slashed || slashed === '/' || /^[A-Za-z]:$/.test(slashed)) {
    return null
  }
  const rawBase = slashed.split('/').at(-1) ?? ''
  const folderName = rawBase.replace(/\.git$/i, '').trim()
  if (!folderName || folderName === '.' || folderName === '..') {
    return null
  }
  const isAbs = slashed.startsWith('/') || /^[A-Za-z]:\//.test(slashed)
  const rootPosix = repoRoot ? repoRoot.trim().replaceAll('\\', '/').replace(/\/+$/, '') : ''
  const joined = isAbs ? slashed : rootPosix ? posix.join(rootPosix, slashed) : slashed
  const norm = posix.normalize(joined).replace(/\/+$/, '').replace(/\.git$/i, '')
  const canonical = process.platform === 'win32' || /^[A-Za-z]:\//.test(norm) ? norm.toLowerCase() : norm
  return { folderName, display: folderName, canonicalKey: `local:${canonical}` }
}

/** Parses an SSH or HTTP(S) git remote URL into host, repo slug, and plain-language display label. */
export function parseRepoUrlInfo(rawUrl: string): { host: string; slug: string; display: string } | null {
  const trimmed = rawUrl.trim().replace(/\.git$/i, '')
  const ssh = /^(?:git@|ssh:\/\/git@)([^:/]+)[:/](.+)$/i.exec(trimmed)
  if (ssh?.[1] && ssh[2]) {
    const host = ssh[1].toLowerCase()
    const slug = ssh[2].replace(/^\/+|\/+$/g, '')
    return { host, slug, display: host === 'github.com' ? `GitHub ${slug}` : `${host}/${slug}` }
  }
  try {
    const u = new URL(trimmed)
    const host = u.hostname.toLowerCase()
    const slug = u.pathname.replace(/^\/+|\/+$/g, '')
    if (!host || !slug) {
      return null
    }
    return { host, slug, display: host === 'github.com' ? `GitHub ${slug}` : `${host}/${slug}` }
  } catch {
    return null
  }
}
