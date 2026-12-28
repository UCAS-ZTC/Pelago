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
import type * as SharedDefaultsModule from '../ztc-shared/ztc-shared-defaults-and-skills'

const state = vi.hoisted(() => ({ botsRoot: '', policy: 'balanced' }))

vi.mock('../bot-home', async (importOriginal) => ({
  ...(await importOriginal<typeof BotHomeModule>()),
  botsRootFolder: () => state.botsRoot
}))
vi.mock('../ztc-shared/ztc-shared-defaults-and-skills', async (importOriginal) => ({
  ...(await importOriginal<typeof SharedDefaultsModule>()),
  readZtcSharedDefaults: async () => ({ governancePolicy: state.policy })
}))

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
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the answer reads only these members.
const lead = { id: 'lead', name: 'Lead' } as unknown as Bot
let store: PelagoOrgStore
const passOn = vi.fn()

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the decision path uses only these members.
const runtime = () =>
  ({
    bots: { enabled: () => false, list: () => [] },
    notifyBotsChanged: vi.fn(),
    pelagoOrg: {
      ...inProcessPelagoOrg(() => store),
      approvals: { passOn },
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

const ask = (approverBotId: string | null = 'lead'): string =>
  store.createProposal({
    actorBotId: 'chief',
    actorBotName: 'Chief',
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
  state.policy = 'balanced' satisfies PelagoGovernancePolicy
  passOn.mockReset().mockResolvedValue({ name: 'Chief' })
  store = PelagoOrgStore.open(':memory:')
  store.upsertDepartment({ deptId: DEPT, name: 'Core' })
  await writePelagoDepartmentMemory(DEPT, START)
})

afterEach(() => {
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

  it.each([[[0]], [[4]]])('refuses note numbers that are not on the sheet: %j', async (keep) => {
    const id = ask()
    await expect(answer(id, { keep })).rejects.toThrow('1 to 3')
    expect(store.getProposal(id)?.status).toBe('pending')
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
    expect(passOn).toHaveBeenCalledWith(expect.objectContaining({ proposalId: id }), 'Lead: Not my area')
  })

  it('no longer decides once the owner chose to approve everything', async () => {
    state.policy = 'approval'
    passOn.mockResolvedValue(null)
    await expect(answer(ask())).resolves.toEqual({ ok: true, passed_to: 'the owner' })
    expect(await memory()).toBe(START)
  })
})

describe('the owner', () => {
  it('can answer a request that waits for a manager', async () => {
    const proposalId = ask()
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
