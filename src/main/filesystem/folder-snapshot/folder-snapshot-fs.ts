import { createHash, randomUUID } from 'node:crypto'
import { constants as fsConstants } from 'node:fs'
import { lstat, mkdir, open, readdir, readFile, realpath, rename, rmdir, unlink } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'
import { hasForbiddenJsonKey } from '../../../shared/ztc-events/ztc-json-path-evaluator'
import { assertNoSymlinkBetween } from '../../pelago-direct/pelago-direct-path-primitives'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'

export const FOLDER_SNAPSHOT_MAX_SINGLE_FILE_BYTES = 16 * 1024 * 1024

export type SnapshotFileEntry = {
  sha256: string
  size: number
  mtimeMs: number
}

export function isInsideRealRoot(rootReal: string, candidate: string): boolean {
  const normRoot = process.platform === 'win32' ? rootReal.toLowerCase() : rootReal
  const normCand = process.platform === 'win32' ? candidate.toLowerCase() : candidate
  if (normCand === normRoot) {
    return true
  }
  const prefix = normRoot.endsWith(sep) ? normRoot : `${normRoot}${sep}`
  return normCand.startsWith(prefix)
}

export async function readBoundedRegularFile(
  absPath: string,
  maxBytes: number,
  confinedRootReal?: string
): Promise<{ buf: Buffer; size: number; mtimeMs: number } | null> {
  const st = await lstat(windowsFsPath(absPath), { bigint: true }).catch(() => null)
  if (!st || st.isSymbolicLink() || !st.isFile() || Number(st.size) > maxBytes) {
    return null
  }
  let flags = fsConstants.O_RDONLY
  if (typeof fsConstants.O_NOFOLLOW === 'number') {
    flags |= fsConstants.O_NOFOLLOW
  }
  const fh = await open(windowsFsPath(absPath), flags)
  try {
    const fdStat = await fh.stat({ bigint: true })
    if (!fdStat.isFile() || Number(fdStat.size) > maxBytes) {
      return null
    }
    if (process.platform === 'win32') {
      if (fdStat.dev !== st.dev || fdStat.ino !== st.ino) {
        return null
      }
      if (confinedRootReal) {
        const postReal = resolve(await realpath(windowsFsPath(absPath)).catch(() => ''))
        if (!postReal || !isInsideRealRoot(confinedRootReal, postReal)) {
          return null
        }
      }
    }
    const byteSize = Number(fdStat.size)
    const buf = Buffer.allocUnsafe(byteSize)
    let offset = 0
    while (offset < byteSize) {
      const { bytesRead } = await fh.read(buf, offset, byteSize - offset, offset)
      if (bytesRead <= 0) {
        break
      }
      offset += bytesRead
    }
    return { buf: buf.subarray(0, offset), size: offset, mtimeMs: Number(fdStat.mtimeMs) }
  } finally {
    await fh.close().catch(() => undefined)
  }
}

export async function hashRegularFile(
  absPath: string,
  maxBytes = FOLDER_SNAPSHOT_MAX_SINGLE_FILE_BYTES,
  confinedRootReal?: string
): Promise<SnapshotFileEntry | null> {
  const data = await readBoundedRegularFile(absPath, maxBytes, confinedRootReal)
  if (!data) {
    return null
  }
  return {
    sha256: createHash('sha256').update(data.buf).digest('hex'),
    size: data.size,
    mtimeMs: data.mtimeMs
  }
}

export async function atomicWriteSnapshotJson(absPath: string, data: unknown): Promise<void> {
  await mkdir(windowsFsPath(dirname(absPath)), { recursive: true })
  const tmpPath = `${absPath}.${randomUUID().slice(0, 8)}.tmp`
  let flags = fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL
  if (typeof fsConstants.O_NOFOLLOW === 'number') {
    flags |= fsConstants.O_NOFOLLOW
  }
  const fh = await open(windowsFsPath(tmpPath), flags, 0o600)
  try {
    await fh.writeFile(JSON.stringify(data, null, 2), 'utf8')
  } finally {
    await fh.close().catch(() => undefined)
  }
  try {
    await rename(windowsFsPath(tmpPath), windowsFsPath(absPath))
  } catch (err) {
    await unlink(windowsFsPath(tmpPath)).catch(() => undefined)
    throw err
  }
}

export async function readSafeSnapshotJson<T>(absPath: string): Promise<T | null> {
  const raw = await readFile(windowsFsPath(absPath), 'utf8').catch(() => null)
  if (raw === null) {
    return null
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || hasForbiddenJsonKey(parsed)) {
    return null
  }
  return parsed as T
}

export async function copyRegularFileNoFollowAtomic(args: {
  srcRootReal: string
  srcRelPath: string
  dstRootReal: string
  dstRelPath: string
}): Promise<void> {
  const srcPath = resolve(args.srcRootReal, args.srcRelPath)
  const dstPath = resolve(args.dstRootReal, args.dstRelPath)
  if (!isInsideRealRoot(args.srcRootReal, srcPath)) {
    throw new Error(`Snapshot source escaped root: ${args.srcRelPath}`)
  }
  if (!isInsideRealRoot(args.dstRootReal, dstPath)) {
    throw new Error(`Snapshot destination escaped root: ${args.dstRelPath}`)
  }
  await assertNoSymlinkBetween(args.srcRootReal, srcPath)
  const srcData = await readBoundedRegularFile(
    srcPath,
    FOLDER_SNAPSHOT_MAX_SINGLE_FILE_BYTES,
    args.srcRootReal
  )
  if (!srcData) {
    throw new Error(
      `Refusing to copy missing, symlink, directory, or oversized file "${args.srcRelPath}".`
    )
  }
  await mkdir(windowsFsPath(dirname(dstPath)), { recursive: true })
  await assertNoSymlinkBetween(args.dstRootReal, dstPath)
  const existingStat = await lstat(windowsFsPath(dstPath)).catch((err: unknown) =>
    (err as NodeJS.ErrnoException)?.code === 'ENOENT' ? null : Promise.reject(err)
  )
  if (existingStat && (existingStat.isSymbolicLink() || !existingStat.isFile())) {
    throw new Error(`Refusing to overwrite symlink or directory at "${args.dstRelPath}".`)
  }
  const tmpPath = join(dirname(dstPath), `.pelago-fsnap-${randomUUID().slice(0, 8)}.tmp`)
  let flags = fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL
  if (typeof fsConstants.O_NOFOLLOW === 'number') {
    flags |= fsConstants.O_NOFOLLOW
  }
  const fh = await open(windowsFsPath(tmpPath), flags, 0o600)
  try {
    await fh.writeFile(srcData.buf)
  } finally {
    await fh.close().catch(() => undefined)
  }
  try {
    await assertNoSymlinkBetween(args.dstRootReal, dstPath)
    const preRename = await lstat(windowsFsPath(dstPath)).catch((err: unknown) =>
      (err as NodeJS.ErrnoException)?.code === 'ENOENT' ? null : Promise.reject(err)
    )
    if (preRename && (preRename.isSymbolicLink() || !preRename.isFile())) {
      throw new Error(`Refusing to overwrite symlink or directory at "${args.dstRelPath}".`)
    }
    await rename(windowsFsPath(tmpPath), windowsFsPath(dstPath))
  } catch (err) {
    await unlink(windowsFsPath(tmpPath)).catch(() => undefined)
    throw err
  }
}

export async function pruneEmptyParentDirs(startDir: string, stopAtRootReal: string): Promise<void> {
  let curr = resolve(startDir)
  while (curr !== stopAtRootReal && isInsideRealRoot(stopAtRootReal, curr)) {
    const entries = await readdir(windowsFsPath(curr)).catch(() => null)
    if (!entries || entries.length > 0) {
      break
    }
    await rmdir(windowsFsPath(curr)).catch(() => undefined)
    curr = dirname(curr)
  }
}
