// After a restart, a chat whose agent resumes hears of the shared files only when they changed.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { AgentJournalMessageItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { starterSoul } from '../../../shared/bot-soul'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { localBotHomeFilesystem } from '../bot-home'
import { createBotTurnContext } from '../bot-turn-context'
import { writePelagoDepartmentMemory } from '../pelago-org/pelago-department-memory'
import { readZtcSharedRawFiles } from './ztc-shared-bot-store'
import { withZtcSharedTurnContext } from './ztc-shared-turn-context'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

const HELLO: AgentJournalMessageItem = {
  kind: 'message',
  role: 'user',
  blocks: [{ type: 'text', text: 'hi' }]
}

async function chat(options: { soul?: string; rebuilt?: boolean } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'shared-restart-'))
  dirs.push(root)
  const home = join(root, 'scout')
  const shared = join(root, '_shared')
  mkdirSync(home, { recursive: true })
  mkdirSync(join(shared, 'memory'), { recursive: true })
  writeFileSync(join(home, 'SOUL.md'), options.soul ?? 'Be brief.')
  writeFileSync(join(shared, 'SOUL.md'), 'Reply in Chinese.')
  writeFileSync(join(shared, 'MEMORY.md'), '- 2026-12-04 Use pnpm')
  writeFileSync(join(shared, 'memory', 'release.md'), 'Ship on Fridays.')
  const dept: PelagoDepartmentRecord = {
    deptId: 'dept-1',
    name: 'Ops',
    kind: 'department',
    kindLabel: null,
    parentDeptId: null,
    headBotId: null,
    linkedGroupId: null,
    autoSyncChannel: false,
    charter: 'Keep things running.',
    accentToken: 'primary',
    sortOrder: 0,
    createdAt: 0,
    updatedAt: 0
  }
  await writePelagoDepartmentMemory('dept-1', '- 2026-12-05 Backups at night', localBotHomeFilesystem, root)
  let record: string | null = null
  const fresh = () =>
    withZtcSharedTurnContext(
      createBotTurnContext(localBotHomeFilesystem),
      localBotHomeFilesystem,
      () => ({ org: { departmentId: 'dept-1' } }),
      root,
      { listDepartments: async () => [dept], getLocale: () => 'en' }
    )
  let context = fresh()
  const launch = async (delivered: boolean) => {
    const files = {
      soul: options.soul ?? 'Be brief.',
      memory: null,
      shared: await readZtcSharedRawFiles(localBotHomeFilesystem, root)
    }
    context.launched('s1', 'b1', home, files, delivered || Boolean(options.rebuilt), {
      block: '## Tools',
      name: 'Scout',
      delivered: delivered || Boolean(options.rebuilt),
      recorded: record,
      rebuilt: Boolean(options.rebuilt)
    })
  }
  await launch(true)
  record = context.launchedInstructions?.('s1')?.key ?? null
  return {
    shared,
    dept,
    key: () => record,
    setKey: (key: string | null) => (record = key),
    restart: async () => {
      context = fresh()
      await launch(false)
    },
    turn: async () => {
      const plan = await context.plan('s1', HELLO, record)
      record = plan?.instructionsKey ?? record
      plan?.given({ instructionsRecorded: plan.instructionsKey !== undefined })
      return plan?.text ?? ''
    }
  }
}

describe('shared notes after a restart', () => {
  it('says nothing when nothing changed, however often Pelago restarts', async () => {
    const it = await chat()
    expect(await it.turn()).toBe('')
    for (let restart = 0; restart < 3; restart += 1) {
      await it.restart()
      expect(await it.turn()).toBe('')
      expect(await it.turn()).toBe('')
    }
    expect(it.key()!.length).toBeLessThanOrEqual(256)
  })

  it('still tells what changed while Pelago was closed, once, and only that', async () => {
    const it = await chat()
    await it.turn()
    writeFileSync(join(it.shared, 'SOUL.md'), 'Reply in English.')
    await it.restart()
    const told = await it.turn()
    expect(told).toContain('were updated')
    expect(told).toContain('Reply in English.')
    expect(told).not.toContain('Use pnpm')
    expect(told).not.toContain('Backups at night')
    await it.restart()
    expect(await it.turn()).toBe('')

    it.dept.charter = 'Keep things safe.'
    writeFileSync(join(it.shared, 'memory', 'release.md'), 'Ship on Mondays.')
    await it.restart()
    const next = await it.turn()
    expect(next).toContain('Keep things safe.')
    expect(next).toContain('release.md')
    expect(next).not.toContain('Reply in English.')
  })

  it('does not call notes updated when a chat from an older version has no record of them', async () => {
    const it = await chat()
    await it.turn()
    it.setKey(it.key()!.split('|')[0]!)
    await it.restart()
    const told = await it.turn()
    expect(told).toContain('may be unchanged')
    expect(told).toContain('Reply in Chinese.')
    expect(told).not.toMatch(/were updated|was updated|changed since/)
    await it.restart()
    expect(await it.turn()).toBe('')
  })

  it('sends the notes again after a rewind, which may have taken them out of the chat', async () => {
    const it = await chat()
    await it.turn()
    it.setKey(null)
    await it.turn()
    await it.restart()
    expect(await it.turn()).toContain('Reply in Chinese.')
  })

  it('keeps no shared part for an agent that rebuilds its prompt', async () => {
    const it = await chat({ rebuilt: true })
    expect(it.key()).not.toContain('|')
    expect(await it.turn()).toBe('')
  })

  it('never sends the starter line of an unwritten SOUL.md, also from an older record', async () => {
    const it = await chat({ soul: starterSoul('Scout') })
    await it.turn()
    const [rules] = it.key()!.split(':')
    it.setKey(rules!)
    await it.restart()
    expect(await it.turn()).not.toContain('Describe Scout here')
  })
})
