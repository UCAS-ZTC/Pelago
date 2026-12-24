import { mkdtempSync, mkdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { FolderSnapshotService } from './folder-snapshot-service'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

describe('FolderSnapshotService (R4-1A non-Git source control)', () => {
  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()
      if (dir) {
        rmSync(dir, { recursive: true, force: true })
      }
    }
  })

  it('captures baseline, diffs added/modified/deleted files, rolls back disk byte-for-byte, and supports pre-rollback restore + new checkpoint', async () => {
    const snapshotsRootDir = makeTempDir('pelago-snap-root-')
    const sourceDir = makeTempDir('pelago-snap-src-')
    mkdirSync(path.join(sourceDir, 'sub'), { recursive: true })
    writeFileSync(path.join(sourceDir, 'README.md'), 'line 1\nline 2\n', 'utf8')
    writeFileSync(path.join(sourceDir, 'sub', 'keep.txt'), 'original\n', 'utf8')
    writeFileSync(path.join(sourceDir, 'obsolete.txt'), 'remove me\n', 'utf8')

    const service = new FolderSnapshotService({
      snapshotsRootDir,
      collectVaultSecrets: async () => ['sk-secret-value']
    })

    const baseline = await service.ensureBaseline('folder:demo', sourceDir)
    expect(baseline.available).toBe(true)
    expect(baseline.hasBaseline).toBe(true)
    expect(baseline.fileCount).toBe(3)

    const clean = await service.statusDiff('folder:demo', sourceDir)
    expect(clean.changedFileCount).toBe(0)
    expect(clean.changes).toEqual([])

    // Mutate workspace on disk: modify, add, delete
    writeFileSync(path.join(sourceDir, 'README.md'), 'line 1\nline 2 edited\nline 3\n', 'utf8')
    writeFileSync(path.join(sourceDir, 'new-file.txt'), 'added content\n', 'utf8')
    unlinkSync(path.join(sourceDir, 'obsolete.txt'))

    const diff = await service.statusDiff('folder:demo', sourceDir)
    expect(diff.changedFileCount).toBe(3)
    expect(diff.addedCount).toBe(1)
    expect(diff.modifiedCount).toBe(1)
    expect(diff.deletedCount).toBe(1)
    const readmeDiff = diff.changes.find((c) => c.path === 'README.md')
    expect(readmeDiff?.diffHunk).toContain('+line 2 edited')
    expect(readmeDiff?.diffHunk).toContain('-line 2')

    // Rollback restores modified/deleted files and removes added files
    const rollback = await service.rollback('folder:demo', sourceDir)
    expect(rollback.summary.hasPreRollbackBackup).toBe(true)
    expect(readFileSync(path.join(sourceDir, 'README.md'), 'utf8')).toBe('line 1\nline 2\n')
    expect(readFileSync(path.join(sourceDir, 'obsolete.txt'), 'utf8')).toBe('remove me\n')
    expect(() => readFileSync(path.join(sourceDir, 'new-file.txt'), 'utf8')).toThrow()

    const afterRollbackDiff = await service.statusDiff('folder:demo', sourceDir)
    expect(afterRollbackDiff.changedFileCount).toBe(0)

    // Restore pre-rollback backup brings back the edits
    await service.restorePreRollbackBackup('folder:demo', sourceDir)
    expect(readFileSync(path.join(sourceDir, 'README.md'), 'utf8')).toBe(
      'line 1\nline 2 edited\nline 3\n'
    )
    expect(readFileSync(path.join(sourceDir, 'new-file.txt'), 'utf8')).toBe('added content\n')

    // Creating a new checkpoint locks current state as clean baseline
    const checkpoint = await service.createCheckpoint('folder:demo', sourceDir)
    expect(checkpoint.fileCount).toBe(3)
    const afterCheckpoint = await service.statusDiff('folder:demo', sourceDir)
    expect(afterCheckpoint.changedFileCount).toBe(0)
  })

  it('reports oversized non-Git directory gracefully without throwing', async () => {
    const snapshotsRootDir = makeTempDir('pelago-snap-root-cap-')
    const sourceDir = makeTempDir('pelago-snap-src-cap-')
    writeFileSync(path.join(sourceDir, 'a.txt'), 'a', 'utf8')
    writeFileSync(path.join(sourceDir, 'b.txt'), 'b', 'utf8')

    const service = new FolderSnapshotService({
      snapshotsRootDir,
      maxFiles: 1,
      collectVaultSecrets: async () => []
    })

    const summary = await service.ensureBaseline('folder:cap', sourceDir)
    expect(summary.available).toBe(false)
    expect(summary.unavailableReason).toBe('oversized')
  })
})
