// Office lock-file (~$ / .~lock.*#) and read-only attribute checks with plain-language messages.
import { lstat } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import { writeFileDurableOrExclusive } from './pelago-direct-exclusive-file-write'
import { isENOENT } from '../filesystem/local-file-io/filesystem-path-containment'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import type { DirectWriteSandboxOptions } from './pelago-direct-writable-allowlist'

const LOCK_OS_CODES = new Set(['EBUSY', 'EPERM', 'EACCES', 'EROFS'])
const MAX_OFFICE_LOCK_FILE_BYTES = 4096

export class FriendlyFileLockError extends Error {
  readonly code: 'FILE_LOCKED_BY_OFFICE' | 'FILE_READ_ONLY'
  constructor(code: 'FILE_LOCKED_BY_OFFICE' | 'FILE_READ_ONLY', message: string) {
    super(message)
    this.name = 'FriendlyFileLockError'
    this.code = code
  }
}

export function officeAppNameForPath(filePath: string): string | null {
  const ext = extname(filePath.trim()).toLowerCase()
  if (ext === '.xlsx' || ext === '.xls' || ext === '.xlsm' || ext === '.xlsb' || ext === '.csv') {
    return 'Excel'
  }
  if (ext === '.docx' || ext === '.doc' || ext === '.docm' || ext === '.rtf') {
    return 'Word'
  }
  if (ext === '.pptx' || ext === '.ppt' || ext === '.pptm') {
    return 'PowerPoint'
  }
  return null
}

function candidateLockFileNames(fileName: string): string[] {
  const ext = extname(fileName)
  const stem = ext ? fileName.slice(0, -ext.length) : fileName
  const names = [`~$${fileName}`, `.~lock.${fileName}#`]
  // Microsoft Word truncates the first 1-2 chars of longer stems in `~$` owner lock files.
  if (stem.length === 7) {
    names.push(`~$${stem.slice(1)}${ext}`)
  } else if (stem.length >= 8) {
    names.push(`~$${stem.slice(2)}${ext}`)
  }
  return names
}

/** Detects whether a local Office/LibreOffice lock file exists beside `targetPath`. */
export async function detectOfficeLockFile(targetPath: string): Promise<string | null> {
  const app = officeAppNameForPath(targetPath)
  if (!app) {
    return null
  }
  const dir = dirname(targetPath)
  const base = basename(targetPath)
  if (!base || base.startsWith('~$') || base.startsWith('.~lock.')) {
    return null
  }
  for (const lockName of candidateLockFileNames(base)) {
    const lockPath = windowsFsPath(join(dir, lockName))
    const info = await lstat(lockPath).catch(() => null)
    if (info && info.isFile() && !info.isSymbolicLink() && info.size <= MAX_OFFICE_LOCK_FILE_BYTES) {
      return app
    }
  }
  return null
}

export function formatOfficeLockedMessage(displayPath: string, appName: string | null): string {
  const app = appName ?? '\u522b\u7684\u7a0b\u5e8f'
  return `\u6587\u4ef6\u6b63\u5728 ${app} \u91cc\u6253\u5f00\uff0c\u8bf7\u5148\u5173\u6389\u518d\u8ba9\u6211\u6539\u3002("${displayPath}" is currently open in ${appName ?? 'another program'}; ask the owner to close it first and do not silently save under another name.)`
}

export function formatReadOnlyFileMessage(displayPath: string): string {
  return `\u6587\u4ef6\u662f\u53ea\u8bfb\u7684\uff0c\u65e0\u6cd5\u76f4\u63a5\u4fee\u6539\uff0c\u8bf7\u5148\u53d6\u6d88\u53ea\u8bfb\u5c5e\u6027\u518d\u8ba9\u6211\u6539\u3002("${displayPath}" is read-only; ask the owner to remove the read-only attribute first and do not silently save under another name.)`
}

/** Checks for Office lock files and read-only file permissions before mutating an existing file. */
export async function checkWriteTargetLockedOrReadOnly(
  targetPath: string,
  displayPath: string
): Promise<{ code: 'FILE_LOCKED_BY_OFFICE' | 'FILE_READ_ONLY'; message: string } | null> {
  const fsTarget = windowsFsPath(targetPath)
  const existing = await lstat(fsTarget).catch((err: unknown) =>
    isENOENT(err) ? null : Promise.reject(err)
  )
  if (!existing || !existing.isFile() || existing.isSymbolicLink()) {
    return null
  }
  const lockedApp = await detectOfficeLockFile(targetPath)
  if (lockedApp) {
    return {
      code: 'FILE_LOCKED_BY_OFFICE',
      message: formatOfficeLockedMessage(displayPath, lockedApp)
    }
  }
  // Works on both POSIX (even when running as root) and Windows (`FILE_ATTRIBUTE_READONLY` clears 0o200).
  if ((existing.mode & 0o222) === 0) {
    return {
      code: 'FILE_READ_ONLY',
      message: formatReadOnlyFileMessage(displayPath)
    }
  }
  return null
}

/** Throws `FriendlyFileLockError` if an existing file is open in Office or marked read-only. */
export async function assertWriteTargetNotLockedOrReadOnly(
  targetPath: string,
  displayPath: string
): Promise<void> {
  const issue = await checkWriteTargetLockedOrReadOnly(targetPath, displayPath)
  if (issue) {
    throw new FriendlyFileLockError(issue.code, issue.message)
  }
}

/** Converts OS `EBUSY`/`EPERM`/`EACCES`/`EROFS` write errors into plain-language guidance without silent save-as. */
export async function formatWriteLockOsError(
  error: unknown,
  targetPath: string,
  displayPath: string
): Promise<FriendlyFileLockError | null> {
  if (!(error instanceof Error) || !('code' in error) || !LOCK_OS_CODES.has(String(error.code))) {
    return null
  }
  const code = String(error.code)
  const preCheck = await checkWriteTargetLockedOrReadOnly(targetPath, displayPath).catch(() => null)
  if (preCheck) {
    return new FriendlyFileLockError(preCheck.code, preCheck.message)
  }
  if (code === 'EROFS') {
    return new FriendlyFileLockError('FILE_READ_ONLY', formatReadOnlyFileMessage(displayPath))
  }
  const app = officeAppNameForPath(targetPath)
  if (app || code === 'EBUSY') {
    return new FriendlyFileLockError(
      'FILE_LOCKED_BY_OFFICE',
      formatOfficeLockedMessage(displayPath, app)
    )
  }
  return new FriendlyFileLockError(
    'FILE_READ_ONLY',
    formatReadOnlyFileMessage(displayPath)
  )
}

/** Extracts sandbox write options (`writableAllowedDirs` & `externalWriteScope`) when present. */
export function pickWriteSandboxOpts(
  opts?: DirectWriteSandboxOptions
): DirectWriteSandboxOptions | undefined {
  if (!opts?.writableAllowedDirs?.length && !opts?.externalWriteScope) {
    return undefined
  }
  return {
    ...(opts.writableAllowedDirs?.length ? { writableAllowedDirs: opts.writableAllowedDirs } : {}),
    ...(opts.externalWriteScope ? { externalWriteScope: opts.externalWriteScope } : {})
  }
}

/** Durably writes `data` to `fsTarget`, translating OS lock/read-only errors into `FriendlyFileLockError`. */
export async function writeFileDurableWithLockCheck(
  tmpPath: string,
  fsTarget: string,
  displayPath: string,
  data: string | Uint8Array,
  exclusive = false
): Promise<void> {
  try {
    await writeFileDurableOrExclusive(tmpPath, fsTarget, data, exclusive)
  } catch (error) {
    if (error instanceof FriendlyFileLockError) {
      throw error
    }
    const lockErr = await formatWriteLockOsError(error, fsTarget, displayPath)
    if (lockErr) {
      throw lockErr
    }
    throw error
  }
}
