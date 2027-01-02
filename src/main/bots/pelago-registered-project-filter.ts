// Zero-trust path validation and scope filter for owner-registered local project & worktree roots.
import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { posix } from 'node:path'
import { hasAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import {
  PELAGO_DATA_DIR_NAMES,
  isPelagoDataDirName,
  isPelagoDataSegment
} from '../../shared/app-lifecycle/pelago-data-places'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import { getProfileUserDataPath } from '../orca-profiles/profile-storage-paths'
import {
  type DirectReadScope,
  hasUnsafeWindowsSegment
} from '../pelago-direct/pelago-direct-plain-read'
import { isSensitiveExternalPathSegment } from '../pelago-direct/pelago-direct-readonly-allowlist'
import { isSensitiveWorkspaceSecretPath } from '../pelago-direct/pelago-direct-tool-registry'
import { getCanonicalUserDataPath } from '../persistence/loading-store/user-data-path'
import { botsRootFolder } from './bot-home'
import type { ReadOnlySessionMode } from './bot-look-around-policy'

export type RegisteredProjectFilterOptions = {
  platform?: NodeJS.Platform
  homeDir?: string | null
  botsRoot?: string | null
  userDataDirs?: readonly string[]
  launchDirectory?: string
}

export type RegisteredProjectScope = DirectReadScope & {
  governancePolicy?: PelagoGovernancePolicy
  readOnlyMode?: ReadOnlySessionMode | null
  isStructuredWorkerSession?: boolean
  isIsolatedStep?: boolean
  platform?: NodeJS.Platform
}

const CONTROL_OR_BIDI_RE =
  /[\p{Cc}\u200b-\u200f\u2028\u2029\u202a-\u202e\u2060-\u206f\ufeff]/u
const UNC_OR_DEVICE_RE = /^[\\/]{2}/
const TRAVERSAL_SEG_RE = /(?:^|[\\/])\.\.(?:$|[\\/])/
const WIN_DRIVE_ABS_RE = /^[a-z]:[\\/]/i
const WIN_DRIVE_ROOT_RE = /^[a-z]:\/?$/i
const BOT_HOME_DATA_ROOT_RE = /^(.*\/([^/]+))\/bots\/[^/]+$/i

const WIN_FORBIDDEN_TOP_DIRS = new Set([
  'windows', 'program files', 'program files (x86)', 'programdata',
  'system volume information', '$recycle.bin', 'recovery', 'perflogs',
  'msocache', 'config.msi', 'boot', 'efi'
])

const POSIX_FORBIDDEN_EXACT = new Set([
  '/', '/users', '/home', '/var', '/private', '/private/var', '/tmp',
  '/private/tmp', '/var/folders', '/private/var/folders', '/mnt', '/volumes', '/opt', '/srv'
])

const POSIX_FORBIDDEN_TREES: readonly string[] = [
  '/etc', '/private/etc', '/proc', '/sys', '/dev', '/boot', '/sbin', '/usr',
  '/bin', '/lib', '/lib64', '/lib32', '/libx32', '/run', '/root',
  '/system', '/library', '/applications'
]

function normPosix(raw: string): string {
  const normalized = posix.normalize(raw.trim().replaceAll('\\', '/'))
  return normalized === '/' || /^[a-z]:\/$/i.test(normalized)
    ? normalized
    : normalized.replace(/\/+$/, '')
}

function isCaseInsensitivePath(pathA: string, pathB: string, platform?: NodeJS.Platform): boolean {
  return (
    (platform ?? process.platform) === 'win32' ||
    WIN_DRIVE_ABS_RE.test(pathA) ||
    WIN_DRIVE_ABS_RE.test(pathB)
  )
}

/** Case-sensitive containment on POSIX paths; case-insensitive on Windows paths. */
export function isPathWithinFolderCaseAware(
  candidatePosix: string,
  rootPosix: string,
  platform?: NodeJS.Platform
): boolean {
  const cand = normPosix(candidatePosix)
  const root = normPosix(rootPosix)
  if (!cand || !root) {
    return false
  }
  const fold = isCaseInsensitivePath(cand, root, platform)
  const a = fold ? cand.toLowerCase() : cand
  const b = fold ? root.toLowerCase() : root
  return b === '/' ? a.startsWith('/') : a === b || a.startsWith(`${b}/`)
}

function isSameOrDescendantFolded(candidate: string, ancestor: string): boolean {
  const a = candidate.toLowerCase()
  const b = ancestor.replace(/\/+$/, '').toLowerCase()
  return b ? a === b || a.startsWith(`${b}/`) : a.startsWith('/')
}

function safeRealPosix(rawPath: string): string | null {
  try {
    return normPosix(realpathSync(rawPath))
  } catch {
    return null
  }
}

function collectDefaultPelagoDataDirs(options: RegisteredProjectFilterOptions): string[] {
  const raw: string[] = []
  let botsRoot: string | null = null
  if (options.botsRoot !== undefined) {
    botsRoot = options.botsRoot
  } else if (hasAppEnvironment()) {
    try { botsRoot = botsRootFolder() } catch { botsRoot = null }
  }
  if (botsRoot) {
    const cleanBots = normPosix(botsRoot)
    raw.push(cleanBots)
    const dataDir = posix.dirname(cleanBots)
    if (posix.basename(cleanBots).toLowerCase() === 'bots' && isPelagoDataDirName(posix.basename(dataDir))) {
      raw.push(dataDir)
    }
  }
  if (options.userDataDirs !== undefined) {
    raw.push(...options.userDataDirs)
  } else if (hasAppEnvironment()) {
    for (const getter of [getCanonicalUserDataPath, getProfileUserDataPath]) {
      try {
        const dir = getter()
        if (dir) { raw.push(dir) }
      } catch { /* ignore unavailable profile paths */ }
    }
  }
  if (options.launchDirectory) {
    const match = BOT_HOME_DATA_ROOT_RE.exec(normPosix(options.launchDirectory))
    if (match?.[1] && isPelagoDataDirName(match[2] ?? '')) { raw.push(match[1]) }
  }
  const out = new Set<string>()
  for (const entry of raw) {
    const trimmed = entry?.trim()
    if (!trimmed || (!WIN_DRIVE_ABS_RE.test(trimmed) && !trimmed.startsWith('/'))) { continue }
    out.add(normPosix(trimmed))
    const real = safeRealPosix(trimmed)
    if (real) { out.add(real) }
  }
  return [...out]
}

function collectHomeDirs(options: RegisteredProjectFilterOptions): string[] {
  const rawHome = options.homeDir !== undefined ? options.homeDir : homedir()
  if (!rawHome || (!WIN_DRIVE_ABS_RE.test(rawHome) && !rawHome.startsWith('/'))) {
    return []
  }
  const out = new Set<string>([normPosix(rawHome)])
  const real = safeRealPosix(rawHome)
  if (real) { out.add(real) }
  return [...out]
}

/**
 * True when `rawPath` must NEVER be accepted as an owner-registered local project folder:
 * whole disks, user home directories or their ancestors, Pelago data directories or their ancestors,
 * system directories, UNC/device/short-name paths, or sensitive folders.
 */
export function isDisallowedRegisteredProjectPath(
  rawPath: string,
  options: RegisteredProjectFilterOptions = {}
): boolean {
  if (
    !rawPath ||
    rawPath !== rawPath.trim() ||
    CONTROL_OR_BIDI_RE.test(rawPath) ||
    UNC_OR_DEVICE_RE.test(rawPath) ||
    TRAVERSAL_SEG_RE.test(rawPath)
  ) {
    return true
  }
  const isWinAbs = WIN_DRIVE_ABS_RE.test(rawPath) || /^[a-z]:$/i.test(rawPath)
  const isPosixAbs = rawPath.startsWith('/')
  if (!isWinAbs && !isPosixAbs) { return true }
  const withoutDrive = isWinAbs ? rawPath.slice(2) : rawPath
  if (withoutDrive.includes(':') || hasUnsafeWindowsSegment(withoutDrive.replace(/[\\/]+$/, ''))) {
    return true
  }
  const norm = normPosix(rawPath)
  const low = norm.toLowerCase()
  if (isWinAbs) {
    if (WIN_DRIVE_ROOT_RE.test(low)) { return true }
    const segs = low.slice(3).split('/').filter(Boolean)
    if (segs.length === 0 || WIN_FORBIDDEN_TOP_DIRS.has(segs[0]!)) { return true }
    if (segs[0] === 'users') {
      if (segs.length <= 2 || segs[1] === 'default' || segs[1] === 'all users' || segs[1] === 'default user') {
        return true
      }
      // Block AppData, AppData/Roaming, AppData/Local directly (while allowing test tmpdir subdirs on Windows).
      if (segs[2] === 'appdata' && (segs.length <= 4 || segs[3] !== 'local' || segs[4] !== 'temp')) {
        return true
      }
    }
  } else {
    if (
      POSIX_FORBIDDEN_EXACT.has(low) ||
      POSIX_FORBIDDEN_TREES.some((root) => isSameOrDescendantFolded(low, root))
    ) {
      return true
    }
    const segs = low.split('/').filter(Boolean)
    if ((segs[0] === 'users' || segs[0] === 'home') && segs.length <= 2) { return true }
    if (segs[0] === 'users' && segs.length >= 3 && segs[2] === 'library') { return true }
  }
  for (const home of collectHomeDirs(options)) {
    if (isSameOrDescendantFolded(home, norm)) { return true }
    for (const name of PELAGO_DATA_DIR_NAMES) {
      const dataInHome = `${home.replace(/\/+$/, '')}/${name}`
      if (isSameOrDescendantFolded(norm, dataInHome) || isSameOrDescendantFolded(dataInHome, norm)) {
        return true
      }
    }
  }
  for (const dataDir of collectDefaultPelagoDataDirs(options)) {
    if (isSameOrDescendantFolded(norm, dataDir) || isSameOrDescendantFolded(dataDir, norm)) {
      return true
    }
  }
  const segs = (isWinAbs ? norm.slice(3) : norm).split('/').filter(Boolean)
  if (segs.some((seg) => isPelagoDataSegment(seg) || isSensitiveExternalPathSegment(seg))) {
    return true
  }
  return isSensitiveWorkspaceSecretPath(norm)
}

/**
 * Returns vetted owner-registered local project & worktree directories active for this scope.
 * Never active on non-owner turns, strict (`approval`) mode, read-only modes, or isolated workers.
 */
export function registeredProjectFolders(scope: RegisteredProjectScope): string[] {
  if (
    scope.actsForOwner !== true ||
    scope.governancePolicy === 'approval' ||
    scope.readOnlyMode != null ||
    scope.isStructuredWorkerSession === true ||
    scope.isIsolatedStep === true ||
    !scope.registeredProjectDirs?.length
  ) {
    return []
  }
  const seen = new Set<string>()
  const out: string[] = []
  const platform = scope.platform ?? process.platform
  for (const raw of scope.registeredProjectDirs) {
    const trimmed = raw?.trim()
    if (!trimmed || isDisallowedRegisteredProjectPath(trimmed, { launchDirectory: scope.launchDirectory, platform })) {
      continue
    }
    const clean = normPosix(trimmed)
    const key = platform === 'win32' || WIN_DRIVE_ABS_RE.test(clean) ? clean.toLowerCase() : clean
    if (!seen.has(key)) {
      seen.add(key)
      out.push(trimmed)
    }
  }
  return out
}

/** Merges vetted registered project folders into directory-listing / search sandbox options. */
export function registeredSearchDirSandboxOpts<
  T extends RegisteredProjectScope & {
    writableAllowedDirs?: readonly string[]
    externalWriteScope?: DirectReadScope['externalWriteScope']
  }
>(ctx: T) {
  const regDirs = registeredProjectFolders(ctx)
  const readonlyAllowedDirs =
    regDirs.length > 0
      ? [...new Set([...(ctx.readonlyAllowedDirs ?? []), ...regDirs])]
      : ctx.readonlyAllowedDirs
  return readonlyAllowedDirs?.length || ctx.writableAllowedDirs?.length || ctx.externalWriteScope
    ? {
        readonlyAllowedDirs,
        writableAllowedDirs: ctx.writableAllowedDirs,
        externalWriteScope: ctx.externalWriteScope
      }
    : undefined
}
