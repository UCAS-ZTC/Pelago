// Session-isolated 0o600 persistence for L1 tool-clearing watermarks and scrubbed compaction archives.
import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { chmod, lstat, mkdir, open, readdir, rename, unlink } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { ModelFabricIrMessage } from '../model-fabric/model-fabric-ir-types'
import { defaultModelFabricDataDir } from '../model-fabric/model-fabric-key-vault'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'

const MAX_ARCHIVE_VALUE_CHARS = 2 * 1024 * 1024
const MAX_ARCHIVES_PER_SESSION = 32
const MAX_ARCHIVE_MAP_ENTRIES = 512
const WATERMARK_FILENAME = 'tool-clearing-watermark.json'
const O_NOFOLLOW_FLAG = typeof constants.O_NOFOLLOW === 'number' ? constants.O_NOFOLLOW : 0

export type SessionToolClearingWatermark = {
  version: 1
  sessionId: string
  toolOutputsClearedThrough: number
  toolOutputsClearedThroughCallId: string | null
  archiveByCallId: Record<string, string>
  updatedAt: number
}

const memoryWatermarks = new Map<string, SessionToolClearingWatermark>()

export function sanitizeCompactionSessionId(sessionId: string): string {
  const hash = createHash('sha256').update(sessionId).digest('hex').slice(0, 12)
  const safe = sessionId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 100) || 'unknown'
  return `${safe}-${hash}`
}

export function resolveSessionCompactionDir(sessionId: string, storageRoot?: string): string {
  const root = storageRoot
    ? resolve(storageRoot)
    : join(defaultModelFabricDataDir(), 'compaction-archives')
  return join(root, sanitizeCompactionSessionId(sessionId))
}

export function createEmptyToolClearingWatermark(
  sessionId: string,
  now = Date.now()
): SessionToolClearingWatermark {
  return {
    version: 1,
    sessionId,
    toolOutputsClearedThrough: -1,
    toolOutputsClearedThroughCallId: null,
    archiveByCallId: {},
    updatedAt: now
  }
}

function isEnoent(err: unknown): boolean {
  return Boolean(err && typeof err === 'object' && 'code' in err && err.code === 'ENOENT')
}

async function ensurePrivateDir(dir: string): Promise<void> {
  const existing = await lstat(dir).catch((err: unknown) => (isEnoent(err) ? null : Promise.reject(err)))
  if (!existing) {
    await mkdir(dir, { recursive: true, mode: 0o700 })
  }
  const st = existing ?? (await lstat(dir))
  if (st.isSymbolicLink() || !st.isDirectory()) {
    throw new Error(`Refusing non-directory or symlink compaction dir: ${dir}`)
  }
  await chmod(dir, 0o700).catch(() => undefined)
}

async function readPrivateFileNoFollow(filePath: string): Promise<string> {
  const st = await lstat(filePath)
  if (st.isSymbolicLink() || !st.isFile()) {
    throw new Error(`Refusing to read non-regular or symlink file: ${filePath}`)
  }
  const fh = await open(filePath, constants.O_RDONLY | O_NOFOLLOW_FLAG)
  try {
    if (!(await fh.stat()).isFile()) { throw new Error(`Refusing non-regular file: ${filePath}`) }
    return await fh.readFile({ encoding: 'utf8' })
  } finally {
    await fh.close()
  }
}

async function writePrivateFileAtomic(filePath: string, content: string): Promise<void> {
  const existing = await lstat(filePath).catch((err: unknown) => (isEnoent(err) ? null : Promise.reject(err)))
  if (existing && (existing.isSymbolicLink() || !existing.isFile())) {
    throw new Error(`Refusing to overwrite symlink or non-regular file: ${filePath}`)
  }
  const tmp = `${filePath}.${process.pid}.${randomUUID()}.tmp`
  let fh: Awaited<ReturnType<typeof open>> | null = null
  try {
    fh = await open(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | O_NOFOLLOW_FLAG, 0o600)
    await fh.writeFile(content, { encoding: 'utf8' })
    await fh.chmod(0o600).catch(() => undefined)
    await fh.close()
    fh = null
    await rename(tmp, filePath)
    await chmod(filePath, 0o600).catch(() => undefined)
  } catch (err) {
    if (fh) { await fh.close().catch(() => undefined) }
    await unlink(tmp).catch(() => undefined)
    throw err
  }
}

async function nextArchiveSeq(dir: string): Promise<number> {
  let max = 0
  try {
    for (const name of await readdir(dir)) {
      const m = /^(\d+)-/.exec(name)
      if (m?.[1]) {
        max = Math.max(max, Number(m[1]))
      }
    }
  } catch {
    return 1
  }
  return max + 1
}

async function pruneOldArchives(dir: string): Promise<void> {
  try {
    const files: { seq: number; name: string }[] = []
    for (const name of await readdir(dir)) {
      const m = /^(\d+)-.+\.md$/.exec(name)
      if (m?.[1]) {
        files.push({ seq: Number(m[1]), name })
      }
    }
    if (files.length <= MAX_ARCHIVES_PER_SESSION) {
      return
    }
    files.sort((a, b) => a.seq - b.seq)
    const excess = files.slice(0, files.length - MAX_ARCHIVES_PER_SESSION)
    for (const item of excess) {
      const target = join(dir, item.name)
      const st = await lstat(target).catch(() => null)
      if (st && !st.isSymbolicLink() && st.isFile()) {
        await unlink(target).catch(() => undefined)
      }
    }
  } catch {
    // Best-effort archive pruning.
  }
}

function boundArchiveMap(map: Readonly<Record<string, string>>): Record<string, string> {
  const entries = Object.entries(map)
  if (entries.length <= MAX_ARCHIVE_MAP_ENTRIES) {
    return { ...map }
  }
  return Object.fromEntries(entries.slice(-MAX_ARCHIVE_MAP_ENTRIES))
}

export async function loadSessionToolClearingWatermark(
  sessionId: string,
  storageRoot?: string
): Promise<SessionToolClearingWatermark> {
  const cacheKey = `${storageRoot ?? ''}::${sessionId}`
  const cached = memoryWatermarks.get(cacheKey)
  if (cached) {
    return { ...cached, archiveByCallId: { ...cached.archiveByCallId } }
  }
  const filePath = join(resolveSessionCompactionDir(sessionId, storageRoot), WATERMARK_FILENAME)
  try {
    const raw = await readPrivateFileNoFollow(filePath)
    const parsed: unknown = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const obj = parsed as Record<string, unknown>
      const idx =
        typeof obj.toolOutputsClearedThrough === 'number' &&
        Number.isInteger(obj.toolOutputsClearedThrough) &&
        obj.toolOutputsClearedThrough >= -1
          ? obj.toolOutputsClearedThrough
          : -1
      const callId =
        typeof obj.toolOutputsClearedThroughCallId === 'string' &&
        obj.toolOutputsClearedThroughCallId.length > 0
          ? obj.toolOutputsClearedThroughCallId
          : null
      const archiveByCallId: Record<string, string> = {}
      if (obj.archiveByCallId && typeof obj.archiveByCallId === 'object') {
        for (const [k, v] of Object.entries(obj.archiveByCallId as Record<string, unknown>)) {
          if (typeof v === 'string' && v.length > 0) {
            archiveByCallId[k] = v
          }
        }
      }
      const loaded: SessionToolClearingWatermark = {
        version: 1,
        sessionId,
        toolOutputsClearedThrough: idx,
        toolOutputsClearedThroughCallId: callId,
        archiveByCallId: boundArchiveMap(archiveByCallId),
        updatedAt: typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) ? obj.updatedAt : Date.now()
      }
      memoryWatermarks.set(cacheKey, loaded)
      return { ...loaded, archiveByCallId: { ...loaded.archiveByCallId } }
    }
  } catch {
    // Missing, symlinked, or corrupt watermark starts fresh.
  }
  return createEmptyToolClearingWatermark(sessionId)
}

export async function saveSessionToolClearingWatermark(
  watermark: SessionToolClearingWatermark,
  storageRoot?: string,
  options?: { reset?: boolean }
): Promise<void> {
  const cacheKey = `${storageRoot ?? ''}::${watermark.sessionId}`
  const existing = options?.reset ? undefined : memoryWatermarks.get(cacheKey)
  const monotonicIdx = Math.max(
    existing?.toolOutputsClearedThrough ?? -1,
    watermark.toolOutputsClearedThrough
  )
  const merged: SessionToolClearingWatermark = {
    version: 1,
    sessionId: watermark.sessionId,
    toolOutputsClearedThrough: monotonicIdx,
    toolOutputsClearedThroughCallId:
      options?.reset || watermark.toolOutputsClearedThrough >= (existing?.toolOutputsClearedThrough ?? -1)
        ? watermark.toolOutputsClearedThroughCallId
        : (existing?.toolOutputsClearedThroughCallId ?? null),
    archiveByCallId: boundArchiveMap({ ...existing?.archiveByCallId, ...watermark.archiveByCallId }),
    updatedAt: watermark.updatedAt
  }
  memoryWatermarks.set(cacheKey, merged)
  const dir = resolveSessionCompactionDir(watermark.sessionId, storageRoot)
  await ensurePrivateDir(dir)
  await writePrivateFileAtomic(join(dir, WATERMARK_FILENAME), JSON.stringify(merged, null, 2))
}

export async function clearSessionToolClearingWatermark(
  sessionId: string,
  storageRoot?: string
): Promise<void> {
  if (storageRoot !== undefined) {
    memoryWatermarks.delete(`${storageRoot}::${sessionId}`)
  } else {
    const suffix = `::${sessionId}`
    for (const key of Array.from(memoryWatermarks.keys())) {
      if (key.endsWith(suffix)) {
        memoryWatermarks.delete(key)
      }
    }
  }
  const filePath = join(resolveSessionCompactionDir(sessionId, storageRoot), WATERMARK_FILENAME)
  const st = await lstat(filePath).catch(() => null)
  if (st && !st.isSymbolicLink() && st.isFile()) {
    await unlink(filePath).catch(() => undefined)
  }
}

export async function archiveClearedToolOutputsToDisk(params: {
  sessionId: string
  outputs: readonly { callId: string; name: string; text: string; isError: boolean }[]
  vaultSecrets?: readonly string[]
  storageRoot?: string
  now?: number
}): Promise<string | null> {
  if (params.outputs.length === 0) {
    return null
  }
  const dir = resolveSessionCompactionDir(params.sessionId, params.storageRoot)
  await ensurePrivateDir(dir)
  const seq = await nextArchiveSeq(dir)
  const createdAt = new Date(params.now ?? Date.now())
  const stamp = createdAt.toISOString().replace(/[:.]/g, '-')
  const filePath = join(dir, `${String(seq).padStart(4, '0')}-${stamp}-tools.md`)
  const secrets = params.vaultSecrets ?? []
  const chunks: string[] = [
    `# Cleared Tool Outputs Archive #${seq} — session ${sanitizeCompactionSessionId(params.sessionId)}\n\n`,
    `Archived ${createdAt.toISOString()} (${params.outputs.length} tool output(s), secret-scrubbed).\n\n---\n\n`
  ]
  for (const item of params.outputs) {
    const scrubbed = scrubDirectToolText(item.text, secrets)
    const bounded =
      scrubbed.length > MAX_ARCHIVE_VALUE_CHARS
        ? `${scrubbed.slice(0, MAX_ARCHIVE_VALUE_CHARS)}\n[ARCHIVE TRUNCATED]`
        : scrubbed
    chunks.push(
      `## tool: ${item.name} · call \`${item.callId}\`${item.isError ? ' (error)' : ''}\n\n\`\`\`\n${bounded}\n\`\`\`\n\n`
    )
  }
  await writePrivateFileAtomic(filePath, chunks.join(''))
  await pruneOldArchives(dir)
  return filePath
}

export async function archiveEvictedTurnsToDisk(params: {
  sessionId: string
  messages: readonly ModelFabricIrMessage[]
  formattedBody: string
  storageRoot?: string
  now?: number
}): Promise<string | null> {
  if (params.messages.length === 0) {
    return null
  }
  const dir = resolveSessionCompactionDir(params.sessionId, params.storageRoot)
  await ensurePrivateDir(dir)
  const seq = await nextArchiveSeq(dir)
  const createdAt = new Date(params.now ?? Date.now())
  const stamp = createdAt.toISOString().replace(/[:.]/g, '-')
  const filePath = join(dir, `${String(seq).padStart(4, '0')}-${stamp}-turns.md`)
  const doc =
    `# Compaction Archive #${seq} — session ${sanitizeCompactionSessionId(params.sessionId)}\n\n` +
    `Archived ${createdAt.toISOString()} (${params.messages.length} message(s), secret-scrubbed).\n\n---\n\n` +
    `${params.formattedBody}\n`
  await writePrivateFileAtomic(filePath, doc)
  await pruneOldArchives(dir)
  return filePath
}

export function resetToolClearingWatermarksForTests(): void {
  memoryWatermarks.clear()
}
