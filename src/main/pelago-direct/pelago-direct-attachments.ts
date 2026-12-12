// Multimodal `image-ref` resolver for Pelago Direct (TOCTOU-pinned, magic-byte verified, SSRF/DoS-guarded).
import { constants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { isAbsolute, join, normalize, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  getRuntimePathBasename,
  isPathInsideOrEqual
} from '../../shared/file-access/cross-platform-path'
import {
  NodeFileReadTooLargeError,
  readNodeFileHandleWithinLimit
} from '../../shared/file-content/node-bounded-file-reader'
import type {
  NativeChatBlock,
  NativeChatImageRefBlock
} from '../../shared/native-chat/native-chat-types'
import { assertWindowsUsableEntryName } from '../filesystem/windows-entry-name'
import type { ModelFabricIrPart } from '../model-fabric/model-fabric-ir-types'
import {
  MAX_DIRECT_IMAGE_BYTES,
  MAX_DIRECT_TOTAL_IMAGE_BYTES,
  detectImageMagicMime,
  resolveDataUrlImage
} from './pelago-direct-image-decode'
import { sanitizeMcpSingleLineLabel } from './pelago-direct-mcp-schema'

export { MAX_DIRECT_IMAGE_BYTES, MAX_DIRECT_TOTAL_IMAGE_BYTES, detectImageMagicMime }
export const MAX_DIRECT_IMAGES_PER_TURN = 4
export const MAX_DIRECT_IMAGE_ATTEMPTS_PER_TURN = 8

const MIXED_UNC_OR_DEVICE_RE = /^(?:[/\\]{2}|[/\\]\?\?[/\\])/
const UNSAFE_PATH_CHARS_RE = /[\p{Cc}\u200e\u200f\u202a-\u202e\u2066-\u2069]/u
const WIN_ABS_DRIVE_RE = /^[A-Za-z]:[\\/]/

function resolveLocalImagePath(block: NativeChatImageRefBlock): string | null {
  let raw = block.path?.trim()
  const trimmedUrl = block.url?.trim()
  if (!raw && trimmedUrl && /^file:/i.test(trimmedUrl)) {
    try {
      const parsed = new URL(trimmedUrl)
      if (parsed.hostname) {
        return null
      }
      raw = fileURLToPath(parsed)
    } catch {
      return null
    }
  }
  if (
    !raw ||
    raw.includes('\0') ||
    UNSAFE_PATH_CHARS_RE.test(raw) ||
    MIXED_UNC_OR_DEVICE_RE.test(raw) ||
    !isAbsolute(raw)
  ) {
    return null
  }
  if (process.platform === 'win32') {
    if (!WIN_ABS_DRIVE_RE.test(raw) || raw.slice(2).includes(':')) {
      return null
    }
    const segments = raw
      .slice(3)
      .split(/[\\/]+/)
      .filter(Boolean)
    try {
      for (const seg of segments) {
        assertWindowsUsableEntryName(seg)
      }
    } catch {
      return null
    }
  }
  return raw
}

async function assertNoSymlinkSegments(rootDir: string, targetPath: string): Promise<boolean> {
  const rel = relative(rootDir, targetPath)
  if (!rel || rel === '.') {
    return false
  }
  const parts = rel.split(/[\\/]+/).filter(Boolean)
  let cur = rootDir
  for (const seg of parts) {
    if (seg === '..') {
      return false
    }
    cur = join(cur, seg)
    const st = await lstat(cur)
    if (st.isSymbolicLink()) {
      return false
    }
  }
  return true
}

async function resolveOneImageBlock(
  block: NativeChatImageRefBlock,
  opts: {
    launchDirectory: string
    actsForOwner: boolean
    remainingBytes: number
    signal: AbortSignal
  }
): Promise<{ ok: true; part: ModelFabricIrPart; bytes: number } | { ok: false; warning: string }> {
  opts.signal.throwIfAborted()
  const trimmedUrl = block.url?.trim()
  const hasLocalPath = Boolean(block.path?.trim())
  if (
    trimmedUrl &&
    (/^data:/i.test(trimmedUrl) || (!hasLocalPath && !/^file:/i.test(trimmedUrl)))
  ) {
    return resolveDataUrlImage(trimmedUrl, opts.remainingBytes)
  }

  const localPath = resolveLocalImagePath(block)
  if (!localPath) {
    return { ok: false, warning: 'Skipped unreadable or unsafe image attachment path.' }
  }
  const label = sanitizeMcpSingleLineLabel(getRuntimePathBasename(localPath) || 'image', 80)
  const cap = Math.min(opts.remainingBytes, MAX_DIRECT_IMAGE_BYTES)
  if (cap <= 0) {
    return { ok: false, warning: `Skipped "${label}" (12 MiB turn image budget reached).` }
  }
  try {
    let workspaceReal: string | null = null
    if (!opts.actsForOwner) {
      // Lexical pre-check BEFORE lstat/realpath eliminates local filesystem existence/type oracles.
      workspaceReal = await realpath(opts.launchDirectory)
      const normalizedLocal = normalize(localPath)
      const insideLexical =
        isPathInsideOrEqual(normalize(opts.launchDirectory), normalizedLocal) ||
        isPathInsideOrEqual(workspaceReal, normalizedLocal)
      if (!insideLexical) {
        return { ok: false, warning: `Skipped "${label}" (outside workspace boundary).` }
      }
      const noPreSymlinks =
        (await assertNoSymlinkSegments(normalize(opts.launchDirectory), normalizedLocal).catch(
          () => false
        )) || (await assertNoSymlinkSegments(workspaceReal, normalizedLocal).catch(() => false))
      if (!noPreSymlinks) {
        return { ok: false, warning: `Skipped "${label}" (outside workspace boundary).` }
      }
    }
    const preLstat = await lstat(localPath, { bigint: true })
    if (!opts.actsForOwner && !preLstat.isFile()) {
      return { ok: false, warning: `Skipped "${label}" (outside workspace boundary).` }
    }
    if (opts.actsForOwner && !preLstat.isFile() && !preLstat.isSymbolicLink()) {
      return { ok: false, warning: `Skipped "${label}" (not a regular file).` }
    }
    const resolved = await realpath(localPath)
    if (!opts.actsForOwner) {
      const rootReal = workspaceReal ?? (await realpath(opts.launchDirectory))
      if (
        !isPathInsideOrEqual(rootReal, resolved) ||
        !(await assertNoSymlinkSegments(rootReal, resolved))
      ) {
        return { ok: false, warning: `Skipped "${label}" (outside workspace boundary).` }
      }
    }
    const targetLstat = await lstat(resolved, { bigint: true })
    if (!targetLstat.isFile()) {
      return { ok: false, warning: `Skipped "${label}" (not a regular file).` }
    }
    const flags =
      constants.O_RDONLY |
      (process.platform === 'win32' ? 0 : constants.O_NONBLOCK | (constants.O_NOFOLLOW ?? 0))
    const handle = await open(resolved, flags)
    try {
      const fdStat = await handle.stat({ bigint: true })
      if (!fdStat.isFile()) {
        return { ok: false, warning: `Skipped "${label}" (not a regular file).` }
      }
      if (
        fdStat.dev !== targetLstat.dev ||
        fdStat.ino !== targetLstat.ino ||
        (!opts.actsForOwner && (fdStat.dev !== preLstat.dev || fdStat.ino !== preLstat.ino))
      ) {
        return { ok: false, warning: `Skipped "${label}" (file changed during read).` }
      }
      if (!opts.actsForOwner) {
        const postReal = await realpath(resolved).catch(() => null)
        if (postReal !== resolved) {
          return { ok: false, warning: `Skipped "${label}" (file changed during read).` }
        }
      }
      const { buffer } = await readNodeFileHandleWithinLimit(handle, cap, {
        regularFileOnly: true,
        signal: opts.signal
      })
      const sniffed = detectImageMagicMime(buffer)
      if (!sniffed) {
        return {
          ok: false,
          warning: `Skipped "${label}" (unsupported or non-image binary format).`
        }
      }
      return {
        ok: true,
        part: { kind: 'image', mediaType: sniffed, data: buffer.toString('base64') },
        bytes: buffer.byteLength
      }
    } finally {
      await handle.close()
    }
  } catch (error) {
    if (opts.signal.aborted) {
      throw error
    }
    if (error instanceof NodeFileReadTooLargeError) {
      const limitMsg =
        cap < MAX_DIRECT_IMAGE_BYTES ? '12 MiB turn image budget' : '5 MiB image limit'
      return { ok: false, warning: `Skipped "${label}" (exceeds ${limitMsg}).` }
    }
    return { ok: false, warning: `Skipped unreadable image attachment "${label}".` }
  }
}

/** True if user blocks contain either non-empty text or at least one image-ref attachment. */
export function hasDirectDispatchContent(blocks: readonly NativeChatBlock[]): boolean {
  return blocks.some(
    (b) => (b.type === 'text' && b.text.trim().length > 0) || b.type === 'image-ref'
  )
}

/** Resolves text and image-ref blocks into canonical Model Fabric IR parts for one Pelago Direct turn. */
export async function resolveDirectUserMessageParts(
  blocks: readonly NativeChatBlock[],
  opts: {
    launchDirectory: string
    actsForOwner: boolean
    signal: AbortSignal
  }
): Promise<{ parts: ModelFabricIrPart[]; warnings: string[] }> {
  const textChunks: string[] = []
  const imageParts: ModelFabricIrPart[] = []
  const warnings: string[] = []
  let remainingBytes = MAX_DIRECT_TOTAL_IMAGE_BYTES
  let attemptedImages = 0
  let droppedOverflow = false

  for (const block of blocks) {
    opts.signal.throwIfAborted()
    if (block.type === 'text' && block.text.trim()) {
      textChunks.push(block.text)
      continue
    }
    if (block.type !== 'image-ref') {
      continue
    }
    if (
      imageParts.length >= MAX_DIRECT_IMAGES_PER_TURN ||
      attemptedImages >= MAX_DIRECT_IMAGE_ATTEMPTS_PER_TURN
    ) {
      droppedOverflow = true
      continue
    }
    attemptedImages += 1
    const resolved = await resolveOneImageBlock(block, { ...opts, remainingBytes })
    if (resolved.ok) {
      imageParts.push(resolved.part)
      remainingBytes -= resolved.bytes
    } else {
      warnings.push(resolved.warning)
    }
  }
  if (droppedOverflow) {
    warnings.push(
      `Skipped additional image attachment(s) (max ${MAX_DIRECT_IMAGES_PER_TURN} per turn).`
    )
  }

  const combinedText = textChunks.join('\n').trim()
  const parts: ModelFabricIrPart[] = []
  if (combinedText) {
    parts.push({ kind: 'text', text: combinedText })
  } else if (imageParts.length > 0) {
    parts.push({ kind: 'text', text: 'Please inspect the attached image(s).' })
  }
  parts.push(...imageParts)
  return { parts, warnings }
}
