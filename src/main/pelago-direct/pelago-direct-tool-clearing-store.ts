// Session-isolated 0o600 persistence for L1 tool-clearing watermarks and scrubbed compaction archives.
import { chmod, mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { ModelFabricIrMessage } from '../model-fabric/model-fabric-ir-types'
import { defaultModelFabricDataDir } from '../model-fabric/model-fabric-key-vault'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'

const MAX_ARCHIVE_VALUE_CHARS = 2 * 1024 * 1024
const WATERMARK_FILENAME = 'tool-clearing-watermark.json'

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
  return sessionId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120) || 'unknown'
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

async function ensurePrivateDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true, mode: 0o700 })
  await chmod(dir, 0o700).catch(() => undefined)
}

async function writePrivateFileAtomic(filePath: string, content: string): Promise<void> {
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`
  await writeFile(tmp, content, { encoding: 'utf8', mode: 0o600 })
  await chmod(tmp, 0o600).catch(() => undefined)
  await rename(tmp, filePath)
  await chmod(filePath, 0o600).catch(() => undefined)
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
    const raw = await readFile(filePath, 'utf8')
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
        archiveByCallId,
        updatedAt: typeof obj.updatedAt === 'number' ? obj.updatedAt : Date.now()
      }
      memoryWatermarks.set(cacheKey, loaded)
      return { ...loaded, archiveByCallId: { ...loaded.archiveByCallId } }
    }
  } catch {
    // Missing or corrupt watermark starts fresh.
  }
  return createEmptyToolClearingWatermark(sessionId)
}

export async function saveSessionToolClearingWatermark(
  watermark: SessionToolClearingWatermark,
  storageRoot?: string
): Promise<void> {
  const cacheKey = `${storageRoot ?? ''}::${watermark.sessionId}`
  const existing = memoryWatermarks.get(cacheKey)
  const monotonicIdx = Math.max(
    existing?.toolOutputsClearedThrough ?? -1,
    watermark.toolOutputsClearedThrough
  )
  const merged: SessionToolClearingWatermark = {
    version: 1,
    sessionId: watermark.sessionId,
    toolOutputsClearedThrough: monotonicIdx,
    toolOutputsClearedThroughCallId:
      watermark.toolOutputsClearedThrough >= (existing?.toolOutputsClearedThrough ?? -1)
        ? watermark.toolOutputsClearedThroughCallId
        : (existing?.toolOutputsClearedThroughCallId ?? null),
    archiveByCallId: { ...existing?.archiveByCallId, ...watermark.archiveByCallId },
    updatedAt: watermark.updatedAt
  }
  memoryWatermarks.set(cacheKey, merged)
  const dir = resolveSessionCompactionDir(watermark.sessionId, storageRoot)
  await ensurePrivateDir(dir)
  await writePrivateFileAtomic(join(dir, WATERMARK_FILENAME), JSON.stringify(merged, null, 2))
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
  await writeFile(filePath, chunks.join(''), { encoding: 'utf8', mode: 0o600 })
  await chmod(filePath, 0o600).catch(() => undefined)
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
  await writeFile(filePath, doc, { encoding: 'utf8', mode: 0o600 })
  await chmod(filePath, 0o600).catch(() => undefined)
  return filePath
}

export function resetToolClearingWatermarksForTests(): void {
  memoryWatermarks.clear()
}
