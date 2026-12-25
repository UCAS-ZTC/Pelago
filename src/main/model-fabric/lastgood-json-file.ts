// Windows power-loss-safe JSON persistence: retains `.bak` before overwrite and quarantines
// zero-filled / truncated / oversized files to `.bad-<ts>` without treating corrupt files as empty.
import { randomBytes } from 'node:crypto'
import { mkdir, open, readdir, readFile, rm, stat } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { renameFileWithWindowsRetryAsync } from '../../shared/file-write/windows-retry-file-operations'
import {
  durableWriteTempPath,
  removeStaleDurableWriteTempFiles,
  writeFileDurable
} from '../filesystem/durable-file-write'

const DEFAULT_MAX_BYTES = 4 * 1024 * 1024
const DEFAULT_MAX_QUARANTINED = 5
const PREFIX_SAMPLE_BYTES = 4096
const UTF8_BOM = Buffer.from([0xef, 0xbb, 0xbf])

const cleanupPromises = new Map<string, Promise<void>>()

export class LastGoodUnreadableError extends Error {
  constructor(
    readonly filePath: string,
    readonly reason: string
  ) {
    super(`${filePath} cannot be read (${reason}) and has no valid backup.`)
    this.name = 'LastGoodUnreadableError'
  }
}

export class LastGoodHandEditedError extends Error {
  constructor(
    readonly filePath: string,
    readonly reason: string
  ) {
    super(
      `${filePath} appears hand-edited and invalid (${reason}); refusing to overwrite your changes.`
    )
    this.name = 'LastGoodHandEditedError'
  }
}

export type LastGoodReadResult<T> =
  | { status: 'missing' }
  | { status: 'ok'; value: T }
  | { status: 'recovered'; value: T; reason: string }

export type JsonValidator<T> = (parsed: unknown) => T | null

export const backupPathOf = (filePath: string): string => `${filePath}.bak`

/** Normalizes a file path for cross-platform in-process lock/queue keys (case-folded on win32). */
export function normalizeFileQueueKey(filePath: string): string {
  const absolute = resolve(filePath)
  return process.platform === 'win32' ? absolute.toLowerCase() : absolute
}

function isEnoent(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')
}

function stripUtf8Bom(raw: Buffer): Buffer {
  return raw.length >= 3 && raw.subarray(0, 3).equals(UTF8_BOM) ? raw.subarray(3) : raw
}

export function isAllZeroBytes(raw: Buffer): boolean {
  if (raw.length === 0) {
    return false
  }
  for (let i = 0; i < raw.length; i += 1) {
    if (raw[i] !== 0) {
      return false
    }
  }
  return true
}

/** True when corrupt bytes look like human text edits (contains text, zero NUL or binary control bytes). */
export function isLikelyHandEditedBytes(raw: Buffer): boolean {
  const withoutBom = stripUtf8Bom(raw)
  let hasPrintable = false
  for (let i = 0; i < withoutBom.length; i += 1) {
    const byte = withoutBom[i]!
    if (byte === 0) {
      return false
    }
    if (byte === 32 || byte === 9 || byte === 10 || byte === 13) {
      continue
    }
    if (byte < 0x20 || byte === 0x7f) {
      return false
    }
    hasPrintable = true
  }
  return hasPrintable
}

function parseWithValidator<T>(
  raw: Buffer,
  validate: JsonValidator<T>
): { ok: true; value: T } | { ok: false; reason: string } {
  if (raw.length === 0) {
    return { ok: false, reason: 'file is empty' }
  }
  if (isAllZeroBytes(raw)) {
    return { ok: false, reason: `${raw.length} zero-filled bytes (probable crash mid-write)` }
  }
  const text = stripUtf8Bom(raw).toString('utf8')
  if (!text.trim()) {
    return { ok: false, reason: 'file contains only whitespace' }
  }
  try {
    const parsed: unknown = JSON.parse(text)
    const validated = validate(parsed)
    return validated === null
      ? { ok: false, reason: 'schema validation failed' }
      : { ok: true, value: validated }
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : 'JSON parse error' }
  }
}

type BoundedFile =
  | { kind: 'missing' }
  | { kind: 'oversized'; size: number }
  | { kind: 'data'; bytes: Buffer }

async function readBoundedFile(filePath: string, maxBytes: number): Promise<BoundedFile> {
  try {
    const info = await stat(filePath)
    if (info.size > maxBytes) {
      return { kind: 'oversized', size: info.size }
    }
    return { kind: 'data', bytes: await readFile(filePath) }
  } catch (error) {
    if (isEnoent(error)) {
      return { kind: 'missing' }
    }
    throw error
  }
}

async function readPrefixSample(filePath: string, length: number): Promise<Buffer> {
  const handle = await open(filePath, 'r')
  try {
    const buf = Buffer.allocUnsafe(length)
    const { bytesRead } = await handle.read(buf, 0, length, 0)
    return buf.subarray(0, bytesRead)
  } finally {
    await handle.close()
  }
}

async function ensureDirAndCleanTmp(filePath: string, ownerTag: string): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true })
  const key = `${normalizeFileQueueKey(filePath)}\0${ownerTag}`
  let pending = cleanupPromises.get(key)
  if (!pending) {
    pending = removeStaleDurableWriteTempFiles(filePath, {
      ownerTag,
      minimumAgeMs: 60_000
    }).catch(() => undefined)
    cleanupPromises.set(key, pending)
  }
  await pending
}

export function quarantinedBadPathOf(filePath: string): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  return `${filePath}.bad-${stamp}-${randomBytes(3).toString('hex')}`
}

/** Keeps at most `maxKeep` newest `.bad-*` quarantined files adjacent to `filePath`. */
export async function pruneOldQuarantinedFiles(
  filePath: string,
  maxKeep: number = DEFAULT_MAX_QUARANTINED
): Promise<void> {
  const dir = dirname(filePath)
  const prefix = `${basename(filePath)}.bad-`
  const names = await readdir(dir).catch(() => [] as string[])
  const matching = names.filter((name) => name.startsWith(prefix)).sort()
  const removeCount = matching.length - maxKeep
  for (let i = 0; i < removeCount; i += 1) {
    await rm(join(dir, matching[i]!), { force: true }).catch(() => undefined)
  }
}

/** Reads `filePath`; returns `missing` on ENOENT (never revives `.bak`), or falls back to `.bak` on corruption/bloat. */
export async function readLastGoodJson<T>(
  filePath: string,
  validate: JsonValidator<T>,
  maxBytes: number = DEFAULT_MAX_BYTES
): Promise<LastGoodReadResult<T>> {
  const primary = await readBoundedFile(filePath, maxBytes)
  if (primary.kind === 'missing') {
    return { status: 'missing' }
  }
  let reason: string
  if (primary.kind === 'oversized') {
    reason = `exceeds max size ${maxBytes} bytes (${primary.size} bytes)`
  } else {
    const checked = parseWithValidator(primary.bytes, validate)
    if (checked.ok) {
      return { status: 'ok', value: checked.value }
    }
    reason = checked.reason
  }
  const backup = await readBoundedFile(backupPathOf(filePath), maxBytes).catch(() => ({
    kind: 'missing' as const
  }))
  if (backup.kind === 'data') {
    const checkedBackup = parseWithValidator(backup.bytes, validate)
    if (checkedBackup.ok) {
      return { status: 'recovered', value: checkedBackup.value, reason }
    }
  }
  throw new LastGoodUnreadableError(filePath, reason)
}

/** Rotates valid prior file to `.bak` (or quarantines crash-corrupted/oversized file to `.bad-<ts>`) then writes atomically. */
export async function writeLastGoodJson<T>(
  filePath: string,
  data: T,
  validate: JsonValidator<T>,
  options: {
    ownerTag?: string
    mode?: number
    maxBytes?: number
    maxQuarantined?: number
    protectHandEdits?: boolean
  } = {}
): Promise<void> {
  const ownerTag = options.ownerTag ?? 'pelago-lastgood'
  const mode = options.mode ?? 0o600
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES
  const maxQuarantined = options.maxQuarantined ?? DEFAULT_MAX_QUARANTINED

  const serialized = `${JSON.stringify(data, null, 2)}\n`
  if (Buffer.byteLength(serialized, 'utf8') > maxBytes) {
    throw new Error(`Serialized payload exceeds ${maxBytes} bytes for ${filePath}`)
  }

  await ensureDirAndCleanTmp(filePath, ownerTag)
  const existing = await readBoundedFile(filePath, maxBytes)
  if (existing.kind === 'oversized') {
    const sample = await readPrefixSample(filePath, PREFIX_SAMPLE_BYTES).catch(() =>
      Buffer.alloc(0)
    )
    if (options.protectHandEdits && isLikelyHandEditedBytes(sample)) {
      throw new LastGoodHandEditedError(filePath, `exceeds max size ${maxBytes} bytes`)
    }
    await renameFileWithWindowsRetryAsync(filePath, quarantinedBadPathOf(filePath))
    await pruneOldQuarantinedFiles(filePath, maxQuarantined)
  } else if (existing.kind === 'data') {
    const existingCheck = parseWithValidator(existing.bytes, validate)
    if (existingCheck.ok) {
      const bakPath = backupPathOf(filePath)
      const priorBak = await readBoundedFile(bakPath, maxBytes).catch(() => ({
        kind: 'missing' as const
      }))
      if (priorBak.kind !== 'data' || !priorBak.bytes.equals(existing.bytes)) {
        await writeFileDurable(
          durableWriteTempPath(bakPath, ownerTag),
          bakPath,
          existing.bytes,
          mode
        )
      }
    } else if (options.protectHandEdits && isLikelyHandEditedBytes(existing.bytes)) {
      throw new LastGoodHandEditedError(filePath, existingCheck.reason)
    } else {
      const badPath = quarantinedBadPathOf(filePath)
      await writeFileDurable(durableWriteTempPath(badPath, ownerTag), badPath, existing.bytes, mode)
      await pruneOldQuarantinedFiles(filePath, maxQuarantined)
    }
  }

  await writeFileDurable(durableWriteTempPath(filePath, ownerTag), filePath, serialized, mode)
}
