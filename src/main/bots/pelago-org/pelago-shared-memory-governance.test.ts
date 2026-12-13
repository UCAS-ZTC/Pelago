// Unit tests for owner-approved shared memory & topic governance proposal execution.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { isValidZtcSharedTopicName } from '../../../shared/ztc-bots/ztc-shared-bot-contract'
import { applyApprovedSharedMemoryProposal } from './pelago-shared-memory-governance'
import {
  deleteZtcSharedTopic,
  readZtcSharedTopic,
  writeZtcSharedTopic
} from '../ztc-shared/ztc-shared-bot-store'

const tempDirs: string[] = []
afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('Pelago Shared Memory & Topic Governance Proposal Executor', () => {
  it('executes approved forget, undo, and provenance link proposals and rejects invalid payloads', async () => {
    const forgetMock = vi.fn(async () => true)
    const undoMock = vi.fn(async () => true)
    const unlinkMock = vi.fn(async () => true)
    const linkMock = vi.fn(async (input: Record<string, unknown>) => ({
      ...input,
      factHash: 'abc',
      updatedAt: 1
    }))

    const changeMock = vi.fn(async (_botId, _folder, _by, fn) => {
      fn('')
    })
    const fakeRuntime = {
      bots: {
        assertEnabled: () => undefined,
        memory: {
          forget: forgetMock,
          undo: undoMock,
          change: changeMock
        }
      },
      pelagoArtifacts: {
        get: vi.fn(async () => ({ artifactId: 'part_1234abcd', spans: [{ spanId: 'sp_1' }] })),
        unlinkMemoryProvenance: unlinkMock,
        linkMemoryProvenance: linkMock
      }
    } as never

    // H4 regression: op:'add' executes governed shared memory fact append + optional provenance link
    const addRes = await applyApprovedSharedMemoryProposal(
      fakeRuntime,
      'shared_memory.edit',
      '_shared/MEMORY.md',
      {
        op: 'add',
        text: 'Release freeze is Fridays',
        evidence: { artifactId: 'part_1234abcd', spanIds: ['sp_1'] }
      }
    )
    expect(changeMock).toHaveBeenCalledTimes(1)
    expect(linkMock).toHaveBeenCalledWith({
      scopeKey: 'shared',
      factText: 'Release freeze is Fridays',
      artifactId: 'part_1234abcd',
      spanIds: ['sp_1']
    })
    expect(JSON.parse(addRes.afterJson!)).toMatchObject({ text: 'Release freeze is Fridays' })

    const forgotRes = await applyApprovedSharedMemoryProposal(
      fakeRuntime,
      'shared_memory.edit',
      '_shared/MEMORY.md',
      { op: 'forget', fact: 'Legacy rule' }
    )
    expect(forgetMock).toHaveBeenCalledTimes(1)
    expect(unlinkMock).toHaveBeenCalledWith('shared', 'Legacy rule')
    expect(JSON.parse(forgotRes.afterJson!)).toMatchObject({ forgot: true, fact: 'Legacy rule' })

    const undoRes = await applyApprovedSharedMemoryProposal(
      fakeRuntime,
      'shared_memory.undo',
      '_shared/MEMORY.md',
      { id: 'hist_1' }
    )
    expect(undoMock).toHaveBeenCalledTimes(1)
    expect(JSON.parse(undoRes.afterJson!)).toMatchObject({ undone: true, id: 'hist_1' })

    const linkRes = await applyApprovedSharedMemoryProposal(
      fakeRuntime,
      'shared_memory.edit',
      '_shared/MEMORY.md',
      { op: 'link_provenance', artifactId: 'part_1234abcd', factText: 'Q4 ARR $18M' }
    )
    expect(linkMock).toHaveBeenCalledWith({
      scopeKey: 'shared',
      factText: 'Q4 ARR $18M',
      artifactId: 'part_1234abcd',
      spanIds: undefined
    })
    expect(linkRes.afterJson).toContain('part_1234abcd')

    await expect(
      applyApprovedSharedMemoryProposal(fakeRuntime, 'shared_memory.edit', '_shared/MEMORY.md', {
        op: 'topic_write',
        name: '../escape.md',
        content: 'bad'
      })
    ).rejects.toThrow(/Invalid topic filename/i)
  })

  it('creates, reads, and safely deletes shared topic files on disk', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pelago-topics-'))
    tempDirs.push(dir)
    await writeZtcSharedTopic('architecture.md', '# Architecture\nLocal-first.', undefined, dir)
    expect(await readZtcSharedTopic('architecture.md', undefined, dir)).toBe(
      '# Architecture\nLocal-first.'
    )
    expect(await deleteZtcSharedTopic('architecture.md', dir)).toEqual({ deleted: true })
    expect(await deleteZtcSharedTopic('architecture.md', dir)).toEqual({ deleted: false })
    expect(await readZtcSharedTopic('architecture.md', undefined, dir)).toBeNull()
    await expect(deleteZtcSharedTopic('../bad.md', dir)).rejects.toThrow(/Invalid shared memory/i)

    // M1 regression: reject Windows reserved device names regardless of case
    for (const bad of ['con.md', 'NUL.md', 'prn.md', 'com1.md', 'LPT9.md']) {
      expect(isValidZtcSharedTopicName(bad)).toBe(false)
      await expect(writeZtcSharedTopic(bad, 'nope', undefined, dir)).rejects.toThrow(
        /Invalid shared memory/i
      )
    }
  })
})
