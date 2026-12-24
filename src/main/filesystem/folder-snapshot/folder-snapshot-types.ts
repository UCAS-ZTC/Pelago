import { createHash } from 'node:crypto'
import { join, resolve } from 'node:path'
import {
  LOCAL_EXECUTION_HOST_ID,
  normalizeExecutionHostId
} from '../../../shared/execution-host/execution-host'
import type {
  FolderSnapshotSummary,
  FolderSnapshotUnavailableReason
} from '../../../shared/rpc-contract/filesystem/folder-snapshot-params'
import { isInsideRealRoot, readSafeSnapshotJson, type SnapshotFileEntry } from './folder-snapshot-fs'

export type SnapshotManifest = {
  workspaceKey: string
  executionHostId: string
  workspaceId: string
  sourceDir: string
  createdAt: number
  updatedAt: number
  fileCount: number
  totalBytes: number
  skippedSymlinks: number
  files: Record<string, SnapshotFileEntry>
}

export type BackupManifestEntry = {
  path: string
  op: 'added_in_live' | 'modified_in_live' | 'deleted_in_live'
  backupFileName?: string
}

export type PreRollbackBackupManifest = {
  workspaceKey: string
  sourceDir: string
  createdAt: number
  entries: BackupManifestEntry[]
}

export type WorkspaceSnapshotPaths = {
  dir: string
  manifestPath: string
  baselineDir: string
  backupDir: string
  backupManifestPath: string
}

export function normalizeHostKey(executionHostId?: string): string {
  const trimmed = executionHostId?.trim()
  if (!trimmed) {
    return LOCAL_EXECUTION_HOST_ID
  }
  return normalizeExecutionHostId(trimmed) ?? trimmed
}

export function storageSegmentForKey(workspaceKey: string): string {
  const hash = createHash('sha256').update(workspaceKey).digest('hex').slice(0, 12)
  const safe = workspaceKey.replace(/[^a-z0-9._-]/gi, '_').slice(0, 64)
  return `${safe || 'workspace'}_${hash}`
}

export function workspaceStoragePathsForRoot(
  rootReal: string,
  workspaceKey: string
): WorkspaceSnapshotPaths {
  const dir = resolve(rootReal, storageSegmentForKey(workspaceKey))
  if (!isInsideRealRoot(rootReal, dir) || dir === rootReal) {
    throw new Error('Folder snapshot storage path escaped root.')
  }
  return {
    dir,
    manifestPath: join(dir, 'manifest.json'),
    baselineDir: join(dir, 'baseline'),
    backupDir: join(dir, 'pre-rollback-backup'),
    backupManifestPath: join(dir, 'pre-rollback-backup', 'backup-manifest.json')
  }
}

export function buildUnavailableSummary(args: {
  workspaceKey: string
  executionHostId: string
  workspaceId: string
  sourceDir: string
  reason: FolderSnapshotUnavailableReason
  message: string
}): FolderSnapshotSummary {
  return {
    workspaceKey: args.workspaceKey,
    executionHostId: args.executionHostId,
    workspaceId: args.workspaceId,
    sourceDir: args.sourceDir,
    hasBaseline: false,
    hasPreRollbackBackup: false,
    createdAt: null,
    updatedAt: null,
    fileCount: 0,
    totalBytes: 0,
    skippedSymlinks: 0,
    available: false,
    unavailableReason: args.reason,
    unavailableMessage: args.message
  }
}

export async function hasSnapshotBackup(backupManifestPath: string): Promise<boolean> {
  return (await readSafeSnapshotJson<PreRollbackBackupManifest>(backupManifestPath)) !== null
}

export function manifestToSummary(
  manifest: SnapshotManifest,
  hasPreRollbackBackup: boolean
): FolderSnapshotSummary {
  return {
    workspaceKey: manifest.workspaceKey,
    executionHostId: manifest.executionHostId,
    workspaceId: manifest.workspaceId,
    sourceDir: manifest.sourceDir,
    hasBaseline: true,
    hasPreRollbackBackup,
    createdAt: manifest.createdAt,
    updatedAt: manifest.updatedAt,
    fileCount: manifest.fileCount,
    totalBytes: manifest.totalBytes,
    skippedSymlinks: manifest.skippedSymlinks,
    available: true
  }
}
