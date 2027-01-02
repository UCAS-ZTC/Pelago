// A department memory request approved later must not undo what was saved in between.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addBotMemoryFact } from '../../../shared/bot-memory-lines'
import { getDiskBaselineSignature } from '../../../shared/file-write/disk-baseline-signature'
import type * as BotHomeModule from '../bot-home'

const state = vi.hoisted(() => ({ botsRoot: '' }))

vi.mock('../bot-home', async (importOriginal) => ({
  ...(await importOriginal<typeof BotHomeModule>()),
  botsRootFolder: () => state.botsRoot
}))
vi.mock('./pelago-governance-runtime-auth', () => ({
  authorizePelagoGovernance: vi.fn(async () => ({
    verdict: 'propose',
    actorKind: 'bot',
    actorBot: { id: 'fe', name: 'Frontend' },
    authorizedByBotId: null,
    delegationId: null
  }))
}))

import { PELAGO_DEPARTMENT_AUX_METHODS } from '../../runtime/rpc/methods/pelago-department-aux-methods'
import { readPelagoDepartmentMemory, writePelagoDepartmentMemory } from './pelago-department-memory'
import { inProcessPelagoOrg } from './pelago-org-ops'
import { PelagoOrgStore } from './pelago-org-store'
import { decideAndApplyPelagoProposal } from './pelago-proposal-decision'

const DEPT = 'dept-core'
const START = '# Core\n\n- 2026-11-01 Ship on Mondays.\n'
let store: PelagoOrgStore

beforeEach(async () => {
  state.botsRoot = mkdtempSync(join(tmpdir(), 'pelago-dept-proposal-'))
  store = PelagoOrgStore.open(':memory:')
  store.upsertDepartment({ deptId: DEPT, name: 'Core' })
  await writePelagoDepartmentMemory(DEPT, START)
})

afterEach(() => {
  store.dispose()
  rmSync(state.botsRoot, { recursive: true, force: true })
})

function makeRuntime(): never {
  const org = inProcessPelagoOrg(() => store)
  return {
    bots: { enabled: () => false, list: () => [] },
    notifyBotsChanged: vi.fn(),
    pelagoOrg: {
      ...org,
      decideProposalWithScreenAskId: undefined,
      decideProposal: async (id: string, decision: 'approved' | 'rejected') =>
        store.decideProposal(id, decision),
      notifyProposalDecided: vi.fn(),
      recordAudit: async (input: Parameters<PelagoOrgStore['appendAudit']>[0]) =>
        store.appendAudit(input)
    }
  } as never
}

async function propose(text: string, expectedSignature?: string): Promise<string> {
  const save = PELAGO_DEPARTMENT_AUX_METHODS.find(
    (method) => method.name === 'bots.org.departments.memory.save'
  )!
  const queued = (await save.handler(
    { deptId: DEPT, text, ...(expectedSignature ? { expectedSignature } : {}) } as never,
    { runtime: makeRuntime() } as never
  )) as { proposal: { proposalId: string } }
  return queued.proposal.proposalId
}

const queueRaw = (payload: unknown): string =>
  store.createProposal({
    actorBotId: 'fe',
    actorBotName: 'Frontend',
    authorizedByBotId: null,
    delegationId: null,
    action: 'department.memory.set',
    targetId: DEPT,
    summary: 'Update department MEMORY.md for "Core"',
    reason: null,
    payloadJson: JSON.stringify(payload)
  }).proposalId

const decide = (proposalId: string, decision: 'approved' | 'rejected' = 'approved') =>
  decideAndApplyPelagoProposal(makeRuntime(), { proposalId, decision })

describe('department memory requests', () => {
  it('approving an addition keeps what was saved after it was requested', async () => {
    const id = await propose(
      addBotMemoryFact(START, 'Review with two people.', '2026-12-01'),
      getDiskBaselineSignature(START)
    )
    await writePelagoDepartmentMemory(DEPT, `${START}- 2026-12-02 Owner note.\n`)

    expect((await decide(id)).ok).toBe(true)
    const text = await readPelagoDepartmentMemory(DEPT)
    expect(text).toContain('Owner note.')
    expect(text).toContain('Ship on Mondays.')
    expect(text).toContain('Review with two people.')
  })

  it('adds a fact that is only part of a longer known line, and not one already stated', async () => {
    const partial = await propose(`${START}- Ship\n`)
    await decide(partial)
    expect(await readPelagoDepartmentMemory(DEPT)).toMatch(/\n- \d{4}-\d{2}-\d{2} Ship\n$/)

    const known = queueRaw({ deptId: DEPT, op: 'append', text: 'ship on mondays.' })
    const before = await readPelagoDepartmentMemory(DEPT)
    await decide(known)
    expect(await readPelagoDepartmentMemory(DEPT)).toBe(before)
  })

  it('refuses a replacement once the file changed, and it can still be rejected', async () => {
    const id = await propose('# Core\n')
    const newer = `${START}- 2026-12-02 Owner note.\n`
    await writePelagoDepartmentMemory(DEPT, newer)

    await expect(decide(id)).rejects.toThrow('changed after this request was made')
    expect(await readPelagoDepartmentMemory(DEPT)).toBe(newer)
    expect(store.getProposal(id)?.status).toBe('pending')
    expect((await decide(id, 'rejected')).ok).toBe(true)
  })

  it.each([
    ['several facts', `${START}- One\n- Two\n`],
    ['a changed fact', START.replace('Mondays', 'Fridays')],
    ['a line in the middle', START.replace('\n\n', '\n\nRules:\n')],
    ['a heading', `${START}## More\n`]
  ])('applies %s as written while the file is unchanged', async (_name, text) => {
    expect((await decide(await propose(text))).ok).toBe(true)
    expect(await readPelagoDepartmentMemory(DEPT)).toBe(text)
  })

  it('refuses to queue an edit of a text that has changed since it was read', async () => {
    await expect(propose('# Core\n', getDiskBaselineSignature('older'))).rejects.toThrow(
      'changed since it was read'
    )
  })

  it('still applies requests queued before this kept a signature', async () => {
    const replaced = queueRaw({ deptId: DEPT, text: '- Whole text\n' })
    expect((await decide(replaced)).ok).toBe(true)
    expect(await readPelagoDepartmentMemory(DEPT)).toBe('- Whole text\n')

    const added = queueRaw({ deptId: DEPT, op: 'append', text: 'Added', sourceLabel: 'Frontend' })
    expect((await decide(added)).ok).toBe(true)
    expect(await readPelagoDepartmentMemory(DEPT)).toMatch(/\n- \d{4}-\d{2}-\d{2} Added \u00b7 from: Frontend\n$/)
  })
})
