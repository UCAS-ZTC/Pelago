// Safe `O_NOFOLLOW` regular-file reader, mutation pre-check, and bounded Myers diff generator.
import { randomUUID } from 'node:crypto'
import { constants as fsConstants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { dirname, extname, join } from 'node:path'
import { createTwoFilesPatch } from 'diff'
import iconv from 'iconv-lite'
import { isENOENT } from '../filesystem/local-file-io/filesystem-path-containment'
import { readLocalFileBounded } from '../filesystem/local-file-io/local-regular-file-read'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { assertNoSymlinkBetween, PathSandboxError } from './pelago-direct-path-sandbox'

export const MAX_DIRECT_READ_FILE_BYTES = 2 * 1024 * 1024
export const MAX_DIRECT_WRITE_FILE_BYTES = 4 * 1024 * 1024
const MAX_DIFF_COMBINED_BYTES = 512 * 1024
const UTF8_FATAL_DECODER = new TextDecoder('utf-8', { fatal: true })
const UTF16LE_FATAL_DECODER = new TextDecoder('utf-16le', { fatal: true })
const UTF16BE_FATAL_DECODER = new TextDecoder('utf-16be', { fatal: true })

const LEGACY_OFFICE_MODERN_EXT: Readonly<Record<string, string>> = {
  '.doc': '.docx',
  '.xls': '.xlsx',
  '.ppt': '.pptx'
}
const GB18030_FALLBACK_EXTS = new Set(['.csv', '.tsv', '.txt'])

function hasOle2CompoundHeader(buf: Buffer): boolean {
  return (
    buf.byteLength >= 8 &&
    buf[0] === 0xd0 &&
    buf[1] === 0xcf &&
    buf[2] === 0x11 &&
    buf[3] === 0xe0 &&
    buf[4] === 0xa1 &&
    buf[5] === 0xb1 &&
    buf[6] === 0x1a &&
    buf[7] === 0xe1
  )
}

function legacyOfficeError(displayPath: string, ext: string, modernExt: string): Error {
  return new Error(
    `Legacy binary Office file "${displayPath}" (${ext}) is not directly supported; please re-save it as ${modernExt} and try again. / 暂不支持直接读取旧版二进制 Office 格式（${ext}），请先另存为 ${modernExt} 后再试。`
  )
}

function tryDecodeUtf16WithBom(buf: Buffer): string | null {
  if (buf.byteLength < 2) {
    return null
  }
  const isLeBom =
    buf[0] === 0xff &&
    buf[1] === 0xfe &&
    !(buf.byteLength >= 4 && buf[2] === 0x00 && buf[3] === 0x00)
  const isBeBom = buf[0] === 0xfe && buf[1] === 0xff
  if (!isLeBom && !isBeBom) {
    return null
  }
  const payload = buf.subarray(2)
  if (payload.byteLength % 2 !== 0) {
    return null
  }
  try {
    const decoded = (isLeBom ? UTF16LE_FATAL_DECODER : UTF16BE_FATAL_DECODER).decode(payload)
    return decoded.includes('\0') ? null : decoded
  } catch {
    return null
  }
}

function isPlausibleDecodedText(text: string): boolean {
  if (text.includes('\0') || text.includes('\uFFFD')) {
    return false
  }
  let badControls = 0
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    if ((code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) || code === 0x7f) {
      badControls += 1
    }
  }
  const limit = Math.max(2, Math.floor(text.length * 0.01))
  return badControls <= limit
}

export function decodeDirectTextBuffer(
  buf: Buffer,
  targetPath: string,
  displayPath: string
): string {
  const ext = (extname(displayPath) || extname(targetPath)).toLowerCase()
  const modernExt = LEGACY_OFFICE_MODERN_EXT[ext]
  if (modernExt && hasOle2CompoundHeader(buf)) {
    throw legacyOfficeError(displayPath, ext, modernExt)
  }
  const utf16Text = tryDecodeUtf16WithBom(buf)
  if (utf16Text !== null) {
    return utf16Text
  }
  if (buf.includes(0)) {
    if (modernExt) {
      throw legacyOfficeError(displayPath, ext, modernExt)
    }
    throw new Error(`File "${displayPath}" appears to be binary (${buf.byteLength} bytes).`)
  }
  try {
    return UTF8_FATAL_DECODER.decode(buf)
  } catch {
    if (GB18030_FALLBACK_EXTS.has(ext)) {
      const decoded = iconv.decode(buf, 'gb18030')
      if (isPlausibleDecodedText(decoded)) {
        return decoded
      }
    }
    if (modernExt) {
      throw legacyOfficeError(displayPath, ext, modernExt)
    }
    throw new Error(`File "${displayPath}" is not valid UTF-8 text.`)
  }
}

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

export async function readDirectRegularTextFileWithBytes(
  targetPath: string,
  displayPath: string,
  maxBytes: number = MAX_DIRECT_READ_FILE_BYTES
): Promise<{ text: string; rawBytes: Buffer }> {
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
    const rawBytes = await readLocalFileBounded(handle, maxBytes, Number(stats.size))
    return { text: decodeDirectTextBuffer(rawBytes, targetPath, displayPath), rawBytes }
  } finally {
    await handle.close()
  }
}

export async function readDirectRegularTextFile(
  targetPath: string,
  displayPath: string,
  maxBytes: number = MAX_DIRECT_READ_FILE_BYTES
): Promise<string> {
  return (await readDirectRegularTextFileWithBytes(targetPath, displayPath, maxBytes)).text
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
