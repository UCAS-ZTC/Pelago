// Atomic persistence & startup reads for Pelago Direct + SOP Pipeline sessions interrupted by an app update (W0-04).
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { listActivePelagoPipelineRuns } from '../../bots/pelago-pipelines/pelago-pipeline-active-registry'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import {
  markActivePelagoDirectTurnsInterruptedByUpdate,
  type UpdateQuitInterruptedDirectRecord
} from '../../pelago-direct/pelago-direct-active-turns-registry'

export const UPDATE_QUIT_RECOVERY_SNAPSHOT_FILENAME = 'pelago-update-recovery-snapshot.json'

/** Staleness window anchored strictly on `interruptedAt` (never `startedAt`), avoiding Alma PM-467 false expiry. */
export const UPDATE_QUIT_RECOVERY_TTL_MS = 24 * 60 * 60 * 1000

export type UpdateQuitInterruptedDirectSession = UpdateQuitInterruptedDirectRecord

export type UpdateQuitInterruptedPipelineRun = {
  runId: string
  pipelineId: string
  pipelineName: string | null
  worktreeId: string | null
  startedAt: number
  interruptedAt: number
  interruptedByUpdate: true
}

export type UpdateQuitRecoverySnapshot = {
  schemaVersion: 1
  interruptedByUpdate: true
  interruptedAt: number
  appVersion?: string
  directSessions: UpdateQuitInterruptedDirectSession[]
  pipelineRuns: UpdateQuitInterruptedPipelineRun[]
}

const DirectEntrySchema = lazyZodSchema(() =>
  z.object({
    sessionId: z.string().min(1),
    turnId: z.string().min(1),
    workspaceId: z.string().nullable(),
    title: z.string().nullable(),
    promptPreview: z.string().nullable(),
    botId: z.string().nullable(),
    startedAt: z.number().finite(),
    interruptedAt: z.number().finite(),
    interruptedByUpdate: z.literal(true)
  })
)

const PipelineEntrySchema = lazyZodSchema(() =>
  z.object({
    runId: z.string().min(1),
    pipelineId: z.string().min(1),
    pipelineName: z.string().nullable(),
    worktreeId: z.string().nullable(),
    startedAt: z.number().finite(),
    interruptedAt: z.number().finite(),
    interruptedByUpdate: z.literal(true)
  })
)

const SnapshotSchema = lazyZodSchema(() =>
  z.object({
    schemaVersion: z.literal(1),
    interruptedByUpdate: z.literal(true),
    interruptedAt: z.number().finite(),
    appVersion: z.string().optional(),
    directSessions: z.array(DirectEntrySchema),
    pipelineRuns: z.array(PipelineEntrySchema)
  })
)

export function updateQuitRecoverySnapshotPath(dataDir?: string): string {
  return join(dataDir ?? getProfileUserDataPath(), UPDATE_QUIT_RECOVERY_SNAPSHOT_FILENAME)
}

async function atomicWriteJson(filePath: string, payload: unknown): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true })
  const tmpPath = `${filePath}.tmp.${process.pid}.${randomUUID()}`
  try {
    await writeFile(tmpPath, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 })
    await rename(tmpPath, filePath)
  } catch (error) {
    await rm(tmpPath, { force: true }).catch(() => undefined)
    throw error
  }
}

export async function clearUpdateQuitRecoverySnapshot(options?: { dataDir?: string }): Promise<void> {
  await rm(updateQuitRecoverySnapshotPath(options?.dataDir), { force: true }).catch(() => undefined)
}

export async function persistUpdateQuitRecoverySnapshot(
  snapshot: UpdateQuitRecoverySnapshot,
  options?: { dataDir?: string }
): Promise<boolean> {
  if (snapshot.directSessions.length === 0 && snapshot.pipelineRuns.length === 0) {
    await clearUpdateQuitRecoverySnapshot(options)
    return false
  }
  await atomicWriteJson(updateQuitRecoverySnapshotPath(options?.dataDir), snapshot)
  return true
}

/**
 * Captures all currently active Pelago Direct turns (excluding manual user cancels) and active SOP Pipelines
 * immediately before update-quit teardown and atomically persists them with `interruptedByUpdate: true`.
 */
export async function captureAndPersistUpdateQuitRecoverySnapshot(options?: {
  dataDir?: string
  appVersion?: string
  now?: () => number
}): Promise<UpdateQuitRecoverySnapshot | null> {
  const interruptedAt = (options?.now ?? Date.now)()
  const directSessions = markActivePelagoDirectTurnsInterruptedByUpdate(interruptedAt)
  const pipelineRuns: UpdateQuitInterruptedPipelineRun[] = listActivePelagoPipelineRuns().map(
    (run) => ({
      runId: run.runId,
      pipelineId: run.pipelineId,
      pipelineName: run.pipelineName,
      worktreeId: run.worktreeId,
      startedAt: run.startedAt,
      interruptedAt,
      interruptedByUpdate: true
    })
  )
  if (directSessions.length === 0 && pipelineRuns.length === 0) {
    return null
  }
  const snapshot: UpdateQuitRecoverySnapshot = {
    schemaVersion: 1,
    interruptedByUpdate: true,
    interruptedAt,
    ...(options?.appVersion ? { appVersion: options.appVersion } : {}),
    directSessions,
    pipelineRuns
  }
  await persistUpdateQuitRecoverySnapshot(snapshot, options)
  return snapshot
}

/** Reads the persisted update-quit recovery snapshot if valid and within TTL anchored on `interruptedAt`. */
export async function readUpdateQuitRecoverySnapshot(options?: {
  dataDir?: string
  now?: () => number
  ttlMs?: number
}): Promise<UpdateQuitRecoverySnapshot | null> {
  const filePath = updateQuitRecoverySnapshotPath(options?.dataDir)
  let raw: string
  try {
    raw = await readFile(filePath, 'utf8')
  } catch {
    return null
  }
  let parsedJson: unknown
  try {
    parsedJson = JSON.parse(raw)
  } catch {
    await clearUpdateQuitRecoverySnapshot(options)
    return null
  }
  const validated = SnapshotSchema.safeParse(parsedJson)
  if (!validated.success) {
    await clearUpdateQuitRecoverySnapshot(options)
    return null
  }
  const snapshot = validated.data
  const now = (options?.now ?? Date.now)()
  const ttlMs = options?.ttlMs ?? UPDATE_QUIT_RECOVERY_TTL_MS
  if (
    snapshot.directSessions.length === 0 &&
    snapshot.pipelineRuns.length === 0
  ) {
    await clearUpdateQuitRecoverySnapshot(options)
    return null
  }
  if (now - snapshot.interruptedAt > ttlMs) {
    await clearUpdateQuitRecoverySnapshot(options)
    return null
  }
  return snapshot
}

/** Removes specific resumed or dismissed session/run IDs from the persisted snapshot, or clears it entirely. */
export async function pruneUpdateQuitRecoverySnapshot(
  remove: {
    sessionIds?: readonly string[]
    runIds?: readonly string[]
    clearAll?: boolean
  },
  options?: { dataDir?: string; now?: () => number; ttlMs?: number }
): Promise<UpdateQuitRecoverySnapshot | null> {
  if (remove.clearAll) {
    await clearUpdateQuitRecoverySnapshot(options)
    return null
  }
  const current = await readUpdateQuitRecoverySnapshot(options)
  if (!current) {
    return null
  }
  const dropSessions = new Set(remove.sessionIds ?? [])
  const dropRuns = new Set(remove.runIds ?? [])
  const next: UpdateQuitRecoverySnapshot = {
    ...current,
    directSessions: current.directSessions.filter((s) => !dropSessions.has(s.sessionId)),
    pipelineRuns: current.pipelineRuns.filter((r) => !dropRuns.has(r.runId))
  }
  if (next.directSessions.length === 0 && next.pipelineRuns.length === 0) {
    await clearUpdateQuitRecoverySnapshot(options)
    return null
  }
  await persistUpdateQuitRecoverySnapshot(next, options)
  return next
}

/** Looks up whether a pipeline run was interrupted by an app update restart. */
export async function findUpdateInterruptedPipelineRun(
  runId: string,
  options?: { dataDir?: string; now?: () => number }
): Promise<UpdateQuitInterruptedPipelineRun | null> {
  const snapshot = await readUpdateQuitRecoverySnapshot(options)
  if (!snapshot) {
    return null
  }
  return snapshot.pipelineRuns.find((entry) => entry.runId === runId) ?? null
}
