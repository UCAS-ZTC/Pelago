// Security policy for owner-named and chat-approved external read-only places.
import { homedir } from 'node:os'
import { posix } from 'node:path'
import { hasAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { isPelagoDataSegment } from '../../../shared/app-lifecycle/pelago-data-places'
import { hasUnsafeWindowsSegment } from '../../pelago-direct/pelago-direct-plain-read'
import { isSensitiveExternalPathSegment } from '../../pelago-direct/pelago-direct-readonly-allowlist'
import { isSensitiveWorkspaceSecretPath } from '../../pelago-direct/pelago-direct-tool-registry'
import { getCanonicalUserDataPath } from '../../persistence/loading-store/user-data-path'
import { botsRootFolder } from '../bot-home'

export type OwnerNamedPathPolicyOptions = {
  platform?: NodeJS.Platform
  homeDir?: string
  env?: Readonly<Record<string, string | undefined>>
  botsRoot?: string | null
  userDataDirs?: readonly string[]
}

const CONTROL_OR_BIDI_RE =
  /[\p{Cc}\u200b-\u200f\u2028\u2029\u202a-\u202e\u2060-\u206f\ufeff]/u
const UNC_OR_DEVICE_RE = /^[\\/]{2}/
const TRAVERSAL_SEG_RE = /(?:^|[\\/])\.\.(?:$|[\\/])/
const WIN_DRIVE_ABS_RE = /^[a-z]:[\\/]/i
const WIN_DRIVE_ROOT_RE = /^[a-z]:\/?$/i

const WIN_FORBIDDEN_TOP_DIRS = new Set([
  'windows',
  'program files',
  'program files (x86)',
  'programdata',
  'system volume information',
  '$recycle.bin',
  'recovery',
  'perflogs',
  'msocache',
  'config.msi',
  'boot',
  'efi'
])

const POSIX_FORBIDDEN_TREES: readonly string[] = [
  '/etc',
  '/private/etc',
  '/proc',
  '/sys',
  '/dev',
  '/boot',
  '/sbin',
  '/usr',
  '/bin',
  '/lib',
  '/lib64',
  '/lib32',
  '/libx32',
  '/run',
  '/root',
  '/system',
  '/library',
  '/applications',
  '/cores',
  '/volumes',
  '/network',
  '/var/log',
  '/var/run',
  '/var/lib',
  '/var/db',
  '/var/root',
  '/var/spool',
  '/var/cache',
  '/private/var/log',
  '/private/var/run',
  '/private/var/lib',
  '/private/var/db',
  '/private/var/root',
  '/private/var/spool',
  '/private/var/cache'
]

const POSIX_FORBIDDEN_EXACT = new Set([
  '/',
  '/users',
  '/home',
  '/var',
  '/private',
  '/private/var',
  '/tmp',
  '/private/tmp',
  '/var/folders',
  '/private/var/folders'
])

/** Normalizes a path to forward slashes for case-aware containment checks. */
export function normalizeComparablePath(rawPath: string, platform = process.platform): string {
  const slashed = rawPath.trim().replaceAll('\\', '/')
  const normalized = posix.normalize(slashed)
  const stripped =
    normalized === '/' || /^[a-z]:\/$/i.test(normalized)
      ? normalized
      : normalized.replace(/\/+$/, '')
  return platform === 'win32' || WIN_DRIVE_ABS_RE.test(stripped)
    ? stripped.toLowerCase()
    : stripped
}

function isSameOrDescendant(candidate: string, ancestor: string): boolean {
  if (!ancestor) {
    return false
  }
  const cleanAncestor = ancestor.replace(/\/+$/, '')
  if (!cleanAncestor) {
    return candidate.startsWith('/')
  }
  return candidate === cleanAncestor || candidate.startsWith(`${cleanAncestor}/`)
}

function overlapsProtectedTree(candidate: string, protectedRoot: string): boolean {
  return isSameOrDescendant(candidate, protectedRoot) || isSameOrDescendant(protectedRoot, candidate)
}

function safeDefaultBotsRoot(): string | null {
  if (!hasAppEnvironment()) {
    return null
  }
  try {
    return botsRootFolder()
  } catch {
    return null
  }
}

function safeDefaultUserDataDir(): string | null {
  if (!hasAppEnvironment()) {
    return null
  }
  try {
    return getCanonicalUserDataPath()
  } catch {
    return null
  }
}

function collectWindowsEnvForbiddenDirs(
  env: Readonly<Record<string, string | undefined>>,
  platform: NodeJS.Platform
): string[] {
  const keys = [
    'SystemRoot',
    'WINDIR',
    'ProgramFiles',
    'ProgramFiles(x86)',
    'ProgramData',
    'APPDATA',
    'LOCALAPPDATA'
  ]
  const out: string[] = []
  for (const key of keys) {
    const val = env[key]?.trim()
    if (val && (WIN_DRIVE_ABS_RE.test(val) || val.startsWith('/'))) {
      out.push(normalizeComparablePath(val, platform))
    }
  }
  return out
}

function isForbiddenWindowsPath(
  norm: string,
  env: Readonly<Record<string, string | undefined>>,
  platform: NodeJS.Platform
): boolean {
  if (WIN_DRIVE_ROOT_RE.test(norm)) {
    return true
  }
  const rest = norm.slice(3)
  const segments = rest.split('/').filter(Boolean)
  if (segments.length === 0) {
    return true
  }
  const top = segments[0]!.toLowerCase()
  if (WIN_FORBIDDEN_TOP_DIRS.has(top)) {
    return true
  }
  if (top === 'users') {
    // `C:\\Users` and the home folder of anybody on this computer.
    if (segments.length <= 2) {
      return true
    }
    const second = segments[1]!.toLowerCase()
    if (second === 'default' || second === 'all users' || second === 'default user') {
      return true
    }
    if (segments.length >= 3 && segments[2]!.toLowerCase() === 'appdata') {
      return true
    }
  }
  for (const envDir of collectWindowsEnvForbiddenDirs(env, platform)) {
    if (isSameOrDescendant(norm, envDir)) {
      return true
    }
  }
  return false
}

const segments0 = (path: string): string => path.split('/').find(Boolean) ?? ''

function isForbiddenPosixPath(norm: string): boolean {
  const low = norm.toLowerCase()
  if (POSIX_FORBIDDEN_EXACT.has(low)) {
    return true
  }
  if (POSIX_FORBIDDEN_TREES.some((root) => isSameOrDescendant(low, root))) {
    return true
  }
  if ((segments0(low) === 'users' || segments0(low) === 'home') && low.split('/').filter(Boolean).length === 2) {
    return true
  }
  // Block `/Users/<user>/Library` (macOS Keychain, Application Support, cookies, mail).
  const segs = low.split('/').filter(Boolean)
  if (segs[0] === 'users' && segs.length >= 3 && segs[2] === 'library') {
    return true
  }
  return false
}

/**
 * True when `rawPath` must NEVER be opened via owner path naming or one-time read approval.
 * Callers must check BOTH before and after `realpath` resolution.
 */
export function isForbiddenOwnerNamedPath(
  rawPath: string,
  options: OwnerNamedPathPolicyOptions = {}
): boolean {
  if (!rawPath || rawPath !== rawPath.trim()) {
    return true
  }
  if (CONTROL_OR_BIDI_RE.test(rawPath) || UNC_OR_DEVICE_RE.test(rawPath)) {
    return true
  }
  if (TRAVERSAL_SEG_RE.test(rawPath)) {
    return true
  }
  const isWinAbs = WIN_DRIVE_ABS_RE.test(rawPath)
  const isPosixAbs = rawPath.startsWith('/')
  if (!isWinAbs && !isPosixAbs) {
    return true
  }
  const withoutDrive = isWinAbs ? rawPath.slice(2) : rawPath
  if (withoutDrive.includes(':')) {
    return true
  }
  if (hasUnsafeWindowsSegment(withoutDrive.replace(/[\\/]+$/, ''))) {
    return true
  }
  const platform = options.platform ?? process.platform
  const env = options.env ?? process.env
  const norm = normalizeComparablePath(rawPath, platform)

  if (isWinAbs ? isForbiddenWindowsPath(norm, env, platform) : isForbiddenPosixPath(norm)) {
    return true
  }

  // Block the user's home directory itself (descendants remain allowed unless separately forbidden).
  const rawHome = options.homeDir ?? homedir()
  if (rawHome && (WIN_DRIVE_ABS_RE.test(rawHome) || rawHome.startsWith('/'))) {
    const homeNorm = normalizeComparablePath(rawHome, platform)
    if (norm === homeNorm) {
      return true
    }
    if (isSameOrDescendant(norm, `${homeNorm}/appdata`) || isSameOrDescendant(norm, `${homeNorm}/library`)) {
      return true
    }
  }

  const botsRoot = options.botsRoot !== undefined ? options.botsRoot : safeDefaultBotsRoot()
  if (botsRoot && (WIN_DRIVE_ABS_RE.test(botsRoot) || botsRoot.startsWith('/'))) {
    if (overlapsProtectedTree(norm, normalizeComparablePath(botsRoot, platform))) {
      return true
    }
  }

  const userDataDirs =
    options.userDataDirs !== undefined
      ? options.userDataDirs
      : (() => {
          const def = safeDefaultUserDataDir()
          return def ? [def] : []
        })()
  for (const dataDir of userDataDirs) {
    if (dataDir && (WIN_DRIVE_ABS_RE.test(dataDir) || dataDir.startsWith('/'))) {
      if (overlapsProtectedTree(norm, normalizeComparablePath(dataDir, platform))) {
        return true
      }
    }
  }

  const segments = (isWinAbs ? norm.slice(3) : norm).split('/').filter(Boolean)
  for (const seg of segments) {
    if (isPelagoDataSegment(seg) || isSensitiveExternalPathSegment(seg)) {
      return true
    }
  }
  if (isSensitiveWorkspaceSecretPath(norm)) {
    return true
  }
  return false
}
