// Symlink-safe copy-on-write snapshot creation, inspection, and discard for non-Git folders.
import { randomUUID } from 'node:crypto'
import { constants as fsConstants } from 'node:fs'
import { lstat, mkdir, open, readFile, realpath, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import {
  renameFileWithWindowsRetryAsync,
  unlinkFileWithWindowsRetryAsync
} from '../../../shared/file-write/windows-retry-file-operations'
import type { PelagoPipelineFolderSnapshotMeta } from '../../../shared/ztc-bots/pelago-pipeline-run-contract'
import { hasForbiddenJsonKey } from '../../../shared/ztc-events/ztc-json-path-evaluator'
import { syncDirectory } from '../../filesystem/durable-file-write'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import { assertNoSymlinkBetween } from '../../pelago-direct/pelago-direct-path-primitives'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import {
  computeFolderSnapshotDiff,
  hashRegularFile,
  isInsideRealRoot,
  MAX_SINGLE_FILE_BYTES,
  readBoundedRegularFile,
  scanRegularDirectoryFiles,
  type FolderSnapshotDiffResult,
  type FolderSnapshotFileEntry
} from './pelago-pipeline-folder-diff'
import {
  detectPostApplyRollbackConflicts,
  linkSandboxReadOnlyDependencies,
  sweepStaleFolderSnapshots
} from './pelago-pipeline-folder-gc'
export { sweepStaleFolderSnapshots }

export type FolderSnapshotManifestFile = PelagoPipelineFolderSnapshotMeta & {
  files: Record<string, FolderSnapshotFileEntry>
}

export function pelagoPipelineSnapshotsRoot(): string {
  return resolve(getProfileUserDataPath(), 'pelago-pipeline-snapshots')
}

export async function pelagoPipelineSnapshotsRootReal(): Promise<string> {
  const root = pelagoPipelineSnapshotsRoot()
  await mkdir(windowsFsPath(root), { recursive: true })
  return resolve(await realpath(windowsFsPath(root)))
}

function sanitizeRunSegment(runId: string): string {
  const safe = runId.replace(/[^a-z0-9._-]/gi, '_')
  if (!safe || safe === '.' || safe === '..') {
    throw new Error(`Invalid pipeline runId for folder snapshot: "${runId}".`)
  }
  return safe.slice(0, 80)
}

export async function atomicWriteSnapshotJson(absPath: string, data: unknown): Promise<void> {
  await mkdir(windowsFsPath(dirname(absPath)), { recursive: true })
  const tmpPath = `${absPath}.${randomUUID().slice(0, 8)}.tmp`
  let flags = fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL
  if (typeof fsConstants.O_NOFOLLOW === 'number') {
    flags |= fsConstants.O_NOFOLLOW
  }
  const fh = await open(windowsFsPath(tmpPath), flags, 0o600)
  try {
    await fh.writeFile(JSON.stringify(data, null, 2), 'utf8')
    await fh.sync()
  } finally {
    await fh.close().catch(() => undefined)
  }
  try {
    await renameFileWithWindowsRetryAsync(windowsFsPath(tmpPath), windowsFsPath(absPath))
    await syncDirectory(windowsFsPath(dirname(absPath)))
  } catch (err) {
    await unlinkFileWithWindowsRetryAsync(windowsFsPath(tmpPath)).catch(() => undefined)
    throw err
  }
}

/** Copies a regular file safely without following symlinks on either source or destination. */
export async function copyRegularFileNoFollowAtomic(args: {
  srcRootReal: string
  srcRelPath: string
  dstRootReal: string
  dstRelPath: string
}): Promise<void> {
  const srcPath = resolve(args.srcRootReal, args.srcRelPath)
  const dstPath = resolve(args.dstRootReal, args.dstRelPath)
  if (!isInsideRealRoot(args.srcRootReal, srcPath)) {
    throw new Error(`Snapshot source escaped root: ${args.srcRelPath}`)
  }
  if (!isInsideRealRoot(args.dstRootReal, dstPath)) {
    throw new Error(`Snapshot destination escaped root: ${args.dstRelPath}`)
  }
  await assertNoSymlinkBetween(args.srcRootReal, srcPath)
  const srcData = await readBoundedRegularFile(srcPath, MAX_SINGLE_FILE_BYTES, args.srcRootReal)
  if (!srcData) {
    throw new Error(`Refusing to copy missing, symlink, directory, or oversized file "${args.srcRelPath}".`)
  }
  await mkdir(windowsFsPath(dirname(dstPath)), { recursive: true })
  await assertNoSymlinkBetween(args.dstRootReal, dstPath)
  const existingStat = await lstat(windowsFsPath(dstPath)).catch((err: unknown) =>
    (err as NodeJS.ErrnoException)?.code === 'ENOENT' ? null : Promise.reject(err)
  )
  if (existingStat && (existingStat.isSymbolicLink() || !existingStat.isFile())) {
    throw new Error(`Refusing to overwrite symlink or directory at "${args.dstRelPath}".`)
  }
  const tmpPath = join(dirname(dstPath), `.pelago-snap-${randomUUID().slice(0, 8)}.tmp`)
  let flags = fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL
  if (typeof fsConstants.O_NOFOLLOW === 'number') {
    flags |= fsConstants.O_NOFOLLOW
  }
  const fh = await open(windowsFsPath(tmpPath), flags, 0o600)
  try {
    await fh.writeFile(srcData.buf)
    await fh.sync()
  } finally {
    await fh.close().catch(() => undefined)
  }
  try {
    await assertNoSymlinkBetween(args.dstRootReal, dstPath)
    const preRename = await lstat(windowsFsPath(dstPath)).catch((err: unknown) =>
      (err as NodeJS.ErrnoException)?.code === 'ENOENT' ? null : Promise.reject(err)
    )
    if (preRename && (preRename.isSymbolicLink() || !preRename.isFile())) {
      throw new Error(`Refusing to overwrite symlink or directory at "${args.dstRelPath}".`)
    }
    await renameFileWithWindowsRetryAsync(windowsFsPath(tmpPath), windowsFsPath(dstPath))
    await syncDirectory(windowsFsPath(dirname(dstPath)))
  } catch (err) {
    await unlinkFileWithWindowsRetryAsync(windowsFsPath(tmpPath)).catch(() => undefined)
    throw err
  }
}

export async function assertSnapshotPathConfined(candidate: string): Promise<string> {
  const rootReal = await pelagoPipelineSnapshotsRootReal()
  const resolved = resolve(candidate)
  if (!isInsideRealRoot(rootReal, resolved) || resolved === rootReal) {
    throw new Error('Folder snapshot path escapes Pelago snapshot storage root.')
  }
  return resolved
}

/** Creates an isolated pre-run snapshot (immutable `baseline/` + writable `sandbox/`) with fail-clean rollback on error. */
export async function createFolderRunSnapshot(args: {
  runId: string
  sourceDir: string
}): Promise<PelagoPipelineFolderSnapshotMeta> {
  const sourceReal = resolve(await realpath(windowsFsPath(args.sourceDir)))
  const rootReal = await pelagoPipelineSnapshotsRootReal()
  if (isInsideRealRoot(rootReal, sourceReal)) {
    throw new Error('Cannot snapshot a directory inside Pelago snapshot storage.')
  }
  const runDir = resolve(rootReal, sanitizeRunSegment(args.runId))
  const baselineDir = join(runDir, 'baseline')
  const sandboxDir = join(runDir, 'sandbox')
  const backupDir = join(runDir, 'pre-apply-backup')
  const manifestPath = join(runDir, 'manifest.json')

  try {
    const scanned = await scanRegularDirectoryFiles(sourceReal, { enforceCaps: true })
    await rm(windowsFsPath(runDir), { recursive: true, force: true }).catch(() => undefined)
    await mkdir(windowsFsPath(baselineDir), { recursive: true })
    await mkdir(windowsFsPath(sandboxDir), { recursive: true })
    const baselineReal = resolve(await realpath(windowsFsPath(baselineDir)))
    const sandboxReal = resolve(await realpath(windowsFsPath(sandboxDir)))

    for (const relPath of Object.keys(scanned.files)) {
      await copyRegularFileNoFollowAtomic({
        srcRootReal: sourceReal,
        srcRelPath: relPath,
        dstRootReal: baselineReal,
        dstRelPath: relPath
      })
      await copyRegularFileNoFollowAtomic({
        srcRootReal: baselineReal,
        srcRelPath: relPath,
        dstRootReal: sandboxReal,
        dstRelPath: relPath
      })
    }
    await linkSandboxReadOnlyDependencies(sourceReal, sandboxReal)

    const meta: PelagoPipelineFolderSnapshotMeta = {
      runId: args.runId,
      sourceDir: sourceReal,
      baselineDir: baselineReal,
      sandboxDir: sandboxReal,
      manifestPath,
      backupDir,
      createdAt: Date.now(),
      fileCount: scanned.fileCount,
      totalBytes: scanned.totalBytes,
      status: 'staged',
      changedFileCount: 0
    }
    const manifest: FolderSnapshotManifestFile = { ...meta, files: scanned.files }
    await atomicWriteSnapshotJson(manifestPath, manifest)
    return meta
  } catch (error) {
    await rm(windowsFsPath(runDir), { recursive: true, force: true }).catch(() => undefined)
    throw error
  }
}

export async function readFolderSnapshotManifest(
  snapshot: Pick<PelagoPipelineFolderSnapshotMeta, 'manifestPath'>
): Promise<FolderSnapshotManifestFile> {
  const safePath = await assertSnapshotPathConfined(snapshot.manifestPath)
  const raw = await readFile(windowsFsPath(safePath), 'utf8')
  const parsed: unknown = JSON.parse(raw)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || hasForbiddenJsonKey(parsed)) {
    throw new Error('Corrupted folder snapshot manifest.')
  }
  return parsed as FolderSnapshotManifestFile
}

export async function inspectFolderSnapshotDiff(args: {
  snapshot: PelagoPipelineFolderSnapshotMeta
  vaultSecrets: readonly string[]
}): Promise<{
  manifest: FolderSnapshotManifestFile
  diff: FolderSnapshotDiffResult
  conflicts: string[]
}> {
  const manifest = await readFolderSnapshotManifest(args.snapshot)
  const baselineDir = manifest.baselineDir
    ? await assertSnapshotPathConfined(manifest.baselineDir)
    : manifest.sourceDir
  const diff = await computeFolderSnapshotDiff({
    baselineDir,
    sandboxDir: manifest.sandboxDir,
    baselineFiles: manifest.files,
    vaultSecrets: args.vaultSecrets
  })
  const sourceReal = resolve(await realpath(windowsFsPath(manifest.sourceDir)))
  const conflicts: string[] = []
  // Only report live conflicts while staged/rolled_back (after Apply, sourceDir intentionally matches sandboxDir).
  if (manifest.status === 'staged' || manifest.status === 'rolled_back') {
    for (const change of diff.changes) {
      const livePath = resolve(sourceReal, change.path)
      if (!isInsideRealRoot(sourceReal, livePath)) {
        conflicts.push(change.path)
        continue
      }
      const liveStat = await lstat(windowsFsPath(livePath)).catch((err: unknown) =>
        (err as NodeJS.ErrnoException)?.code === 'ENOENT' ? null : undefined
      )
      if (liveStat === undefined) {
        conflicts.push(change.path)
        continue
      }
      if (liveStat && (liveStat.isSymbolicLink() || !liveStat.isFile())) {
        conflicts.push(change.path)
        continue
      }
      const liveHash = liveStat ? await hashRegularFile(livePath, MAX_SINGLE_FILE_BYTES, sourceReal) : null
      if (liveStat && !liveHash) {
        // Oversized (>16 MiB) or unreadable live file MUST be treated as a conflict.
        conflicts.push(change.path)
        continue
      }
      if (change.status === 'added') {
        if (liveStat !== null && liveHash?.sha256 !== change.sandboxSha256) {
          conflicts.push(change.path)
        }
      } else if (liveHash?.sha256 !== change.baselineSha256) {
        conflicts.push(change.path)
      }
    }
  } else if (manifest.status === 'applied' && manifest.backupDir) {
    conflicts.push(
      ...(await detectPostApplyRollbackConflicts({
        sourceDir: manifest.sourceDir,
        backupDir: manifest.backupDir,
        assertConfined: assertSnapshotPathConfined
      }))
    )
  }
  return { manifest, diff, conflicts }
}

/** Discards snapshot storage (staged, rolled-back, or applied cleanup) while blocking mid-failure partial_apply. */
export async function discardFolderSnapshot(args: {
  snapshot: PelagoPipelineFolderSnapshotMeta
}): Promise<PelagoPipelineFolderSnapshotMeta> {
  const manifest = await readFolderSnapshotManifest(args.snapshot)
  if (manifest.status === 'partial_apply') {
    throw new Error('Cannot discard a partially applied snapshot; use Rollback first.')
  }
  const safeSandbox = await assertSnapshotPathConfined(manifest.sandboxDir)
  await rm(windowsFsPath(safeSandbox), { recursive: true, force: true })
  if (manifest.baselineDir) {
    const safeBaseline = await assertSnapshotPathConfined(manifest.baselineDir)
    await rm(windowsFsPath(safeBaseline), { recursive: true, force: true })
  }
  if (manifest.backupDir) {
    const safeBackup = await assertSnapshotPathConfined(manifest.backupDir)
    await rm(windowsFsPath(safeBackup), { recursive: true, force: true }).catch(() => undefined)
  }
  const discardedAt = Date.now()
  const updated: FolderSnapshotManifestFile = {
    ...manifest,
    status: 'discarded',
    discardedAt,
    changedFileCount: 0
  }
  await atomicWriteSnapshotJson(manifest.manifestPath, updated)
  const { files: _files, ...meta } = updated
  return meta
}

export {
  applyFolderSnapshotToSource,
  rollbackAppliedFolderSnapshot
} from './pelago-pipeline-folder-apply'
