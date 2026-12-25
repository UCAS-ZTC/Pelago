import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { OptionalBoolean, OptionalString, requiredString } from '../rpc-param-primitives'

export type FolderSnapshotChangeStatus = 'added' | 'modified' | 'deleted'

export type FolderSnapshotUnavailableReason =
  | 'remote_unserved'
  | 'oversized'
  | 'missing_dir'
  | 'unsupported'

export type FolderSnapshotChangeEntry = {
  path: string
  status: FolderSnapshotChangeStatus
  addedLines: number
  removedLines: number
  sensitive: boolean
  redactedSensitive?: boolean
  isBinary: boolean
  diffHunk?: string
  originalContent?: string
  modifiedContent?: string
  originalIsBinary?: boolean
  modifiedIsBinary?: boolean
}

export type FolderSnapshotSummary = {
  workspaceKey: string
  executionHostId: string
  workspaceId: string
  sourceDir: string
  hasBaseline: boolean
  hasPreRollbackBackup: boolean
  createdAt: number | null
  updatedAt: number | null
  fileCount: number
  totalBytes: number
  skippedSymlinks: number
  available: boolean
  unavailableReason?: FolderSnapshotUnavailableReason
  unavailableMessage?: string
}

export type FolderSnapshotStatusDiffResult = {
  summary: FolderSnapshotSummary
  changedFileCount: number
  addedCount: number
  modifiedCount: number
  deletedCount: number
  addedLines: number
  removedLines: number
  changes: FolderSnapshotChangeEntry[]
}

export type FolderSnapshotRollbackResult = {
  summary: FolderSnapshotSummary
  restoredCount: number
  removedCount: number
  deletedCount: number
  backupCreatedAt: number
}

export type FolderSnapshotDiscardResult = {
  discarded: boolean
  workspaceKey: string
}

export const FolderSnapshotEnsureBaselineParams = lazyZodSchema(() =>
  z.object({
    workspaceId: requiredString('Missing workspaceId'),
    sourceDir: OptionalString,
    executionHostId: OptionalString
  })
)

export const FolderSnapshotStatusDiffParams = lazyZodSchema(() =>
  z.object({
    workspaceId: requiredString('Missing workspaceId'),
    sourceDir: OptionalString,
    executionHostId: OptionalString,
    relativePath: OptionalString
  })
)

export const FolderSnapshotCreateCheckpointParams = lazyZodSchema(() =>
  z.object({
    workspaceId: requiredString('Missing workspaceId'),
    sourceDir: OptionalString,
    executionHostId: OptionalString
  })
)

export const FolderSnapshotRollbackParams = lazyZodSchema(() =>
  z.object({
    workspaceId: requiredString('Missing workspaceId'),
    sourceDir: OptionalString,
    executionHostId: OptionalString,
    restorePreRollbackBackup: OptionalBoolean,
    relativePaths: z.array(requiredString('Missing relativePath')).max(500).optional()
  })
)

export const FolderSnapshotDiscardParams = lazyZodSchema(() =>
  z.object({
    workspaceId: requiredString('Missing workspaceId'),
    executionHostId: OptionalString
  })
)
