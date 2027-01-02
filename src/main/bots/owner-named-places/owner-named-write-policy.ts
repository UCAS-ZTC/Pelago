// Security & file-type policy for writing to owner-named and chat-approved external places.
import { access } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, extname, resolve } from 'node:path'
import { isPelagoDataSegment } from '../../../shared/app-lifecycle/pelago-data-places'
import {
  isForbiddenOwnerNamedPath,
  normalizeComparablePath,
  type OwnerNamedPathPolicyOptions
} from './owner-named-path-policy'
import { isSensitiveExternalPathSegment } from '../../pelago-direct/pelago-direct-readonly-allowlist'
import { isSensitiveWorkspaceSecretPath } from '../../pelago-direct/pelago-direct-tool-registry'
import { hasProtectedWritableExternalPath } from '../../pelago-direct/pelago-direct-writable-allowlist'

export { normalizeComparablePath, type OwnerNamedPathPolicyOptions }

export type ExternalWriteScope = {
  /** Owner-named single files directly editable in place (0 sheets after pre-snapshot). */
  ownerNamedFiles?: readonly string[]
  /** Owner-named folders (new files/subfolders 0 sheets; editing existing files asks once). */
  ownerNamedDirs?: readonly string[]
  /** Chat-approved external write folders (`externalWriteGrant` kind='dir'). */
  approvedDirs?: readonly string[]
  /** Chat-approved external write single files (`externalWriteGrant` kind='file'). */
  approvedFiles?: readonly string[]
  /** Single-call approved external path (used only after an explicit one-off approval sheet). */
  oneShotApprovedPaths?: readonly string[]
}

const ALWAYS_ASK_EXEC_EXTS = new Set([
  '.exe', '.dll', '.msi', '.msp', '.mst', '.com', '.bat', '.cmd',
  '.ps1', '.psm1', '.psd1', '.ps1xml', '.psc1', '.cdxml',
  '.vbs', '.vbe', '.wsf', '.wsh', '.jse',
  '.lnk', '.reg', '.scr', '.url', '.hta', '.jar',
  '.pif', '.cpl', '.msc', '.chm', '.scf', '.ocx', '.sys', '.drv', '.inf',
  '.jnlp', '.application', '.appref-ms', '.settingcontent-ms', '.library-ms',
  '.searchconnector-ms', '.gadget', '.command', '.app', '.desktop',
  '.job', '.timer', '.service', '.cron'
])

const SHELL_CONFIG_BASENAMES = new Set([
  '.bashrc', '.bash_profile', '.bash_login', '.bash_logout', '.profile',
  '.zshrc', '.zprofile', '.zshenv', '.zlogin', '.zlogout',
  '.kshrc', '.cshrc', '.tcshrc', '.inputrc', '.gitconfig', '.gitattributes', '.gitmodules',
  'microsoft.powershell_profile.ps1', 'microsoft.vscode_profile.ps1', 'profile.ps1',
  'autorun.inf', 'crontab'
])

const PROJECT_MARKER_FILES = [
  'package.json',
  'tsconfig.json',
  'jsconfig.json',
  '.git',
  'pnpm-workspace.yaml',
  'pyproject.toml',
  'Cargo.toml',
  'go.mod',
  'Makefile'
] as const

const STARTUP_OR_AUTORUN_SEG_SEQUENCES: readonly (readonly string[])[] = [
  ['start menu', 'programs', 'startup'],
  ['.config', 'autostart'],
  ['.config', 'systemd', 'user'],
  ['library', 'launchagents'],
  ['library', 'launchdaemons'],
  ['etc', 'xdg', 'autostart'],
  ['windows', 'system32', 'tasks'],
  ['.config', 'fish', 'conf.d'],
  ['fish', 'conf.d'],
  ['.github', 'workflows']
]

const AUTORUN_SINGLE_SEGMENTS = new Set([
  '.husky', '.githooks', 'cron.d', 'cron.daily', 'cron.hourly', 'cron.weekly', 'cron.monthly'
])

function pathSegmentsLower(rawPath: string): string[] {
  const norm = rawPath.trim().replaceAll('\\', '/')
  const withoutDrive = /^[a-z]:\//i.test(norm) ? norm.slice(3) : norm
  return withoutDrive
    .split('/')
    .filter(Boolean)
    .map((seg) => seg.toLowerCase().replace(/[. ]+$/, ''))
}

function hasSegmentSequence(segs: readonly string[], seq: readonly string[]): boolean {
  if (seq.length === 0 || segs.length < seq.length) {
    return false
  }
  outer: for (let i = 0; i <= segs.length - seq.length; i += 1) {
    for (let j = 0; j < seq.length; j += 1) {
      if (segs[i + j] !== seq[j]) {
        continue outer
      }
    }
    return true
  }
  return false
}

/** True when `rawPath` sits inside `.git` / git-hook metadata (forbidden for external write). */
export function isGitInternalWritePath(rawPath: string): boolean {
  const segs = pathSegmentsLower(rawPath)
  return segs.includes('.git') || segs.includes('.husky') || segs.includes('.githooks')
}

/** True when `rawPath` is strictly forbidden for external writes (never even prompts). */
export function isForbiddenOwnerNamedWritePath(
  rawPath: string,
  options: OwnerNamedPathPolicyOptions = {}
): boolean {
  return isForbiddenOwnerNamedPath(rawPath, options) || isGitInternalWritePath(rawPath)
}

function isWindowsStylePath(rawPath: string, platform?: NodeJS.Platform): boolean {
  return (platform ?? process.platform) === 'win32' || /^[a-z]:[\\/]/i.test(rawPath.trim())
}

async function defaultHasProjectMarkerAsync(dir: string): Promise<boolean> {
  for (const marker of PROJECT_MARKER_FILES) {
    try {
      await access(resolve(dir, marker))
      return true
    } catch {
      // Missing or unreadable marker; keep walking parent directories.
    }
  }
  return false
}

function collectCodeProjectCandidateDirs(absPath: string, options?: { homeDir?: string; platform?: NodeJS.Platform }): string[] {
  const platform = options?.platform ?? process.platform
  const homeNorm = normalizeComparablePath(options?.homeDir ?? homedir(), platform)
  const dirs: string[] = []
  let cur = dirname(absPath)
  for (let depth = 0; depth < 12; depth += 1) {
    const curNorm = normalizeComparablePath(cur, platform)
    if (!curNorm || curNorm === '/' || /^[a-z]:\/?$/i.test(curNorm) || curNorm === homeNorm) {
      break
    }
    if (curNorm === `${homeNorm}/desktop` || curNorm === `${homeNorm}/downloads`) {
      break
    }
    dirs.push(cur)
    const parent = dirname(cur)
    if (parent === cur) {
      break
    }
    cur = parent
  }
  return dirs
}

function isInsideCodeProjectSync(
  absPath: string,
  options?: { homeDir?: string; platform?: NodeJS.Platform; hasProjectMarker?: (dir: string) => boolean }
): boolean {
  if (!options?.hasProjectMarker) {
    return false
  }
  return collectCodeProjectCandidateDirs(absPath, options).some((dir) => options.hasProjectMarker!(dir))
}

async function isInsideCodeProjectAsync(
  absPath: string,
  options?: { homeDir?: string; platform?: NodeJS.Platform; hasProjectMarker?: (dir: string) => boolean }
): Promise<boolean> {
  const dirs = collectCodeProjectCandidateDirs(absPath, options)
  if (options?.hasProjectMarker) {
    return dirs.some((dir) => options.hasProjectMarker!(dir))
  }
  for (const dir of dirs) {
    if (await defaultHasProjectMarkerAsync(dir)) {
      return true
    }
  }
  return false
}

function checkStaticAutoRunOrExec(
  absPath: string,
  options?: { platform?: NodeJS.Platform; homeDir?: string }
): 'yes' | 'no' | 'windows_js' {
  const cleaned = absPath.trim().replace(/[. ]+$/, '')
  if (!cleaned) {
    return 'yes'
  }
  const segs = pathSegmentsLower(cleaned)
  if (segs.length === 0) {
    return 'yes'
  }
  const base = segs.at(-1)!
  if (SHELL_CONFIG_BASENAMES.has(base) || (base === 'config.fish' && segs.includes('fish'))) {
    return 'yes'
  }
  if (segs.some((seg) => AUTORUN_SINGLE_SEGMENTS.has(seg))) {
    return 'yes'
  }
  if (STARTUP_OR_AUTORUN_SEG_SEQUENCES.some((seq) => hasSegmentSequence(segs, seq))) {
    return 'yes'
  }
  // Check IDE/agent config files (`.claude`, `.codex`, `.cursor`, `.gemini`, `.vscode`, `SOUL.md`, etc.)
  // excluding `delegations` which only matters inside shared deliverable roots.
  const withoutDelegations = segs.filter((seg, i) => !(i === 0 && seg === 'delegations')).join('/')
  if (withoutDelegations && hasProtectedWritableExternalPath(withoutDelegations)) {
    return 'yes'
  }
  const ext = extname(base).toLowerCase()
  if (ALWAYS_ASK_EXEC_EXTS.has(ext)) {
    return 'yes'
  }
  if (ext === '.js' && isWindowsStylePath(cleaned, options?.platform)) {
    return 'windows_js'
  }
  return 'no'
}

/**
 * True when writing `absPath` touches an executable, script-host target, startup folder, shell
 * configuration, scheduled task, or agent/IDE hook config that must ALWAYS ask the owner.
 */
export function isAutoRunOrExecutableWriteTarget(
  absPath: string,
  options?: {
    platform?: NodeJS.Platform
    homeDir?: string
    hasProjectMarker?: (dir: string) => boolean
  }
): boolean {
  const res = checkStaticAutoRunOrExec(absPath, options)
  if (res === 'windows_js') {
    return !isInsideCodeProjectSync(absPath.trim().replace(/[. ]+$/, ''), options)
  }
  return res === 'yes'
}

/** Async companion that checks ancestor code-project markers without blocking the main thread. */
export async function isAutoRunOrExecutableWriteTargetAsync(
  absPath: string,
  options?: {
    platform?: NodeJS.Platform
    homeDir?: string
    hasProjectMarker?: (dir: string) => boolean
  }
): Promise<boolean> {
  const res = checkStaticAutoRunOrExec(absPath, options)
  if (res === 'windows_js') {
    return !(await isInsideCodeProjectAsync(absPath.trim().replace(/[. ]+$/, ''), options))
  }
  return res === 'yes'
}

/** Plain-language explanation for why a forbidden external path is refused without prompting. */
export function explainForbiddenOwnerNamedPath(
  rawPath: string,
  access: 'read' | 'write',
  options: OwnerNamedPathPolicyOptions = {}
): string {
  const verbZh = access === 'write' ? '\u4fee\u6539' : '\u8bbf\u95ee'
  const verbEn = access === 'write' ? 'modify' : 'access'
  const trimmed = rawPath.trim()
  if (!trimmed || /^[\\/]{2}/.test(trimmed) || /(?:^|[\\/])\.\.(?:$|[\\/])/.test(trimmed)) {
    return `\u4e0d\u652f\u6301\u901a\u8fc7\u7f51\u7edc\u5171\u4eab\u3001\u4e0a\u7ea7\u8df3\u8f6c\u6216\u7279\u6b8a\u8bbe\u5907\u8def\u5f84${verbZh}\u8be5\u4f4d\u7f6e\u3002(Cannot ${verbEn} network, traversal, or device path "${trimmed}".)`
  }
  if (access === 'write' && isGitInternalWritePath(trimmed)) {
    return `\u4e0d\u80fd\u76f4\u63a5\u4fee\u6539 .git \u5185\u90e8\u6587\u4ef6\uff0c\u4ee5\u514d\u635f\u574f\u4ed3\u5e93\u8bb0\u5f55\u3002(Cannot modify internal .git files at "${trimmed}".)`
  }
  const platform = options.platform ?? process.platform
  const norm = normalizeComparablePath(trimmed, platform)
  const segs = pathSegmentsLower(trimmed)
  if (
    norm === '/' ||
    /^[a-z]:\/?$/i.test(norm) ||
    norm === normalizeComparablePath(options.homeDir ?? homedir(), platform)
  ) {
    return `\u4e0d\u80fd\u76f4\u63a5${verbZh}\u6574\u4e2a\u78c1\u76d8\u6839\u76ee\u5f55\u6216\u7528\u6237\u4e3b\u76ee\u5f55\uff0c\u8bf7\u6307\u5b9a\u91cc\u9762\u7684\u5177\u4f53\u5b50\u6587\u4ef6\u5939\u6216\u6587\u4ef6\u3002(Cannot ${verbEn} a drive root or home directory directly; specify a subfolder or file inside it.)`
  }
  if (segs.some(isPelagoDataSegment)) {
    if (segs.includes('bots')) {
      return `\u8fd9\u4e2a\u4f4d\u7f6e\u5c5e\u4e8e\u5176\u4ed6\u5458\u5de5\u7684\u79c1\u4eba\u5de5\u4f5c\u76ee\u5f55\uff0c\u4e0d\u80fd\u76f4\u63a5${verbZh}\u3002(Cannot ${verbEn} another employee's private folder.)`
    }
    return `\u8fd9\u4e2a\u4f4d\u7f6e\u5b58\u653e Pelago \u7684\u5185\u90e8\u6570\u636e\uff0c\u4e0d\u80fd\u76f4\u63a5${verbZh}\u3002(Cannot ${verbEn} internal Pelago data.)`
  }
  if (options.botsRoot) {
    const botsNorm = normalizeComparablePath(options.botsRoot, platform)
    if (norm === botsNorm || norm.startsWith(`${botsNorm}/`) || botsNorm.startsWith(`${norm}/`)) {
      return `\u8fd9\u4e2a\u4f4d\u7f6e\u5c5e\u4e8e\u5176\u4ed6\u5458\u5de5\u7684\u79c1\u4eba\u5de5\u4f5c\u76ee\u5f55\uff0c\u4e0d\u80fd\u76f4\u63a5${verbZh}\u3002(Cannot ${verbEn} another employee's private folder.)`
    }
  }
  if (segs.some((s) => isSensitiveExternalPathSegment(s)) || isSensitiveWorkspaceSecretPath(norm)) {
    return `\u8fd9\u4e2a\u6587\u4ef6\u5c5e\u4e8e\u5bc6\u94a5\u3001\u5bc6\u7801\u6216\u654f\u611f\u914d\u7f6e\uff0c\u4e3a\u4fdd\u62a4\u5b89\u5168\u4e0d\u80fd\u76f4\u63a5${verbZh}\u3002(Cannot ${verbEn} key, secret, or credential file "${basename(trimmed)}".)`
  }
  return `\u8fd9\u4e2a\u4f4d\u7f6e\u5c5e\u4e8e\u7cfb\u7edf\u3001\u7a0b\u5e8f\u6216\u53d7\u4fdd\u62a4\u76ee\u5f55\uff0c\u4e3a\u4fdd\u62a4\u7535\u8111\u5b89\u5168\u4e0d\u80fd\u76f4\u63a5${verbZh}\u3002(Cannot ${verbEn} system, program, or protected path "${trimmed}".)`
}

export function mergeExternalWriteScopes(
  a?: ExternalWriteScope,
  b?: ExternalWriteScope
): ExternalWriteScope | undefined {
  if (!a && !b) {
    return undefined
  }
  const uniq = (x?: readonly string[], y?: readonly string[]): string[] | undefined => {
    const merged = [...new Set([...(x ?? []), ...(y ?? [])])]
    return merged.length > 0 ? merged : undefined
  }
  const ownerNamedFiles = uniq(a?.ownerNamedFiles, b?.ownerNamedFiles)
  const ownerNamedDirs = uniq(a?.ownerNamedDirs, b?.ownerNamedDirs)
  const approvedDirs = uniq(a?.approvedDirs, b?.approvedDirs)
  const approvedFiles = uniq(a?.approvedFiles, b?.approvedFiles)
  const oneShotApprovedPaths = uniq(a?.oneShotApprovedPaths, b?.oneShotApprovedPaths)
  if (
    !ownerNamedFiles &&
    !ownerNamedDirs &&
    !approvedDirs &&
    !approvedFiles &&
    !oneShotApprovedPaths
  ) {
    return undefined
  }
  return {
    ...(ownerNamedFiles ? { ownerNamedFiles } : {}),
    ...(ownerNamedDirs ? { ownerNamedDirs } : {}),
    ...(approvedDirs ? { approvedDirs } : {}),
    ...(approvedFiles ? { approvedFiles } : {}),
    ...(oneShotApprovedPaths ? { oneShotApprovedPaths } : {})
  }
}
