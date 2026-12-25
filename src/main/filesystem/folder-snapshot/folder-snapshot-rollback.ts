import { lstat, mkdir, realpath, rename, rm, unlink } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import type { FolderSnapshotRollbackResult } from '../../../shared/rpc-contract/filesystem/folder-snapshot-params'
import { assertNoSymlinkBetween } from '../../pelago-direct/pelago-direct-path-primitives'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import { computeLiveFolderDiff, scanRegularDirectoryFiles } from './folder-snapshot-diff'
import {
  atomicWriteSnapshotJson,
  copyRegularFileNoFollowAtomic,
  isInsideRealRoot,
  pruneEmptyParentDirs,
  readSafeSnapshotJson
} from './folder-snapshot-fs'
import {
  buildUnavailableSummary,
  hasSnapshotBackup,
  manifestToSummary,
  type BackupManifestEntry,
  type PreRollbackBackupManifest,
  type SnapshotManifest,
  type WorkspaceSnapshotPaths
} from './folder-snapshot-types'

async function normalizeValidatedRollbackPaths(
  relativePaths: readonly string[],
  sourceReal: string
): Promise<Set<string>> {
  const allowed = new Set<string>()
  for (const raw of relativePaths) {
    if (typeof raw !== 'string') {
      throw new Error('Invalid rollback path: expected a relative file path string.')
    }
    const trimmed = raw.trim()
    if (
      !trimmed ||
      /\p{Cc}/u.test(trimmed) ||
      trimmed.startsWith('/') ||
      trimmed.startsWith('\\') ||
      /^[A-Za-z]:/.test(trimmed)
    ) {
      throw new Error(`Invalid rollback path outside workspace root: ${raw}`)
    }
    const normalized = trimmed.replaceAll('\\', '/')
    const segments = normalized.split('/')
    if (segments.some((seg) => !seg || seg === '.' || seg === '..')) {
      throw new Error(`Refusing relative path traversal in rollback: ${raw}`)
    }
    const livePath = resolve(sourceReal, normalized)
    if (!isInsideRealRoot(sourceReal, livePath)) {
      throw new Error(`Refusing rollback outside workspace folder: ${raw}`)
    }
    await assertNoSymlinkBetween(sourceReal, livePath)
    const st = await lstat(windowsFsPath(livePath)).catch((err: unknown) =>
      (err as NodeJS.ErrnoException)?.code === 'ENOENT' ? null : Promise.reject(err)
    )
    if (st && (st.isSymbolicLink() || !st.isFile())) {
      throw new Error(`Refusing rollback targeting symlink or directory: ${raw}`)
    }
    allowed.add(normalized)
  }
  return allowed
}

export async function executeFolderSnapshotRollback(args: {
  paths: WorkspaceSnapshotPaths
  workspaceKey: string
  sourceReal: string
  relativePaths?: readonly string[]
}): Promise<FolderSnapshotRollbackResult> {
  const { paths, workspaceKey, sourceReal, relativePaths } = args
  const manifest = await readSafeSnapshotJson<SnapshotManifest>(paths.manifestPath)
  const baselineStat = await lstat(windowsFsPath(paths.baselineDir)).catch(() => null)
  if (!manifest || !baselineStat?.isDirectory()) {
    throw new Error('No baseline snapshot exists for this folder workspace.')
  }
  const requestedSet =
    relativePaths !== undefined
      ? await normalizeValidatedRollbackPaths(relativePaths, sourceReal)
      : null
  const baselineReal = resolve(await realpath(windowsFsPath(paths.baselineDir)))
  const liveScan = await scanRegularDirectoryFiles(sourceReal, { enforceCaps: false })
  const diff = await computeLiveFolderDiff({
    baselineReal,
    sourceReal,
    baselineFiles: manifest.files,
    liveFiles: liveScan.files,
    vaultSecrets: []
  })
  const targetChanges =
    requestedSet !== null
      ? diff.changes.filter((change) => requestedSet.has(change.path))
      : diff.changes
  if (targetChanges.length === 0) {
    return {
      summary: manifestToSummary(manifest, await hasSnapshotBackup(paths.backupManifestPath)),
      restoredCount: 0,
      removedCount: 0,
      deletedCount: 0,
      backupCreatedAt: Date.now()
    }
  }
  for (const change of targetChanges) {
    const livePath = resolve(sourceReal, change.path)
    if (!isInsideRealRoot(sourceReal, livePath)) {
      throw new Error(`Refusing rollback outside workspace folder: ${change.path}`)
    }
    await assertNoSymlinkBetween(sourceReal, livePath)
    const st = await lstat(windowsFsPath(livePath)).catch((err: unknown) =>
      (err as NodeJS.ErrnoException)?.code === 'ENOENT' ? null : Promise.reject(err)
    )
    if (st && (st.isSymbolicLink() || !st.isFile())) {
      throw new Error(`Refusing to overwrite symlink or directory: ${change.path}`)
    }
  }

  const backupStage = join(paths.dir, 'pre-rollback-backup.next')
  const backupFilesStage = join(backupStage, 'files')
  await rm(windowsFsPath(backupStage), { recursive: true, force: true }).catch(() => undefined)
  await mkdir(windowsFsPath(backupFilesStage), { recursive: true })
  const backupFilesReal = resolve(await realpath(windowsFsPath(backupFilesStage)))
  const backupEntries: BackupManifestEntry[] = []
  let idx = 0
  for (const change of targetChanges) {
    if (change.status === 'deleted') {
      backupEntries.push({ path: change.path, op: 'deleted_in_live' })
      continue
    }
    const backupFileName = `${idx}.bak`
    idx += 1
    await copyRegularFileNoFollowAtomic({
      srcRootReal: sourceReal,
      srcRelPath: change.path,
      dstRootReal: backupFilesReal,
      dstRelPath: backupFileName
    })
    backupEntries.push({
      path: change.path,
      op: change.status === 'added' ? 'added_in_live' : 'modified_in_live',
      backupFileName
    })
  }
  const backupCreatedAt = Date.now()
  await atomicWriteSnapshotJson(join(backupStage, 'backup-manifest.json'), {
    workspaceKey,
    sourceDir: sourceReal,
    createdAt: backupCreatedAt,
    entries: backupEntries
  } satisfies PreRollbackBackupManifest)
  await rm(windowsFsPath(paths.backupDir), { recursive: true, force: true }).catch(() => undefined)
  await rename(windowsFsPath(backupStage), windowsFsPath(paths.backupDir))

  // Apply deletions BEFORE additions/modifications so Windows case-only renames restore cleanly.
  let removedCount = 0
  let restoredCount = 0
  for (const change of targetChanges) {
    if (change.status !== 'added') {
      continue
    }
    const target = resolve(sourceReal, change.path)
    await assertNoSymlinkBetween(sourceReal, target)
    await unlink(windowsFsPath(target))
    await pruneEmptyParentDirs(dirname(target), sourceReal)
    removedCount += 1
  }
  for (const change of targetChanges) {
    if (change.status === 'added') {
      continue
    }
    await copyRegularFileNoFollowAtomic({
      srcRootReal: baselineReal,
      srcRelPath: change.path,
      dstRootReal: sourceReal,
      dstRelPath: change.path
    })
    restoredCount += 1
  }
  return {
    summary: manifestToSummary(manifest, true),
    restoredCount,
    removedCount,
    deletedCount: removedCount,
    backupCreatedAt
  }
}

export async function executeRestorePreRollbackBackup(args: {
  paths: WorkspaceSnapshotPaths
  workspaceKey: string
  executionHostId: string
  workspaceId: string
  sourceReal: string
}): Promise<FolderSnapshotRollbackResult> {
  const { paths, workspaceKey, executionHostId, workspaceId, sourceReal } = args
  const manifest = await readSafeSnapshotJson<SnapshotManifest>(paths.manifestPath)
  const backup = await readSafeSnapshotJson<PreRollbackBackupManifest>(paths.backupManifestPath)
  if (!backup) {
    throw new Error('No pre-rollback backup exists for this folder workspace.')
  }
  const backupFilesReal = resolve(await realpath(windowsFsPath(join(paths.backupDir, 'files'))))
  for (const entry of backup.entries) {
    const livePath = resolve(sourceReal, entry.path)
    if (!isInsideRealRoot(sourceReal, livePath)) {
      throw new Error(`Backup target escapes workspace folder: ${entry.path}`)
    }
    await assertNoSymlinkBetween(sourceReal, livePath)
    const st = await lstat(windowsFsPath(livePath)).catch((err: unknown) =>
      (err as NodeJS.ErrnoException)?.code === 'ENOENT' ? null : Promise.reject(err)
    )
    if (st && (st.isSymbolicLink() || !st.isFile())) {
      throw new Error(`Refusing to overwrite symlink or directory: ${entry.path}`)
    }
  }
  let removedCount = 0
  let restoredCount = 0
  for (const entry of backup.entries) {
    if (entry.op !== 'deleted_in_live') {
      continue
    }
    const livePath = resolve(sourceReal, entry.path)
    await assertNoSymlinkBetween(sourceReal, livePath)
    const st = await lstat(windowsFsPath(livePath)).catch(() => null)
    if (st && !st.isSymbolicLink() && st.isFile()) {
      await unlink(windowsFsPath(livePath))
      await pruneEmptyParentDirs(dirname(livePath), sourceReal)
      removedCount += 1
    }
  }
  for (const entry of backup.entries) {
    if (entry.op === 'deleted_in_live' || !entry.backupFileName) {
      continue
    }
    await copyRegularFileNoFollowAtomic({
      srcRootReal: backupFilesReal,
      srcRelPath: entry.backupFileName,
      dstRootReal: sourceReal,
      dstRelPath: entry.path
    })
    restoredCount += 1
  }
  const summary = manifest
    ? manifestToSummary(manifest, true)
    : buildUnavailableSummary({
        workspaceKey,
        executionHostId,
        workspaceId,
        sourceDir: sourceReal,
        reason: 'missing_dir',
        message: 'Baseline snapshot missing.'
      })
  return {
    summary,
    restoredCount,
    removedCount,
    deletedCount: removedCount,
    backupCreatedAt: backup.createdAt
  }
}
