// RPC handler tests for CAS signatures and conflict responses across topic, dept memory, groupMeta, and fact edit.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getDiskBaselineSignature } from '../../../../shared/file-write/disk-baseline-signature'
import type * as BotHomeModule from '../../../bots/bot-home'
import { PelagoOrgStore } from '../../../bots/pelago-org/pelago-org-store'

const state = vi.hoisted(() => ({ botsRoot: '' }))

vi.mock('../../../bots/bot-home', async (importOriginal) => {
  const actual = await importOriginal<typeof BotHomeModule>()
  return {
    ...actual,
    botsRootFolder: () => state.botsRoot
  }
})
vi.mock('../../../bots/pelago-org/pelago-governance-runtime-auth', () => ({
  authorizePelagoGovernance: vi.fn(async () => ({
    verdict: 'allow',
    actorKind: 'owner',
    actorBot: null,
    authorizedByBotId: null,
    delegationId: null
  })),
  isLocalHumanCliCaller: () => true,
  resolveCallerBotFromRpc: () => ({ isAgent: false, callerBot: null, verifiedSessionId: null })
}))

import { createBotMemoryRecord } from '../../../bots/bot-memory-record'
import { localBotHomeFilesystem } from '../../../bots/bot-home'
import { PELAGO_DEPARTMENT_AUX_METHODS } from './pelago-department-aux-methods'
import { ZTC_BOTS_SHARED_MEMORY_METHODS } from './ztc-bots-shared-memory'
import { ZTC_BOTS_SHARED_TOPIC_METHODS } from './ztc-bots-shared-topics'

const tempDirs: string[] = []
let orgStore: PelagoOrgStore

beforeEach(() => {
  state.botsRoot = mkdtempSync(join(tmpdir(), 'pelago-rpc-cas-'))
  tempDirs.push(state.botsRoot)
  orgStore = PelagoOrgStore.open(':memory:')
})

afterEach(() => {
  orgStore.dispose()
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function findMethod(
  list: readonly { name: string; handler: (params: never, ctx: never) => Promise<unknown> }[],
  name: string
) {
  const method = list.find((entry) => entry.name === name)
  if (!method) {
    throw new Error(`RPC method not found: ${name}`)
  }
  return method
}

function makeContext() {
  const historyDb = {
    append: () => undefined,
    list: () => [],
    get: () => null,
    markUndone: () => undefined
  }
  return {
    runtime: {
      bots: {
        enabled: () => false,
        assertEnabled: () => undefined,
        list: () => [],
        memory: createBotMemoryRecord(localBotHomeFilesystem, historyDb as never)
      },
      pelagoArtifacts: {
        unlinkMemoryProvenance: vi.fn(async () => false)
      },
      pelagoOrg: {
        getDepartment: async (id: string) => orgStore.getDepartment(id),
        listDepartments: async () => orgStore.listDepartments(),
        getGroupMeta: async (id: string) => orgStore.getGroupMeta(id),
        upsertGroupMeta: async (input: Parameters<PelagoOrgStore['upsertGroupMeta']>[0]) =>
          orgStore.upsertGroupMeta(input),
        upsertGroupMetaWithPurposePrecondition: async (
          input: Parameters<PelagoOrgStore['upsertGroupMetaWithPurposePrecondition']>[0],
          expectedSig: string
        ) => orgStore.upsertGroupMetaWithPurposePrecondition(input, expectedSig),
        recordAudit: async (input: Parameters<PelagoOrgStore['appendAudit']>[0]) =>
          orgStore.appendAudit(input)
      },
      notifyBotsChanged: vi.fn()
    }
  } as never
}

describe('RPC CAS conflict contracts', () => {
  it('enforces expectedSignature on bots.shared.topic.read and bots.shared.topic.write', async () => {
    const readTopic = findMethod(ZTC_BOTS_SHARED_TOPIC_METHODS, 'bots.shared.topic.read')
    const writeTopic = findMethod(ZTC_BOTS_SHARED_TOPIC_METHODS, 'bots.shared.topic.write')
    const ctx = makeContext()

    const initial = (await readTopic.handler({ name: 'guide.md' } as never, ctx)) as {
      content: string | null
      signature: string
    }
    expect(initial.signature).toBe(getDiskBaselineSignature(''))

    const saved = (await writeTopic.handler(
      { name: 'guide.md', content: '# V1', expectedSignature: initial.signature } as never,
      ctx
    )) as { ok: true; saved: string; signature: string }
    expect(saved).toEqual({ ok: true, saved: 'guide.md', signature: getDiskBaselineSignature('# V1') })

    const conflict = await writeTopic.handler(
      { name: 'guide.md', content: '# Stale', expectedSignature: initial.signature } as never,
      ctx
    )
    expect(conflict).toEqual({
      ok: false,
      conflict: true,
      content: '# V1',
      signature: getDiskBaselineSignature('# V1')
    })
  })

  it('enforces expectedSignature on bots.org.departments.memory.get and .save', async () => {
    const dept = orgStore.upsertDepartment({ deptId: 'dept-core', name: 'Core' })
    const getMem = findMethod(PELAGO_DEPARTMENT_AUX_METHODS, 'bots.org.departments.memory.get')
    const saveMem = findMethod(PELAGO_DEPARTMENT_AUX_METHODS, 'bots.org.departments.memory.save')
    const ctx = makeContext()

    const initial = (await getMem.handler({ deptId: dept.deptId } as never, ctx)) as {
      text: string
      signature: string
    }
    expect(initial.signature).toBe(getDiskBaselineSignature(''))

    const saved = await saveMem.handler(
      { deptId: dept.deptId, text: '- Line 1\n', expectedSignature: initial.signature } as never,
      ctx
    )
    expect(saved).toEqual({
      ok: true,
      deptId: dept.deptId,
      text: '- Line 1\n',
      signature: getDiskBaselineSignature('- Line 1\n')
    })

    const conflict = await saveMem.handler(
      { deptId: dept.deptId, text: '- Stale\n', expectedSignature: initial.signature } as never,
      ctx
    )
    expect(conflict).toEqual({
      ok: false,
      conflict: true,
      deptId: dept.deptId,
      text: '- Line 1\n',
      signature: getDiskBaselineSignature('- Line 1\n')
    })
  })

  it('enforces expectedPurposeSignature on bots.org.groupMeta.set and structured conflict on bots.shared.memory.edit', async () => {
    const setMeta = findMethod(PELAGO_DEPARTMENT_AUX_METHODS, 'bots.org.groupMeta.set')
    const editFact = findMethod(ZTC_BOTS_SHARED_MEMORY_METHODS, 'bots.shared.memory.edit')
    const ctx = makeContext()

    const first = (await setMeta.handler(
      {
        groupId: 'grp-alpha',
        purpose: 'Rule A',
        expectedPurposeSignature: getDiskBaselineSignature('')
      } as never,
      ctx
    )) as { ok: true; purposeSignature: string }
    expect(first.ok).toBe(true)
    expect(first.purposeSignature).toBe(getDiskBaselineSignature('Rule A'))

    const metaConflict = await setMeta.handler(
      {
        groupId: 'grp-alpha',
        purpose: 'Stale Rule',
        expectedPurposeSignature: getDiskBaselineSignature('')
      } as never,
      ctx
    )
    expect(metaConflict).toEqual({
      ok: false,
      conflict: true,
      groupMeta: expect.objectContaining({ groupId: 'grp-alpha', purpose: 'Rule A' }),
      purposeSignature: getDiskBaselineSignature('Rule A')
    })

    const factConflict = await editFact.handler(
      { fact: 'Missing original fact', text: 'Updated text' } as never,
      ctx
    )
    expect(factConflict).toEqual({
      ok: false,
      conflict: true,
      reason: 'fact_missing_or_changed'
    })
  })
})
