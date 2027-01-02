// Forgetting a fact: one rule for the company's memory and a department's, from the command line to the file, also when
// the owner approves it later. Real files, real history, real proposals; only who asks is given.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PELAGO_DEPARTMENT_HANDLERS } from '../../../cli/bots/pelago-departments'
import { ZTC_BOT_SHARED_MEMORY_HANDLERS } from '../../../cli/bots/ztc-shared-memory'
import { ZTC_SHARED_MEMORY_BOT_ID } from '../../../shared/ztc-bots/ztc-shared-bot-contract'
import type * as BotHomeModule from '../bot-home'

const state = vi.hoisted(() => ({ botsRoot: '', verdict: 'allow' as 'allow' | 'propose' }))
vi.mock('../bot-home', async (original) => ({
  ...(await original<typeof BotHomeModule>()),
  botsRootFolder: () => state.botsRoot
}))
vi.mock('./pelago-governance-runtime-auth', async (original) => ({
  ...(await original<object>()),
  authorizePelagoGovernance: vi.fn(async () => ({
    verdict: state.verdict,
    actorKind: 'bot',
    actorBot: { id: 'chief', name: 'Chief' },
    authorizedByBotId: null,
    delegationId: null
  }))
}))

import { localBotHomeFilesystem } from '../bot-home'
import { botMemoryHistoryFiles, createBotMemoryHistory } from '../bot-memory-history'
import { createBotMemoryRecord } from '../bot-memory-record'
import { closeSharedBrainDerivedMemoryIndexes } from '../memory-index/shared-memory-derived-index'
import { PELAGO_DEPARTMENT_METHODS } from '../../runtime/rpc/methods/pelago-department-methods'
import { ZTC_BOTS_SHARED_MEMORY_METHODS } from '../../runtime/rpc/methods/ztc-bots-shared-memory'
import { eraseRpcMethods } from '../../runtime/rpc/core'
import { inProcessPelagoOrg } from './pelago-org-ops'
import { PelagoOrgStore } from './pelago-org-store'
import { decideAndApplyPelagoProposal } from './pelago-proposal-decision'

const START = [
  '# Memory',
  '',
  '- 2026-12-20 折纸机版本为 V3',
  '- [2026-12-21] 折纸机由小王负责 · from: Ada',
  '- 2026-12-22 周会在星期四',
  '- 2026-12-23 周会',
  ''
].join('\n')

let store: PelagoOrgStore
let memory: ReturnType<typeof createBotMemoryRecord>
let unlinked: string[]

beforeEach(() => {
  state.botsRoot = mkdtempSync(join(tmpdir(), 'pelago-forget-'))
  state.verdict = 'allow'
  for (const folder of ['_shared', join('_departments', 'core')]) {
    mkdirSync(join(state.botsRoot, folder), { recursive: true })
    writeFileSync(join(state.botsRoot, folder, 'MEMORY.md'), START)
  }
  store = PelagoOrgStore.open(':memory:')
  store.upsertDepartment({ deptId: 'core', name: 'Core' })
  memory = createBotMemoryRecord(localBotHomeFilesystem, createBotMemoryHistory(botMemoryHistoryFiles(() => join(state.botsRoot, 'history'))))
  unlinked = []
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(async () => {
  await memory.historySettled()
  closeSharedBrainDerivedMemoryIndexes()
  store.dispose()
  vi.restoreAllMocks()
  rmSync(state.botsRoot, { recursive: true, force: true })
})

function runtime(): never {
  const org = inProcessPelagoOrg(() => store)
  return {
    bots: { enabled: () => false, assertEnabled: () => {}, list: () => [], memory },
    notifyBotsChanged: () => {},
    pelagoArtifacts: {
      listMemoryProvenance: async () => [],
      unlinkMemoryProvenance: async (_scope: string, text: string) => {
        unlinked.push(text)
        return true
      }
    },
    pelagoOrg: {
      ...org,
      decideProposalWithScreenAskId: undefined,
      decideProposal: async (id: string, decision: 'approved' | 'rejected') => store.decideProposal(id, decision),
      notifyProposalDecided: () => {},
      recordAudit: async (input: Parameters<PelagoOrgStore['appendAudit']>[0]) => store.appendAudit(input)
    }
  } as never
}

const methods = eraseRpcMethods([...PELAGO_DEPARTMENT_METHODS, ...ZTC_BOTS_SHARED_MEMORY_METHODS])
const client = {
  isRemote: false,
  call: async (name: string, params: Record<string, unknown>) => {
    if (name === 'bots.org.state') {
      return { result: { departments: store.listDepartments(), departmentTree: { roots: [], unassignedBotIds: [] } } }
    }
    const method = methods.find((entry) => entry.name === name)
    if (!method) {
      throw new Error(`No such host method: ${name}`)
    }
    const context = { runtime: runtime(), caller: { kind: 'desktop' } } as never
    return { result: await method.handler(method.params!.parse(params), context) }
  }
} as never

const places = {
  shared: {
    file: join('_shared', 'MEMORY.md'),
    forget: (fact: string) =>
      ZTC_BOT_SHARED_MEMORY_HANDLERS['bot shared-memory forget']!({ flags: new Map([['fact', fact]]), client, cwd: '/', json: false })
  },
  department: {
    file: join('_departments', 'core', 'MEMORY.md'),
    forget: (fact: string) =>
      PELAGO_DEPARTMENT_HANDLERS['bot dept memory-forget']!({ flags: new Map([['dept', 'Core'], ['fact', fact]]), client, cwd: '/', json: false })
  }
}
const without = (line: string) => START.split('\n').filter((entry) => !entry.includes(line)).join('\n')

describe.each(['shared', 'department'] as const)('forgetting in %s memory', (name) => {
  const { file, forget } = places[name]
  const read = () => readFileSync(join(state.botsRoot, file), 'utf8')

  it('takes the whole fact first, also where it is part of another one', async () => {
    await forget('周会')
    expect(read()).toBe(without('2026-12-23 周会'))
  })

  it('takes a part that fits only one fact', async () => {
    await forget('由小王负责')
    expect(read()).toBe(without('由小王负责'))
  })

  it('takes a line as it stands there, with its date and source', async () => {
    await forget('- [2026-12-21] 折纸机由小王负责 · from: Ada')
    expect(read()).toBe(without('由小王负责'))
  })

  it('takes nothing when a part fits several, and lists them', async () => {
    await expect(forget('折纸机')).rejects.toThrow(
      /fits 2 facts[\s\S]*Nothing was forgotten[\s\S]*2026-12-20 折纸机版本为 V3[\s\S]*\[2026-12-21\] 折纸机由小王负责/
    )
    expect(read()).toBe(START)
  })

  it('takes nothing for one character, or for what nobody noted', async () => {
    await expect(forget('王')).rejects.toThrow(/too short/)
    await expect(forget('火星')).rejects.toMatchObject({ code: 'invalid_argument' })
    expect(read()).toBe(START)
  })

  it('asks with the whole line, and the approval takes that line alone', async () => {
    state.verdict = 'propose'
    await expect(forget('折纸机')).rejects.toThrow(/fits 2 facts/)
    expect(store.listProposals('pending')).toEqual([])

    await forget('版本为')
    const [sheet] = store.listProposals('pending')
    expect(sheet!.summary).toContain('2026-12-20 折纸机版本为 V3')
    expect(JSON.parse(sheet!.payloadJson)).toMatchObject({ op: 'forget', fact: '2026-12-20 折纸机版本为 V3', text: '2026-12-20 折纸机版本为 V3' })
    expect(read()).toBe(START)

    // Meanwhile somebody noted more, and the asked line is part of it.
    const later = START.replace('- 2026-12-20', '- 2027-01-01 折纸机版本为 V3，V4 在测试\n- 2026-12-20')
    writeFileSync(join(state.botsRoot, file), later)
    expect((await decideAndApplyPelagoProposal(runtime(), { proposalId: sheet!.proposalId, decision: 'approved' })).ok).toBe(true)
    expect(read()).toBe(later.replace('- 2026-12-20 折纸机版本为 V3\n', ''))
  })

  it('leaves the file alone when the approved line was changed since', async () => {
    state.verdict = 'propose'
    await forget('版本为')
    const [sheet] = store.listProposals('pending')
    const changed = START.replace('V3', 'V3.1')
    writeFileSync(join(state.botsRoot, file), changed)
    await decideAndApplyPelagoProposal(runtime(), { proposalId: sheet!.proposalId, decision: 'approved' })
    expect(read()).toBe(changed)
  })
})

describe('what goes with it', () => {
  it('a shared fact loses its evidence and can be put back', async () => {
    await places.shared.forget('版本为')
    expect(unlinked).toEqual(['折纸机版本为 V3'])
    const [row] = await memory.history(ZTC_SHARED_MEMORY_BOT_ID)
    expect(row?.undoable).toBe(true)
  })

  it('a click on a row that is gone takes no other row in its place', async () => {
    const method = ZTC_BOTS_SHARED_MEMORY_METHODS.find((entry) => entry.name === 'bots.shared.memory.forget')!
    const click = (fact: string) => method.handler({ fact } as never, { runtime: runtime(), caller: { kind: 'desktop' } } as never)
    expect(await click('由小王负责')).toMatchObject({ forgot: false })
    expect(readFileSync(join(state.botsRoot, places.shared.file), 'utf8')).toBe(START)
  })
})
