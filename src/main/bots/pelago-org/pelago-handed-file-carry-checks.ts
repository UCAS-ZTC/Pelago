// Security guards, read-scope fallback, and formatting helpers for handed-over work auto-carry.
import { lstat } from 'node:fs/promises'
import { basename, isAbsolute, relative, resolve } from 'node:path'
import { toCurrentPelagoPath } from '../../data-places/data-places-in-force'
import type { Bot } from '../../../shared/bot-types'
import {
  PELAGO_DELEGATION_MAX_SHARED_FILE_BYTES,
  type PelagoDelegationSkippedSharedFile
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { isDescendantOrEqual, isENOENT } from '../../filesystem/local-file-io/filesystem-path-containment'
import {
  assertCleanRawPath,
  canonicalAcrossWsl
} from '../../pelago-direct/pelago-direct-path-primitives'
import {
  isSensitiveWorkspaceSecretPath,
  resolveSandboxedReadPath
} from '../../pelago-direct/pelago-direct-path-sandbox'
import { hasSensitiveExternalRelativePath } from '../../pelago-direct/pelago-direct-readonly-allowlist'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import { botHomeFolder } from '../bot-home'
import {
  mergeUniqueAllowedDirs,
  resolveSharedDeliverableZonesForBot,
  splitSharedDeliverableDirs
} from '../pelago-shared-deliverables'
import type { IssuerSharedFileReadScope } from './pelago-delegation-shared-files'
import { resolveOptionalBotsRoot } from './pelago-delegation-shared-files-cleanup'
import { subordinateWorkFolders } from './pelago-subordinate-work-folders'

const PROTECTED_IDENTITY_MEMORY_RE = /^(?:(?:soul|agents|claude|memory|user)\.md|bot\.json|memory\/.*)$/i

export function dedupePathKeyForCarry(absPath: string): string {
  return process.platform === 'win32' ? absPath.toLowerCase() : absPath
}

export function normalizeForPlatformFs(raw: string): string {
  return process.platform !== 'win32' && !/^[A-Za-z]:[\\/]/.test(raw) ? raw.replaceAll('\\', '/') : raw
}

function isProtectedIdentityOrMemoryRel(rel: string): boolean {
  const cleaned = rel
    .replaceAll('\\', '/')
    .split('/')
    .filter(Boolean)
    .map((seg) => seg.replace(/[. ]+$/, ''))
    .join('/')
  return Boolean(cleaned && PROTECTED_IDENTITY_MEMORY_RE.test(cleaned))
}

/** Checks workspace secret patterns without false-triggering on the `.pelago/bots/<folder>/` host prefix. */
export function isSensitiveCarryTargetPath(
  absPath: string,
  botsRoot?: string | null,
  botHome?: string | null
): boolean {
  const resolved = resolve(windowsFsPath(absPath))
  const name = basename(resolved)
  if (name.startsWith('.') || isSensitiveWorkspaceSecretPath(name) || hasSensitiveExternalRelativePath(name)) {
    return true
  }
  if (botHome) {
    const normHome = resolve(windowsFsPath(botHome))
    if (isDescendantOrEqual(resolved, normHome) && resolved !== normHome) {
      return isSensitiveWorkspaceSecretPath(relative(normHome, resolved))
    }
  }
  if (botsRoot) {
    const normRoot = resolve(windowsFsPath(botsRoot))
    if (isDescendantOrEqual(resolved, normRoot) && resolved !== normRoot) {
      const segs = relative(normRoot, resolved).split(/[\\/]+/).filter(Boolean)
      return segs.length >= 2 ? isSensitiveWorkspaceSecretPath(segs.slice(1).join('/')) : false
    }
  }
  return isSensitiveWorkspaceSecretPath(resolved)
}
/** True when `absPath` points to an employee's identity or memory file (`SOUL.md`, `bot.json`, `MEMORY.md`, `memory/*`). */
export function isBotIdentityOrMemoryPath(
  absPath: string,
  botsRoot?: string | null,
  botHome?: string | null
): boolean {
  const resolved = resolve(windowsFsPath(absPath))
  if (botHome) {
    const normHome = resolve(windowsFsPath(botHome))
    if (isDescendantOrEqual(resolved, normHome) && resolved !== normHome) {
      if (isProtectedIdentityOrMemoryRel(relative(normHome, resolved))) { return true }
    }
  }
  if (botsRoot) {
    const normRoot = resolve(windowsFsPath(botsRoot))
    if (isDescendantOrEqual(resolved, normRoot) && resolved !== normRoot) {
      const segs = relative(normRoot, resolved).split(/[\\/]+/).filter(Boolean)
      if (segs.length >= 2 && isProtectedIdentityOrMemoryRel(segs.slice(1).join('/'))) { return true }
    }
  }
  return false
}

export async function resolveFallbackBotReadScope(args: {
  bot: Bot
  bots: readonly Bot[]
  departments?: readonly PelagoDepartmentRecord[]
  botsRoot?: string | null
}): Promise<IssuerSharedFileReadScope | null> {
  const root = resolveOptionalBotsRoot(args.botsRoot)
  if (!root || !args.bot.folder) { return null }
  const launchDirectory = botHomeFolder(args.bot, root)
  const [zones, subordinateHomes] = await Promise.all([
    resolveSharedDeliverableZonesForBot({
      bot: args.bot,
      actsForOwner: true,
      departments: args.departments,
      ensureDirs: false,
      botsRoot: root
    }).catch(() => []),
    subordinateWorkFolders({
      manager: args.bot,
      bots: args.bots,
      departments: args.departments ?? [],
      botsRoot: root
    }).catch(() => [])
  ])
  const shared = splitSharedDeliverableDirs(zones)
  return {
    launchDirectory,
    actsForOwner: true,
    readonlyAllowedDirs: [...mergeUniqueAllowedDirs(shared.readonlyDirs, subordinateHomes)],
    subordinateHomes,
    writableAllowedDirs: [...shared.writableDirs]
  }
}

export async function probePathKind(candidate: string): Promise<'file' | 'dir' | 'missing'> {
  try {
    const norm = normalizeForPlatformFs(candidate)
    if (process.platform !== 'win32' && /^[A-Za-z]:[\\/]/.test(norm)) { return 'missing' }
    const st = await lstat(windowsFsPath(norm))
    return st.isDirectory() ? 'dir' : 'file'
  } catch {
    return 'missing'
  }
}

const MAX_PATH_PROBES = 400

/** A long text full of numbers (`3.5`) looks like many file names: each is looked up once, and only so many. */
export function createPathKindProbe(): typeof probePathKind {
  const seen = new Map<string, ReturnType<typeof probePathKind>>()
  return (candidate) => {
    const known = seen.get(candidate)
    if (known) {
      return known
    }
    if (seen.size >= MAX_PATH_PROBES) {
      return Promise.resolve('missing')
    }
    const found = probePathKind(candidate)
    seen.set(candidate, found)
    return found
  }
}

/** The owner's own file stays where it is: whoever gets the task works on that file, not on a copy beside it. */
export function isOwnerNamedForIssuer(
  issuerScope: IssuerSharedFileReadScope,
  absPath: string
): boolean {
  const target = resolve(windowsFsPath(absPath))
  const named = issuerScope.ownerNamedPlaces
  return Boolean(
    named?.dirs.some((dir) => isDescendantOrEqual(target, resolve(windowsFsPath(dir)))) ||
      named?.files.some(
        (file) =>
          dedupePathKeyForCarry(resolve(windowsFsPath(file))) === dedupePathKeyForCarry(target)
      )
  )
}

export async function canAssigneeReadPath(
  assigneeScope: IssuerSharedFileReadScope | null,
  absPath: string
): Promise<boolean> {
  if (!assigneeScope) { return false }
  try {
    await resolveSandboxedReadPath(assigneeScope.launchDirectory, absPath, {
      readonlyAllowedDirs: assigneeScope.readonlyAllowedDirs,
      subordinateHomes: assigneeScope.subordinateHomes,
      writableAllowedDirs: assigneeScope.writableAllowedDirs,
      readonlyAllowedFiles: assigneeScope.readonlyAllowedFiles,
      actsForOwner: true
    })
    return true
  } catch {
    return false
  }
}

export function isInsideAssigneeKnownFolders(
  assigneeScope: IssuerSharedFileReadScope | null,
  rawOrAbs: string
): boolean {
  if (!assigneeScope) { return false }
  const norm = normalizeForPlatformFs(rawOrAbs)
  if (!isAbsolute(norm)) { return false }
  const target = resolve(windowsFsPath(norm))
  const dirs = [
    assigneeScope.launchDirectory,
    ...(assigneeScope.writableAllowedDirs ?? []),
    ...(assigneeScope.readonlyAllowedDirs ?? []),
    ...(assigneeScope.subordinateHomes ?? [])
  ]
  return dirs.some((d) => isDescendantOrEqual(target, resolve(windowsFsPath(d))))
}

export async function resolveOwnerAbsoluteSource(
  rawPath: string,
  botsRoot: string | null
): Promise<
  | { ok: true; targetPath: string; canonicalKey: string; sizeBytes: number }
  | { ok: false; reason: string; isDir?: boolean }
> {
  const norm = toCurrentPelagoPath(normalizeForPlatformFs(rawPath))
  try { assertCleanRawPath(norm) } catch { return { ok: false, reason: 'invalid file path' } }
  if (/^[\\/]{2}/.test(norm) || !isAbsolute(norm)) {
    return { ok: false, reason: 'sender cannot read this path' }
  }
  const abs = resolve(windowsFsPath(norm))
  let info: Awaited<ReturnType<typeof lstat>>
  try {
    info = await lstat(windowsFsPath(abs))
  } catch (err) {
    return { ok: false, reason: isENOENT(err) ? 'file does not exist' : 'cannot access file' }
  }
  if (info.isDirectory()) { return { ok: false, reason: 'directory', isDir: true } }
  if (info.isSymbolicLink()) { return { ok: false, reason: 'symbolic links cannot be copied' } }
  if (!info.isFile()) { return { ok: false, reason: 'not a regular file' } }
  const real = await canonicalAcrossWsl(abs)
  if (isSensitiveCarryTargetPath(abs, botsRoot) || isSensitiveCarryTargetPath(real, botsRoot)) {
    return { ok: false, reason: 'sensitive or secret file cannot be copied' }
  }
  if (isBotIdentityOrMemoryPath(abs, botsRoot) || isBotIdentityOrMemoryPath(real, botsRoot)) {
    return { ok: false, reason: 'employee identity or memory file cannot be copied' }
  }
  if (info.size > PELAGO_DELEGATION_MAX_SHARED_FILE_BYTES) {
    return { ok: false, reason: 'file exceeds the 20 MB limit' }
  }
  return {
    ok: true,
    targetPath: windowsFsPath(real),
    canonicalKey: dedupePathKeyForCarry(real),
    sizeBytes: info.size
  }
}

/** Human-readable note returned to the issuer/sender when referenced files could not be attached. */
export function formatSkippedSharedFilesNote(
  skipped: readonly PelagoDelegationSkippedSharedFile[] | undefined
): string {
  if (!skipped || skipped.length === 0) { return '' }
  const items = skipped.map((s) => `${s.path} (${s.reason})`).join('; ')
  return `Referenced file(s) not attached: ${items}.`
}
