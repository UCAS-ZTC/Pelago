// Safe `O_NOFOLLOW` regular-file reader, mutation pre-check, and bounded Myers diff generator.
import { randomUUID } from 'node:crypto'
import { constants as fsConstants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { createTwoFilesPatch } from 'diff'
import { isENOENT } from '../filesystem/local-file-io/filesystem-path-containment'
import { readLocalFileBounded } from '../filesystem/local-file-io/local-regular-file-read'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { assertNoSymlinkBetween, PathSandboxError } from './pelago-direct-path-sandbox'

export const MAX_DIRECT_READ_FILE_BYTES = 2 * 1024 * 1024
export const MAX_DIRECT_WRITE_FILE_BYTES = 4 * 1024 * 1024
const MAX_DIFF_COMBINED_BYTES = 512 * 1024
const UTF8_FATAL_DECODER = new TextDecoder('utf-8', { fatal: true })

export type DirectToolDiff = {
  path: string
  patch: string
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

function normalizeWinRealpath(target: string): string {
  return target.replace(/^\\\\\?\\/, '').toLowerCase()
}

export async function readDirectRegularTextFile(
  targetPath: string,
  displayPath: string,
  maxBytes: number = MAX_DIRECT_READ_FILE_BYTES
): Promise<string> {
  const fsTarget = windowsFsPath(targetPath)
  const isWin = process.platform === 'win32'
  let preLstat: Awaited<ReturnType<typeof lstat>> | null = null
  let preReal: string | null = null
  if (isWin) {
    preLstat = await lstat(fsTarget, { bigint: true })
    if (preLstat.isSymbolicLink()) {
      throw new PathSandboxError(`Refusing to read through symbolic link "${displayPath}".`)
    }
    if (!preLstat.isFile()) {
      throw new PathSandboxError(`Path "${displayPath}" is not a regular file.`)
    }
    preReal = await realpath(fsTarget)
  }
  const handle = await open(fsTarget, buildReadFlags())
  try {
    const stats = await handle.stat({ bigint: true })
    if (!stats.isFile()) {
      throw new PathSandboxError(`Path "${displayPath}" is not a regular file.`)
    }
    if (isWin && preLstat && preReal !== null) {
      if (stats.dev !== preLstat.dev || stats.ino !== preLstat.ino) {
        throw new PathSandboxError(`Refusing read: "${displayPath}" changed during open.`)
      }
      const postReal = await realpath(fsTarget).catch(() => null)
      if (!postReal || normalizeWinRealpath(postReal) !== normalizeWinRealpath(preReal)) {
        throw new PathSandboxError(`Refusing read: "${displayPath}" changed during open.`)
      }
    }
    const buf = await readLocalFileBounded(handle, maxBytes, Number(stats.size))
    if (buf.includes(0)) {
      throw new Error(`File "${displayPath}" appears to be binary (${buf.byteLength} bytes).`)
    }
    try {
      return UTF8_FATAL_DECODER.decode(buf)
    } catch {
      throw new Error(`File "${displayPath}" is not valid UTF-8 text.`)
    }
  } finally {
    await handle.close()
  }
}

export async function readDirectPriorForWrite(
  targetPath: string,
  displayPath: string
): Promise<{ status: 'missing' } | { status: 'text'; text: string } | { status: 'opaque' }> {
  try {
    return { status: 'text', text: await readDirectRegularTextFile(targetPath, displayPath) }
  } catch (error) {
    if (isENOENT(error)) {
      return { status: 'missing' }
    }
    return { status: 'opaque' }
  }
}

export function buildBoundedDirectDiff(
  displayPath: string,
  oldName: string,
  oldStr: string,
  newStr: string
): DirectToolDiff | undefined {
  if (
    Buffer.byteLength(oldStr, 'utf8') + Buffer.byteLength(newStr, 'utf8') >
    MAX_DIFF_COMBINED_BYTES
  ) {
    return undefined
  }
  const patch = createTwoFilesPatch(oldName, `b/${displayPath}`, oldStr, newStr, '', '', {
    context: 3,
    maxEditLength: 4096
  })
  return patch ? { path: displayPath, patch } : undefined
}

export async function verifyDirectTargetBeforeMutate(
  realRoot: string,
  fsTarget: string
): Promise<void> {
  await assertNoSymlinkBetween(realRoot, fsTarget)
  const info = await lstat(fsTarget).catch((err: unknown) =>
    isENOENT(err) ? null : Promise.reject(err)
  )
  if (info?.isSymbolicLink()) {
    throw new PathSandboxError('Refusing mutation: target became a symbolic link.')
  }
  if (info && !info.isFile()) {
    throw new PathSandboxError('Refusing mutation: target is not a regular file.')
  }
}

export function buildDirectTmpWritePath(fsTarget: string): string {
  return join(dirname(fsTarget), `.pelago-direct-${randomUUID()}.tmp`)
}
