// Reads and writes Office files on disk under the same path rules as read_file / write_file.
import { constants as fsConstants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { extname } from 'node:path'
import { writeFileDurableOrExclusive } from '../pelago-direct/pelago-direct-exclusive-file-write'
import { isENOENT } from '../filesystem/local-file-io/filesystem-path-containment'
import {
  assertLocalWriteTargetIsRegularFile,
  FileTooLargeError,
  readLocalFileBounded
} from '../filesystem/local-file-io/local-regular-file-read'
import {
  assertWriteTargetNotLockedOrReadOnly,
  formatWriteLockOsError,
  FriendlyFileLockError
} from '../pelago-direct/pelago-direct-file-lock-check'
import {
  buildDirectTmpWritePath,
  verifyDirectTargetBeforeMutate
} from '../pelago-direct/pelago-direct-file-io'
import {
  ensureSandboxedParentDir,
  PathSandboxError,
  resolveSandboxedReadPath,
  resolveSandboxedWritePath
} from '../pelago-direct/pelago-direct-path-sandbox'
import type { DirectToolRunContext } from '../pelago-direct/pelago-direct-tool-runner'
import { getSessionWorkspaceBridge } from '../pelago-direct/workspace-bridge/direct-workspace-bridge'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { PELAGO_OOXML_MAX_COMPRESSED_BYTES } from '../pelago-grounding/pelago-ooxml-zip'
import { OfficeInputError } from './pelago-office-xml'

const LOCKED_FILE_CODES = new Set(['EBUSY', 'EPERM', 'EACCES'])

type OfficeExtension = '.docx' | '.xlsx' | '.pptx'

const MACRO_EXTS: Readonly<Record<OfficeExtension, readonly string[]>> = {
  '.docx': ['.docm', '.dotm'],
  '.xlsx': ['.xlsm', '.xltm'],
  '.pptx': ['.pptm', '.potm', '.ppsm', '.ppam']
}

const LEGACY_EXTS: Readonly<Record<OfficeExtension, readonly string[]>> = {
  '.docx': ['.doc', '.dot'],
  '.xlsx': ['.xls', '.xlsb'],
  '.pptx': ['.ppt', '.pps', '.pot']
}

function assertOfficeExtension(
  raw: string,
  fieldName: string,
  extension: OfficeExtension
): string {
  const path = raw.trim()
  const ext = extname(path).toLowerCase()
  if (MACRO_EXTS[extension].includes(ext)) {
    throw new OfficeInputError(
      `Macro-enabled Office files (${ext}) cannot be edited safely. Save a copy as ${extension} in Office first.`
    )
  }
  if (LEGACY_EXTS[extension].includes(ext)) {
    throw new OfficeInputError(
      `"${path}" uses the legacy binary Office format (${ext}), not ${extension}. Save it as ${extension} first.`
    )
  }
  if (ext !== extension) {
    throw new OfficeInputError(
      `"${fieldName}" must be a file name that ends in "${extension}"${path ? `, not "${path}"` : ''}.`
    )
  }
  return path
}

export function readOfficePath(
  args: Record<string, unknown>,
  extension: OfficeExtension
): string {
  const raw = typeof args.path === 'string' ? args.path : ''
  return assertOfficeExtension(raw, 'path', extension)
}

export function readOptionalOfficeSaveAsPath(
  args: Record<string, unknown>,
  extension: OfficeExtension
): string | undefined {
  if (args.save_as === undefined) {
    return undefined
  }
  if (typeof args.save_as !== 'string' || !args.save_as.trim()) {
    throw new OfficeInputError(`"save_as" must be a non-empty file name ending in "${extension}".`)
  }
  return assertOfficeExtension(args.save_as, 'save_as', extension)
}

function buildReadFlags(): number {
  let flags = fsConstants.O_RDONLY
  if (typeof fsConstants.O_NONBLOCK === 'number') {
    flags |= fsConstants.O_NONBLOCK
  }
  if (typeof fsConstants.O_NOFOLLOW === 'number') {
    flags |= fsConstants.O_NOFOLLOW
  }
  return flags
}

/** Reads an existing local Office file inside sandboxed read bounds with O_NOFOLLOW and size limits. */
export async function readOfficeFile(
  ctx: DirectToolRunContext,
  rawPath: string
): Promise<{ bytes: Buffer; displayPath: string }> {
  const bridge = getSessionWorkspaceBridge(ctx.sessionId)
  if (bridge && bridge.kind !== 'local') {
    throw new OfficeInputError(
      'Office files (Word, Excel, PowerPoint) can only be edited in a workspace on this computer; this one is on another machine.'
    )
  }
  const resolved = await resolveSandboxedReadPath(bridge?.rootPath ?? ctx.launchDirectory, rawPath, {
    readonlyAllowedDirs: ctx.readonlyAllowedDirs,
    subordinateHomes: ctx.subordinateHomes,
    readonlyAllowedFiles: ctx.readonlyAllowedFiles,
    writableAllowedDirs: ctx.writableAllowedDirs,
    externalWriteScope: ctx.externalWriteScope,
    actsForOwner: ctx.actsForOwner
  })
  const fsTarget = windowsFsPath(resolved.targetPath)
  const isWin = process.platform === 'win32'
  let preStat: Awaited<ReturnType<typeof lstat>> | null = null
  let preReal: string | null = null
  if (isWin) {
    preStat = await lstat(fsTarget, { bigint: true })
    if (preStat.isSymbolicLink()) {
      throw new PathSandboxError(`Refusing to read through symbolic link "${rawPath}".`)
    }
    if (!preStat.isFile()) {
      throw new PathSandboxError(`Path "${rawPath}" is not a regular file.`)
    }
    preReal = await realpath(fsTarget)
  }
  const handle = await open(fsTarget, buildReadFlags())
  try {
    const stats = await handle.stat({ bigint: true })
    if (!stats.isFile()) {
      throw new PathSandboxError(`Path "${rawPath}" is not a regular file.`)
    }
    if (isWin && preStat && preReal !== null) {
      if (stats.dev !== preStat.dev || stats.ino !== preStat.ino) {
        throw new PathSandboxError(`Refusing read: "${rawPath}" changed during open.`)
      }
      const postReal = await realpath(fsTarget).catch(() => null)
      if (!postReal || postReal.replace(/^\\\\\?\\/, '').toLowerCase() !== preReal.replace(/^\\\\\?\\/, '').toLowerCase()) {
        throw new PathSandboxError(`Refusing read: "${rawPath}" changed during open.`)
      }
    }
    if (stats.size > BigInt(PELAGO_OOXML_MAX_COMPRESSED_BYTES)) {
      throw new OfficeInputError(
        `Office document "${resolved.displayPath}" exceeds ${PELAGO_OOXML_MAX_COMPRESSED_BYTES} bytes (${stats.size} bytes).`
      )
    }
    const bytes = await readLocalFileBounded(handle, PELAGO_OOXML_MAX_COMPRESSED_BYTES, Number(stats.size))
    return { bytes, displayPath: resolved.displayPath }
  } catch (error) {
    if (error instanceof FileTooLargeError) {
      throw new OfficeInputError(
        `Office document "${resolved.displayPath}" exceeds ${PELAGO_OOXML_MAX_COMPRESSED_BYTES} bytes.`
      )
    }
    throw error
  } finally {
    await handle.close()
  }
}

export async function writeOfficeFile(
  ctx: DirectToolRunContext,
  rawPath: string,
  bytes: Buffer
): Promise<{ created: boolean; displayPath: string }> {
  const bridge = getSessionWorkspaceBridge(ctx.sessionId)
  if (bridge && bridge.kind !== 'local') {
    throw new OfficeInputError(
      'Office files (Word, Excel, PowerPoint) can only be made in a workspace on this computer; this one is on another machine.'
    )
  }
  if (bytes.byteLength > PELAGO_OOXML_MAX_COMPRESSED_BYTES) {
    throw new OfficeInputError(
      `The file would have ${bytes.byteLength} bytes; the limit is ${PELAGO_OOXML_MAX_COMPRESSED_BYTES}. Split it into several files.`
    )
  }
  const writeOpts =
    ctx.writableAllowedDirs?.length || ctx.externalWriteScope
      ? {
          ...(ctx.writableAllowedDirs?.length ? { writableAllowedDirs: ctx.writableAllowedDirs } : {}),
          ...(ctx.externalWriteScope ? { externalWriteScope: ctx.externalWriteScope } : {})
        }
      : undefined
  const { realRoot, targetPath, displayPath } = await resolveSandboxedWritePath(
    bridge?.rootPath ?? ctx.launchDirectory,
    rawPath,
    writeOpts
  )
  const fsTarget = windowsFsPath(targetPath)
  await ensureSandboxedParentDir(realRoot, fsTarget)
  try {
    await assertLocalWriteTargetIsRegularFile(fsTarget)
    await assertWriteTargetNotLockedOrReadOnly(fsTarget, displayPath)
    const existing = await lstat(fsTarget).catch((error: unknown) => {
      if (isENOENT(error)) {
        return null
      }
      throw error
    })
    ctx.signal?.throwIfAborted()
    await verifyDirectTargetBeforeMutate(realRoot, fsTarget)
    await writeFileDurableOrExclusive(buildDirectTmpWritePath(fsTarget), fsTarget, bytes, ctx.exclusiveCreate === true)
    return { created: existing === null, displayPath }
  } catch (error) {
    if (error instanceof FriendlyFileLockError) {
      throw new OfficeInputError(error.message)
    }
    const lockErr = await formatWriteLockOsError(error, fsTarget, displayPath)
    if (lockErr) {
      throw new OfficeInputError(lockErr.message)
    }
    if (error instanceof Error && 'code' in error && LOCKED_FILE_CODES.has(String(error.code))) {
      throw new OfficeInputError(
        `\u6587\u4ef6\u6b63\u5728\u5176\u4ed6\u7a0b\u5e8f\u91cc\u6253\u5f00\uff0c\u8bf7\u5148\u5173\u6389\u518d\u8ba9\u6211\u6539\u3002("${displayPath}" could not be replaced; ask the owner to close it first and do not silently save under another name.)`
      )
    }
    throw error
  }
}
