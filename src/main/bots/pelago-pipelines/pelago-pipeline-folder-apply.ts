// Conflict-checked atomic Apply and post-apply-verified 1-Click Rollback for non-Git folder snapshots.
import { lstat, mkdir, readdir, readFile, realpath, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { unlinkFileWithWindowsRetryAsync } from '../../../shared/file-write/windows-retry-file-operations'
import type { PelagoPipelineFolderSnapshotMeta } from '../../../shared/ztc-bots/pelago-pipeline-run-contract'
import { hasForbiddenJsonKey } from '../../../shared/ztc-events/ztc-json-path-evaluator'
import { syncDirectory } from '../../filesystem/durable-file-write'
import { assertNoSymlinkBetween } from '../../pelago-direct/pelago-direct-path-primitives'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import {
  hashRegularFile,
  isInsideRealRoot,
  MAX_SINGLE_FILE_BYTES
} from './pelago-pipeline-folder-diff'
import {
  assertSnapshotPathConfined,
  atomicWriteSnapshotJson,
  copyRegularFileNoFollowAtomic,
  inspectFolderSnapshotDiff,
  readFolderSnapshotManifest,
  type FolderSnapshotManifestFile
} from './pelago-pipeline-folder-snapshot'

type FolderSnapshotBackupEntry = {
  path: string
  op: 'added' | 'modified' | 'deleted'
  existedBefore: boolean
  /** Stored under `backupDir/files/<index>.bak` so user files never collide with `backup-manifest.json` or Windows case-only renames. */
  backupFileName?: string
  appliedSha256?: string | null
}

export type FolderSnapshotBackupManifest = {
  runId: string
  sourceDir: string
  appliedAt: number
  entries: FolderSnapshotBackupEntry[]
}

async function pruneEmptyParentDirs(startDir: string, stopAtRootReal: string): Promise<void> {
  let curr = resolve(startDir)
  while (curr !== stopAtRootReal && isInsideRealRoot(stopAtRootReal, curr)) {
    const entries = await readdir(windowsFsPath(curr)).catch(() => null)
    if (!entries || entries.length > 0) {
      break
    }
    await rm(windowsFsPath(curr), { recursive: false }).catch(() => undefined)
    curr = dirname(curr)
  }
}

async function prevalidateApplyTargets(
  sourceReal: string,
  sandboxReal: string,
  changes: readonly { path: string; status: 'added' | 'modified' | 'deleted' }[]
): Promise<void> {
  for (const change of changes) {
    const livePath = resolve(sourceReal, change.path)
    if (!isInsideRealRoot(sourceReal, livePath)) {
      throw new Error(`Refusing apply outside source folder: ${change.path}`)
    }
    await assertNoSymlinkBetween(sourceReal, livePath)
    const liveStat = await lstat(windowsFsPath(livePath)).catch((err: unknown) =>
      (err as NodeJS.ErrnoException)?.code === 'ENOENT' ? null : Promise.reject(err)
    )
    if (liveStat && (liveStat.isSymbolicLink() || !liveStat.isFile())) {
      throw new Error(`Refusing to overwrite symlink or directory in live folder: "${change.path}".`)
    }
    if (change.status !== 'deleted') {
      const srcPath = resolve(sandboxReal, change.path)
      if (!isInsideRealRoot(sandboxReal, srcPath)) {
        throw new Error(`Sandbox file escaped root: ${change.path}`)
      }
      await assertNoSymlinkBetween(sandboxReal, srcPath)
      const st = await lstat(windowsFsPath(srcPath)).catch(() => null)
      if (!st || st.isSymbolicLink() || !st.isFile()) {
        throw new Error(`Refusing to apply non-regular sandbox file: "${change.path}".`)
      }
    }
  }
}

/** Applies staged sandbox changes back to the live folder with pre-apply backup, case-rename safety, and partial-apply recovery. */
export async function applyFolderSnapshotToSource(args: {
  snapshot: PelagoPipelineFolderSnapshotMeta
  vaultSecrets: readonly string[]
  force?: boolean
}): Promise<{
  snapshot: PelagoPipelineFolderSnapshotMeta
  appliedCount: number
  added: number
  modified: number
  deleted: number
}> {
  const { manifest, diff, conflicts } = await inspectFolderSnapshotDiff({
    snapshot: args.snapshot,
    vaultSecrets: args.vaultSecrets
  })
  if (manifest.status !== 'staged' && manifest.status !== 'rolled_back') {
    throw new Error(`Folder snapshot is in state "${manifest.status}" and cannot be applied.`)
  }
  if (conflicts.length > 0 && !args.force) {
    throw new Error(
      `Live folder changed since snapshot baseline in ${conflicts.length} file(s): ${conflicts.slice(0, 5).join(', ')}. Review conflicts or pass force to overwrite.`
    )
  }
  const sourceReal = resolve(await realpath(windowsFsPath(manifest.sourceDir)))
  const sandboxReal = resolve(await realpath(windowsFsPath(manifest.sandboxDir)))
  await prevalidateApplyTargets(sourceReal, sandboxReal, diff.changes)

  const backupDir = await assertSnapshotPathConfined(manifest.backupDir)
  const backupFilesDir = join(backupDir, 'files')
  await rm(windowsFsPath(backupDir), { recursive: true, force: true }).catch(() => undefined)
  await mkdir(windowsFsPath(backupFilesDir), { recursive: true })
  const backupReal = resolve(await realpath(windowsFsPath(backupDir)))
  const backupFilesReal = resolve(await realpath(windowsFsPath(backupFilesDir)))

  const backupEntries: FolderSnapshotBackupEntry[] = []
  let idx = 0
  for (const change of diff.changes) {
    const livePath = resolve(sourceReal, change.path)
    const st = await lstat(windowsFsPath(livePath)).catch(() => null)
    const existed = st !== null && !st.isSymbolicLink() && st.isFile()
    const backupFileName = existed ? `${idx}.bak` : undefined
    idx += 1
    if (existed && backupFileName) {
      await copyRegularFileNoFollowAtomic({
        srcRootReal: sourceReal,
        srcRelPath: change.path,
        dstRootReal: backupFilesReal,
        dstRelPath: backupFileName
      })
    }
    backupEntries.push({
      path: change.path,
      op: change.status,
      existedBefore: existed,
      ...(backupFileName ? { backupFileName } : {}),
      appliedSha256: null
    })
  }

  const appliedAt = Date.now()
  const backupManifestPath = join(backupReal, 'backup-manifest.json')
  const backupManifest: FolderSnapshotBackupManifest = {
    runId: manifest.runId,
    sourceDir: sourceReal,
    appliedAt,
    entries: backupEntries
  }
  await atomicWriteSnapshotJson(backupManifestPath, backupManifest)

  // Mark `partial_apply` BEFORE mutating live files so mid-apply errors remain safely rollbackable.
  const inProgress: FolderSnapshotManifestFile = {
    ...manifest,
    status: 'partial_apply',
    appliedAt,
    changedFileCount: diff.changedFileCount
  }
  await atomicWriteSnapshotJson(manifest.manifestPath, inProgress)

  // Process deletions BEFORE additions/modifications so Windows case-only renames (`app.py` -> `App.py`) never delete the new file!
  const orderedChanges = [
    ...diff.changes.filter((c) => c.status === 'deleted'),
    ...diff.changes.filter((c) => c.status !== 'deleted')
  ]
  const entryByPath = new Map(backupEntries.map((e) => [e.path, e]))
  let added = 0
  let modified = 0
  let deleted = 0

  try {
    for (const change of orderedChanges) {
      if (change.status === 'deleted') {
        const target = resolve(sourceReal, change.path)
        await assertNoSymlinkBetween(sourceReal, target)
        const st = await lstat(windowsFsPath(target)).catch(() => null)
        if (st && !st.isSymbolicLink() && st.isFile()) {
          await unlinkFileWithWindowsRetryAsync(windowsFsPath(target))
          await syncDirectory(windowsFsPath(dirname(target)))
          await pruneEmptyParentDirs(dirname(target), sourceReal)
        }
        const rec = entryByPath.get(change.path)
        if (rec) {
          rec.appliedSha256 = null
        }
        deleted += 1
      } else {
        await copyRegularFileNoFollowAtomic({
          srcRootReal: sandboxReal,
          srcRelPath: change.path,
          dstRootReal: sourceReal,
          dstRelPath: change.path
        })
        const appliedHash = await hashRegularFile(
          resolve(sourceReal, change.path),
          MAX_SINGLE_FILE_BYTES,
          sourceReal
        )
        const rec = entryByPath.get(change.path)
        if (rec) {
          rec.appliedSha256 = appliedHash?.sha256 ?? change.sandboxSha256
        }
        if (change.status === 'added') {
          added += 1
        } else {
          modified += 1
        }
      }
    }
  } catch (err) {
    // Attempt automatic rollback from pre-apply backup; if rollback succeeds restore `staged`, else stay `partial_apply`.
    await rollbackAppliedFolderSnapshot({ snapshot: inProgress, force: true }).catch(() => undefined)
    throw err
  }

  await atomicWriteSnapshotJson(backupManifestPath, backupManifest)
  const updated: FolderSnapshotManifestFile = {
    ...manifest,
    status: 'applied',
    appliedAt,
    changedFileCount: diff.changedFileCount
  }
  await atomicWriteSnapshotJson(manifest.manifestPath, updated)
  const { files: _files, ...meta } = updated
  return { snapshot: meta, appliedCount: diff.changedFileCount, added, modified, deleted }
}

/** Restores the live folder to its exact pre-apply state, verifying post-apply hashes unless `force: true`. */
export async function rollbackAppliedFolderSnapshot(args: {
  snapshot: PelagoPipelineFolderSnapshotMeta
  force?: boolean
}): Promise<{ snapshot: PelagoPipelineFolderSnapshotMeta; restoredCount: number; removedCount: number }> {
  const manifest = await readFolderSnapshotManifest(args.snapshot)
  if (manifest.status !== 'applied' && manifest.status !== 'partial_apply') {
    throw new Error(
      `Only an applied or partially applied folder snapshot can be rolled back (current status: "${manifest.status}").`
    )
  }
  const backupDir = await assertSnapshotPathConfined(manifest.backupDir)
  const backupFilesReal = resolve(await realpath(windowsFsPath(join(backupDir, 'files'))))
  const raw = await readFile(windowsFsPath(join(backupDir, 'backup-manifest.json')), 'utf8')
  const parsed: unknown = JSON.parse(raw)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || hasForbiddenJsonKey(parsed)) {
    throw new Error('Pre-apply rollback backup manifest is missing or corrupted.')
  }
  const backup = parsed as FolderSnapshotBackupManifest
  const sourceReal = resolve(await realpath(windowsFsPath(manifest.sourceDir)))

  if (manifest.status === 'applied' && !args.force) {
    const conflicts: string[] = []
    for (const entry of backup.entries) {
      const livePath = resolve(sourceReal, entry.path)
      if (!isInsideRealRoot(sourceReal, livePath)) {
        conflicts.push(entry.path)
        continue
      }
      const liveStat = await lstat(windowsFsPath(livePath)).catch((err: unknown) =>
        (err as NodeJS.ErrnoException)?.code === 'ENOENT' ? null : undefined
      )
      if (liveStat === undefined || (liveStat && (liveStat.isSymbolicLink() || !liveStat.isFile()))) {
        conflicts.push(entry.path)
        continue
      }
      const liveHash = liveStat
        ? await hashRegularFile(livePath, MAX_SINGLE_FILE_BYTES, sourceReal)
        : null
      if (entry.op === 'deleted') {
        if (liveStat !== null) {
          conflicts.push(entry.path)
        }
      } else if (entry.appliedSha256 && liveHash?.sha256 !== entry.appliedSha256) {
        conflicts.push(entry.path)
      }
    }
    if (conflicts.length > 0) {
      throw new Error(
        `Live folder was edited after Apply in ${conflicts.length} file(s): ${conflicts.slice(0, 5).join(', ')}. Pass force to overwrite.`
      )
    }
  }

  // Remove newly added files FIRST, then restore pre-existing files (safe for case-only renames).
  const ordered = [
    ...backup.entries.filter((e) => !e.existedBefore),
    ...backup.entries.filter((e) => e.existedBefore)
  ]
  let restoredCount = 0
  let removedCount = 0

  for (const entry of ordered) {
    const livePath = resolve(sourceReal, entry.path)
    if (!isInsideRealRoot(sourceReal, livePath)) {
      throw new Error(`Rollback target escaped source folder: ${entry.path}`)
    }
    await assertNoSymlinkBetween(sourceReal, livePath)
    if (!entry.existedBefore) {
      const st = await lstat(windowsFsPath(livePath)).catch(() => null)
      if (st && !st.isSymbolicLink() && st.isFile()) {
        await unlinkFileWithWindowsRetryAsync(windowsFsPath(livePath))
        await syncDirectory(windowsFsPath(dirname(livePath)))
        await pruneEmptyParentDirs(dirname(livePath), sourceReal)
        removedCount += 1
      }
    } else if (entry.backupFileName) {
      await copyRegularFileNoFollowAtomic({
        srcRootReal: backupFilesReal,
        srcRelPath: entry.backupFileName,
        dstRootReal: sourceReal,
        dstRelPath: entry.path
      })
      restoredCount += 1
    }
  }

  const rolledBackAt = Date.now()
  const updated: FolderSnapshotManifestFile = {
    ...manifest,
    status: 'rolled_back',
    rolledBackAt
  }
  await atomicWriteSnapshotJson(manifest.manifestPath, updated)
  const { files: _files, ...meta } = updated
  return { snapshot: meta, restoredCount, removedCount }
}
