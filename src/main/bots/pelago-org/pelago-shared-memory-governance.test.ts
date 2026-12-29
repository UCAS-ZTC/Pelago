// Unit tests for owner-approved shared memory & topic governance proposal execution.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { isValidZtcSharedTopicName } from '../../../shared/ztc-bots/ztc-shared-bot-contract'
import { applyApprovedSharedMemoryProposal } from './pelago-shared-memory-governance'
import { writeNotesToSharedMemory } from './pelago-shared-memory-notes'
import { rollbackSharedMemoryAudit } from './pelago-shared-memory-rollback'
import { createBotMemoryRecord } from '../bot-memory-record'
import { localBotHomeFilesystem } from '../bot-home'
import {
  deleteZtcSharedTopic,
  ensureZtcSharedBotFolder,
  readZtcSharedSnapshot,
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
    expect(JSON.parse(linkRes.afterJson!)).toMatchObject({
      provenance: { scopeKey: 'shared', factText: 'Q4 ARR $18M' }
    })

    await expect(
      applyApprovedSharedMemoryProposal(fakeRuntime, 'shared_memory.edit', '_shared/MEMORY.md', {
        op: 'topic_write',
        name: '../escape.md',
        content: 'bad'
      })
    ).rejects.toThrow(/Invalid topic filename/i)
  })

  it('saves the notes of one sheet in one write, or none of them', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pelago-notes-'))
    tempDirs.push(dir)
    const record = createBotMemoryRecord(localBotHomeFilesystem)
    const change = vi.fn(record.change)
    const save = (...notes: [text: string, sourceLabel?: string][]) =>
      writeNotesToSharedMemory(
        { change },
        notes.map(([text, sourceLabel]) => ({ text, sourceLabel: sourceLabel ?? null })),
        dir
      )
    const read = async () => (await readZtcSharedSnapshot(undefined, dir)).memory
    await ensureZtcSharedBotFolder(undefined, dir)
    const start = await read()

    await expect(save(['Ship on Mondays'], ['-'])).rejects.toThrow()
    expect(await read()).toBe(start)

    change.mockClear()
    await save(['Ship on Mondays', 'Ops'], ['Use the short logo'])
    expect(change).toHaveBeenCalledTimes(1)
    const text = await read()
    expect(text).toContain('Ship on Mondays \u00b7 from: Ops')
    expect(text).toContain('Use the short logo')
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

  it('rolls back shared MEMORY.md edits, shared topics, and provenance links while rejecting tampered paths', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pelago-rollback-'))
    tempDirs.push(dir)
    const memoryRecord = createBotMemoryRecord(localBotHomeFilesystem)
    const unlinkMock = vi.fn(async () => true)
    const fakeRuntime = {
      bots: {
        assertEnabled: () => undefined,
        memory: memoryRecord
      },
      pelagoArtifacts: {
        unlinkMemoryProvenance: unlinkMock
      }
    } as never

    await ensureZtcSharedBotFolder(undefined, dir)
    const initial = await readZtcSharedSnapshot(undefined, dir)
    const customBefore =
      '# Custom Shared Memory Header\n\n<!-- keep comment -->\n- Release freeze is Fridays · from: Ops (2026-12-12)\n'
    await memoryRecord.restoreExact(
      '_shared',
      join(dir, '_shared'),
      { kind: 'owner' },
      customBefore
    )
    const mutatedMemory =
      '# Rewritten Header\n- Release freeze is Fridays · from: Mutated (2026-12-13)\n- Temporary bad fact\n'
    await memoryRecord.restoreExact(
      '_shared',
      join(dir, '_shared'),
      { kind: 'owner' },
      mutatedMemory
    )
    expect((await readZtcSharedSnapshot(undefined, dir)).memory).toContain('Temporary bad fact')

    const baseAudit = {
      auditId: 'aud_mem_1',
      createdAt: 1,
      actorKind: 'bot' as const,
      actorBotId: 'bot-1',
      actorBotName: 'Analyst',
      authorizedByBotId: null,
      delegationId: null,
      proposalId: null,
      action: 'shared_memory.edit' as const,
      targetId: '_shared/MEMORY.md',
      summary: 'Added temp fact',
      reason: null,
      beforeJson: JSON.stringify({ memory: customBefore }),
      afterJson: JSON.stringify({
        memory: mutatedMemory,
        provenance: {
          scopeKey: 'shared',
          factText: 'Already present fact',
          artifactId: 'part_1234abcd'
        }
      }),
      rolledBackAt: null
    }
    await rollbackSharedMemoryAudit(fakeRuntime, baseAudit, { memory: customBefore }, dir)
    const restored = await readZtcSharedSnapshot(undefined, dir)
    // Lossless restore: exact header, HTML comment, provenance tag, and timestamp are all restored verbatim.
    expect(restored.memory).toBe(customBefore)
    expect(unlinkMock).toHaveBeenCalledWith('shared', 'Temporary bad fact')
    expect(unlinkMock).toHaveBeenCalledWith('shared', 'Already present fact')
    void initial

    // Topic rollback: restore prior content, then delete when before.content === null
    await writeZtcSharedTopic('runbook.md', '# New Runbook', undefined, dir)
    await rollbackSharedMemoryAudit(
      fakeRuntime,
      { ...baseAudit, targetId: '_shared/memory/runbook.md' },
      { name: 'runbook.md', content: '# Old Runbook' },
      dir
    )
    expect(await readZtcSharedTopic('runbook.md', undefined, dir)).toBe('# Old Runbook')

    await rollbackSharedMemoryAudit(
      fakeRuntime,
      { ...baseAudit, targetId: '_shared/memory/runbook.md' },
      { name: 'runbook.md', content: null },
      dir
    )
    expect(await readZtcSharedTopic('runbook.md', undefined, dir)).toBeNull()

    // Provenance-link rollback
    unlinkMock.mockClear()
    await rollbackSharedMemoryAudit(
      fakeRuntime,
      {
        ...baseAudit,
        beforeJson: null,
        afterJson: JSON.stringify({
          provenance: { scopeKey: 'shared', factText: 'Q4 ARR $18M', artifactId: 'part_1234abcd' }
        })
      },
      {},
      dir
    )
    expect(unlinkMock).toHaveBeenCalledWith('shared', 'Q4 ARR $18M')

    // Reject path traversal & Windows reserved names inside tampered beforeJson
    await expect(
      rollbackSharedMemoryAudit(fakeRuntime, baseAudit, { name: '../evil.md', content: 'x' }, dir)
    ).rejects.toThrow(/Invalid shared topic name/i)
    await expect(
      rollbackSharedMemoryAudit(fakeRuntime, baseAudit, { name: 'NUL.md', content: 'x' }, dir)
    ).rejects.toThrow(/Invalid shared topic name/i)
    await expect(
      rollbackSharedMemoryAudit(
        fakeRuntime,
        { ...baseAudit, beforeJson: null, afterJson: null },
        {},
        dir
      )
    ).rejects.toThrow(/No previous shared memory snapshot/i)
  })

  it('preserves concurrent memory additions and restores snapshotted provenance when rolling back a forget audit (P1-25b)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pelago-rollback-merge-'))
    tempDirs.push(dir)
    const memoryRecord = createBotMemoryRecord(localBotHomeFilesystem)
    const unlinkMock = vi.fn(async () => true)
    const linkMock = vi.fn(async (input: Record<string, unknown>) => ({
      ...input,
      factHash: 'restored-hash',
      updatedAt: 2
    }))
    const fakeRuntime = {
      bots: {
        assertEnabled: () => undefined,
        memory: memoryRecord
      },
      pelagoArtifacts: {
        unlinkMemoryProvenance: unlinkMock,
        linkMemoryProvenance: linkMock
      }
    } as never

    await ensureZtcSharedBotFolder(undefined, dir)
    const beforeForget = '# Shared Memory\n\n- 2026-12-10 Q3 revenue target is $10M\n- 2026-12-11 Deploy on Tuesdays\n'
    const afterForget = '# Shared Memory\n\n- 2026-12-11 Deploy on Tuesdays\n'
    const afterConcurrentAdd =
      '# Shared Memory\n\n- 2026-12-12 Brand new concurrent fact from Ops\n- 2026-12-11 Deploy on Tuesdays\n'

    await memoryRecord.restoreExact('_shared', join(dir, '_shared'), { kind: 'owner' }, afterConcurrentAdd)

    const forgetAudit = {
      auditId: 'aud_forget_1',
      createdAt: 10,
      actorKind: 'bot' as const,
      actorBotId: 'bot-1',
      actorBotName: 'Chief',
      authorizedByBotId: null,
      delegationId: null,
      proposalId: null,
      action: 'shared_memory.edit' as const,
      targetId: '_shared/MEMORY.md',
      summary: 'Forgot revenue target',
      reason: null,
      beforeJson: JSON.stringify({
        memory: beforeForget,
        provenance: [
          {
            factText: 'Q3 revenue target is $10M',
            artifactId: 'part_abc12345',
            spanIds: ['sp_9']
          }
        ]
      }),
      afterJson: JSON.stringify({ forgot: true, fact: 'Q3 revenue target is $10M', memory: afterForget }),
      rolledBackAt: null
    }

    await rollbackSharedMemoryAudit(
      fakeRuntime,
      forgetAudit,
      JSON.parse(forgetAudit.beforeJson) as Record<string, unknown>,
      dir
    )
    const restored = (await readZtcSharedSnapshot(undefined, dir)).memory
    // Both the forgotten fact AND the concurrent later addition must coexist!
    expect(restored).toContain('Q3 revenue target is $10M')
    expect(restored).toContain('Brand new concurrent fact from Ops')
    expect(restored).toContain('Deploy on Tuesdays')
    // Provenance for the concurrent addition must NOT be unlinked!
    expect(unlinkMock).not.toHaveBeenCalledWith('shared', 'Brand new concurrent fact from Ops')
    // Provenance for the forgotten fact MUST be restored!
    expect(linkMock).toHaveBeenCalledWith({
      scopeKey: 'shared',
      factText: 'Q3 revenue target is $10M',
      artifactId: 'part_abc12345',
      spanIds: ['sp_9']
    })
  })
})
