// The capsule's file: bounded reads, and durable replace-on-write so a crash leaves the old or the new file.

import { rm } from 'node:fs/promises'
import { readNodeFileWithinLimit } from '../../../../shared/file-content/node-bounded-file-reader'
import { stringifyJsonWithinByteLimit } from '../../../../shared/json-stream/node-bounded-json-stringify'
import {
  durableWriteTempPath,
  removeStaleDurableWriteTempFiles,
  renameDurable,
  writeTempFileDurable
} from '../../../filesystem/durable-file-write'
import { storedAgentSessionResumeMarker } from '../../../../shared/agent-session/lifecycle/resume/agent-session-resume-marker'
import {
  normalizeState,
  parseState,
  type AgentSessionResumeFailureRecord,
  type RecoveryCapsuleState,
  type RecoveryEntry
} from './agent-session-recovery-capsule-entries'

const MAX_CAPSULE_BYTES = 4 * 1024 * 1024

/** Crash-leftover temp files only; offers themselves have no expiry. */
const STALE_WRITE_TEMP_FILE_AGE_MS = 24 * 60 * 60 * 1000

export async function readRecoveryCapsuleState(filePath: string): Promise<RecoveryCapsuleState> {
  let raw: string
  try {
    raw = (await readNodeFileWithinLimit(filePath, MAX_CAPSULE_BYTES)).buffer.toString('utf8')
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return { entries: [], failed: [] }
    }
    throw error
  }
  return parseState(raw)
}

export async function writeRecoveryFileDurable(
  filePath: string,
  serialized: string
): Promise<void> {
  await removeStaleDurableWriteTempFiles(filePath, { minimumAgeMs: STALE_WRITE_TEMP_FILE_AGE_MS })
  const tempPath = durableWriteTempPath(filePath)
  try {
    await writeTempFileDurable(tempPath, serialized, 0o600)
    await renameDurable(tempPath, filePath)
  } finally {
    await rm(tempPath, { force: true }).catch(() => {})
  }
}

export async function publishRecoveryCapsuleState(
  filePath: string,
  records: Pick<RecoveryCapsuleState, 'entries' | 'failed'>,
  now: number,
  dismissedAt: number | undefined
): Promise<void> {
  const { entries, failed } = normalizeState(records, now)
  const { serialized } = stringifyJsonWithinByteLimit(
    {
      version: 2,
      entries: entries.map((entry) => ({
        ...entry,
        marker: storedAgentSessionResumeMarker(entry.marker),
        ...(entry.replacement
          ? { replacement: storedAgentSessionResumeMarker(entry.replacement) }
          : {})
      })),
      ...(dismissedAt === undefined ? {} : { dismissedAt }),
      ...(failed.length === 0
        ? {}
        : {
            failed: failed.map((failure) => ({
              ...failure,
              marker: storedAgentSessionResumeMarker(failure.marker)
            }))
          })
    },
    MAX_CAPSULE_BYTES
  )
  await writeRecoveryFileDurable(filePath, serialized)
}

/** Drops only the exact observed witness/failure entries superseded by a newer user send. */
export function filterSupersededRecoveryRecords(
  entries: readonly RecoveryEntry[],
  failed: readonly AgentSessionResumeFailureRecord[],
  superseded: readonly { sessionId: string; recordedAt: number; failedAt?: number }[]
): { entries: RecoveryEntry[]; failed: AgentSessionResumeFailureRecord[]; changed: boolean } {
  const keptEntries = entries.filter(
    (entry) =>
      entry.state !== 'pending' ||
      !superseded.some(
        (gone) =>
          gone.failedAt === undefined &&
          gone.sessionId === entry.marker.sessionId &&
          gone.recordedAt === entry.marker.recordedAt
      )
  )
  const keptFailures = failed.filter(
    (failure) =>
      !superseded.some(
        (gone) =>
          gone.sessionId === failure.marker.sessionId && gone.failedAt === failure.failedAt
      )
  )
  return {
    entries: keptEntries,
    failed: keptFailures,
    changed: keptEntries.length !== entries.length || keptFailures.length !== failed.length
  }
}
