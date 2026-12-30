// Resolves and validates a single shell move/rename/copy/mkdir command among the employee's own files.
import { lstatSync, type Stats } from 'node:fs'
import { basename, dirname, extname, join, posix, resolve } from 'node:path'
import { isENOENT } from '../filesystem/local-file-io/filesystem-path-containment'
import {
  isAutoRunOrExecutableWriteTarget,
  isForbiddenOwnerNamedWritePath
} from '../bots/owner-named-places/owner-named-write-policy'
import {
  isCleanPathText,
  type OwnFileMoveKind,
  type ParsedOwnFileMove,
  parseOwnFileMoveCommand,
  WIN_DRIVE_PREFIX_RE
} from './pelago-direct-own-file-moves-parse'
import {
  type DirectReadScope,
  isEmployeeHome,
  isOwnFreeWrite,
  isPlainReadableFile
} from './pelago-direct-plain-read'
import { hasProtectedWritableExternalPath } from './pelago-direct-writable-allowlist'

export { parseOwnFileMoveCommand, type OwnFileMoveKind, type ParsedOwnFileMove }

export type OwnFileMove = {
  kind: OwnFileMoveKind
  from?: string
  to: string
  /** True only for `mkdir` when `to` already exists as a real non-symlink directory. */
  toIsExistingDir?: boolean
}

export type OwnFileMoveScope = DirectReadScope & {
  isBotSession?: boolean
  isStructuredWorkerSession?: boolean
}

const IDENTITY_FILE_NAMES = new Set(['soul.md', 'agents.md', 'claude.md', 'bot.json'])
const EXECUTABLE_OR_SCRIPT_EXTS = new Set([
  '.ps1', '.psm1', '.psd1', '.ps1xml', '.psc1', '.cdxml', '.bat', '.cmd', '.com', '.exe', '.msi', '.msp', '.scr', '.pif',
  '.cpl', '.msc', '.chm', '.scf', '.ocx', '.sys', '.drv', '.jnlp', '.gadget', '.application', '.appref-ms',
  '.settingcontent-ms', '.library-ms', '.searchconnector-ms',
  '.sh', '.bash', '.zsh', '.csh', '.ksh', '.fish',
  '.js', '.mjs', '.cjs', '.jsx', '.ts', '.mts', '.cts', '.tsx',
  '.py', '.pyw', '.pth', '.pyz', '.pyzw', '.rb', '.pl', '.php', '.lua',
  '.vb', '.vbs', '.vbe', '.wsf', '.wsh', '.hta', '.jse',
  '.lnk', '.url', '.desktop', '.command', '.app', '.dll', '.so', '.dylib', '.jar', '.reg', '.inf'
])

function normalizePosix(raw: string): string {
  return posix.normalize(raw.trim().replaceAll('\\', '/')).replace(/\/+$/, '')
}

function isEqualOrInside(candidate: string, folder: string): boolean {
  const a = normalizePosix(candidate).toLowerCase()
  const b = normalizePosix(folder).toLowerCase()
  return b !== '' && (a === b || a.startsWith(`${b}/`))
}

function statNoFollow(
  absPath: string
): { status: 'exists'; stat: Stats } | { status: 'missing' } | { status: 'error' } {
  try {
    return { status: 'exists', stat: lstatSync(absPath) }
  } catch (error) {
    return isENOENT(error) ? { status: 'missing' } : { status: 'error' }
  }
}

function normalizedBaseName(absPath: string): string {
  return basename(absPath).trim().replace(/[. ]+$/, '')
}

function isProtectedMemoryPath(absPath: string, launchDirectory: string): boolean {
  const normPath = normalizePosix(absPath).toLowerCase()
  const normHome = normalizePosix(launchDirectory).toLowerCase()
  if (!normPath.startsWith(`${normHome}/`)) {
    return false
  }
  const firstSeg = (normPath.slice(normHome.length + 1).split('/')[0] ?? '').replace(/[. ]+$/, '')
  return firstSeg === 'memory.md' || firstSeg === 'memory'
}

function isProtectedWritableExternal(absPath: string, scope: DirectReadScope): boolean {
  if (scope.launchDirectory && isEqualOrInside(absPath, scope.launchDirectory)) {
    return false
  }
  const normPath = normalizePosix(absPath)
  for (const dir of scope.writableAllowedDirs ?? []) {
    const normDir = normalizePosix(dir)
    if (normDir && normPath.toLowerCase().startsWith(`${normDir.toLowerCase()}/`)) {
      return hasProtectedWritableExternalPath(normPath.slice(normDir.length + 1))
    }
  }
  return false
}

function hasValidExistingAncestor(target: string, writableRoots: readonly string[]): boolean {
  let cur = dirname(target)
  for (let depth = 0; depth < 64; depth += 1) {
    if (!writableRoots.some((root) => isEqualOrInside(cur, root))) {
      return false
    }
    const info = statNoFollow(cur)
    if (info.status === 'error') {
      return false
    }
    if (info.status === 'exists') {
      return !info.stat.isSymbolicLink() && info.stat.isDirectory()
    }
    const parent = dirname(cur)
    if (parent === cur) {
      return false
    }
    cur = parent
  }
  return false
}

function resolveAllowedBaseDir(
  home: string,
  cwd: string | undefined,
  writableRoots: readonly string[],
  isWinScope: boolean
): string | null {
  if (cwd === undefined || cwd.trim() === '') {
    return resolve(home)
  }
  if (!isCleanPathText(cwd) || (!isWinScope && cwd.includes('\\'))) {
    return null
  }
  const baseDir = resolve(home, cwd)
  if (!writableRoots.some((root) => isEqualOrInside(baseDir, root))) {
    return null
  }
  const info = statNoFollow(baseDir)
  return info.status === 'exists' && !info.stat.isSymbolicLink() && info.stat.isDirectory()
    ? baseDir
    : null
}

/** Recognizes a safe single file rename/move/copy or folder creation among the employee's own files; else null. */
export function ownFileMove(
  command: string,
  cwd: string | undefined,
  scope: OwnFileMoveScope
): OwnFileMove | null {
  if (
    scope.isBotSession !== true ||
    scope.isStructuredWorkerSession === true ||
    scope.actsForOwner !== true ||
    !scope.launchDirectory ||
    !isEmployeeHome(scope.launchDirectory)
  ) {
    return null
  }
  const parsed = parseOwnFileMoveCommand(command)
  if (!parsed) {
    return null
  }
  const home = scope.launchDirectory
  const isWinScope = WIN_DRIVE_PREFIX_RE.test(home.trim())
  // On POSIX, backslashes inside quotes are literal filename characters rather than directory separators.
  if (
    !isWinScope &&
    ((parsed.from !== undefined &&
      (parsed.from.includes('\\') || WIN_DRIVE_PREFIX_RE.test(parsed.from))) ||
      parsed.to.includes('\\') ||
      WIN_DRIVE_PREFIX_RE.test(parsed.to))
  ) {
    return null
  }
  const writableRoots = [home, ...(scope.writableAllowedDirs ?? [])]
  const baseDir = resolveAllowedBaseDir(home, cwd, writableRoots, isWinScope)
  if (baseDir === null) {
    return null
  }
  // Exclude read-only shared folders and subordinate homes so `isOwnFreeWrite` only accepts writable roots.
  const writableScope: OwnFileMoveScope = {
    ...scope,
    readonlyAllowedDirs: [],
    subordinateHomes: [],
    sessionTempDirs: []
  }
  const isWritableTarget = (absPath: string): boolean => {
    const base = normalizedBaseName(absPath)
    return (
      base.length > 0 &&
      !base.startsWith('.') &&
      !IDENTITY_FILE_NAMES.has(base.toLowerCase()) &&
      isOwnFreeWrite(absPath, writableScope) &&
      !isProtectedWritableExternal(absPath, writableScope)
    )
  }

  if (parsed.kind === 'mkdir') {
    const cleanTo = parsed.to.replace(/[\\/]+$/, '')
    if (!cleanTo) {
      return null
    }
    const resolvedTo = resolve(baseDir, cleanTo)
    const externalMkdirRoots = [
      ...(scope.externalWriteScope?.ownerNamedDirs ?? []),
      ...(scope.externalWriteScope?.approvedDirs ?? [])
    ]
    const isInternalMkdir = isWritableTarget(resolvedTo)
    const toBase = normalizedBaseName(resolvedTo)
    const isExternalMkdir =
      !isInternalMkdir &&
      externalMkdirRoots.length > 0 &&
      toBase.length > 0 &&
      !toBase.startsWith('.') &&
      !isForbiddenOwnerNamedWritePath(resolvedTo) &&
      !isAutoRunOrExecutableWriteTarget(resolvedTo) &&
      externalMkdirRoots.some((root) => {
        const normRoot = normalizePosix(root).toLowerCase()
        const normTo = normalizePosix(resolvedTo).toLowerCase()
        return Boolean(normRoot) && normTo.startsWith(`${normRoot}/`)
      })
    if (!isInternalMkdir && !isExternalMkdir) {
      return null
    }
    const toInfo = statNoFollow(resolvedTo)
    if (toInfo.status === 'error') {
      return null
    }
    if (toInfo.status === 'exists') {
      return !toInfo.stat.isSymbolicLink() && toInfo.stat.isDirectory()
        ? { kind: 'mkdir', to: resolvedTo, toIsExistingDir: true }
        : null
    }
    const allowedRoots = isInternalMkdir ? writableRoots : externalMkdirRoots
    return hasValidExistingAncestor(resolvedTo, allowedRoots) ? { kind: 'mkdir', to: resolvedTo } : null
  }

  if (!parsed.from || /[\\/]$/.test(parsed.from)) {
    return null
  }
  const resolvedFrom = resolve(baseDir, parsed.from)
  const fromAllowed =
    parsed.kind === 'move'
      ? isWritableTarget(resolvedFrom) && !isProtectedMemoryPath(resolvedFrom, home)
      : isPlainReadableFile(resolvedFrom, scope)
  if (!fromAllowed) {
    return null
  }
  const fromInfo = statNoFollow(resolvedFrom)
  if (fromInfo.status !== 'exists' || fromInfo.stat.isSymbolicLink() || !fromInfo.stat.isFile()) {
    return null
  }

  let finalTo: string
  if (parsed.renameInPlace) {
    finalTo = join(dirname(resolvedFrom), parsed.to)
    if (statNoFollow(finalTo).status !== 'missing') {
      return null
    }
  } else {
    const hasTrailingSlash = /[\\/]$/.test(parsed.to)
    const cleanTo = hasTrailingSlash ? parsed.to.replace(/[\\/]+$/, '') : parsed.to
    if (!cleanTo) {
      return null
    }
    const candidateTo = resolve(baseDir, cleanTo)
    const candInfo = statNoFollow(candidateTo)
    if (candInfo.status === 'error') {
      return null
    }
    if (candInfo.status === 'exists') {
      if (candInfo.stat.isSymbolicLink() || !candInfo.stat.isDirectory()) {
        return null
      }
      finalTo = join(candidateTo, basename(resolvedFrom))
      if (statNoFollow(finalTo).status !== 'missing') {
        return null
      }
    } else {
      if (hasTrailingSlash) {
        return null
      }
      finalTo = candidateTo
    }
  }

  const parentInfo = statNoFollow(dirname(finalTo))
  if (parentInfo.status !== 'exists' || parentInfo.stat.isSymbolicLink() || !parentInfo.stat.isDirectory()) {
    return null
  }
  if (!isWritableTarget(finalTo)) {
    return null
  }
  const fromExt = extname(normalizedBaseName(resolvedFrom)).toLowerCase()
  const toExt = extname(normalizedBaseName(finalTo)).toLowerCase()
  if (EXECUTABLE_OR_SCRIPT_EXTS.has(toExt) && toExt !== fromExt) {
    return null
  }
  return { kind: parsed.kind, from: resolvedFrom, to: finalTo }
}
