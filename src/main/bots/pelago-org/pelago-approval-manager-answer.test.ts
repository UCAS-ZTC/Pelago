// A manager's answer to notes for their department, through the real decision and memory files.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import { memoryNotesFields } from '../../../shared/ztc-bots/pelago-memory-notes'
import type { PelagoGovernancePolicy } from '../../../shared/ztc-bots/pelago-org-schema'
import { parseManagerAnswer } from '../../pelago-direct/pelago-direct-collab-approval-args'
import type * as BotHomeModule from '../bot-home'

const state = vi.hoisted(() => ({ botsRoot: '' }))

vi.mock('../bot-home', async (importOriginal) => ({
  ...(await importOriginal<typeof BotHomeModule>()),
  botsRootFolder: () => state.botsRoot
}))

import { PelagoApprovalDesk } from './pelago-approval-desk'
import { answerApprovalAsManager, type ManagerAnswer } from './pelago-approval-manager-answer'
import { readPelagoDepartmentMemory, writePelagoDepartmentMemory } from './pelago-department-memory'
import { rollbackDepartmentAudit } from './pelago-department-rollback'
import { inProcessPelagoOrg } from './pelago-org-ops'
import { PelagoOrgStore, type PelagoAuditAppendInput } from './pelago-org-store'
import { decideAndApplyPelagoProposal } from './pelago-proposal-decision'
import type { ProposalDecisionExtra } from './pelago-proposal-queries'

const DEPT = 'dept-core'
const START = '# Core\n\n- 2026-11-01 Ship on Mondays.\n'
const NOTES = ['Use the short logo', 'Ask legal about photos', 'Never mail on Sunday'].map(
  (text) => ({ text, sourceLabel: null, reason: null })
)
const bot = (id: string, name: string, org: Record<string, unknown>): Bot =>
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the answer reads only these members.
  ({ id, name, agent: 'pelago-direct', paused: false, org }) as unknown as Bot
const lead = bot('lead', 'Lead', { role: 'lead', managerBotId: 'chief' })
const chief = bot('chief', 'Chief', { role: 'chief' })
let store: PelagoOrgStore
let desk: PelagoApprovalDesk
let policy: PelagoGovernancePolicy
const askOwner = vi.fn()

function openDesk(): PelagoApprovalDesk {
  const org = inProcessPelagoOrg(() => store)
  return new PelagoApprovalDesk({
    store: () => org,
    listBots: () => [chief, lead],
    listDepartments: () => org.listDepartments(),
    readPolicy: async () => policy,
    send: async () => ({ delivered: true }),
    withdraw: async () => undefined,
    isTurnRunning: () => false,
    requestsOfTurn: async () => new Set(),
    askOwner,
    changed: () => undefined
  })
}

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the decision path uses only these members.
const runtime = () =>
  ({
    bots: { enabled: () => false, list: () => [] },
    notifyBotsChanged: vi.fn(),
    pelagoOrg: {
      ...inProcessPelagoOrg(() => store),
      approvals: desk,
      decideProposalWithScreenAskId: undefined,
      decideProposal: async (
        id: string,
        decision: 'approved' | 'rejected',
        note?: string | null,
        options?: { extra?: ProposalDecisionExtra }
      ) => store.decideProposal(id, decision, note, undefined, options?.extra),
      notifyProposalDecided: vi.fn(),
      recordAudit: async (input: PelagoAuditAppendInput) => store.appendAudit(input)
    }
  }) as never

const ask = (approverBotId: string | null = 'lead', authorizedByBotId: string | null = null): string =>
  store.createProposal({
    actorBotId: 'writer',
    actorBotName: 'Writer',
    authorizedByBotId,
    action: 'department.memory.set',
    targetId: DEPT,
    summary: 'Suggest department memory for Core',
    payloadJson: JSON.stringify({ deptId: DEPT, name: 'Core', op: 'append', ...memoryNotesFields(NOTES) }),
    approverBotId
  }).proposalId

const answer = (proposalId: string, over: Partial<ManagerAnswer> = {}) =>
  answerApprovalAsManager(runtime(), lead, { proposalId, decision: 'approve', ...over })

const memory = () => readPelagoDepartmentMemory(DEPT)

beforeEach(async () => {
  state.botsRoot = mkdtempSync(join(tmpdir(), 'pelago-manager-answer-'))
  policy = 'balanced'
  askOwner.mockReset()
  store = PelagoOrgStore.open(':memory:')
  store.upsertDepartment({ deptId: DEPT, name: 'Core', headBotId: 'lead' })
  desk = openDesk()
  await writePelagoDepartmentMemory(DEPT, START)
})

afterEach(() => {
  desk.dispose()
  store.dispose()
  rmSync(state.botsRoot, { recursive: true, force: true })
})

describe('a manager approving notes', () => {
  it('saves all of them as one change, in the name of the manager', async () => {
    const id = ask()
    await expect(answer(id)).resolves.toMatchObject({ ok: true, notes_saved: 3 })
    const text = await memory()
    expect(text).toContain('Ship on Mondays')
    for (const note of NOTES) {
      expect(text.split(note.text)).toHaveLength(2)
    }
    expect(store.getProposal(id)).toMatchObject({ status: 'approved', approverBotId: 'lead' })
    const audits = store.listAudits(10)
    expect(audits).toHaveLength(1)
    expect(audits[0]).toMatchObject({ authorizedByBotId: 'lead' })

    const snapshot = (json: string | null) => JSON.parse(json ?? '{}') as Record<string, unknown>
    await rollbackDepartmentAudit(
      runtime(),
      audits[0]!,
      snapshot(audits[0]!.beforeJson),
      snapshot(audits[0]!.afterJson)
    )
    expect(await memory()).toBe(START)
  })

  it('saves only the notes they keep, counted from 1', async () => {
    const id = ask()
    await expect(answer(id, { keep: [1, 3] })).resolves.toMatchObject({ notes_saved: 2 })
    const text = await memory()
    expect(text).toContain('Use the short logo')
    expect(text).toContain('Never mail on Sunday')
    expect(text).not.toContain('Ask legal about photos')
  })

  it.each([[[]], [[0]], [[4]]])('saves nothing for note numbers that are not on the sheet: %j', async (keep) => {
    const id = ask()
    await expect(answer(id, { keep })).rejects.toThrow('1 to 3')
    expect(store.getProposal(id)?.status).toBe('pending')
    expect(await memory()).toBe(START)
  })
})

describe('a manager who may not or does not want to answer', () => {
  it('cannot answer a request that waits for someone else', async () => {
    for (const other of ['chief-2', null]) {
      await expect(answer(ask(other))).rejects.toThrow('does not wait for you')
    }
    expect(await memory()).toBe(START)
  })

  it('has to say why they reject', async () => {
    const id = ask()
    await expect(answer(id, { decision: 'reject' })).rejects.toThrow('Say in `note` why')
    await answer(id, { decision: 'reject', note: 'Outdated' })
    expect(store.getProposal(id)).toMatchObject({ status: 'rejected', decisionNote: 'Outdated' })
    expect(await memory()).toBe(START)
  })

  it('passes it up with their reason', async () => {
    const id = ask()
    await expect(answer(id, { decision: 'pass_up', note: 'Not my area' })).resolves.toEqual({
      ok: true,
      passed_to: 'Chief'
    })
    expect(store.getProposal(id)).toMatchObject({
      status: 'pending',
      approverBotId: 'chief',
      decisionNote: 'Lead: Not my area'
    })
  })

  it('no longer decides once the owner chose to approve everything', async () => {
    policy = 'approval'
    await expect(answer(ask())).resolves.toEqual({ ok: true, passed_to: 'the owner' })
    expect(await memory()).toBe(START)
  })

  it.each(['approve', 'reject'] as const)(
    'no longer decides (%s) once the department has another head',
    async (decision) => {
      const proposalId = ask()
      store.upsertDepartment({ deptId: DEPT, name: 'Core', headBotId: 'chief' })
      await expect(answer(proposalId, { decision, note: 'As before' })).resolves.toEqual({
        ok: true,
        passed_to: 'the owner'
      })
      expect(await memory()).toBe(START)
      expect(askOwner).toHaveBeenCalledTimes(1)
      expect(store.getProposal(proposalId)).toMatchObject({ status: 'pending', approverBotId: null })
    }
  )
})

describe('the owner', () => {
  it('can answer a request that waits for a manager', async () => {
    // The writer may ask for this because Lead said so; that does not make Lead the one who approved it.
    const proposalId = ask('lead', 'lead')
    await decideAndApplyPelagoProposal(runtime(), { proposalId, decision: 'approved', keep: [1] })
    expect(await memory()).toContain('Ask legal about photos')
    expect(await memory()).not.toContain('Use the short logo')
    expect(store.getProposal(proposalId)?.approverBotId).toBeNull()
    expect(store.listAudits(1)[0]?.authorizedByBotId).toBeNull()
    await expect(answer(proposalId)).rejects.toThrow('already approved')
  })
})

describe('reading the tool call', () => {
  it('takes the arguments as documented and refuses others', () => {
    expect(
      parseManagerAnswer({ proposal_id: 'P-1', decision: 'approve', keep: ['1', 2], whole_task: true })
    ).toMatchObject({ proposalId: 'P-1', decision: 'approve', keep: [1, 2], wholeTask: true })
    expect(() => parseManagerAnswer({ proposal_id: 'P-1', decision: 'maybe' })).toThrow()
    expect(() => parseManagerAnswer({ proposal_id: 'P-1', decision: 'approve', keep: 'all' })).toThrow()
  })
})
