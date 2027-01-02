// A request reaches the nearest manager who may answer it, and never stays with one who does not.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import { readApprovalNotice, requestInApprovalNotice } from '../../../shared/ztc-bots/pelago-approval-notice-text'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import type { PelagoGovernanceProposalRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import { memoryNotesFields } from '../../../shared/ztc-bots/pelago-memory-notes'
import type { PelagoGovernancePolicy } from '../../../shared/ztc-bots/pelago-org-schema'
import { NOTES_ANSWER_MS, PelagoApprovalDesk, WORK_ANSWER_MS } from './pelago-approval-desk'
import { inProcessPelagoOrg } from './pelago-org-ops'
import { PelagoOrgStore } from './pelago-org-store'

const NOTES = [
  { text: 'Ship on Mondays', sourceLabel: 'weekly plan', reason: 'asked twice' },
  { text: 'Use the short logo', sourceLabel: null, reason: null }
]

let store: PelagoOrgStore
let bots: Bot[]
let policy: PelagoGovernancePolicy
let delivered: boolean
let desk: PelagoApprovalDesk
const sent: { to: string; sessionId: string | null; prompt: string; messageId: string; delivery: 'queue' | 'now' }[] = []
/** Chats in which somebody is at work. */
const atWork = new Set<string>()
const withdrawn: string[] = []
/** What each manager read in the turn that just ended. */
let readInTurn: string[] = []
const owner: { proposalId: string; silent: boolean; note: string | null }[] = []

const bot = (id: string, over: Record<string, unknown> = {}): Bot =>
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the desk reads only these members.
  ({ id, name: id.toUpperCase(), agent: 'pelago-direct', paused: false, ...over }) as unknown as Bot

function openDesk(): PelagoApprovalDesk {
  const org = inProcessPelagoOrg(() => store)
  return new PelagoApprovalDesk({
    store: () => org,
    listBots: () => bots,
    listDepartments: async () =>
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the rules read only these members.
      [{ deptId: 'web', name: 'Web', headBotId: 'lead', parentDeptId: null }] as unknown as PelagoDepartmentRecord[],
    readPolicy: async () => policy,
    send: async (to, sessionId, prompt, messageId, delivery) => {
      sent.push({ to: to.id, sessionId, prompt, messageId, delivery })
      return { delivered }
    },
    isTurnRunning: (sessionId) => atWork.has(sessionId),
    withdraw: async (to, _sessionId, proposalId) => void withdrawn.push(`${to.id}:${proposalId}`),
    requestsOfTurn: async () => new Set(readInTurn.flatMap((text) => requestInApprovalNotice(text) ?? [])),
    askOwner: (proposal, silent) =>
      void owner.push({ proposalId: proposal.proposalId, silent, note: proposal.decisionNote }),
    changed: () => undefined
  })
}

/** What the host does with a new request. */
async function request(
  input: Partial<Parameters<PelagoOrgStore['createProposal']>[0]>,
  silent = false
): Promise<PelagoGovernanceProposalRecord> {
  const full = {
    actorBotId: 'writer',
    actorBotName: 'Writer',
    action: 'exec.shell' as const,
    targetId: 'npm test',
    summary: 'Run terminal command: npm test',
    payloadJson: JSON.stringify({
      kind: 'exec_approval',
      toolName: 'run_shell',
      command: 'npm test',
      cwd: 'C:\\work\\site',
      matterScope: 'work'
    }),
    ...input
  }
  const saved = store.createProposal({ ...full, approverBotId: await desk.managerIdFor(full) })
  if (saved.approverBotId) {
    await desk.ask(saved, { silent })
  }
  return saved
}

const askNotes = (silent = false) =>
  request(
    {
      action: 'department.memory.set',
      targetId: 'web',
      summary: 'Suggest department memory for Web',
      payloadJson: JSON.stringify({ op: 'append', name: 'Web', ...memoryNotesFields(NOTES) })
    },
    silent
  )

const askWork = async (): Promise<PelagoGovernanceProposalRecord> => {
  const task = store.createDelegation({
    issuerBotId: 'lead',
    issuerSessionId: 'lead-chat',
    assigneeBotId: 'writer',
    title: 'Publish the site',
    body: 'Do it'
  })
  return request({ delegationId: task.delegationId })
}

const live = (proposalId: string) => store.getProposal(proposalId)!

beforeEach(() => {
  vi.useFakeTimers()
  store = PelagoOrgStore.open(':memory:')
  policy = 'balanced'
  delivered = true
  sent.length = 0
  atWork.clear()
  withdrawn.length = 0
  owner.length = 0
  bots = [
    bot('chief', { org: { role: 'chief' } }),
    bot('lead', { org: { role: 'lead', managerBotId: 'chief', departmentId: 'web' } }),
    bot('writer', { org: { role: 'member', managerBotId: 'lead', departmentId: 'web' } })
  ]
  desk = openDesk()
})

afterEach(() => {
  desk.dispose()
  store.dispose()
  vi.useRealTimers()
})

describe('asking a manager', () => {
  it('asks in the chat the task was given in, and the owner is not disturbed', async () => {
    const { proposalId } = await askWork()
    expect(sent).toMatchObject([{ to: 'lead', sessionId: 'lead-chat' }])
    expect(owner).toEqual([])
    expect(store.listOwnerProposals()).toEqual([])
    expect(store.listManagerProposals().map((entry) => entry.proposalId)).toEqual([proposalId])
  })

  it('writes messages the chat can show in plain words', async () => {
    await askWork()
    await askNotes()
    expect(sent.every(({ messageId }) => /^\d{13}-[0-9a-f]{32}$/.test(messageId))).toBe(true)
    const [work, notes] = sent.map(({ prompt }) => readApprovalNotice(prompt))
    expect(work).toMatchObject({ kind: 'approval', names: ['Writer'] })
    expect(work?.text).toContain('**Publish the site**')
    expect(work?.text).toContain('npm test')
    expect(work?.text).not.toContain('approval_decide')
    expect(notes?.text).toBe(
      '**Web**\n\n1. Ship on Mondays (asked twice; from: weekly plan)\n2. Use the short logo'
    )
  })

  it('leaves the request to the owner in the mode where the owner approves everything', async () => {
    policy = 'approval'
    const { approverBotId } = await askWork()
    expect(approverBotId).toBeNull()
    expect(sent).toEqual([])
  })
})

describe('a manager who is at work', () => {
  it('gets the request into the running turn and goes on afterwards', async () => {
    atWork.add('lead-chat')
    await askWork()
    expect(sent[0]!.delivery).toBe('now')
    expect(sent[0]!.prompt).toContain('go on with what you were doing')
    expect(sent[0]!.prompt).not.toContain('end your turn')
    expect(readApprovalNotice(sent[0]!.prompt)).toMatchObject({ kind: 'approval', names: ['Writer'] })
  })

  it('is not disturbed for memory notes, nor for a turn in another chat', async () => {
    atWork.add('elsewhere')
    await askWork()
    atWork.add('lead-chat')
    await askNotes()
    expect(sent.map(({ delivery }) => delivery)).toEqual(['queue', 'queue'])
    expect(sent[0]!.prompt).toContain('end your turn')
  })
})

describe('a manager who does not answer', () => {
  it('hands work to the owner after ten minutes and takes the message back', async () => {
    const { proposalId } = await askWork()
    await vi.advanceTimersByTimeAsync(WORK_ANSWER_MS - 1)
    expect(owner).toEqual([])
    await vi.advanceTimersByTimeAsync(2)
    expect(owner).toEqual([{ proposalId, silent: false, note: null }])
    expect(withdrawn).toEqual([`lead:${proposalId}`])
    expect(live(proposalId)).toMatchObject({ status: 'pending', approverBotId: null })
  })

  it('gives notes two hours, and stays quiet when the suggestion was a routine one', async () => {
    const { proposalId } = await askNotes(true)
    await vi.advanceTimersByTimeAsync(NOTES_ANSWER_MS - 1)
    expect(owner).toEqual([])
    await vi.advanceTimersByTimeAsync(2)
    expect(owner).toEqual([{ proposalId, silent: true, note: null }])
  })

  it('tries the next manager, then the owner, when a message cannot be delivered', async () => {
    delivered = false
    const { proposalId } = await askWork()
    await vi.waitFor(() => expect(owner).toHaveLength(1))
    expect(sent.map(({ to }) => to)).toEqual(['lead', 'chief'])
    expect(live(proposalId).approverBotId).toBeNull()
  })

  it('does nothing more once the request was answered', async () => {
    const { proposalId } = await askWork()
    store.decideProposal(proposalId, 'approved')
    desk.settled(proposalId)
    await vi.advanceTimersByTimeAsync(WORK_ANSWER_MS * 2)
    expect(owner).toEqual([])
    expect(live(proposalId).status).toBe('approved')
  })
})

describe('a manager whose turn ends without an answer', () => {
  const ends = (texts: string[], botId = 'lead') => {
    readInTurn = texts
    return desk.managerTurnFinished({ botId, sessionId: 'lead-chat', turnId: 'turn' })
  }

  it('is asked once more at once, then the next manager is', async () => {
    const { proposalId } = await askWork()
    await ends([sent[0]!.prompt])
    expect(sent.map(({ to }) => to)).toEqual(['lead', 'lead'])
    expect(sent[1]!.messageId.slice(14)).toBe(sent[0]!.messageId.slice(14))
    expect(sent[1]!.prompt).toContain('gave no answer')
    expect(readApprovalNotice(sent[1]!.prompt)).toEqual(readApprovalNotice(sent[0]!.prompt))
    await ends([sent[1]!.prompt])
    await vi.waitFor(() => expect(sent.at(-1)?.to).toBe('chief'))
    expect(live(proposalId)).toMatchObject({ status: 'pending', approverBotId: 'chief' })
    expect(sent.at(-1)!.prompt).not.toContain('gave no answer')
    expect(owner).toEqual([])
  })

  it('has no more time than ten minutes in all', async () => {
    const { proposalId } = await askWork()
    await vi.advanceTimersByTimeAsync(WORK_ANSWER_MS / 2)
    await ends([sent[0]!.prompt])
    await vi.advanceTimersByTimeAsync(WORK_ANSWER_MS / 2 + 1)
    expect(owner).toMatchObject([{ proposalId }])
  })

  it('is left alone over a turn in which they read no request, or answered it, or only notes wait', async () => {
    const { proposalId } = await askWork()
    await ends(['Something else'])
    await ends([sent[0]!.prompt], 'chief')
    store.decideProposal(proposalId, 'approved')
    desk.settled(proposalId)
    await ends([sent[0]!.prompt])
    await askNotes()
    await ends([sent[1]!.prompt])
    expect(sent).toHaveLength(2)
  })
})

describe('passing a request on', () => {
  it('goes one manager up and then to the owner, with the reason', async () => {
    const first = await askWork()
    await expect(desk.passOn(first, 'LEAD: not my area')).resolves.toMatchObject({ id: 'chief' })
    await vi.waitFor(() => expect(sent.at(-1)?.to).toBe('chief'))
    const second = live(first.proposalId)
    expect(second).toMatchObject({ approverBotId: 'chief', decisionNote: 'LEAD: not my area' })
    const [asked, passedOn] = sent.map(({ prompt }) => prompt)
    expect(asked).not.toContain('passed up to you')
    expect(passedOn).toContain('LEAD: not my area')
    expect(readApprovalNotice(passedOn!)).toEqual(readApprovalNotice(asked!))
    await expect(desk.passOn(second, 'CHIEF: owner decides')).resolves.toBeNull()
    expect(owner).toMatchObject([{ note: 'CHIEF: owner decides' }])
    await expect(desk.passOn(second, null)).resolves.toBeUndefined()
  })

  it('still tells the owner what the first manager said when the second does not answer', async () => {
    const { proposalId } = await askWork()
    await desk.passOn(live(proposalId), 'LEAD: the owner wants to decide this')
    await vi.advanceTimersByTimeAsync(WORK_ANSWER_MS + 1)
    expect(owner).toEqual([{ proposalId, silent: false, note: 'LEAD: the owner wants to decide this' }])
  })

  it('moves on when the manager is paused or deleted', async () => {
    const { proposalId } = await askWork()
    bots = bots.map((entry) => (entry.id === 'lead' ? { ...entry, paused: true } : entry))
    await desk.managerUnavailable('lead')
    expect(live(proposalId).approverBotId).not.toBe('lead')
  })

  it('keeps the clock running over a restart', async () => {
    const { proposalId } = await askNotes()
    desk.dispose()
    await vi.advanceTimersByTimeAsync(NOTES_ANSWER_MS / 2)
    desk = openDesk()
    await desk.resume()
    await vi.advanceTimersByTimeAsync(NOTES_ANSWER_MS / 2 - 1000)
    expect(owner).toEqual([])
    await vi.advanceTimersByTimeAsync(2000)
    expect(owner).toMatchObject([{ proposalId }])
  })
})
