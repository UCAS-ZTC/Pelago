import { lstat, mkdir, realpath, rename, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { parseExecutionHostId } from '../../../shared/execution-host/execution-host'
import type {
  FolderSnapshotStatusDiffResult,
  FolderSnapshotSummary
} from '../../../shared/rpc-contract/filesystem/folder-snapshot-params'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import {
  computeLiveFolderDiff,
  FolderSnapshotCapError,
  scanRegularDirectoryFiles
} from './folder-snapshot-diff'
import {
  atomicWriteSnapshotJson,
  copyRegularFileNoFollowAtomic,
  isInsideRealRoot,
  readSafeSnapshotJson
} from './folder-snapshot-fs'
import {
  buildUnavailableSummary,
  hasSnapshotBackup,
  manifestToSummary,
  workspaceStoragePathsForRoot,
  type SnapshotManifest
} from './folder-snapshot-types'

export type ResolvedSourceResult =
  | { ok: true; sourceReal: string; workspaceKey: string; rootReal: string }
  | { ok: false; summary: FolderSnapshotSummary }

export async function resolveSnapshotSourceDir(args: {
  snapshotsRootReal: () => Promise<string>
  workspaceId: string
  sourceDir: string
  executionHostId: string
}): Promise<ResolvedSourceResult> {
  const { workspaceId, sourceDir, executionHostId } = args
  const workspaceKey = `${executionHostId}:${workspaceId}`
  if (parseExecutionHostId(executionHostId)?.kind === 'ssh') {
    return {
      ok: false,
      summary: buildUnavailableSummary({
        workspaceKey,
        executionHostId,
        workspaceId,
        sourceDir,
        reason: 'remote_unserved',
        message: 'Non-Git folder snapshots require a local directory or served Pelago runtime.'
      })
    }
  }
  if (!sourceDir.trim()) {
    return {
      ok: false,
      summary: buildUnavailableSummary({
        workspaceKey,
        executionHostId,
        workspaceId,
        sourceDir,
        reason: 'missing_dir',
        message: 'Workspace directory path is unavailable.'
      })
    }
  }
  try {
    const rootReal = await args.snapshotsRootReal()
    const st = await lstat(windowsFsPath(sourceDir))
    if (!st.isDirectory()) {
      return {
        ok: false,
        summary: buildUnavailableSummary({
          workspaceKey,
          executionHostId,
          workspaceId,
          sourceDir,
          reason: 'missing_dir',
          message: 'Workspace path is not a directory.'
        })
      }
    }
    const sourceReal = resolve(await realpath(windowsFsPath(sourceDir)))
    if (isInsideRealRoot(rootReal, sourceReal)) {
      return {
        ok: false,
        summary: buildUnavailableSummary({
          workspaceKey,
          executionHostId,
          workspaceId,
          sourceDir,
          reason: 'unsupported',
          message: 'Cannot create a snapshot inside Pelago snapshot storage.'
        })
      }
    }
    return { ok: true, sourceReal, workspaceKey, rootReal }
  } catch {
    const isRemoteRuntimePath =
      parseExecutionHostId(executionHostId)?.kind === 'runtime' ||
      (process.platform === 'win32' && sourceDir.startsWith('/'))
    return {
      ok: false,
      summary: buildUnavailableSummary({
        workspaceKey,
        executionHostId,
        workspaceId,
        sourceDir,
        reason: isRemoteRuntimePath ? 'remote_unserved' : 'missing_dir',
        message: isRemoteRuntimePath
          ? 'Remote folder snapshots require an active Pelago runtime service.'
          : 'Workspace directory does not exist or is unreachable.'
      })
    }
  }
}

export async function writeBaselineSnapshot(args: {
  rootReal: string
  workspaceKey: string
  executionHostId: string
  workspaceId: string
  sourceReal: string
  createdAt?: number
  maxFiles?: number
  maxTotalBytes?: number
}): Promise<FolderSnapshotSummary> {
  const paths = workspaceStoragePathsForRoot(args.rootReal, args.workspaceKey)
  const scanned = await scanRegularDirectoryFiles(args.sourceReal, {
    enforceCaps: true,
    maxFiles: args.maxFiles,
    maxTotalBytes: args.maxTotalBytes
  })
  const stageDir = join(paths.dir, 'baseline.next')
  await rm(windowsFsPath(stageDir), { recursive: true, force: true }).catch(() => undefined)
  await mkdir(windowsFsPath(stageDir), { recursive: true })
  try {
    const stageReal = resolve(await realpath(windowsFsPath(stageDir)))
    for (const relPath of Object.keys(scanned.files)) {
      await copyRegularFileNoFollowAtomic({
        srcRootReal: args.sourceReal,
        srcRelPath: relPath,
        dstRootReal: stageReal,
        dstRelPath: relPath
      })
    }
    await rm(windowsFsPath(paths.baselineDir), { recursive: true, force: true }).catch(
      () => undefined
    )
    await mkdir(windowsFsPath(dirname(paths.baselineDir)), { recursive: true })
    await rename(windowsFsPath(stageDir), windowsFsPath(paths.baselineDir))
  } catch (error) {
    await rm(windowsFsPath(stageDir), { recursive: true, force: true }).catch(() => undefined)
    throw error
  }
  const now = Date.now()
  const manifest: SnapshotManifest = {
    workspaceKey: args.workspaceKey,
    executionHostId: args.executionHostId,
    workspaceId: args.workspaceId,
    sourceDir: args.sourceReal,
    createdAt: args.createdAt ?? now,
    updatedAt: now,
    fileCount: scanned.fileCount,
    totalBytes: scanned.totalBytes,
    skippedSymlinks: scanned.skippedSymlinks,
    files: scanned.files
  }
  await atomicWriteSnapshotJson(paths.manifestPath, manifest)
  return manifestToSummary(manifest, await hasSnapshotBackup(paths.backupManifestPath))
}

export async function readFolderStatusDiff(args: {
  rootReal: string
  workspaceKey: string
  executionHostId: string
  workspaceId: string
  sourceReal: string
  maxFiles?: number
  maxTotalBytes?: number
  vaultSecrets: readonly string[]
  targetRelativePath?: string
}): Promise<FolderSnapshotStatusDiffResult> {
  const paths = workspaceStoragePathsForRoot(args.rootReal, args.workspaceKey)
  const manifest = await readSafeSnapshotJson<SnapshotManifest>(paths.manifestPath)
  const baselineStat = await lstat(windowsFsPath(paths.baselineDir)).catch(() => null)
  if (!manifest || !baselineStat?.isDirectory()) {
    return {
      summary: {
        workspaceKey: args.workspaceKey,
        executionHostId: args.executionHostId,
        workspaceId: args.workspaceId,
        sourceDir: args.sourceReal,
        hasBaseline: false,
        hasPreRollbackBackup: await hasSnapshotBackup(paths.backupManifestPath),
        createdAt: null,
        updatedAt: null,
        fileCount: 0,
        totalBytes: 0,
        skippedSymlinks: 0,
        available: true
      },
      changedFileCount: 0,
      addedCount: 0,
      modifiedCount: 0,
      deletedCount: 0,
      addedLines: 0,
      removedLines: 0,
      changes: []
    }
  }
  const baselineReal = resolve(await realpath(windowsFsPath(paths.baselineDir)))
  let liveScan: Awaited<ReturnType<typeof scanRegularDirectoryFiles>>
  try {
    liveScan = await scanRegularDirectoryFiles(args.sourceReal, {
      enforceCaps: true,
      maxFiles: args.maxFiles,
      maxTotalBytes: args.maxTotalBytes
    })
  } catch (error) {
    if (error instanceof FolderSnapshotCapError) {
      return {
        summary: buildUnavailableSummary({
          workspaceKey: args.workspaceKey,
          executionHostId: args.executionHostId,
          workspaceId: args.workspaceId,
          sourceDir: args.sourceReal,
          reason: 'oversized',
          message: error.message
        }),
        changedFileCount: 0,
        addedCount: 0,
        modifiedCount: 0,
        deletedCount: 0,
        addedLines: 0,
        removedLines: 0,
        changes: []
      }
    }
    throw error
  }
  const diff = await computeLiveFolderDiff({
    baselineReal,
    sourceReal: args.sourceReal,
    baselineFiles: manifest.files,
    liveFiles: liveScan.files,
    vaultSecrets: args.vaultSecrets,
    targetRelativePath: args.targetRelativePath
  })
  return {
    summary: manifestToSummary(manifest, await hasSnapshotBackup(paths.backupManifestPath)),
    changedFileCount: diff.changes.length,
    addedCount: diff.addedCount,
    modifiedCount: diff.modifiedCount,
    deletedCount: diff.deletedCount,
    addedLines: diff.addedLines,
    removedLines: diff.removedLines,
    changes: diff.changes
  }
}
