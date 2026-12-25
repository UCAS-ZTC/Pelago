// R2-27 verification: cron state store uses shared Windows retry (EACCES/EBUSY/EPERM, 6 attempts),
// fsync + directory sync, and cross-PID stale `.tmp` cleanup without harming the live state file.
import { mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import type * as FsPromises from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const fsMocks = vi.hoisted(() => ({
  renameFailures: [] as string[],
  renameCalls: 0,
  unlinkCalls: 0
}))

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof FsPromises>()
  return {
    ...actual,
    rename: async (oldPath: Parameters<typeof actual.rename>[0], newPath: Parameters<typeof actual.rename>[1]) => {
      fsMocks.renameCalls += 1
      const nextCode = fsMocks.renameFailures.shift()
      if (nextCode) {
        const err = Object.assign(new Error(`Simulated ${nextCode}`), { code: nextCode })
        throw err
      }
      return actual.rename(oldPath, newPath)
    },
    unlink: async (target: Parameters<typeof actual.unlink>[0]) => {
      fsMocks.unlinkCalls += 1
      return actual.unlink(target)
    }
  }
})

import { createCronStateFileStore } from './pelago-pipeline-cron-state-store'

const tempDirs: string[] = []
const originalPlatformDescriptor = Object.getOwnPropertyDescriptor(process, 'platform')

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pelago-cron-state-r2-27-'))
  tempDirs.push(dir)
  return dir
}

beforeEach(() => {
  fsMocks.renameFailures = []
  fsMocks.renameCalls = 0
  fsMocks.unlinkCalls = 0
  Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
})

afterEach(() => {
  if (originalPlatformDescriptor) {
    Object.defineProperty(process, 'platform', originalPlatformDescriptor)
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('R2-27 pelago-pipeline-cron-state-store durable atomic write', () => {
  it('survives 4 consecutive Windows EACCES/EBUSY/EPERM rename locks and persists watermarks on attempt 5', async () => {
    const dir = makeTempDir()
    const statePath = join(dir, 'pelago-pipeline-cron-state.json')
    const store = createCronStateFileStore(() => statePath)

    fsMocks.renameFailures = ['EACCES', 'EBUSY', 'EPERM', 'EACCES']

    await store.write({ 'pipe-daily': 1_750_000_060_000 })

    expect(fsMocks.renameCalls).toBe(5)
    const persisted = await store.read()
    expect(persisted).toEqual({ 'pipe-daily': 1_750_000_060_000 })
    const leftoverTemps = readdirSync(dir).filter((name) => name.endsWith('.tmp'))
    expect(leftoverTemps).toEqual([])
  })

  it('reaps stale cross-PID and legacy .tmp files without touching the active state file or fresh same-PID temps', async () => {
    const dir = makeTempDir()
    const statePath = join(dir, 'pelago-pipeline-cron-state.json')
    const oldMs = Date.now() - 120_000
    const staleCrossPidTmp = join(dir, 'pelago-pipeline-cron-state.json.999999.1000.deadbeef.tmp')
    const staleLegacyUuidTmp = join(
      dir,
      'pelago-pipeline-cron-state.json.11111111-2222-4333-8444-555555555555.tmp'
    )
    const ownPidInflightTmp = join(
      dir,
      `pelago-pipeline-cron-state.json.${process.pid}.${Date.now()}.live.tmp`
    )

    writeFileSync(statePath, JSON.stringify({ 'pipe-alpha': 1_750_000_120_000 }), 'utf8')
    writeFileSync(staleCrossPidTmp, '{}', 'utf8')
    writeFileSync(staleLegacyUuidTmp, '{}', 'utf8')
    writeFileSync(ownPidInflightTmp, '{}', 'utf8')
    utimesSync(staleCrossPidTmp, oldMs / 1000, oldMs / 1000)
    utimesSync(staleLegacyUuidTmp, oldMs / 1000, oldMs / 1000)

    const store = createCronStateFileStore(() => statePath, { staleTempMinimumAgeMs: 10_000 })
    const slots = await store.read()

    expect(slots).toEqual({ 'pipe-alpha': 1_750_000_120_000 })
    const files = readdirSync(dir)
    expect(files).toContain('pelago-pipeline-cron-state.json')
    expect(files).not.toContain('pelago-pipeline-cron-state.json.999999.1000.deadbeef.tmp')
    expect(files).not.toContain(
      'pelago-pipeline-cron-state.json.11111111-2222-4333-8444-555555555555.tmp'
    )
    // Same-PID in-flight temp file must be preserved.
    expect(files.some((name) => name.includes(`.${process.pid}.`))).toBe(true)
  })

  it('cleans up temp file when rename exhausts all Windows retry attempts', async () => {
    const dir = makeTempDir()
    const statePath = join(dir, 'pelago-pipeline-cron-state.json')
    const store = createCronStateFileStore(() => statePath)

    fsMocks.renameFailures = ['EACCES', 'EACCES', 'EACCES', 'EACCES', 'EACCES', 'EACCES']

    await expect(store.write({ 'pipe-fail': 1_750_000_180_000 })).rejects.toThrow(/Simulated EACCES/)
    expect(fsMocks.renameCalls).toBe(6)
    expect(fsMocks.unlinkCalls).toBe(1)
    const leftoverTemps = readdirSync(dir).filter((name) => name.endsWith('.tmp'))
    expect(leftoverTemps).toEqual([])
  })
})
