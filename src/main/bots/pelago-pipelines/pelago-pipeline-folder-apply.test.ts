// R1-05 unit tests: Windows transient EPERM/EBUSY retry on rename & unlink, fsync-before-rename
// ordering, SHA-256 content integrity, and zero leftover `.tmp` files in non-Git folder snapshots.
import { createHash } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import type * as NodeFsPromises from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  profileRoot: '',
  renameFailuresRemaining: 0,
  unlinkFailuresRemaining: 0,
  renameRetriesTriggered: 0,
  unlinkRetriesTriggered: 0,
  opsLog: [] as string[]
}))

vi.mock('../../orca-profiles/profile-storage-paths', () => ({
  getProfileUserDataPath: () => state.profileRoot
}))

vi.mock('node:fs/promises', async () => {
  const actual = await vi.importActual<typeof NodeFsPromises>('node:fs/promises')
  return {
    ...actual,
    open: async (...args: Parameters<typeof NodeFsPromises.open>) => {
      const fh = await actual.open(...args)
      const origSync = fh.sync.bind(fh)
      fh.sync = async () => {
        state.opsLog.push('sync')
        return origSync()
      }
      return fh
    },
    rename: async (from: Parameters<typeof NodeFsPromises.rename>[0], to: Parameters<typeof NodeFsPromises.rename>[1]) => {
      if (state.renameFailuresRemaining > 0) {
        state.renameFailuresRemaining -= 1
        state.renameRetriesTriggered += 1
        const err = new Error('Simulated Windows Defender transient lock') as NodeJS.ErrnoException
        err.code = 'EPERM'
        throw err
      }
      state.opsLog.push('rename')
      return actual.rename(from, to)
    },
    unlink: async (path: Parameters<typeof NodeFsPromises.unlink>[0]) => {
      if (state.unlinkFailuresRemaining > 0) {
        state.unlinkFailuresRemaining -= 1
        state.unlinkRetriesTriggered += 1
        const err = new Error('Simulated Windows transient handle lock') as NodeJS.ErrnoException
        err.code = 'EBUSY'
        throw err
      }
      state.opsLog.push('unlink')
      return actual.unlink(path)
    }
  }
})

import {
  applyFolderSnapshotToSource,
  rollbackAppliedFolderSnapshot
} from './pelago-pipeline-folder-apply'
import { createFolderRunSnapshot } from './pelago-pipeline-folder-snapshot'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

function findTmpFilesRecursive(dir: string): string[] {
  const found: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      found.push(...findTmpFilesRecursive(full))
    } else if (entry.name.endsWith('.tmp')) {
      found.push(full)
    }
  }
  return found
}

beforeEach(() => {
  vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
  state.profileRoot = makeTempDir('pelago-snap-profile-')
  state.renameFailuresRemaining = 0
  state.unlinkFailuresRemaining = 0
  state.renameRetriesTriggered = 0
  state.unlinkRetriesTriggered = 0
  state.opsLog.length = 0
})

afterEach(() => {
  vi.restoreAllMocks()
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('pelago-pipeline folder snapshot & apply (R1-05 Windows EPERM/EBUSY retry & fsync)', () => {
  it('calls fh.sync() before rename, survives transient EPERM/EBUSY on apply & rollback, preserves SHA-256, and leaves 0 .tmp files', async () => {
    const sourceDir = makeTempDir('pelago-snap-src-')
    const origAlpha = 'alpha original content\n'
    const origBeta = 'beta to be deleted\n'
    writeFileSync(join(sourceDir, 'alpha.txt'), origAlpha, 'utf8')
    writeFileSync(join(sourceDir, 'beta.txt'), origBeta, 'utf8')

    const snapshot = await createFolderRunSnapshot({
      runId: 'run-r1-05',
      sourceDir
    })

    // Stage changes inside sandbox: modify alpha.txt, delete beta.txt, add gamma.txt.
    const nextAlpha = 'alpha modified content v2\n'
    const nextGamma = 'gamma brand new file\n'
    writeFileSync(join(snapshot.sandboxDir, 'alpha.txt'), nextAlpha, 'utf8')
    rmSync(join(snapshot.sandboxDir, 'beta.txt'))
    writeFileSync(join(snapshot.sandboxDir, 'gamma.txt'), nextGamma, 'utf8')

    // Inject transient Windows EPERM on rename (2x) and EBUSY on unlink (2x) during Apply.
    state.opsLog.length = 0
    state.renameFailuresRemaining = 2
    state.unlinkFailuresRemaining = 2

    const applied = await applyFolderSnapshotToSource({
      snapshot,
      vaultSecrets: []
    })

    expect(applied.appliedCount).toBe(3)
    expect(applied.modified).toBe(1)
    expect(applied.deleted).toBe(1)
    expect(applied.added).toBe(1)
    expect(state.renameRetriesTriggered).toBe(2)
    expect(state.unlinkRetriesTriggered).toBe(2)

    // Verify fsync occurred before every rename in the apply flow.
    const firstSync = state.opsLog.indexOf('sync')
    const firstRename = state.opsLog.indexOf('rename')
    expect(firstSync).toBeGreaterThanOrEqual(0)
    expect(firstRename).toBeGreaterThan(firstSync)

    // Verify SHA-256 content integrity on disk.
    expect(sha256(readFileSync(join(sourceDir, 'alpha.txt'), 'utf8'))).toBe(sha256(nextAlpha))
    expect(sha256(readFileSync(join(sourceDir, 'gamma.txt'), 'utf8'))).toBe(sha256(nextGamma))
    expect(() => readFileSync(join(sourceDir, 'beta.txt'), 'utf8')).toThrow()

    // Inject transient EPERM/EBUSY again during Rollback.
    state.renameFailuresRemaining = 2
    state.unlinkFailuresRemaining = 2

    const rolledBack = await rollbackAppliedFolderSnapshot({
      snapshot: applied.snapshot
    })

    expect(rolledBack.restoredCount).toBe(2)
    expect(rolledBack.removedCount).toBe(1)
    expect(state.renameRetriesTriggered).toBe(4)
    expect(state.unlinkRetriesTriggered).toBe(4)

    // Verify exact original SHA-256 hashes restored and zero leftover `.tmp` files anywhere.
    expect(sha256(readFileSync(join(sourceDir, 'alpha.txt'), 'utf8'))).toBe(sha256(origAlpha))
    expect(sha256(readFileSync(join(sourceDir, 'beta.txt'), 'utf8'))).toBe(sha256(origBeta))
    expect(() => readFileSync(join(sourceDir, 'gamma.txt'), 'utf8')).toThrow()
    expect(findTmpFilesRecursive(sourceDir)).toEqual([])
    expect(findTmpFilesRecursive(state.profileRoot)).toEqual([])
  })
})
