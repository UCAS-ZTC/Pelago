import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { FolderSnapshotService } from './folder-snapshot-service'
import { workspaceStoragePathsForRoot } from './folder-snapshot-types'

const tempDirs: string[] = []

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

async function canCreateFileSymlink(targetFile: string, linkPath: string): Promise<boolean> {
  try {
    await symlink(targetFile, linkPath, 'file')
    return true
  } catch {
    return false
  }
}

async function canCreateDirJunction(targetDir: string, linkPath: string): Promise<boolean> {
  try {
    await symlink(targetDir, linkPath, process.platform === 'win32' ? 'junction' : 'dir')
    return true
  } catch {
    return false
  }
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true }).catch(() => undefined)
  }
})

describe('R4-1A FolderSnapshotService empirical challenger', () => {
  it('rolls back case-only file and directory renames cleanly and restores pre-rollback backup', async () => {
    const snapshotsRoot = await makeTempDir('fsnap-root-')
    const sourceDir = await makeTempDir('fsnap-case-')
    const subDir = join(sourceDir, 'SubDir')
    await mkdir(subDir, { recursive: true })
    await writeFile(join(sourceDir, 'Foo.ts'), 'export const foo = 1\n', 'utf8')
    await writeFile(join(subDir, 'Bar.ts'), 'export const bar = 2\n', 'utf8')

    const svc = new FolderSnapshotService({
      snapshotsRootDir: snapshotsRoot,
      collectVaultSecrets: async () => []
    })

    const base = await svc.ensureBaseline('folder:case-ws', sourceDir)
    expect(base.available).toBe(true)
    expect(base.fileCount).toBe(2)

    // Case-only rename Foo.ts -> foo.ts (via temp name for case-insensitive FS) + content edit
    const { rename } = await import('node:fs/promises')
    await rename(join(sourceDir, 'Foo.ts'), join(sourceDir, 'Foo.ts.__tmp'))
    await rename(join(sourceDir, 'Foo.ts.__tmp'), join(sourceDir, 'foo.ts'))
    await writeFile(join(sourceDir, 'foo.ts'), 'export const foo = 999\n', 'utf8')

    await rename(subDir, join(sourceDir, 'SubDir.__tmp'))
    await rename(join(sourceDir, 'SubDir.__tmp'), join(sourceDir, 'subdir'))

    const diff = await svc.statusDiff('folder:case-ws', sourceDir)
    expect(diff.summary.available).toBe(true)
    expect(diff.changedFileCount).toBe(4)

    const rolled = await svc.rollback('folder:case-ws', sourceDir)
    expect(rolled.summary.hasPreRollbackBackup).toBe(true)

    const topEntries = await readdir(sourceDir)
    expect(topEntries).toContain('Foo.ts')
    expect(topEntries).not.toContain('foo.ts')
    expect(topEntries).toContain('SubDir')
    expect(topEntries).not.toContain('subdir')
    expect(await readFile(join(sourceDir, 'Foo.ts'), 'utf8')).toBe('export const foo = 1\n')
    expect(await readFile(join(sourceDir, 'SubDir', 'Bar.ts'), 'utf8')).toBe(
      'export const bar = 2\n'
    )

    // Restore pre-rollback dirty state
    await svc.restorePreRollbackBackup('folder:case-ws', sourceDir)
    const afterRestoreEntries = await readdir(sourceDir)
    expect(afterRestoreEntries).toContain('foo.ts')
    expect(afterRestoreEntries).toContain('subdir')
    expect(await readFile(join(sourceDir, 'foo.ts'), 'utf8')).toBe('export const foo = 999\n')
  })

  it('restores deleted nested files and prunes newly added nested directories on rollback', async () => {
    const snapshotsRoot = await makeTempDir('fsnap-root-')
    const sourceDir = await makeTempDir('fsnap-nested-')
    await mkdir(join(sourceDir, 'nested', 'deep'), { recursive: true })
    await writeFile(join(sourceDir, 'keep.txt'), 'v1\n', 'utf8')
    await writeFile(join(sourceDir, 'nested', 'deep', 'gone.txt'), 'original\n', 'utf8')

    const svc = new FolderSnapshotService({
      snapshotsRootDir: snapshotsRoot,
      collectVaultSecrets: async () => []
    })
    await svc.ensureBaseline('folder:nested-ws', sourceDir)

    await rm(join(sourceDir, 'nested', 'deep', 'gone.txt'))
    await mkdir(join(sourceDir, 'brand', 'new', 'leaf'), { recursive: true })
    await writeFile(join(sourceDir, 'brand', 'new', 'leaf', 'extra.txt'), 'added\n', 'utf8')
    await writeFile(join(sourceDir, 'keep.txt'), 'v2\n', 'utf8')

    const diff = await svc.statusDiff('folder:nested-ws', sourceDir)
    expect(diff.addedCount).toBe(1)
    expect(diff.deletedCount).toBe(1)
    expect(diff.modifiedCount).toBe(1)

    const rolled = await svc.rollback('folder:nested-ws', sourceDir)
    expect(rolled.removedCount).toBe(1)
    expect(rolled.restoredCount).toBe(2)

    expect(await readFile(join(sourceDir, 'keep.txt'), 'utf8')).toBe('v1\n')
    expect(await readFile(join(sourceDir, 'nested', 'deep', 'gone.txt'), 'utf8')).toBe(
      'original\n'
    )
    const brandStat = await lstat(join(sourceDir, 'brand')).catch(() => null)
    expect(brandStat).toBeNull()
  })

  it('skips junctions/symlinks escaping sourceDir and refuses rollback through a replaced symlink/junction', async () => {
    const snapshotsRoot = await makeTempDir('fsnap-root-')
    const sourceDir = await makeTempDir('fsnap-sym-src-')
    const outsideDir = await makeTempDir('fsnap-sym-out-')
    await writeFile(join(outsideDir, 'secret.txt'), 'OUTSIDE_SECRET_DO_NOT_TOUCH\n', 'utf8')
    await mkdir(join(sourceDir, 'sub'), { recursive: true })
    await writeFile(join(sourceDir, 'sub', 'ok.txt'), 'baseline-ok\n', 'utf8')

    const junctionCreated = await canCreateDirJunction(outsideDir, join(sourceDir, 'escape-junc'))
    expect(junctionCreated).toBe(true)

    const fileSymlinkCreated = await canCreateFileSymlink(
      join(outsideDir, 'secret.txt'),
      join(sourceDir, 'escape-file.txt')
    )

    const svc = new FolderSnapshotService({
      snapshotsRootDir: snapshotsRoot,
      collectVaultSecrets: async () => []
    })
    const baseline = await svc.ensureBaseline('folder:sym-ws', sourceDir)
    expect(baseline.available).toBe(true)
    expect(baseline.fileCount).toBe(1)
    expect(baseline.skippedSymlinks).toBeGreaterThanOrEqual(fileSymlinkCreated ? 2 : 1)

    const diff = await svc.statusDiff('folder:sym-ws', sourceDir)
    expect(diff.changedFileCount).toBe(0)

    // Replace `sub` directory with a junction pointing outside sourceDir, then attempt rollback.
    await rm(join(sourceDir, 'sub'), { recursive: true, force: true })
    await canCreateDirJunction(outsideDir, join(sourceDir, 'sub'))

    await expect(svc.rollback('folder:sym-ws', sourceDir)).rejects.toThrow(/symbolic link|junction/i)
    expect(await readFile(join(outsideDir, 'secret.txt'), 'utf8')).toBe(
      'OUTSIDE_SECRET_DO_NOT_TOUCH\n'
    )
  })

  it('masks .env variants and scrubs vault secrets from non-sensitive diffs', async () => {
    const snapshotsRoot = await makeTempDir('fsnap-root-')
    const sourceDir = await makeTempDir('fsnap-secret-')
    const vaultSecret = ['sk', 'challenger', 'vault', 'secret', '9988776655'].join('-')
    await mkdir(join(sourceDir, 'sub'), { recursive: true })
    await writeFile(join(sourceDir, '.env'), 'SECRET=old_env_val\n', 'utf8')
    await writeFile(join(sourceDir, 'sub', '.env.production'), 'PROD=old\n', 'utf8')
    await writeFile(join(sourceDir, 'config.ts'), 'export const key = "placeholder"\n', 'utf8')

    const svc = new FolderSnapshotService({
      snapshotsRootDir: snapshotsRoot,
      collectVaultSecrets: async () => [vaultSecret]
    })
    await svc.ensureBaseline('folder:sec-ws', sourceDir)

    await writeFile(join(sourceDir, '.env'), 'SECRET=super_secret_env_123\n', 'utf8')
    await writeFile(join(sourceDir, 'sub', '.env.production'), 'PROD=new_secret_456\n', 'utf8')
    await writeFile(join(sourceDir, 'config.ts'), `export const key = "${vaultSecret}"\n`, 'utf8')

    const diff = await svc.statusDiff('folder:sec-ws', sourceDir)
    expect(diff.changedFileCount).toBe(3)

    const envChange = diff.changes.find((c) => c.path === '.env')
    const prodEnvChange = diff.changes.find((c) => c.path === 'sub/.env.production')
    const cfgChange = diff.changes.find((c) => c.path === 'config.ts')

    expect(envChange?.sensitive).toBe(true)
    expect(envChange?.diffHunk).toContain('[diff masked for sensitive file]')
    expect(envChange?.diffHunk).not.toContain('super_secret_env_123')

    expect(prodEnvChange?.sensitive).toBe(true)
    expect(prodEnvChange?.diffHunk).not.toContain('new_secret_456')

    expect(cfgChange?.sensitive).toBe(false)
    expect(cfgChange?.diffHunk).not.toContain(vaultSecret)
  })

  it('recovers gracefully when pre-rollback-backup manifest JSON is corrupted on disk', async () => {
    const snapshotsRoot = await makeTempDir('fsnap-root-')
    const sourceDir = await makeTempDir('fsnap-corrupt-')
    await writeFile(join(sourceDir, 'a.txt'), 'one\n', 'utf8')

    const svc = new FolderSnapshotService({
      snapshotsRootDir: snapshotsRoot,
      collectVaultSecrets: async () => []
    })
    await svc.ensureBaseline('folder:corrupt-ws', sourceDir)
    await writeFile(join(sourceDir, 'a.txt'), 'two\n', 'utf8')
    await svc.rollback('folder:corrupt-ws', sourceDir)

    const { realpath } = await import('node:fs/promises')
    const rootReal = await realpath(snapshotsRoot)
    const paths = workspaceStoragePathsForRoot(rootReal, 'local:folder:corrupt-ws')
    await writeFile(paths.backupManifestPath, '{corrupt-truncated-json', 'utf8')

    const diff = await svc.statusDiff('folder:corrupt-ws', sourceDir)
    expect(diff.summary.available).toBe(true)
    expect(diff.summary.hasPreRollbackBackup).toBe(false)
  })

  it('degrades cleanly on oversized file-count/byte caps and remote_unserved hosts', async () => {
    const snapshotsRoot = await makeTempDir('fsnap-root-')
    const sourceDir = await makeTempDir('fsnap-cap-')
    await writeFile(join(sourceDir, 'f1.txt'), '123456', 'utf8')
    await writeFile(join(sourceDir, 'f2.txt'), '123456', 'utf8')

    const countCapSvc = new FolderSnapshotService({
      snapshotsRootDir: snapshotsRoot,
      maxFiles: 1,
      collectVaultSecrets: async () => []
    })
    const overCount = await countCapSvc.ensureBaseline('folder:cap-count', sourceDir)
    expect(overCount.available).toBe(false)
    expect(overCount.unavailableReason).toBe('oversized')

    const byteCapSvc = new FolderSnapshotService({
      snapshotsRootDir: snapshotsRoot,
      maxTotalBytes: 8,
      collectVaultSecrets: async () => []
    })
    const overBytes = await byteCapSvc.createCheckpoint('folder:cap-bytes', sourceDir)
    expect(overBytes.available).toBe(false)
    expect(overBytes.unavailableReason).toBe('oversized')

    // Remote SSH and unserved runtime degrade cleanly to remote_unserved
    const sshSummary = await countCapSvc.ensureBaseline('folder:ssh-1', '/srv/remote/app', {
      executionHostId: 'ssh:box-1'
    })
    expect(sshSummary.available).toBe(false)
    expect(sshSummary.unavailableReason).toBe('remote_unserved')

    const unservedRuntime = await countCapSvc.statusDiff('folder:rt-1', '/home/ubuntu/app', {
      executionHostId: 'runtime:env-1'
    })
    expect(unservedRuntime.summary.available).toBe(false)
    expect(unservedRuntime.summary.unavailableReason).toBe('remote_unserved')
  })

  it('serializes concurrent baseline/diff/checkpoint calls on the same workspace without race failures', async () => {
    const snapshotsRoot = await makeTempDir('fsnap-root-')
    const sourceDir = await makeTempDir('fsnap-conc-')
    await writeFile(join(sourceDir, 'index.ts'), 'export const v = 1\n', 'utf8')

    const svc = new FolderSnapshotService({
      snapshotsRootDir: snapshotsRoot,
      collectVaultSecrets: async () => []
    })

    const results = await Promise.all([
      svc.ensureBaseline('folder:conc-ws', sourceDir),
      svc.statusDiff('folder:conc-ws', sourceDir),
      svc.createCheckpoint('folder:conc-ws', sourceDir),
      svc.statusDiff('folder:conc-ws', sourceDir)
    ])
    expect(results[0].available).toBe(true)
    expect(results[1].summary.available).toBe(true)
    expect(results[2].available).toBe(true)
    expect(results[3].summary.available).toBe(true)
  })

  it('loads Central Stage single-file diff with scrubbed content, .env masking, binary flags, and traversal refusal', async () => {
    const snapshotsRoot = await makeTempDir('fsnap-root-')
    const sourceDir = await makeTempDir('fsnap-filediff-')
    const secret = ['sk', 'single', 'file', 'diff', 'secret', '776655'].join('-')
    await mkdir(join(sourceDir, 'sub'), { recursive: true })
    await writeFile(join(sourceDir, 'sub', 'mod.ts'), 'export const a = 1\n', 'utf8')
    await writeFile(join(sourceDir, 'other.ts'), 'export const b = 1\n', 'utf8')
    await writeFile(join(sourceDir, '.env'), 'TOKEN=old\n', 'utf8')
    await writeFile(join(sourceDir, 'bin.dat'), 'text-before', 'utf8')

    const svc = new FolderSnapshotService({
      snapshotsRootDir: snapshotsRoot,
      collectVaultSecrets: async () => [secret]
    })
    await svc.ensureBaseline('folder:diff-ws', sourceDir)

    await writeFile(join(sourceDir, 'sub', 'mod.ts'), `export const a = "${secret}"\n`, 'utf8')
    await writeFile(join(sourceDir, 'other.ts'), 'export const b = 2\n', 'utf8')
    await writeFile(join(sourceDir, '.env'), 'TOKEN=live_secret_999\n', 'utf8')
    await writeFile(join(sourceDir, 'bin.dat'), Buffer.from([0x00, 0x01, 0x02, 0x03]))

    const single = await svc.statusDiff('folder:diff-ws', sourceDir, { relativePath: 'sub\\mod.ts' })
    expect(single.summary.available).toBe(true)
    expect(single.changes).toHaveLength(1)
    expect(single.changes[0]?.path).toBe('sub/mod.ts')
    expect(single.changes[0]?.originalContent).toBe('export const a = 1\n')
    expect(single.changes[0]?.modifiedContent).not.toContain(secret)
    expect(single.changes[0]?.modifiedContent).toContain('sk-REDACTED')

    const envDiff = await svc.statusDiff('folder:diff-ws', sourceDir, { relativePath: '.env' })
    expect(envDiff.changes).toHaveLength(1)
    expect(envDiff.changes[0]?.sensitive).toBe(true)
    expect(envDiff.changes[0]?.originalContent).toBeUndefined()
    expect(envDiff.changes[0]?.modifiedContent).toBeUndefined()

    const binDiff = await svc.statusDiff('folder:diff-ws', sourceDir, { relativePath: 'bin.dat' })
    expect(binDiff.changes).toHaveLength(1)
    expect(binDiff.changes[0]?.isBinary).toBe(true)
    expect(binDiff.changes[0]?.originalIsBinary).toBe(false)
    expect(binDiff.changes[0]?.modifiedIsBinary).toBe(true)

    const travDiff = await svc.statusDiff('folder:diff-ws', sourceDir, {
      relativePath: '../etc/passwd'
    })
    expect(travDiff.changes).toHaveLength(0)
  })
})
