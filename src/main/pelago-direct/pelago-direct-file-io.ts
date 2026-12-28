// Safe `O_NOFOLLOW` regular-file reader, mutation pre-check, and bounded Myers diff generator.
import { randomUUID } from 'node:crypto'
import { constants as fsConstants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { dirname, extname, join } from 'node:path'
import iconv from 'iconv-lite'
import {
  detectLegacyOfficeFormat,
  formatLegacyOfficeConversionHint,
  hasOle2CompoundHeader
} from '../../shared/ztc-bots/pelago-legacy-office'
import { isENOENT } from '../filesystem/local-file-io/filesystem-path-containment'
import { readLocalFileBounded } from '../filesystem/local-file-io/local-regular-file-read'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { assertNoSymlinkBetween, PathSandboxError } from './pelago-direct-path-sandbox'
import {
  applyHashlineEdits,
  formatHashlineLine,
  type HashlineApplyResult
} from './pelago-direct-hashline'
import { isSensitiveWorkspaceSecretPath } from './pelago-direct-tool-registry'
import { computeBridgeDiff } from './workspace-bridge/direct-workspace-bridge'

export const MAX_DIRECT_READ_FILE_BYTES = 2 * 1024 * 1024
export const MAX_DIRECT_WRITE_FILE_BYTES = 4 * 1024 * 1024
const UTF8_FATAL_DECODER = new TextDecoder('utf-8', { fatal: true })
const UTF16LE_FATAL_DECODER = new TextDecoder('utf-16le', { fatal: true })
const UTF16BE_FATAL_DECODER = new TextDecoder('utf-16be', { fatal: true })

const GB18030_FALLBACK_EXTS = new Set(['.csv', '.tsv', '.txt'])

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
  const ext = (extname(targetPath) || extname(displayPath)).toLowerCase()
  const legacyByExt = detectLegacyOfficeFormat({ ext })
  if (legacyByExt && hasOle2CompoundHeader(buf)) {
    throw new Error(formatLegacyOfficeConversionHint(displayPath, legacyByExt, 'bilingual'))
  }
  const utf16Text = tryDecodeUtf16WithBom(buf)
  if (utf16Text !== null) {
    return utf16Text
  }
  if (buf.includes(0)) {
    const legacy = legacyByExt ?? detectLegacyOfficeFormat({ bytes: buf })
    if (legacy) {
      throw new Error(formatLegacyOfficeConversionHint(displayPath, legacy, 'bilingual'))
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
    if (legacyByExt) {
      throw new Error(formatLegacyOfficeConversionHint(displayPath, legacyByExt, 'bilingual'))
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
    // Detect true binary OLE2 Office/WPS files (or oversized legacy extensions) BEFORE checking `maxBytes`
    // so oversized `.doc`/`.xls`/`.ppt`/`.wps` files surface the conversion guide while small HTML/TSV `.xls` ERP exports still read cleanly.
    const legacyByExt = detectLegacyOfficeFormat({ ext: extname(targetPath) })
    let legacyByMagic: ReturnType<typeof detectLegacyOfficeFormat> = null
    if (stats.size >= 8n) {
      const headBuf = Buffer.alloc(8)
      const { bytesRead } = await handle.read(headBuf, 0, 8, 0)
      if (bytesRead >= 8) {
        legacyByMagic = detectLegacyOfficeFormat({ bytes: headBuf })
      }
    }
    if (legacyByMagic) {
      throw new Error(formatLegacyOfficeConversionHint(displayPath, legacyByExt ?? legacyByMagic, 'bilingual'))
    }
    if (legacyByExt && stats.size > BigInt(maxBytes)) {
      throw new Error(formatLegacyOfficeConversionHint(displayPath, legacyByExt, 'bilingual'))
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
  return computeBridgeDiff(displayPath, oldName, oldStr, newStr)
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

/** Formats a single 1-based line for `read_file` in standard (`42: text`) or hashline (`42#a7| text`) mode. */
export function formatDirectReadLine(lineNumber: number, text: string, hashline: boolean): string {
  return hashline ? formatHashlineLine(lineNumber, text) : `${lineNumber}: ${text}`
}

/** Returns true when `buf` starts with a UTF-8 BOM (`EF BB BF`). */
export function hasUtf8Bom(buf: Buffer): boolean {
  return buf.byteLength >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf
}

/** Re-prepends UTF-8 BOM when the original file had one so edits never strip BOM bytes. */
export function preserveUtf8Bom(content: string, hadBom: boolean): string {
  return hadBom && !content.startsWith('\uFEFF') ? `\uFEFF${content}` : content
}

/** Applies anchored `hashline_edits` to a file's text content with stale-hash and nearby re-anchor guards. */
export function applyDirectHashlineEditsToText(
  displayPath: string,
  beforeText: string,
  rawEdits: readonly unknown[]
): HashlineApplyResult {
  const result = applyHashlineEdits(beforeText, rawEdits, { displayPath })
  // A rejected edit quotes the lines around it, which would show a protected file without approval.
  return !result.ok && result.mismatches.length > 0 && isSensitiveWorkspaceSecretPath(displayPath)
    ? {
        ...result,
        errorText: `Hashline edit rejected for ${displayPath}: the anchors do not match the file. Its lines are not shown because the file is protected. Read it again with read_file.`
      }
    : result
}
