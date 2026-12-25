// Security & functional tests for R1-02: Vault secret diff scrubbing, sensitive file redaction & per-file rollback.
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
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

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('R1-02 FolderSnapshot secret scrubbing, sensitive file redaction & selective per-file rollback', () => {
  it('scrubs raw, URL-encoded, and Base64 Vault secrets from diffs and redacts sensitive files while allowing .env.example', async () => {
    const snapshotsRootDir = makeTempDir('pelago-snap-sec-root-')
    const sourceDir = makeTempDir('pelago-snap-sec-src-')
    const vaultSecret = ['sk', 'vault', 'super!secret/998877'].join('-')
    const pemHeader = ['-----BEGIN', 'PRIVATE KEY-----'].join(' ')
    const urlEncoded = encodeURIComponent(vaultSecret)
    const base64Encoded = Buffer.from(vaultSecret, 'utf8').toString('base64')

    writeFileSync(path.join(sourceDir, 'notes.txt'), 'clean baseline\n', 'utf8')
    writeFileSync(path.join(sourceDir, '.env'), 'API_KEY=old_env_secret\n', 'utf8')
    writeFileSync(path.join(sourceDir, '.env.local'), 'LOCAL_TOKEN=old_local\n', 'utf8')
    writeFileSync(path.join(sourceDir, '.env.example'), 'APP_NAME=replace_me\n', 'utf8')
    writeFileSync(path.join(sourceDir, 'tls.key'), `${pemHeader}\nOLD\n`, 'utf8')
    writeFileSync(path.join(sourceDir, '.npmrc'), '//registry.npmjs.org/:_authToken=oldtok\n', 'utf8')

    const service = new FolderSnapshotService({
      snapshotsRootDir,
      collectVaultSecrets: async () => [vaultSecret]
    })
    await service.ensureBaseline('folder:sec', sourceDir)

    writeFileSync(
      path.join(sourceDir, 'notes.txt'),
      `raw=${vaultSecret}\nurl=${urlEncoded}\nb64=${base64Encoded}\nsafe=hello\n`,
      'utf8'
    )
    writeFileSync(path.join(sourceDir, '.env'), 'API_KEY=new_super_secret_env\n', 'utf8')
    writeFileSync(path.join(sourceDir, '.env.local'), 'LOCAL_TOKEN=new_local_secret\n', 'utf8')
    writeFileSync(path.join(sourceDir, '.env.example'), 'APP_NAME=example_updated\n', 'utf8')
    writeFileSync(path.join(sourceDir, 'tls.key'), `${pemHeader}\nNEW_SECRET\n`, 'utf8')
    writeFileSync(path.join(sourceDir, '.npmrc'), '//registry.npmjs.org/:_authToken=newtok\n', 'utf8')

    const diff = await service.statusDiff('folder:sec', sourceDir)

    // 1) notes.txt diff hunk scrubs raw, URL-encoded, and Base64 Vault secret variants.
    const notes = diff.changes.find((c) => c.path === 'notes.txt')
    expect(notes?.diffHunk).toBeTruthy()
    expect(notes?.diffHunk).not.toContain(vaultSecret)
    expect(notes?.diffHunk).not.toContain(urlEncoded)
    expect(notes?.diffHunk).not.toContain(base64Encoded)
    expect(notes?.diffHunk).toContain('[REDACTED]')
    expect(notes?.diffHunk).toContain('safe=hello')

    // 2) Sensitive files mask plaintext diff content completely and set redactedSensitive: true.
    for (const [sensitivePath, leakedNeedle] of [
      ['.env', 'new_super_secret_env'],
      ['.env.local', 'new_local_secret'],
      ['tls.key', 'NEW_SECRET'],
      ['.npmrc', 'newtok']
    ] as const) {
      const entry = diff.changes.find((c) => c.path === sensitivePath)
      expect(entry, sensitivePath).toBeDefined()
      expect(entry?.redactedSensitive, sensitivePath).toBe(true)
      expect(entry?.diffHunk ?? '', sensitivePath).not.toContain(leakedNeedle)
      expect(entry?.diffHunk ?? '', sensitivePath).toContain('masked for sensitive file')
    }

    // 3) .env.example is NOT treated as sensitive and still shows its safe diff.
    const envExample = diff.changes.find((c) => c.path === '.env.example')
    expect(envExample?.redactedSensitive).toBeUndefined()
    expect(envExample?.diffHunk).toContain('+APP_NAME=example_updated')
  })

  it('supports selective relativePaths rollback, added-file removal, pre-rollback restore, and rejects traversal/absolute/symlink paths', async () => {
    const snapshotsRootDir = makeTempDir('pelago-snap-sel-root-')
    const sourceDir = makeTempDir('pelago-snap-sel-src-')
    const outsideDir = makeTempDir('pelago-snap-outside-')
    mkdirSync(path.join(sourceDir, 'sub'), { recursive: true })
    writeFileSync(path.join(sourceDir, 'a.txt'), 'a-orig\n', 'utf8')
    writeFileSync(path.join(sourceDir, 'sub', 'b.txt'), 'b-orig\n', 'utf8')
    writeFileSync(path.join(outsideDir, 'secret.txt'), 'outside-secret\n', 'utf8')

    const service = new FolderSnapshotService({
      snapshotsRootDir,
      collectVaultSecrets: async () => []
    })
    await service.ensureBaseline('folder:sel', sourceDir)

    writeFileSync(path.join(sourceDir, 'a.txt'), 'a-edited\n', 'utf8')
    writeFileSync(path.join(sourceDir, 'sub', 'b.txt'), 'b-edited\n', 'utf8')
    writeFileSync(path.join(sourceDir, 'added.txt'), 'brand-new\n', 'utf8')

    // Rollback ONLY a.txt -> b.txt & added.txt stay untouched!
    const rb1 = await service.rollback('folder:sel', sourceDir, { relativePaths: ['a.txt'] })
    expect(rb1.restoredCount).toBe(1)
    expect(rb1.removedCount).toBe(0)
    expect(readFileSync(path.join(sourceDir, 'a.txt'), 'utf8')).toBe('a-orig\n')
    expect(readFileSync(path.join(sourceDir, 'sub', 'b.txt'), 'utf8')).toBe('b-edited\n')
    expect(readFileSync(path.join(sourceDir, 'added.txt'), 'utf8')).toBe('brand-new\n')

    // Rollback ONLY added.txt -> removes added.txt, leaves b.txt modified!
    const rb2 = await service.rollback('folder:sel', sourceDir, { relativePaths: ['added.txt'] })
    expect(rb2.removedCount).toBe(1)
    expect(() => readFileSync(path.join(sourceDir, 'added.txt'), 'utf8')).toThrow()
    expect(readFileSync(path.join(sourceDir, 'sub', 'b.txt'), 'utf8')).toBe('b-edited\n')

    // Restore pre-rollback backup brings back added.txt!
    await service.restorePreRollbackBackup('folder:sel', sourceDir)
    expect(readFileSync(path.join(sourceDir, 'added.txt'), 'utf8')).toBe('brand-new\n')

    // Adversarial paths MUST throw before touching disk!
    for (const badPath of ['../outside/secret.txt', '/etc/passwd', 'C:\\Windows\\win.ini', 'a\u0000b.txt', './a.txt', '']) {
      await expect(service.rollback('folder:sel', sourceDir, { relativePaths: [badPath] })).rejects.toThrow()
    }

    // Symlink pointing outside workspace MUST throw!
    const linkPath = path.join(sourceDir, 'escape-link.txt')
    let symlinkCreated = false
    try {
      symlinkSync(path.join(outsideDir, 'secret.txt'), linkPath, 'file')
      symlinkCreated = true
    } catch {
      // Windows without Developer Mode / admin privileges may reject file symlinks; try junction dir below.
    }
    if (symlinkCreated) {
      await expect(service.rollback('folder:sel', sourceDir, { relativePaths: ['escape-link.txt'] })).rejects.toThrow(/symbolic link|symlink/i)
      expect(readFileSync(path.join(outsideDir, 'secret.txt'), 'utf8')).toBe('outside-secret\n')
    }
  })
})
