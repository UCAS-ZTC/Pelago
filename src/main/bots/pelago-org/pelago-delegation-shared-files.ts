// Sandboxed validation and copy staging (`received/<delegationId>/`) for delegation shared reference files.
import { randomUUID } from 'node:crypto'
import { constants as fsConstants } from 'node:fs'
import { lstat, mkdir, open, rename, unlink } from 'node:fs/promises'
import { basename, extname, isAbsolute, join, resolve } from 'node:path'
import type { Bot } from '../../../shared/bot-types'
import { clampUtf8TextPrefix } from '../../../shared/text/utf8-byte-limits'
import {
  PELAGO_DELEGATION_MAX_SHARED_FILES,
  PELAGO_DELEGATION_MAX_SHARED_FILE_BYTES,
  type PelagoDelegationSharedFile
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import {
  isDescendantOrEqual,
  isENOENT
} from '../../filesystem/local-file-io/filesystem-path-containment'
import {
  assertCleanRawPath,
  assertNoSymlinkBetween,
  canonicalAcrossWsl,
  PathSandboxError
} from '../../pelago-direct/pelago-direct-path-primitives'
import {
  isSensitiveWorkspaceSecretPath,
  resolveSandboxedReadPath
} from '../../pelago-direct/pelago-direct-path-sandbox'
import type { DirectReadScope } from '../../pelago-direct/pelago-direct-plain-read'
import { hasSensitiveExternalRelativePath } from '../../pelago-direct/pelago-direct-readonly-allowlist'
import { realpathAcrossWslDriveMount, windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import { botHomeFolder } from '../bot-home'
import {
  cleanupStagedDelegationSharedFiles,
  PELAGO_DELEGATION_RECEIVED_DIRNAME,
  resolveOptionalBotsRoot,
  safeDelegationReceivedDirName
} from './pelago-delegation-shared-files-cleanup'

export { PELAGO_DELEGATION_RECEIVED_DIRNAME, safeDelegationReceivedDirName }

const NOFOLLOW_FLAG = typeof fsConstants.O_NOFOLLOW === 'number' ? fsConstants.O_NOFOLLOW : 0
const COPY_CHUNK_BYTES = 256 * 1024
const WINDOWS_RESERVED_BASENAME_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i

export type IssuerSharedFileReadScope = DirectReadScope & {
  launchDirectory: string
  readonlyAllowedFiles?: readonly string[]
  /** What the owner named in the issuer's chat: a task that names it too opens it for whoever does the task. */
  ownerNamedPlaces?: { dirs: readonly string[]; files: readonly string[] }
}

export type ValidatedSharedFileSource = {
  targetPath: string
  canonicalKey: string
  sourceName: string
  sizeBytes: number
}

function dedupePathKey(absPath: string): string {
  return process.platform === 'win32' ? absPath.toLowerCase() : absPath
}

function sanitizeStagedFilename(rawName: string): string {
  const base = basename(rawName)
    .replace(/[<>:"/\\|?*\p{Cc}]/gu, '_')
    .replace(/^\.+/, '')
    .trim()
  if (!base || base === '.' || base === '..') {
    throw new PathSandboxError(`Invalid shared file name "${rawName}".`)
  }
  if (isSensitiveWorkspaceSecretPath(base) || hasSensitiveExternalRelativePath(base)) {
    throw new PathSandboxError(`Refusing to share sensitive credential file "${rawName}".`)
  }
  return WINDOWS_RESERVED_BASENAME_RE.test(base) ? `file-${base}` : base
}

async function allocateUniqueFilename(
  destDir: string,
  preferred: string,
  usedLower: Set<string>
): Promise<string> {
  const ext = extname(preferred)
  const rawStem = ext && preferred.length > ext.length ? preferred.slice(0, -ext.length) : preferred
  // Reserve headroom for `-999` collision suffixes so UTF-8 component length stays <= 248 bytes on Linux/macOS/Windows.
  const maxStemBytes = Math.max(16, 240 - Buffer.byteLength(ext, 'utf8'))
  const stem = clampUtf8TextPrefix(rawStem, maxStemBytes).trim() || 'file'
  for (let suffix = 1; suffix <= 999; suffix += 1) {
    const candidate = suffix === 1 ? `${stem}${ext}` : `${stem}-${suffix}${ext}`
    const lower = candidate.toLowerCase()
    if (usedLower.has(lower)) {
      continue
    }
    const existing = await lstat(windowsFsPath(join(destDir, candidate))).catch((err: unknown) =>
      isENOENT(err) ? null : Promise.reject(err)
    )
    if (existing !== null) {
      usedLower.add(lower)
      continue
    }
    usedLower.add(lower)
    return candidate
  }
  throw new Error(`Could not allocate unique file name for "${preferred}".`)
}

async function validateSingleOwnerSource(rawPath: string): Promise<string> {
  const cleaned = assertCleanRawPath(rawPath)
  if (/^[\\/]{2}/.test(cleaned) || !isAbsolute(cleaned)) {
    throw new PathSandboxError(`Shared file path "${rawPath}" must be a local absolute file path.`)
  }
  const abs = resolve(windowsFsPath(cleaned))
  const info = await lstat(windowsFsPath(abs))
  if (info.isSymbolicLink()) {
    throw new PathSandboxError(`Refusing to share symbolic link "${rawPath}".`)
  }
  if (!info.isFile()) {
    throw new PathSandboxError(`Shared file "${rawPath}" is not a regular file.`)
  }
  const real = await canonicalAcrossWsl(abs)
  const name = basename(real)
  if (
    name.startsWith('.') ||
    isSensitiveWorkspaceSecretPath(abs) ||
    isSensitiveWorkspaceSecretPath(real) ||
    hasSensitiveExternalRelativePath(name)
  ) {
    throw new PathSandboxError(`Refusing to share sensitive credential file "${rawPath}".`)
  }
  return windowsFsPath(real)
}

/** Validates up to 5 readable non-secret regular files (<= 20 MB each) using the same rules as `read_file`. */
export async function validateSharedFilesForDispatch(args: {
  rawPaths: readonly string[]
  issuerBot: Bot | null
  botsRoot?: string | null
  issuerReadScope?: IssuerSharedFileReadScope | null
  readonlyAllowedFiles?: readonly string[]
}): Promise<ValidatedSharedFileSource[]> {
  const rawList = args.rawPaths.map((p) => (typeof p === 'string' ? p.trim() : '')).filter(Boolean)
  if (rawList.length === 0) {
    return []
  }
  if (rawList.length > PELAGO_DELEGATION_MAX_SHARED_FILES) {
    throw new Error(
      `At most ${PELAGO_DELEGATION_MAX_SHARED_FILES} shared files can be attached to one delegation (got ${rawList.length}).`
    )
  }
  const resolvedRoot = resolveOptionalBotsRoot(args.botsRoot)
  let scope: IssuerSharedFileReadScope | null = args.issuerReadScope ?? null
  if (args.issuerBot && !scope) {
    if (!resolvedRoot) {
      throw new Error('Cannot validate shared files without a resolved bots root folder.')
    }
    scope = { launchDirectory: botHomeFolder(args.issuerBot, resolvedRoot), actsForOwner: true }
  }
  const mergedReadonlyFiles = [
    ...(scope?.readonlyAllowedFiles ?? []),
    ...(args.readonlyAllowedFiles ?? [])
  ]
  const seenCanonical = new Set<string>()
  const validated: ValidatedSharedFileSource[] = []

  for (const rawPath of rawList) {
    let targetPath: string
    if (args.issuerBot && scope) {
      const resolved = await resolveSandboxedReadPath(scope.launchDirectory, rawPath, {
        readonlyAllowedDirs: scope.readonlyAllowedDirs,
        subordinateHomes: scope.subordinateHomes,
        writableAllowedDirs: scope.writableAllowedDirs,
        readonlyAllowedFiles: mergedReadonlyFiles.length > 0 ? mergedReadonlyFiles : undefined,
        actsForOwner: true
      })
      targetPath = resolved.targetPath
    } else {
      targetPath = await validateSingleOwnerSource(rawPath)
    }
    const base = basename(targetPath)
    if (base.startsWith('.') || isSensitiveWorkspaceSecretPath(base)) {
      throw new PathSandboxError(`Refusing to share sensitive credential file "${rawPath}".`)
    }
    const canonical = await canonicalAcrossWsl(resolve(targetPath))
    const key = dedupePathKey(canonical)
    if (seenCanonical.has(key)) {
      continue
    }
    const fh = await open(windowsFsPath(targetPath), fsConstants.O_RDONLY | NOFOLLOW_FLAG)
    try {
      const statInfo = await fh.stat()
      if (!statInfo.isFile()) {
        throw new PathSandboxError(`Shared file "${rawPath}" is not a regular file.`)
      }
      if (statInfo.size > PELAGO_DELEGATION_MAX_SHARED_FILE_BYTES) {
        throw new Error(
          `Shared file "${base}" exceeds the 20 MB limit (${statInfo.size} bytes).`
        )
      }
      seenCanonical.add(key)
      validated.push({
        targetPath: windowsFsPath(targetPath),
        canonicalKey: key,
        sourceName: base,
        sizeBytes: statInfo.size
      })
    } finally {
      await fh.close().catch(() => undefined)
    }
  }
  return validated
}

async function copyBoundedNoFollow(
  sourcePath: string,
  destDir: string,
  fileName: string
): Promise<{ path: string; sizeBytes: number }> {
  const finalPath = join(destDir, fileName)
  const tmpPath = join(destDir, `.pelago-stage-${randomUUID()}.tmp`)
  const srcHandle = await open(windowsFsPath(sourcePath), fsConstants.O_RDONLY | NOFOLLOW_FLAG)
  let dstHandle: Awaited<ReturnType<typeof open>> | null = null
  let totalBytes = 0
  try {
    const srcStat = await srcHandle.stat()
    if (!srcStat.isFile()) {
      throw new PathSandboxError(`Shared file "${fileName}" is not a regular file.`)
    }
    if (srcStat.size > PELAGO_DELEGATION_MAX_SHARED_FILE_BYTES) {
      throw new Error(`Shared file "${fileName}" exceeds the 20 MB limit.`)
    }
    dstHandle = await open(
      windowsFsPath(tmpPath),
      fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | NOFOLLOW_FLAG,
      0o600
    )
    const buf = Buffer.allocUnsafe(COPY_CHUNK_BYTES)
    for (;;) {
      const { bytesRead } = await srcHandle.read(buf, 0, buf.length, null)
      if (bytesRead === 0) {
        break
      }
      totalBytes += bytesRead
      if (totalBytes > PELAGO_DELEGATION_MAX_SHARED_FILE_BYTES) {
        throw new Error(`Shared file "${fileName}" exceeds the 20 MB limit.`)
      }
      await dstHandle.write(buf, 0, bytesRead)
    }
    await dstHandle.close()
    dstHandle = null
    await rename(windowsFsPath(tmpPath), windowsFsPath(finalPath))
    return { path: finalPath, sizeBytes: totalBytes }
  } catch (error) {
    if (dstHandle) {
      await dstHandle.close().catch(() => undefined)
    }
    await unlink(windowsFsPath(tmpPath)).catch(() => undefined)
    throw error
  } finally {
    await srcHandle.close().catch(() => undefined)
  }
}

/** Copies validated files into `<assigneeHome>/received/<delegationId>/`, rolling back on any failure. */
export async function stageDelegationSharedFiles(args: {
  sources: readonly ValidatedSharedFileSource[]
  delegationId: string
  assigneeBot: Pick<Bot, 'folder'>
  botsRoot?: string | null
}): Promise<PelagoDelegationSharedFile[]> {
  if (args.sources.length === 0) {
    return []
  }
  const root = resolveOptionalBotsRoot(args.botsRoot)
  if (!root) {
    throw new Error('Cannot stage shared files without a resolved bots root folder.')
  }
  const realBotsRoot = resolve(
    await realpathAcrossWslDriveMount(windowsFsPath(resolve(root))).catch(() => resolve(root))
  )
  const assigneeHome = resolve(botHomeFolder(args.assigneeBot, realBotsRoot))
  if (!isDescendantOrEqual(assigneeHome, realBotsRoot) || assigneeHome === realBotsRoot) {
    throw new PathSandboxError('Assignee home folder escapes bots root directory.')
  }
  const receivedDirName = safeDelegationReceivedDirName(args.delegationId)
  const destDirAbs = resolve(join(assigneeHome, PELAGO_DELEGATION_RECEIVED_DIRNAME, receivedDirName))
  await assertNoSymlinkBetween(realBotsRoot, destDirAbs)
  await mkdir(windowsFsPath(destDirAbs), { recursive: true })
  const realDestDir = resolve(await realpathAcrossWslDriveMount(windowsFsPath(destDirAbs)))
  if (!isDescendantOrEqual(realDestDir, realBotsRoot)) {
    throw new PathSandboxError('Staged shared-files directory escapes bots root directory.')
  }
  const usedLower = new Set<string>()
  const staged: PelagoDelegationSharedFile[] = []
  try {
    for (const source of args.sources) {
      const sanitized = sanitizeStagedFilename(source.sourceName)
      const uniqueName = await allocateUniqueFilename(realDestDir, sanitized, usedLower)
      const copied = await copyBoundedNoFollow(source.targetPath, realDestDir, uniqueName)
      staged.push({
        name: uniqueName,
        path: copied.path,
        sizeBytes: copied.sizeBytes,
        sourcePath: source.targetPath,
        ...(uniqueName !== source.sourceName ? { sourceName: source.sourceName } : {})
      })
    }
    return staged
  } catch (error) {
    await cleanupStagedDelegationSharedFiles({
      files: staged,
      delegationId: args.delegationId,
      botsRoot: realBotsRoot
    }).catch(() => undefined)
    throw error
  }
}
