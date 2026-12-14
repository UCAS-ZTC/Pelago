import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { localBotHomeFilesystem } from '../bot-home'
import { createBotMemoryRecord } from '../bot-memory-record'
import { buildBotPreamble } from '../bot-preamble'
import { writePelagoDepartmentMemory } from '../pelago-org/pelago-department-memory'
import {
  addZtcSharedMemoryFact,
  ensureZtcSharedBotFolder,
  readZtcSharedRawFiles,
  writeZtcSharedSoul
} from './ztc-shared-bot-store'
import { createZtcSharedTurnTracker } from './ztc-shared-turn-sync'

const dirs: string[] = []
function tempRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ztc-shared-bot-'))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  while (dirs.length > 0) {
    rmSync(dirs.pop()!, { recursive: true, force: true })
  }
})

describe('ZTC shared prompt and shared memory engine', () => {
  it('injects shared instructions and shared memory ahead of bot-private files and honors opt-out', () => {
    const preamble = buildBotPreamble({
      name: 'ResearchBot',
      agent: 'claude',
      soul: 'You specialize in literature review.',
      memory: '- 2026-12-01 Private note',
      shared: {
        soul: 'Always reply in concise Chinese.',
        memory: '# Shared Memory\n\n- 2026-12-04 Use pnpm 12 everywhere'
      }
    })
    expect(preamble.indexOf('## Shared Instructions (Global)')).toBeGreaterThan(-1)
    expect(preamble.indexOf('## Shared Instructions (Global)')).toBeLessThan(
      preamble.indexOf('## SOUL.md')
    )
    expect(preamble.indexOf('## Shared Memory (Global)')).toBeGreaterThan(-1)
    expect(preamble.indexOf('## Shared Memory (Global)')).toBeLessThan(
      preamble.indexOf('## MEMORY.md')
    )
    expect(preamble).toContain('You are ResearchBot, a bot that runs in Pelago.')
    expect(preamble).toContain('[Pelago: your MEMORY.md')
    expect(preamble).toContain('[Pelago: shared MEMORY.md across all bots')
    expect(preamble).not.toContain('runs in Orca')
    expect(preamble).toContain('Always reply in concise Chinese.')
    expect(preamble).toContain('Use pnpm 12 everywhere')

    const optedOut = buildBotPreamble({
      name: 'IsolatedBot',
      agent: 'claude',
      soul: 'Private only.',
      memory: null,
      shared: {
        soul: 'Always reply in concise Chinese.',
        memory: '- 2026-12-04 Use pnpm 12 everywhere'
      },
      sharedFlags: { inheritSharedSoul: false, inheritSharedMemory: false }
    })
    expect(optedOut).not.toContain('## Shared Instructions (Global)')
    expect(optedOut).not.toContain('## Shared Memory (Global)')
  })

  it('hot-reloads shared soul and cross-bot shared memory updates into active sessions on next turn', async () => {
    const root = tempRoot()
    await ensureZtcSharedBotFolder(localBotHomeFilesystem, root)
    const memoryRecord = createBotMemoryRecord(localBotHomeFilesystem)

    const initial = await readZtcSharedRawFiles(localBotHomeFilesystem, root)
    const tracker = createZtcSharedTurnTracker(localBotHomeFilesystem, () => null, root)
    tracker.launched('session-bot-b', 'bot-b', initial, true)

    // No changes yet -> nothing sent.
    expect(await tracker.plan('session-bot-b')).toBeNull()

    // Bot A adds a shared fact and owner updates shared instructions.
    const added = await addZtcSharedMemoryFact(
      memoryRecord,
      {
        text: 'Default cluster is gpu-01',
        sourceLabel: 'OpsBot',
        by: { kind: 'bot', sessionId: 'session-bot-a' }
      },
      localBotHomeFilesystem,
      root
    )
    expect(added.alreadyInMemory).toBe(false)
    expect(added.line).toContain('· from: OpsBot')

    const saved = await writeZtcSharedSoul(
      '# Shared Bot Instructions\n\nReport metrics with tables.',
      undefined,
      localBotHomeFilesystem,
      root
    )
    expect(saved.ok).toBe(true)

    const plan = await tracker.plan('session-bot-b')
    expect(plan).not.toBeNull()
    expect(plan?.text).toContain('Report metrics with tables.')
    expect(plan?.text).toContain('Default cluster is gpu-01')
    expect(plan?.text).toContain('OpsBot')

    // Once committed, subsequent turns receive nothing until another change lands.
    plan?.commit()
    expect(await tracker.plan('session-bot-b')).toBeNull()

    // Forgetting a session drops tracking so subsequent plan() returns null cleanly.
    tracker.forget('session-bot-b')
    expect(await tracker.plan('session-bot-b')).toBeNull()
  })

  it('skips seed-only shared files in preamble and turn sync until customized', async () => {
    const root = tempRoot()
    await ensureZtcSharedBotFolder(localBotHomeFilesystem, root)
    const initial = await readZtcSharedRawFiles(localBotHomeFilesystem, root)
    const preamble = buildBotPreamble({
      name: 'FreshBot',
      agent: 'claude',
      soul: 'Private role.',
      memory: null,
      shared: initial
    })
    expect(preamble).not.toContain('## Shared Instructions (Global)')
    expect(preamble).not.toContain('## Shared Memory (Global)')

    const tracker = createZtcSharedTurnTracker(localBotHomeFilesystem, () => null, root)
    tracker.launched('session-fresh', 'bot-x', initial, true)
    expect(await tracker.plan('session-fresh')).toBeNull()
  })

  it('hot-reloads updated department charter and department MEMORY.md into active sessions even when global shared inheritance is disabled', async () => {
    const root = tempRoot()
    await ensureZtcSharedBotFolder(localBotHomeFilesystem, root)
    const initial = await readZtcSharedRawFiles(localBotHomeFilesystem, root)
    let currentCharter: string | null = 'Initial charter: keep CI green.'
    await writePelagoDepartmentMemory(
      'dept-eng',
      '- Deploy window is Tue/Thu 10:00 UTC',
      localBotHomeFilesystem,
      root
    )

    const listDepartments = async (): Promise<readonly PelagoDepartmentRecord[]> => [
      {
        deptId: 'dept-eng',
        name: 'Engineering',
        kind: 'department',
        kindLabel: null,
        parentDeptId: null,
        headBotId: null,
        linkedGroupId: null,
        autoSyncChannel: false,
        charter: currentCharter,
        accentToken: 'primary',
        sortOrder: 0,
        modelPolicy: null,
        createdAt: 1,
        updatedAt: 1
      }
    ]

    const tracker = createZtcSharedTurnTracker(
      localBotHomeFilesystem,
      () => ({
        inheritSharedSoul: false,
        inheritSharedMemory: false,
        org: { departmentId: 'dept-eng' }
      }),
      root,
      { listDepartments }
    )
    tracker.launched('session-dept', 'bot-eng-1', initial, true)

    // Initial baseline matches launch snapshot -> no diff sent.
    expect(await tracker.plan('session-dept')).toBeNull()

    // Update both department charter and department shared memory mid-session.
    currentCharter = 'Updated charter: require security sign-off on all PRs.'
    await writePelagoDepartmentMemory(
      'dept-eng',
      '- Deploy window is Tue/Thu 10:00 UTC\n- Staging URL: https://staging.internal',
      localBotHomeFilesystem,
      root
    )

    const plan = await tracker.plan('session-dept')
    expect(plan).not.toBeNull()
    expect(plan?.text).toContain('Department charter for Engineering was updated')
    expect(plan?.text).toContain('require security sign-off on all PRs')
    expect(plan?.text).toContain('Department shared memory for Engineering changed')
    expect(plan?.text).toContain('https://staging.internal')

    // After commit, no duplicate injection until next change.
    plan?.commit()
    expect(await tracker.plan('session-dept')).toBeNull()

    // Clearing charter emits a clean cleared notice.
    currentCharter = null
    const clearedPlan = await tracker.plan('session-dept')
    expect(clearedPlan?.text).toContain('previous department charter was cleared')
    clearedPlan?.commit()
    expect(await tracker.plan('session-dept')).toBeNull()
  })

  it('preserves department baseline across transient read/list errors and truncates long department memory without splitting UTF-16 surrogate pairs (BUG-M6)', async () => {
    let shouldFailList = false
    let shouldFailRead = false
    let memContent: string | null = `${'x'.repeat(3_999)}🚀tail-note`
    const deptRecord: PelagoDepartmentRecord = {
      deptId: 'dept-eng',
      name: 'Engineering',
      kind: 'department',
      kindLabel: null,
      parentDeptId: null,
      headBotId: 'bot-head-1',
      linkedGroupId: null,
      autoSyncChannel: false,
      charter: 'Keep uptime 99.9%',
      accentToken: 'primary',
      sortOrder: 0,
      modelPolicy: null,
      createdAt: 1,
      updatedAt: 1
    }
    const fakeFs = {
      readText: async (filePath: string) => {
        if (filePath.includes('_departments')) {
          if (shouldFailRead) {
            const err = new Error('EACCES: busy') as NodeJS.ErrnoException
            err.code = 'EACCES'
            throw err
          }
          if (memContent === null) {
            const err = new Error('ENOENT') as NodeJS.ErrnoException
            err.code = 'ENOENT'
            throw err
          }
          return memContent
        }
        return null
      }
    }
    const listDepartments = async (): Promise<readonly PelagoDepartmentRecord[]> => {
      if (shouldFailList) {
        throw new Error('SQLite busy')
      }
      return [deptRecord]
    }
    const tracker = createZtcSharedTurnTracker(
      fakeFs,
      () => ({ inheritSharedSoul: false, inheritSharedMemory: false, org: { departmentId: null } }),
      '/virtual-bots',
      { listDepartments }
    )
    tracker.launched('s-head', 'bot-head-1', null, true)
    expect(await tracker.plan('s-head')).toBeNull()

    // Transient listDepartments error must NOT emit cleared notices or wipe baseline.
    shouldFailList = true
    expect(await tracker.plan('s-head')).toBeNull()
    shouldFailList = false

    // Transient EACCES read error must NOT emit "department shared memory was cleared".
    shouldFailRead = true
    expect(await tracker.plan('s-head')).toBeNull()
    shouldFailRead = false

    // Now change memory with emoji straddling the 4000-code-unit boundary -> must truncate surrogate-safely.
    memContent = `${'y'.repeat(3_999)}🚀after`
    const updatedPlan = await tracker.plan('s-head')
    expect(updatedPlan).not.toBeNull()
    expect(updatedPlan?.text).toContain('...(truncated)')
    // Ensure no lone high surrogate (0xD800-0xDBFF) exists in the injected text.
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(updatedPlan!.text)).toBe(false)
    updatedPlan?.commit()

    // Genuine ENOENT deletion DOES emit the cleared notice.
    memContent = null
    const deletedPlan = await tracker.plan('s-head')
    expect(deletedPlan?.text).toContain('previous department shared memory was cleared')
    deletedPlan?.commit()
    expect(await tracker.plan('s-head')).toBeNull()
  })
})
