// Session-isolated 0o600 persistence for manual & anchored compaction checkpoints consumed by subsequent turns.
import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { chmod, lstat, mkdir, open, rename, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import type { ModelFabricIrMessage } from '../model-fabric/model-fabric-ir-types'
import { resolveSessionCompactionDir } from './pelago-direct-tool-clearing-store'

const CHECKPOINT_FILENAME = 'compaction-checkpoint.json'
const O_NOFOLLOW_FLAG = typeof constants.O_NOFOLLOW === 'number' ? constants.O_NOFOLLOW : 0

export type SessionCompactionCheckpoint = {
  version: 1
  sessionId: string
  floorKey: string
  epoch: string | null
  throughSequence: number
  messages: ModelFabricIrMessage[]
  checkpointText: string | null
  compactedMessages: number
  trimmedToolResults: number
  updatedAt: number
}

const memoryCheckpoints = new Map<string, SessionCompactionCheckpoint>()

function checkpointCacheKey(sessionId: string, storageRoot?: string): string {
  return `${storageRoot ?? ''}::${sessionId}`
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
    throw new Error(`Refusing to read non-regular or symlink checkpoint file: ${filePath}`)
  }
  const fh = await open(filePath, constants.O_RDONLY | O_NOFOLLOW_FLAG)
  try {
    if (!(await fh.stat()).isFile()) {
      throw new Error(`Refusing non-regular checkpoint file: ${filePath}`)
    }
    return await fh.readFile({ encoding: 'utf8' })
  } finally {
    await fh.close()
  }
}

async function writePrivateFileAtomic(filePath: string, content: string): Promise<void> {
  const existing = await lstat(filePath).catch((err: unknown) =>
    isEnoent(err) ? null : Promise.reject(err)
  )
  if (existing && (existing.isSymbolicLink() || !existing.isFile())) {
    throw new Error(`Refusing to overwrite symlink or non-regular checkpoint file: ${filePath}`)
  }
  const tmp = `${filePath}.${process.pid}.${randomUUID()}.tmp`
  let fh: Awaited<ReturnType<typeof open>> | null = null
  try {
    fh = await open(
      tmp,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | O_NOFOLLOW_FLAG,
      0o600
    )
    await fh.writeFile(content, { encoding: 'utf8' })
    await fh.chmod(0o600).catch(() => undefined)
    await fh.close()
    fh = null
    await rename(tmp, filePath)
    await chmod(filePath, 0o600).catch(() => undefined)
  } catch (err) {
    if (fh) {
      await fh.close().catch(() => undefined)
    }
    await unlink(tmp).catch(() => undefined)
    throw err
  }
}

function cloneIrMessages(messages: readonly ModelFabricIrMessage[]): ModelFabricIrMessage[] {
  return messages.map((m) => ({ role: m.role, parts: m.parts.map((p) => ({ ...p })) }))
}

function parsePersistedCheckpoint(
  raw: string,
  expectedSessionId: string
): SessionCompactionCheckpoint | null {
  const parsed: unknown = JSON.parse(raw)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null
  }
  const obj = parsed as Record<string, unknown>
  if (
    obj.version !== 1 ||
    typeof obj.floorKey !== 'string' ||
    typeof obj.throughSequence !== 'number' ||
    !Number.isInteger(obj.throughSequence) ||
    obj.throughSequence < 0 ||
    !Array.isArray(obj.messages) ||
    obj.messages.length === 0
  ) {
    return null
  }
  const validMessages: ModelFabricIrMessage[] = []
  for (const item of obj.messages) {
    if (
      !item ||
      typeof item !== 'object' ||
      (item.role !== 'user' && item.role !== 'assistant') ||
      !Array.isArray(item.parts)
    ) {
      return null
    }
    validMessages.push({ role: item.role, parts: item.parts.map((p: Record<string, unknown>) => ({ ...p })) as ModelFabricIrMessage['parts'] })
  }
  return {
    version: 1,
    sessionId: expectedSessionId,
    floorKey: obj.floorKey,
    epoch: typeof obj.epoch === 'string' && obj.epoch.length > 0 ? obj.epoch : null,
    throughSequence: obj.throughSequence,
    messages: validMessages,
    checkpointText: typeof obj.checkpointText === 'string' ? obj.checkpointText : null,
    compactedMessages:
      typeof obj.compactedMessages === 'number' && Number.isFinite(obj.compactedMessages)
        ? Math.max(0, Math.floor(obj.compactedMessages))
        : 0,
    trimmedToolResults:
      typeof obj.trimmedToolResults === 'number' && Number.isFinite(obj.trimmedToolResults)
        ? Math.max(0, Math.floor(obj.trimmedToolResults))
        : 0,
    updatedAt: typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) ? obj.updatedAt : Date.now()
  }
}

export async function loadSessionCompactionCheckpoint(
  sessionId: string,
  storageRoot?: string
): Promise<SessionCompactionCheckpoint | null> {
  const key = checkpointCacheKey(sessionId, storageRoot)
  const cached = memoryCheckpoints.get(key)
  if (cached) {
    return { ...cached, messages: cloneIrMessages(cached.messages) }
  }
  const filePath = join(resolveSessionCompactionDir(sessionId, storageRoot), CHECKPOINT_FILENAME)
  try {
    const raw = await readPrivateFileNoFollow(filePath)
    const loaded = parsePersistedCheckpoint(raw, sessionId)
    if (loaded) {
      memoryCheckpoints.set(key, loaded)
      return { ...loaded, messages: cloneIrMessages(loaded.messages) }
    }
  } catch {
    // Missing, symlinked, or corrupt checkpoint starts fresh.
  }
  return null
}

/** Persists a secret-scrubbed compaction checkpoint atomically to disk (0o600) BEFORE updating in-memory cache. */
export async function saveSessionCompactionCheckpoint(
  checkpoint: SessionCompactionCheckpoint,
  storageRoot?: string
): Promise<void> {
  if (checkpoint.messages.length === 0 || checkpoint.throughSequence < 0) {
    throw new Error('Cannot persist an empty compaction checkpoint.')
  }
  const normalized: SessionCompactionCheckpoint = {
    ...checkpoint,
    version: 1,
    messages: cloneIrMessages(checkpoint.messages)
  }
  const dir = resolveSessionCompactionDir(normalized.sessionId, storageRoot)
  await ensurePrivateDir(dir)
  await writePrivateFileAtomic(join(dir, CHECKPOINT_FILENAME), JSON.stringify(normalized, null, 2))
  memoryCheckpoints.set(checkpointCacheKey(normalized.sessionId, storageRoot), normalized)
}

export async function clearSessionCompactionCheckpoint(
  sessionId: string,
  storageRoot?: string
): Promise<void> {
  if (storageRoot !== undefined) {
    memoryCheckpoints.delete(checkpointCacheKey(sessionId, storageRoot))
  } else {
    const suffix = `::${sessionId}`
    for (const key of Array.from(memoryCheckpoints.keys())) {
      if (key.endsWith(suffix)) {
        memoryCheckpoints.delete(key)
      }
    }
  }
  const filePath = join(resolveSessionCompactionDir(sessionId, storageRoot), CHECKPOINT_FILENAME)
  const st = await lstat(filePath).catch(() => null)
  if (st && !st.isSymbolicLink() && st.isFile()) {
    await unlink(filePath).catch(() => undefined)
  }
}

export function isCompactionCheckpointApplicable(
  checkpoint: SessionCompactionCheckpoint | null,
  context: { floorKey: string; floorSeq: number; epoch?: string }
): checkpoint is SessionCompactionCheckpoint {
  if (!checkpoint || checkpoint.messages.length === 0) {
    return false
  }
  if (checkpoint.floorKey !== context.floorKey) {
    return false
  }
  if (checkpoint.epoch !== null && context.epoch && checkpoint.epoch !== context.epoch) {
    return false
  }
  return checkpoint.throughSequence > context.floorSeq
}

export function mergeCheckpointMessagesWithPostCheckpoint(
  checkpointMessages: readonly ModelFabricIrMessage[],
  postCheckpointMessages: readonly ModelFabricIrMessage[],
  merge: (
    out: ModelFabricIrMessage[],
    role: 'user' | 'assistant',
    parts: ModelFabricIrMessage['parts']
  ) => void
): ModelFabricIrMessage[] {
  const combined: ModelFabricIrMessage[] = []
  for (const msg of checkpointMessages) {
    merge(combined, msg.role, msg.parts)
  }
  for (const msg of postCheckpointMessages) {
    merge(combined, msg.role, msg.parts)
  }
  return combined
}

export function extractCheckpointUserText(
  blocks: readonly { type: string; text?: string }[]
): string {
  return blocks
    .flatMap((b) => (b.type === 'text' && b.text ? [b.text] : []))
    .join('\n')
    .trim()
}

export function applyCompactionCheckpointToReplayResult(args: {
  checkpoint: SessionCompactionCheckpoint
  result: { messages: ModelFabricIrMessage[]; postFloorUserTexts?: string[] }
  preCheckpointUserTexts: readonly string[]
  maxSequence: number
  supportsVision?: boolean
  merge: (
    out: ModelFabricIrMessage[],
    role: 'user' | 'assistant',
    parts: ModelFabricIrMessage['parts']
  ) => void
  downgradeVision: (messages: ModelFabricIrMessage[], supportsVision?: boolean) => void
}): number {
  const combined = mergeCheckpointMessagesWithPostCheckpoint(
    args.checkpoint.messages,
    args.result.messages,
    args.merge
  )
  if (args.supportsVision !== true) {
    args.downgradeVision(combined, args.supportsVision)
  }
  args.result.messages = combined
  args.result.postFloorUserTexts = [
    ...args.preCheckpointUserTexts,
    ...(args.result.postFloorUserTexts ?? [])
  ]
  return Math.max(args.maxSequence, args.checkpoint.throughSequence)
}

export function resetCompactionCheckpointsForTests(): void {
  memoryCheckpoints.clear()
}
