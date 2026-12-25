import { lstat, mkdir, realpath, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import type {
  FolderSnapshotDiscardResult,
  FolderSnapshotRollbackResult,
  FolderSnapshotStatusDiffResult,
  FolderSnapshotSummary
} from '../../../shared/rpc-contract/filesystem/folder-snapshot-params'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import { collectActiveModelFabricVaultSecrets } from '../../pelago-direct/pelago-direct-vault-secrets'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import {
  readFolderStatusDiff,
  resolveSnapshotSourceDir,
  writeBaselineSnapshot
} from './folder-snapshot-baseline'
import { FolderSnapshotCapError } from './folder-snapshot-diff'
import { readSafeSnapshotJson } from './folder-snapshot-fs'
import {
  executeFolderSnapshotRollback,
  executeRestorePreRollbackBackup
} from './folder-snapshot-rollback'
import {
  buildUnavailableSummary,
  hasSnapshotBackup,
  manifestToSummary,
  normalizeHostKey,
  workspaceStoragePathsForRoot,
  type SnapshotManifest
} from './folder-snapshot-types'

export type FolderSnapshotServiceOptions = {
  snapshotsRootDir?: string
  maxFiles?: number
  maxTotalBytes?: number
  collectVaultSecrets?: () => Promise<readonly string[]>
}

export class FolderSnapshotService {
  private readonly locks = new Map<string, Promise<unknown>>()
  private readonly options: FolderSnapshotServiceOptions

  constructor(options: FolderSnapshotServiceOptions = {}) {
    this.options = options
  }

  private runWithLock<T>(workspaceKey: string, task: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(workspaceKey) ?? Promise.resolve()
    const next = prev.catch(() => undefined).then(task)
    const settled = next.then(
      () => undefined,
      () => undefined
    )
    this.locks.set(workspaceKey, settled)
    void settled.finally(() => {
      if (this.locks.get(workspaceKey) === settled) {
        this.locks.delete(workspaceKey)
      }
    })
    return next
  }

  private async snapshotsRootReal(): Promise<string> {
    const root =
      this.options.snapshotsRootDir ?? resolve(getProfileUserDataPath(), 'folder-snapshots')
    await mkdir(windowsFsPath(root), { recursive: true })
    return resolve(await realpath(windowsFsPath(root)))
  }

  async ensureBaseline(
    workspaceId: string,
    sourceDir: string,
    options?: { executionHostId?: string }
  ): Promise<FolderSnapshotSummary> {
    const executionHostId = normalizeHostKey(options?.executionHostId)
    const resolved = await resolveSnapshotSourceDir({
      snapshotsRootReal: () => this.snapshotsRootReal(),
      workspaceId,
      sourceDir,
      executionHostId
    })
    if (!resolved.ok) {
      return resolved.summary
    }
    return this.runWithLock(resolved.workspaceKey, async () => {
      const paths = workspaceStoragePathsForRoot(resolved.rootReal, resolved.workspaceKey)
      const existing = await readSafeSnapshotJson<SnapshotManifest>(paths.manifestPath)
      const baselineStat = await lstat(windowsFsPath(paths.baselineDir)).catch(() => null)
      if (existing && baselineStat?.isDirectory() && existing.sourceDir === resolved.sourceReal) {
        return manifestToSummary(existing, await hasSnapshotBackup(paths.backupManifestPath))
      }
      try {
        return await writeBaselineSnapshot({
          rootReal: resolved.rootReal,
          workspaceKey: resolved.workspaceKey,
          executionHostId,
          workspaceId,
          sourceReal: resolved.sourceReal,
          maxFiles: this.options.maxFiles,
          maxTotalBytes: this.options.maxTotalBytes
        })
      } catch (error) {
        if (error instanceof FolderSnapshotCapError) {
          return buildUnavailableSummary({
            workspaceKey: resolved.workspaceKey,
            executionHostId,
            workspaceId,
            sourceDir: resolved.sourceReal,
            reason: 'oversized',
            message: error.message
          })
        }
        throw error
      }
    })
  }

  async createCheckpoint(
    workspaceId: string,
    sourceDir: string,
    options?: { executionHostId?: string }
  ): Promise<FolderSnapshotSummary> {
    const executionHostId = normalizeHostKey(options?.executionHostId)
    const resolved = await resolveSnapshotSourceDir({
      snapshotsRootReal: () => this.snapshotsRootReal(),
      workspaceId,
      sourceDir,
      executionHostId
    })
    if (!resolved.ok) {
      return resolved.summary
    }
    return this.runWithLock(resolved.workspaceKey, async () => {
      const paths = workspaceStoragePathsForRoot(resolved.rootReal, resolved.workspaceKey)
      const existing = await readSafeSnapshotJson<SnapshotManifest>(paths.manifestPath)
      try {
        return await writeBaselineSnapshot({
          rootReal: resolved.rootReal,
          workspaceKey: resolved.workspaceKey,
          executionHostId,
          workspaceId,
          sourceReal: resolved.sourceReal,
          createdAt: existing?.createdAt,
          maxFiles: this.options.maxFiles,
          maxTotalBytes: this.options.maxTotalBytes
        })
      } catch (error) {
        if (error instanceof FolderSnapshotCapError) {
          return buildUnavailableSummary({
            workspaceKey: resolved.workspaceKey,
            executionHostId,
            workspaceId,
            sourceDir: resolved.sourceReal,
            reason: 'oversized',
            message: error.message
          })
        }
        throw error
      }
    })
  }

  async statusDiff(
    workspaceId: string,
    sourceDir: string,
    options?: { executionHostId?: string; vaultSecrets?: readonly string[]; relativePath?: string }
  ): Promise<FolderSnapshotStatusDiffResult> {
    const executionHostId = normalizeHostKey(options?.executionHostId)
    const resolved = await resolveSnapshotSourceDir({
      snapshotsRootReal: () => this.snapshotsRootReal(),
      workspaceId,
      sourceDir,
      executionHostId
    })
    if (!resolved.ok) {
      return {
        summary: resolved.summary,
        changedFileCount: 0,
        addedCount: 0,
        modifiedCount: 0,
        deletedCount: 0,
        addedLines: 0,
        removedLines: 0,
        changes: []
      }
    }
    return this.runWithLock(resolved.workspaceKey, async () => {
      const vaultSecrets =
        options?.vaultSecrets ??
        (this.options.collectVaultSecrets
          ? await this.options.collectVaultSecrets().catch(() => [])
          : [])
      return readFolderStatusDiff({
        rootReal: resolved.rootReal,
        workspaceKey: resolved.workspaceKey,
        executionHostId,
        workspaceId,
        sourceReal: resolved.sourceReal,
        maxFiles: this.options.maxFiles,
        maxTotalBytes: this.options.maxTotalBytes,
        vaultSecrets,
        targetRelativePath: options?.relativePath
      })
    })
  }

  async rollback(
    workspaceId: string,
    sourceDir: string,
    options?: { executionHostId?: string; relativePaths?: readonly string[] }
  ): Promise<FolderSnapshotRollbackResult> {
    const executionHostId = normalizeHostKey(options?.executionHostId)
    const resolved = await resolveSnapshotSourceDir({
      snapshotsRootReal: () => this.snapshotsRootReal(),
      workspaceId,
      sourceDir,
      executionHostId
    })
    if (!resolved.ok) {
      throw new Error(resolved.summary.unavailableMessage ?? 'Workspace snapshot is unavailable.')
    }
    return this.runWithLock(resolved.workspaceKey, () =>
      executeFolderSnapshotRollback({
        paths: workspaceStoragePathsForRoot(resolved.rootReal, resolved.workspaceKey),
        workspaceKey: resolved.workspaceKey,
        sourceReal: resolved.sourceReal,
        ...(options?.relativePaths !== undefined ? { relativePaths: options.relativePaths } : {})
      })
    )
  }

  async restorePreRollbackBackup(
    workspaceId: string,
    sourceDir: string,
    options?: { executionHostId?: string }
  ): Promise<FolderSnapshotRollbackResult> {
    const executionHostId = normalizeHostKey(options?.executionHostId)
    const resolved = await resolveSnapshotSourceDir({
      snapshotsRootReal: () => this.snapshotsRootReal(),
      workspaceId,
      sourceDir,
      executionHostId
    })
    if (!resolved.ok) {
      throw new Error(resolved.summary.unavailableMessage ?? 'Workspace snapshot is unavailable.')
    }
    return this.runWithLock(resolved.workspaceKey, () =>
      executeRestorePreRollbackBackup({
        paths: workspaceStoragePathsForRoot(resolved.rootReal, resolved.workspaceKey),
        workspaceKey: resolved.workspaceKey,
        executionHostId,
        workspaceId,
        sourceReal: resolved.sourceReal
      })
    )
  }

  async discard(
    workspaceId: string,
    options?: { executionHostId?: string }
  ): Promise<FolderSnapshotDiscardResult> {
    const executionHostId = normalizeHostKey(options?.executionHostId)
    const workspaceKey = `${executionHostId}:${workspaceId}`
    return this.runWithLock(workspaceKey, async () => {
      const rootReal = await this.snapshotsRootReal()
      const paths = workspaceStoragePathsForRoot(rootReal, workspaceKey)
      await rm(windowsFsPath(paths.dir), { recursive: true, force: true })
      return { discarded: true, workspaceKey }
    })
  }
}

export const folderSnapshotService = new FolderSnapshotService({
  collectVaultSecrets: collectActiveModelFabricVaultSecrets
})
