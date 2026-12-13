// Symlink/junction-safe atomic regular-file I/O confined strictly inside `<botsRoot>/_shared`.
import { randomUUID } from 'node:crypto'
import { constants as fsConstants } from 'node:fs'
import { lstat, open, realpath, rename, unlink } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { botsRootFolder } from '../bot-home'
import { ztcSharedBotsFolder } from './ztc-shared-bot-store'

export const MAX_ZTC_SHARED_MEMORY_BYTES = 500_000

export function isPathInsideDir(dirReal: string, candidate: string): boolean {
  const a = process.platform === 'win32' ? dirReal.toLowerCase() : dirReal
  const b = process.platform === 'win32' ? candidate.toLowerCase() : candidate
  const prefix = a.endsWith(sep) ? a : `${a}${sep}`
  return b.startsWith(prefix)
}

/** Verifies `<botsRoot>/_shared` is a real directory (not a symlink/junction) inside `realpath(botsRoot)`. */
export async function assertSafeZtcSharedDir(botsRoot: string = botsRootFolder()): Promise<string> {
  const sharedDir = ztcSharedBotsFolder(botsRoot)
  const rootReal = resolve(await realpath(botsRoot))
  const sharedStat = await lstat(sharedDir)
  if (sharedStat.isSymbolicLink() || !sharedStat.isDirectory()) {
    throw new Error('Refusing to access symbolic link or non-directory _shared folder.')
  }
  const sharedReal = resolve(await realpath(sharedDir))
  if (!isPathInsideDir(rootReal, sharedReal)) {
    throw new Error('Shared bot directory resolved outside bots root.')
  }
  return sharedReal
}

/** Verifies `<botsRoot>/_shared/memory` is a real directory confined inside `_shared`. */
export async function assertSafeZtcSharedMemorySubdir(
  botsRoot: string = botsRootFolder()
): Promise<string> {
  const sharedReal = await assertSafeZtcSharedDir(botsRoot)
  const memDir = join(sharedReal, 'memory')
  const memStat = await lstat(memDir)
  if (memStat.isSymbolicLink() || !memStat.isDirectory()) {
    throw new Error('Refusing to access symbolic link or non-directory _shared/memory folder.')
  }
  const dirReal = resolve(await realpath(memDir))
  if (!isPathInsideDir(sharedReal, dirReal)) {
    throw new Error('Shared memory topic directory resolved outside _shared folder.')
  }
  return dirReal
}

/** Symlink-safe, O_NOFOLLOW, size-bounded read of a top-level file inside `_shared` (e.g. `MEMORY.md`, `SOUL.md`). */
export async function readSafeZtcSharedFile(
  fileName: 'MEMORY.md' | 'SOUL.md',
  botsRoot: string = botsRootFolder(),
  maxBytes: number = MAX_ZTC_SHARED_MEMORY_BYTES
): Promise<string | null> {
  const sharedReal = await assertSafeZtcSharedDir(botsRoot)
  const filePath = join(sharedReal, fileName)
  try {
    const st = await lstat(filePath)
    if (st.isSymbolicLink() || !st.isFile()) {
      throw new Error(`Refusing to read symbolic link or non-file ${fileName}.`)
    }
    const realFile = resolve(await realpath(filePath))
    if (!isPathInsideDir(sharedReal, realFile)) {
      throw new Error(`${fileName} resolved outside _shared directory.`)
    }
    let flags = fsConstants.O_RDONLY
    if (typeof fsConstants.O_NOFOLLOW === 'number') {
      flags |= fsConstants.O_NOFOLLOW
    }
    const handle = await open(realFile, flags)
    try {
      const fdStat = await handle.stat()
      if (!fdStat.isFile()) {
        throw new Error(`Refusing to read non-regular file ${fileName}.`)
      }
      if (fdStat.size > maxBytes) {
        throw new Error(`${fileName} exceeds maximum safe read size (${maxBytes} bytes).`)
      }
      return await handle.readFile('utf8')
    } finally {
      await handle.close().catch(() => undefined)
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return null
    }
    throw err
  }
}

/** Symlink-safe atomic write of a top-level file inside `_shared` (temp O_EXCL|O_NOFOLLOW + rename). */
export async function writeSafeZtcSharedFile(
  fileName: 'MEMORY.md' | 'SOUL.md',
  content: string,
  botsRoot: string = botsRootFolder()
): Promise<void> {
  const sharedReal = await assertSafeZtcSharedDir(botsRoot)
  const filePath = join(sharedReal, fileName)
  try {
    const st = await lstat(filePath)
    if (st.isSymbolicLink() || !st.isFile()) {
      throw new Error(`Refusing to overwrite symbolic link or non-file ${fileName}.`)
    }
    const realFile = resolve(await realpath(filePath))
    if (!isPathInsideDir(sharedReal, realFile)) {
      throw new Error(`${fileName} resolved outside _shared directory.`)
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      throw err
    }
  }
  const tmpPath = join(sharedReal, `.${fileName.toLowerCase()}-${randomUUID().slice(0, 10)}.tmp`)
  let flags = fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL
  if (typeof fsConstants.O_NOFOLLOW === 'number') {
    flags |= fsConstants.O_NOFOLLOW
  }
  const handle = await open(tmpPath, flags, 0o600)
  try {
    await handle.writeFile(content, 'utf8')
  } finally {
    await handle.close().catch(() => undefined)
  }
  try {
    await rename(tmpPath, filePath)
  } catch (err) {
    await unlink(tmpPath).catch(() => undefined)
    throw err
  }
}
