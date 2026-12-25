// Server-side compare-before-write CAS conflict tests for topics, department memory, channel purpose, and memory facts.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { getDiskBaselineSignature } from '../../../shared/file-write/disk-baseline-signature'
import { localBotHomeFilesystem } from '../bot-home'
import { createBotMemoryRecord } from '../bot-memory-record'
import {
  addZtcSharedMemoryFact,
  editZtcSharedMemoryFact,
  readZtcSharedSnapshot,
  readZtcSharedTopic,
  writeZtcSharedSoul,
  writeZtcSharedTopic,
  writeZtcSharedTopicChecked,
  ZtcSharedMemoryFactConflictError
} from '../ztc-shared/ztc-shared-bot-store'
import {
  readPelagoDepartmentMemory,
  writePelagoDepartmentMemory,
  writePelagoDepartmentMemoryChecked
} from './pelago-department-memory'
import { PelagoOrgStore } from './pelago-org-store'

const tempDirs: string[] = []
function makeTempBotsRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pelago-cas-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('Server compare-before-write (CAS) conflict protection', () => {
  it('guards shared topic writes with expectedSignature without overwriting external disk edits', async () => {
    const botsRoot = makeTempBotsRoot()
    await writeZtcSharedTopic('architecture.md', '# v1\n', localBotHomeFilesystem, botsRoot)
    const sigV1 = getDiskBaselineSignature('# v1\n')

    const okRes = await writeZtcSharedTopicChecked(
      'architecture.md',
      '# v2\n',
      sigV1,
      localBotHomeFilesystem,
      botsRoot
    )
    expect(okRes).toEqual({ ok: true, signature: getDiskBaselineSignature('# v2\n') })
    expect(await readZtcSharedTopic('architecture.md', localBotHomeFilesystem, botsRoot)).toBe('# v2\n')

    // Stale expectedSignature MUST return conflict and leave v2 untouched on disk.
    const conflictRes = await writeZtcSharedTopicChecked(
      'architecture.md',
      '# stale overwrite\n',
      sigV1,
      localBotHomeFilesystem,
      botsRoot
    )
    expect(conflictRes).toEqual({
      ok: false,
      conflict: true,
      content: '# v2\n',
      signature: getDiskBaselineSignature('# v2\n')
    })
    expect(await readZtcSharedTopic('architecture.md', localBotHomeFilesystem, botsRoot)).toBe('# v2\n')
  })

  it('guards department MEMORY.md saves with expectedSignature and normalizes CRLF', async () => {
    const botsRoot = makeTempBotsRoot()
    await writePelagoDepartmentMemory('dept-eng', '- Rule 1\n', localBotHomeFilesystem, botsRoot)
    const sigV1 = getDiskBaselineSignature('- Rule 1\n')

    const okRes = await writePelagoDepartmentMemoryChecked(
      'dept-eng',
      '- Rule 1\r\n- Rule 2\r\n',
      sigV1,
      localBotHomeFilesystem,
      botsRoot
    )
    expect(okRes).toEqual({
      ok: true,
      text: '- Rule 1\n- Rule 2\n',
      signature: getDiskBaselineSignature('- Rule 1\n- Rule 2\n')
    })

    const conflictRes = await writePelagoDepartmentMemoryChecked(
      'dept-eng',
      '- Conflicting edit\n',
      sigV1,
      localBotHomeFilesystem,
      botsRoot
    )
    expect(conflictRes).toEqual({
      ok: false,
      conflict: true,
      text: '- Rule 1\n- Rule 2\n',
      signature: getDiskBaselineSignature('- Rule 1\n- Rule 2\n')
    })
    expect(await readPelagoDepartmentMemory('dept-eng', localBotHomeFilesystem, botsRoot)).toBe(
      '- Rule 1\n- Rule 2\n'
    )
  })

  it('guards channel purpose updates atomically in SQLite without clobbering kind or leaderBotId', () => {
    const store = PelagoOrgStore.open(':memory:')
    try {
      store.upsertGroupMeta({
        groupId: 'grp-ops',
        kind: 'committee',
        leaderBotId: 'bot-lead',
        purpose: 'Initial purpose'
      })
      const sigV1 = getDiskBaselineSignature('Initial purpose')

      const okRes = store.upsertGroupMetaWithPurposePrecondition(
        { groupId: 'grp-ops', purpose: 'Updated purpose' },
        sigV1
      )
      expect(okRes.ok).toBe(true)
      if (okRes.ok) {
        expect(okRes.groupMeta.purpose).toBe('Updated purpose')
        expect(okRes.groupMeta.kind).toBe('committee')
        expect(okRes.groupMeta.leaderBotId).toBe('bot-lead')
        expect(okRes.purposeSignature).toBe(getDiskBaselineSignature('Updated purpose'))
      }

      const conflictRes = store.upsertGroupMetaWithPurposePrecondition(
        { groupId: 'grp-ops', purpose: 'Stale overwrite' },
        sigV1
      )
      expect(conflictRes).toEqual({
        ok: false,
        conflict: true,
        groupMeta: expect.objectContaining({
          groupId: 'grp-ops',
          kind: 'committee',
          leaderBotId: 'bot-lead',
          purpose: 'Updated purpose'
        }),
        purposeSignature: getDiskBaselineSignature('Updated purpose')
      })
    } finally {
      store.dispose()
    }
  })

  it('throws typed ZtcSharedMemoryFactConflictError when editing a fact that disappeared on disk', async () => {
    const botsRoot = makeTempBotsRoot()
    const historyDb = {
      append: () => undefined,
      list: () => [],
      get: () => null,
      markUndone: () => undefined
    }
    const memoryRecord = createBotMemoryRecord(localBotHomeFilesystem, historyDb as never)
    await addZtcSharedMemoryFact(
      memoryRecord,
      { text: 'Always run typecheck', by: { kind: 'owner' } },
      localBotHomeFilesystem,
      botsRoot
    )

    await expect(
      editZtcSharedMemoryFact(
        memoryRecord,
        { fact: 'Fact that was already removed', text: 'New wording' },
        localBotHomeFilesystem,
        botsRoot
      )
    ).rejects.toBeInstanceOf(ZtcSharedMemoryFactConflictError)
  })

  it('[P1-6] serializes concurrent writeZtcSharedSoul calls per botsRoot so only one winner commits', async () => {
    const botsRoot = makeTempBotsRoot()
    const snap = await readZtcSharedSnapshot(localBotHomeFilesystem, botsRoot)

    const [first, second] = await Promise.all([
      writeZtcSharedSoul('# Winner A\n', snap.soulSignature, localBotHomeFilesystem, botsRoot),
      writeZtcSharedSoul('# Loser B\n', snap.soulSignature, localBotHomeFilesystem, botsRoot)
    ])

    expect(first).toEqual({ ok: true, soulSignature: getDiskBaselineSignature('# Winner A\n') })
    expect(second).toEqual({
      ok: false,
      conflict: true,
      soul: '# Winner A\n',
      soulSignature: getDiskBaselineSignature('# Winner A\n')
    })
    const finalSnap = await readZtcSharedSnapshot(localBotHomeFilesystem, botsRoot)
    expect(finalSnap.soul).toBe('# Winner A\n')
  })

  it('[P2-2] uses exclusive create guards for new topics and department memory when expectedSignature is set', async () => {
    const botsRoot = makeTempBotsRoot()
    const files = new Map<string, string>()
    let racedTopic = false
    let racedDept = false
    const racingFs = {
      readText: async (path: string) => files.get(path) ?? null,
      makeDirectory: async () => undefined,
      writeText: async (path: string, text: string, opts?: { exclusive?: boolean }) => {
        if (opts?.exclusive && path.endsWith('new-topic.md') && !racedTopic) {
          racedTopic = true
          files.set(path, '# Created concurrently\n')
          return false
        }
        if (opts?.exclusive && path.endsWith('MEMORY.md') && path.includes('dept-race') && !racedDept) {
          racedDept = true
          files.set(path, '- Created concurrently\n')
          return false
        }
        if (opts?.exclusive && files.has(path)) {
          return false
        }
        files.set(path, text)
        return true
      },
      replaceText: async () => true
    }

    const topicRes = await writeZtcSharedTopicChecked(
      'new-topic.md',
      '# My new topic\n',
      getDiskBaselineSignature(''),
      racingFs,
      botsRoot
    )
    expect(topicRes).toEqual({
      ok: false,
      conflict: true,
      content: '# Created concurrently\n',
      signature: getDiskBaselineSignature('# Created concurrently\n')
    })

    const deptRes = await writePelagoDepartmentMemoryChecked(
      'dept-race',
      '- My dept memory\n',
      getDiskBaselineSignature(''),
      racingFs,
      botsRoot
    )
    expect(deptRes).toEqual({
      ok: false,
      conflict: true,
      text: '- Created concurrently\n',
      signature: getDiskBaselineSignature('- Created concurrently\n')
    })
  })
})
