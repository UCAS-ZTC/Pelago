import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { localBotHomeFilesystem } from '../bot-home'
import { createBotMemoryRecord } from '../bot-memory-record'
import { buildBotPreamble } from '../bot-preamble'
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
})
