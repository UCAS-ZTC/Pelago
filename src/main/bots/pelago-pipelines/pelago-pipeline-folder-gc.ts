// Post-Apply rollback conflict checks and orphan/stale GC for non-Git folder snapshots.
import { lstat, readdir, readFile, realpath, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { hasForbiddenJsonKey } from '../../../shared/ztc-events/ztc-json-path-evaluator'
import { assertNoSymlinkBetween } from '../../pelago-direct/pelago-direct-path-primitives'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import type { FolderSnapshotBackupManifest } from './pelago-pipeline-folder-apply'
import {
  hashRegularFile,
  isInsideRealRoot,
  MAX_SINGLE_FILE_BYTES
} from './pelago-pipeline-folder-diff'

const DEFAULT_SNAPSHOT_TTL_MS = 14 * 24 * 60 * 60 * 1000
const ORPHAN_GRACE_MS = 5 * 60_000

/**
 * Intentionally a no-op: never link a writable NTFS junction or directory symlink to live `sourceReal/node_modules`
 * inside `sandboxDir`, because sandbox commands (`npm install`, caches, `rm -rf`) would mutate the live folder.
 * Dependency resolution is provided via read-only `NODE_PATH` + source `.bin`/`.venv` injection instead.
 */
export async function linkSandboxReadOnlyDependencies(
  _sourceReal: string,
  _sandboxReal: string
): Promise<void> {
  await Promise.resolve()
}

/** Detects live files edited externally after Apply so UI can surface a Force Rollback choice before overwriting. */
export async function detectPostApplyRollbackConflicts(args: {
  sourceDir: string
  backupDir: string
  assertConfined: (candidate: string) => Promise<string>
}): Promise<string[]> {
  try {
    const backupDir = await args.assertConfined(args.backupDir)
    const raw = await readFile(windowsFsPath(join(backupDir, 'backup-manifest.json')), 'utf8')
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || hasForbiddenJsonKey(parsed)) {
      return []
    }
    const backup = parsed as FolderSnapshotBackupManifest
    const sourceReal = resolve(await realpath(windowsFsPath(args.sourceDir)))
    const caseInsensitiveFs = process.platform === 'win32' || process.platform === 'darwin'
    const lowerActivePaths = caseInsensitiveFs
      ? new Set(backup.entries.filter((e) => e.op !== 'deleted').map((e) => e.path.toLowerCase()))
      : null
    const conflicts: string[] = []
    for (const entry of backup.entries) {
      const livePath = resolve(sourceReal, entry.path)
      if (!isInsideRealRoot(sourceReal, livePath)) {
        conflicts.push(entry.path)
        continue
      }
      try {
        await assertNoSymlinkBetween(sourceReal, livePath)
      } catch {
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
      if (entry.op === 'deleted') {
        if (lowerActivePaths?.has(entry.path.toLowerCase())) {
          continue
        }
        if (liveStat !== null) {
          conflicts.push(entry.path)
        }
        continue
      }
      const liveHash = liveStat
        ? await hashRegularFile(livePath, MAX_SINGLE_FILE_BYTES, sourceReal)
        : null
      if (entry.appliedSha256 && liveHash?.sha256 !== entry.appliedSha256) {
        conflicts.push(entry.path)
      }
    }
    return conflicts
  } catch {
    return []
  }
}

/** Sweeps orphaned, discarded, or expired non-Git folder snapshot directories while protecting active & partial_apply runs. */
export async function sweepStaleFolderSnapshots(args: {
  snapshotsRootReal: string
  knownRunIds?: ReadonlySet<string>
  activeRunIds?: ReadonlySet<string>
  lookupRun?: (runId: string) => Promise<{ status: string } | null>
  maxAgeMs?: number
  orphanGraceMs?: number
  nowMs?: number
}): Promise<{ removedDirs: number }> {
  const maxAgeMs = args.maxAgeMs ?? DEFAULT_SNAPSHOT_TTL_MS
  const orphanGraceMs = args.orphanGraceMs ?? ORPHAN_GRACE_MS
  const nowMs = args.nowMs ?? Date.now()
  const entries = await readdir(windowsFsPath(args.snapshotsRootReal), {
    withFileTypes: true
  }).catch(() => [])
  let removedDirs = 0
  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue
    }
    const dirPath = resolve(args.snapshotsRootReal, entry.name)
    if (!isInsideRealRoot(args.snapshotsRootReal, dirPath) || dirPath === args.snapshotsRootReal) {
      continue
    }
    const dirStat = await lstat(windowsFsPath(dirPath)).catch(() => null)
    const dirMtime = dirStat ? dirStat.mtimeMs : 0
    const manifestPath = join(dirPath, 'manifest.json')
    let runId = entry.name
    let status: string | null = null
    let createdAt = 0
    try {
      const parsed: unknown = JSON.parse(await readFile(windowsFsPath(manifestPath), 'utf8'))
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const obj = parsed as Record<string, unknown>
        if (typeof obj.runId === 'string' && obj.runId.trim()) {
          runId = obj.runId.trim()
        }
        status = typeof obj.status === 'string' ? obj.status : null
        createdAt = typeof obj.createdAt === 'number' ? obj.createdAt : 0
      }
    } catch {
      createdAt = dirMtime
    }
    // Never delete a partial_apply recovery backup automatically!
    if (status === 'partial_apply') {
      continue
    }
    let isActive = args.activeRunIds?.has(runId) ?? false
    let isKnown = args.knownRunIds?.has(runId) ?? false
    if (args.lookupRun) {
      const liveRun = await args.lookupRun(runId).catch(() => null)
      if (liveRun) {
        isKnown = true
        if (
          liveRun.status === 'submitted' ||
          liveRun.status === 'working' ||
          liveRun.status === 'input-required'
        ) {
          isActive = true
        }
      }
    }
    if (isActive) {
      continue
    }
    const latestActivityAt = Math.max(createdAt, dirMtime)
    const isOrphaned = !isKnown && latestActivityAt > 0 && nowMs - latestActivityAt > orphanGraceMs
    const isDiscarded = status === 'discarded'
    const isExpired = createdAt > 0 && nowMs - createdAt > maxAgeMs
    if (isOrphaned || isDiscarded || isExpired) {
      await rm(windowsFsPath(dirPath), { recursive: true, force: true }).catch(() => undefined)
      removedDirs += 1
    }
  }
  return { removedDirs }
}
