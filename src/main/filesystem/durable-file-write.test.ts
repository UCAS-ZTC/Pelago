// R1-05 unit tests: cross-PID stale `.tmp` cleanup with `ownerTag` vs same-PID `retiredOwner`,
// plus lastgood-json-file and pelago-model-registry-store target-path cleanup verification.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { removeStaleDurableWriteTempFiles } from './durable-file-write'
import { writeLastGoodJson } from '../model-fabric/lastgood-json-file'
import {
  MODEL_POLICY_FILENAME,
  writeCompanyModelPolicy
} from '../bots/pelago-model-routing/pelago-model-registry-store'
import { ztcSharedBotsFolder } from '../bots/ztc-shared/ztc-shared-bot-store'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function writeAgedFile(filePath: string, content: string, ageMs: number): void {
  writeFileSync(filePath, content, 'utf8')
  const pastSec = (Date.now() - ageMs) / 1_000
  utimesSync(filePath, pastSec, pastSec)
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('durable-file-write R1-05 stale temp file garbage collection', () => {
  it('cleans stale other-PID .tmp matching ownerTag while preserving current-PID and recent .tmp files', async () => {
    const dir = makeTempDir('pelago-durable-gc-')
    const target = join(dir, 'model-policy.json')
    const otherPid = process.pid + 99_999

    const oldOtherPidTmp = `${target}.${otherPid}.1000.aaa.owner-pelago-model-store.tmp`
    const recentOtherPidTmp = `${target}.${otherPid}.2000.bbb.owner-pelago-model-store.tmp`
    const oldCurrentPidTmp = `${target}.${process.pid}.3000.ccc.owner-pelago-model-store.tmp`
    const oldOtherOwnerTmp = `${target}.${otherPid}.4000.ddd.owner-different-owner.tmp`
    const unrelatedTmp = `${join(dir, 'other.json')}.${otherPid}.5000.eee.owner-pelago-model-store.tmp`

    writeAgedFile(oldOtherPidTmp, 'stale', 120_000)
    writeAgedFile(recentOtherPidTmp, 'fresh', 5_000)
    writeAgedFile(oldCurrentPidTmp, 'active-this-pid', 120_000)
    writeAgedFile(oldOtherOwnerTmp, 'other-owner', 120_000)
    writeAgedFile(unrelatedTmp, 'other-target', 120_000)

    await removeStaleDurableWriteTempFiles(target, {
      ownerTag: 'pelago-model-store',
      minimumAgeMs: 60_000
    })

    expect(existsSync(oldOtherPidTmp)).toBe(false)
    expect(existsSync(recentOtherPidTmp)).toBe(true)
    expect(existsSync(oldCurrentPidTmp)).toBe(true)
    expect(existsSync(oldOtherOwnerTmp)).toBe(true)
    expect(existsSync(unrelatedTmp)).toBe(true)
  })

  it('preserves same-PID retiredOwner cleanup semantics without removing other-PID temp files', async () => {
    const dir = makeTempDir('pelago-durable-retired-')
    const target = join(dir, 'usage-cache.json')
    const otherPid = process.pid + 88_888

    const samePidRetiredTmp = `${target}.${process.pid}.1000.aaa.owner-worker-1.tmp`
    const samePidActiveTmp = `${target}.${process.pid}.2000.bbb.owner-worker-2.tmp`
    const otherPidSameOwnerTmp = `${target}.${otherPid}.3000.ccc.owner-worker-1.tmp`

    writeAgedFile(samePidRetiredTmp, 'exited', 10_000)
    writeAgedFile(samePidActiveTmp, 'live', 10_000)
    writeAgedFile(otherPidSameOwnerTmp, 'other-pid', 120_000)

    await removeStaleDurableWriteTempFiles(target, { retiredOwner: 'worker-1' })

    expect(existsSync(samePidRetiredTmp)).toBe(false)
    expect(existsSync(samePidActiveTmp)).toBe(true)
    expect(existsSync(otherPidSameOwnerTmp)).toBe(true)
  })

  it('cleans stale cross-PID .tmp files on writeLastGoodJson and pelago-model-registry-store writes', async () => {
    const dir = makeTempDir('pelago-lastgood-gc-')
    const otherPid = process.pid + 77_777

    // 1. lastgood-json-file.ts
    const lgTarget = join(dir, 'providers.json')
    const lgStaleTmp = `${lgTarget}.${otherPid}.1000.aaa.owner-model-fabric.tmp`
    writeAgedFile(lgStaleTmp, '{"partial":true', 120_000)

    await writeLastGoodJson(
      lgTarget,
      { ok: true },
      (parsed) => (parsed && typeof parsed === 'object' ? (parsed as { ok: boolean }) : null),
      { ownerTag: 'model-fabric' }
    )
    expect(existsSync(lgStaleTmp)).toBe(false)
    expect(existsSync(lgTarget)).toBe(true)

    // 2. pelago-model-registry-store.ts (must pass exact target path, NOT dirname!)
    const botsRoot = join(dir, 'bots')
    const sharedDir = ztcSharedBotsFolder(botsRoot)
    mkdirSync(sharedDir, { recursive: true })
    const policyTarget = join(sharedDir, MODEL_POLICY_FILENAME)
    const policyStaleTmp = `${policyTarget}.${otherPid}.1000.bbb.owner-pelago-model-store.tmp`
    writeAgedFile(policyStaleTmp, '{', 120_000)

    await writeCompanyModelPolicy({ budget: { dailyHardUsd: 5 } }, botsRoot)

    expect(existsSync(policyStaleTmp)).toBe(false)
    expect(existsSync(policyTarget)).toBe(true)
    const remainingTmps = readdirSync(sharedDir).filter((name) => name.endsWith('.tmp'))
    expect(remainingTmps).toHaveLength(0)
  })
})
