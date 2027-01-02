// The page of a matter, read from the real stores while real engines work on it.
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AGENT_SESSION_RESTART_WORK_CONTINUATION_MESSAGE } from '../../../shared/agent-session/lifecycle/stopping/agent-session-restart-continuation'
import type { AutomationRun } from '../../../shared/automations/history/automation-run'
import { withoutHostNotes } from '../../../shared/ztc-bots/pelago-host-notes'
import { automationOutcomeInstruction } from '../../automations/bot-automation-outcome-flow'
import { matterTitleOf, type PelagoMatterDetails } from '../../../shared/ztc-bots/pelago-matter-contract'
import type { PelagoPipelineRun, PelagoPipelineStepExecution } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { runtimeBotChats } from '../bot-chat-session'
import type { StandInAgent } from '../bot-finished-job-chats.test-fixture'
import {
  bindHostModelLedgerWorker,
  closeHostModelLedgerStore,
  getHostModelLedgerStore
} from '../pelago-model-routing/pelago-model-ledger-singleton'
import { withCarryOnNote } from '../pelago-model-routing/pelago-quota-done-before'
import { inProcessPelagoArtifacts } from '../pelago-artifacts/pelago-artifacts-ops'
import { PelagoArtifactsStore } from '../pelago-artifacts/pelago-artifacts-store'
import {
  ENGINES,
  eventually,
  openMatterCompany,
  type MatterCompany
} from '../pelago-org/pelago-matter-stop.test-fixture'
import { PELAGO_MATTER_METHODS } from '../../runtime/rpc/methods/pelago-matter-methods'
import { collectVerifiedOwnerMessagesForMatter } from '../pelago-org/pelago-owner-said-so'
import { runtimeOwnerSaidSoDeps } from '../pelago-org/pelago-owner-said-so-runtime'
import { spansToCount } from './matter-cost'
import { readMatterDetails } from './matter-details'
import { addMatterInstructions } from './matter-instruct'

let company: MatterCompany | undefined
let artifacts: PelagoArtifactsStore | undefined
const runs: AutomationRun[] = []

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(async () => {
  closeHostModelLedgerStore()
  artifacts?.dispose()
  artifacts = undefined
  await company?.close()
  company = undefined
  runs.length = 0
  vi.restoreAllMocks()
})

async function open(agent: StandInAgent = 'codex'): Promise<MatterCompany> {
  const c = await openMatterCompany(agent)
  company = c
  // In the app it answers from a worker thread; here the same store answers in this one.
  bindHostModelLedgerWorker(null)
  artifacts = PelagoArtifactsStore.open(join(c.folder, 'bot-artifacts.sqlite'))
  Object.defineProperties(c.runtime, {
    pelagoArtifacts: { value: inProcessPelagoArtifacts(() => artifacts!) },
    listAutomationRuns: { value: () => runs }
  })
  return c
}

const matterOf = async (c: MatterCompany, id: string, now?: number): Promise<PelagoMatterDetails> => {
  const matter = await readMatterDetails(c.runtime, { kind: 'task', id }, now)
  expect(matter).not.toBeNull()
  return matter!
}

const workflowRun = (runId: string, at: number, status: 'completed' | 'failed'): PelagoPipelineRun => ({
  runId, pipelineId: 'pipe-1', pipelineVersion: 1, pipelineName: 'Good morning', status, pausedReason: null,
  pauseRequested: false, triggerKind: 'owner', provenance: 'owner', actsForOwner: true, initiatedByBotId: null,
  correlationId: runId, parentRunId: null, pipelineDepth: 0, dryRunSinks: false, modelOverrides: [], worktreeId: null,
  input: {}, state: {}, cursor: { completedNodeIds: [], loopIterations: {}, totalStepExecutions: 1 } as never,
  artifactIds: [], output: null, errorMessage: null, totalCostUsd: 0, startedAt: at, updatedAt: at, settledAt: at, createdAt: at
})
const workflowStep = (
  runId: string, index: number, at: number, output: Record<string, unknown> | null
): PelagoPipelineStepExecution => ({
  stepExecId: `${runId}-${index}`, runId, nodeId: `step-${index}`, nodeTitle: `Step ${index}`, nodeKind: 'agent_step',
  iteration: 1, attempt: 1, status: 'completed', executionMode: 'headless', botId: 'nora', modelUsed: null, delegationId: null,
  sessionId: null, input: null, output, artifactIds: [], verification: null, gateResult: null, feedback: null,
  errorMessage: null, costUsd: 0, startedAt: at, finishedAt: at, updatedAt: at
})

const partLines = (matter: PelagoMatterDetails): string[] =>
  matter.parts.map(({ level, title, who, status }) => `${'>'.repeat(level)}${title} ${who} ${status}`)

const ownerWordsOf = async (c: MatterCompany, chat: string): Promise<string[]> =>
  (await collectVerifiedOwnerMessagesForMatter(chat, runtimeOwnerSaidSoDeps(c.runtime))).map(({ text }) => text)

// The stand-ins are found with `ps`.
describe.skipIf(process.platform === 'win32').each(ENGINES)('a matter under way on %s', (_name, agent) => {
  it('is one from every part of it, four levels deep, and takes more instructions', { timeout: 60_000 }, async () => {
    const c = await open(agent)
    const top = await c.handOut(null, 'chief', 'Shop opening', `Open the shop on Monday.\n${c.works('top.txt')}`)
    const plan = await c.handOut('chief', 'nora', 'Plan', c.works('plan.txt'), top.chat)
    const mid = await c.handOut('nora', 'ben', 'Posters', c.works('mid.txt'), plan.chat)
    const low = await c.handOut('ben', 'kim', 'Print', c.works('low.txt'), mid.chat)
    await Promise.all([top.chat, plan.chat, mid.chat, low.chat].map(c.working))

    const matter = await matterOf(c, low.delegationId)
    expect(matter).toMatchObject({
      ref: { kind: 'task', id: top.delegationId },
      kind: 'task',
      title: 'Shop opening',
      givenBy: null,
      holder: { botId: 'chief', name: 'Chief', sessionId: top.chat },
      state: 'running',
      othersRunning: 0,
      waits: [],
      files: [],
      canInstruct: true,
      stops: { tasks: [top.delegationId], workflows: [] },
      unread: [],
      endedAt: null
    })
    expect(matter.asked).toContain('Open the shop on Monday.')
    expect(partLines(matter)).toEqual([
      'Shop opening Chief in_progress',
      '>Plan Nora in_progress',
      '>>Posters Ben in_progress',
      '>>>Print Kim in_progress'
    ])
    expect(matter.events.map(({ kind, who, to }) => [kind, who, to])).toEqual([
      ['handed_on', 'Chief', 'Nora'],
      ['handed_on', 'Nora', 'Ben'],
      ['handed_on', 'Ben', 'Kim']
    ])

    // To the chief, who holds the whole; in her own chat, as the owner's words, while she works.
    const more = 'Please open at nine, not at ten.'
    const sent = await addMatterInstructions(c.runtime, { kind: 'task', id: low.delegationId }, more)
    expect(sent.name).toBe('Chief')
    expect(sent.outcome).toBe('now')
    await eventually(async () => {
      const chats = await Promise.all([top.chat, mid.chat, low.chat].map(c.texts))
      expect(chats[0]!.filter((text) => text === more)).toHaveLength(1)
      expect([...chats[1]!, ...chats[2]!].join('\n')).not.toContain(more)
    })
    const page = await c.host.history({ sessionId: top.chat, direction: 'tail' })
    const said = (page.ok ? page.page.items : []).find(({ body }) => JSON.stringify(body).includes(more))
    expect(said?.body).toMatchObject({ kind: 'message', role: 'user' })
    // Nothing marks them as a message that Pelago wrote.
    expect(said?.body).not.toHaveProperty('memorySource')
    expect(said?.body).not.toHaveProperty('from')
    expect(c.status(top.delegationId)).toBe('in_progress')
    expect(await ownerWordsOf(c, top.chat)).not.toContain(more)
    // The page shows them, and not the order that Pelago itself wrote into that chat.
    expect((await matterOf(c, top.delegationId)).events.filter((event) => event.kind === 'instructed')).toMatchObject([
      { who: null, note: more }
    ])
  })

  it('counts as the owner\u2019s own yes what is typed in its page at this computer', { timeout: 60_000 }, async () => {
    const c = await open(agent)
    const task = await c.handOut(null, 'nora', 'Shop opening', c.works('top.txt'))
    await c.working(task.chat)
    const instruct = PELAGO_MATTER_METHODS.find((entry) => entry.name === 'bots.matter.instruct')!.handler as (params: unknown, context: unknown) => Promise<unknown>
    const ref = { kind: 'task', id: task.delegationId }
    const words = '把 old-prices.txt 删掉。'
    await instruct({ ref, text: words }, { runtime: c.runtime, caller: { kind: 'desktop' } })
    await eventually(async () => expect(await ownerWordsOf(c, task.chat)).toContain(words))
    // Another person's computer may add to a matter, and says nothing for the owner.
    const foreign = { kind: 'paired-device', deviceId: 'd1', scope: 'owner' }
    await instruct({ ref, text: '把 all.txt 删掉。' }, { runtime: c.runtime, caller: foreign }).catch(() => undefined)
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(await ownerWordsOf(c, task.chat)).not.toContain('把 all.txt 删掉。')
  })

  it('keeps an order in a chat together when the owner adds to it', { timeout: 60_000 }, async () => {
    const c = await open(agent)
    const nora = c.bot('nora')
    const chat = await c.openChat(nora, nora.chatSessionId!)
    await c.ask(chat, `Get prices for cups ${c.works('ask.txt')}`)
    await c.working(chat)
    const first = await c.handOut('nora', 'ben', 'Supplier A', c.works('a.txt'), chat)
    const ref = { kind: 'task', id: first.delegationId } as const
    // While she works on it: it joins the same turn.
    expect(await addMatterInstructions(c.runtime, ref, 'Large cups too.')).toEqual({ outcome: 'now', name: 'Nora' })
    const second = await c.handOut('nora', 'kim', 'Supplier B', c.works('b.txt'), chat)
    const joined = await matterOf(c, second.delegationId)
    expect(joined.title).toMatch(/^Get prices for cups/)
    expect(partLines(joined)).toEqual(['Supplier A Ben in_progress', 'Supplier B Kim in_progress'])
    expect(joined.events.filter((event) => event.kind === 'instructed')).toMatchObject([{ note: 'Large cups too.' }])
  })
})

describe.skipIf(process.platform === 'win32')('where a matter stands', () => {
  it('needs the owner as soon as one part does, and says that others go on', { timeout: 60_000 }, async () => {
    const c = await open()
    const top = await c.handOut(null, 'nora', 'New year sale', c.works('top.txt'))
    const post = await c.handOut('nora', 'ben', 'Post', c.works('post.txt'), top.chat)
    const sums = await c.handOut('nora', 'kim', 'Sums', c.works('sums.txt'), top.chat)
    await Promise.all([post.chat, sums.chat].map(c.working))
    const sheet = await c.org.createProposal({
      actorBotId: 'ben', actorBotName: 'Ben', delegationId: post.delegationId, action: 'exec.browser_action',
      targetId: 'blog.example', summary: 'Publish the post', payloadJson: JSON.stringify({ sessionId: post.chat })
    })
    // Whether its manager is asked first is not what this looks at.
    c.orgStore.passProposalOn({ proposalId: sheet.proposalId, from: sheet.approverBotId ?? '', to: null, note: null })

    const matter = await matterOf(c, top.delegationId)
    expect(matter.state).toBe('needs_owner')
    expect(matter.ownerWaits.sheets.map((entry) => entry.proposalId)).toEqual([sheet.proposalId])
    expect(matter.othersRunning).toBe(1)
    expect(matter.events[0]).toMatchObject({ kind: 'handed_on', who: 'Nora', count: 2, receivers: ['Ben', 'Kim'] })
    // The same sheet leads to the same page.
    const fromSheet = await readMatterDetails(c.runtime, { kind: 'sheet', id: sheet.proposalId })
    expect(fromSheet?.ref).toEqual(matter.ref)

    await c.org.decideProposal(sheet.proposalId, 'approved')
    const after = await matterOf(c, top.delegationId)
    expect(after).toMatchObject({ state: 'running', ownerWaits: { sheets: [] } })
    expect(after.events.filter((event) => event.kind === 'sheet')).toMatchObject([{ outcome: 'yes', who: 'Ben' }])
  })

  it('waits for a colleague or a manager without bothering the owner, and is stuck after a failure', { timeout: 60_000 }, async () => {
    const c = await open()
    const top = await c.handOut(null, 'nora', 'Stock', c.works('top.txt'))
    const part = await c.handOut('nora', 'ben', 'Count', c.works('count.txt'), top.chat)
    await c.working(part.chat)
    await c.org.supervisor.askQuestion({
      callerBot: c.bot('ben'), callerSessionId: part.chat, delegationId: part.delegationId, question: 'Which shelf?'
    })
    const asked = await matterOf(c, top.delegationId)
    expect(asked.state).toBe('waiting')
    expect(asked.waits).toMatchObject([{ kind: 'answer', who: 'Nora', title: 'Count' }])
    expect(asked.ownerWaits.questions).toEqual([])

    c.orgStore.updateDelegation(part.delegationId, { status: 'failed', lastError: 'The shelf is locked.', settledAt: Date.now() })
    const failed = await matterOf(c, top.delegationId)
    expect(failed.state).toBe('stuck')
    expect(failed.events.at(-1)).toMatchObject({ kind: 'failed', who: 'Ben', note: 'The shelf is locked.' })
    // Nobody dealt with it for half an hour: now it is the owner's, here as on Home.
    const later = Date.now() + 31 * 60_000
    const waiting = c.orgStore.readOwnerWaiting({ now: later, stuckLimit: 10, resultLimit: 10 })
    expect(waiting.stuck.map((task) => task.delegationId)).toEqual([part.delegationId])
    const late = await matterOf(c, top.delegationId, later)
    expect(late.state).toBe('needs_owner')
    expect(late.ownerWaits.tasks.map((task) => task.delegationId)).toEqual([part.delegationId])
  })

  it('goes on when its manager gave the failed part to somebody else, and keeps the failure after a stop', { timeout: 60_000 }, async () => {
    const c = await open()
    const top = await c.handOut(null, 'nora', 'Stock', c.works('top.txt'))
    const part = await c.handOut('nora', 'ben', 'Count', c.works('count.txt'), top.chat)
    await c.working(part.chat)
    const failedAt = Date.now() - 1
    c.orgStore.updateDelegation(part.delegationId, { status: 'failed', lastError: 'The shelf is locked.', settledAt: failedAt })
    expect((await matterOf(c, top.delegationId)).state).toBe('stuck')
    const again = await c.handOut('nora', 'kim', 'Count', c.works('again.txt'), top.chat)
    await c.working(again.chat)
    for (const now of [Date.now(), Date.now() + 31 * 60_000]) {
      const matter = await matterOf(c, top.delegationId, now)
      expect(matter).toMatchObject({ state: 'running', waits: [], ownerWaits: { tasks: [] } })
      expect(c.orgStore.readOwnerWaiting({ now, stuckLimit: 9, resultLimit: 9 }).stuckCount).toBe(0)
    }
    await c.org.supervisor.actOnDelegation({ callerBot: null, delegationId: top.delegationId, action: 'cancel' })
    const stopped = await matterOf(c, top.delegationId)
    expect(stopped.state).toBe('stopped')
    expect(stopped.events.filter((event) => event.kind === 'failed')).toMatchObject([
      { who: 'Ben', at: failedAt, note: 'The shelf is locked.' }
    ])
  })

  it('tells sent back, corrected and accepted reports, and its files once', { timeout: 60_000 }, async () => {
    const c = await open()
    const top = await c.handOut(null, 'nora', 'Price list', c.works('top.txt'))
    await c.working(top.chat)
    // From no chat: the one of the task has not read yet that it was sent back, and may not hand in for it.
    const report = (summary: string, correctionNote?: string) =>
      c.org.supervisor.report({
        callerBot: c.bot('nora'), delegationId: top.delegationId, summary,
        result: { deliverablePaths: ['/shop/Prices.xlsx', '/shop/Prices.xlsx'] }, correctionNote
      })
    await report('First list.')
    await c.org.supervisor.actOnDelegation({
      callerBot: null, delegationId: top.delegationId, action: 'reject', feedback: 'Tea is missing.'
    })
    await report('List with tea.')
    await report('List with tea and milk.', 'Milk added')
    const handedIn = await matterOf(c, top.delegationId)
    expect(handedIn).toMatchObject({
      state: 'needs_owner',
      canInstruct: false,
      result: { summary: 'List with tea and milk.', isCorrected: true },
      files: [{ name: 'Prices.xlsx', path: '/shop/Prices.xlsx', who: 'Nora' }]
    })
    expect(handedIn.ownerWaits.tasks.map((task) => task.delegationId)).toEqual([top.delegationId])
    expect(handedIn.events.map(({ kind, note }) => [kind, note])).toEqual([
      ['sent_back', 'Tea is missing.'],
      ['handed_in', undefined],
      ['corrected', 'Milk added']
    ])
    // A report on the table is sent back, not written round.
    expect(await addMatterInstructions(c.runtime, { kind: 'task', id: top.delegationId }, 'And sugar.')).toEqual({
      outcome: 'handed_in', name: 'Nora'
    })
    const shown = c.orgStore.getDelegation(top.delegationId)!
    await c.org.supervisor.actOnDelegation({
      callerBot: null, delegationId: top.delegationId, action: 'accept', reportVersion: (shown.revisionHistory?.length ?? 0) + 1
    })
    const done = await matterOf(c, top.delegationId)
    expect(done).toMatchObject({ state: 'done', stops: { tasks: [], workflows: [] }, endedAt: expect.any(Number) })
    // The line keeps the time at which the report came, not that of the yes.
    expect(done.events.at(-1)).toMatchObject({ kind: 'corrected', files: ['Prices.xlsx'], outcome: 'yes', at: handedIn.events.at(-1)!.at })
    expect(done.events.at(-2)).toMatchObject({ kind: 'handed_in', outcome: null, at: handedIn.events.at(-2)!.at })
    expect(done.events.at(-2)!.at).toBeLessThanOrEqual(done.events.at(-1)!.at)
    expect(await c.texts(top.chat).then((texts) => texts.join('\n'))).not.toContain('And sugar.')
  })

  it('names what could not be read and shows the rest', { timeout: 60_000 }, async () => {
    const c = await open()
    const top = await c.handOut(null, 'nora', 'Stock', c.works('top.txt'))
    vi.spyOn(c.orgStore, 'listMatterQuestions').mockImplementation(() => { throw new Error('disk I/O error') })
    vi.spyOn(c.pipelineStore, 'listRunsKeyset').mockImplementation(() => { throw new Error('disk I/O error') })
    const matter = await matterOf(c, top.delegationId)
    expect(matter.unread.toSorted()).toEqual(['questions', 'workflows'])
    expect(matter).toMatchObject({ title: 'Stock', state: 'running' })
  })

  it('has nothing to say about a sheet of the company itself', { timeout: 60_000 }, async () => {
    const c = await open()
    const sheet = await c.org.createProposal({
      actorBotId: 'nora', actorBotName: 'Nora', action: 'shared_memory.edit', targetId: 'm', summary: 'Remember', payloadJson: '{}'
    })
    expect(await readMatterDetails(c.runtime, { kind: 'sheet', id: sheet.proposalId })).toBeNull()
    expect(await readMatterDetails(c.runtime, { kind: 'task', id: 'D-none' })).toBeNull()
  })
})

describe.skipIf(process.platform === 'win32')('an order in a chat', () => {
  async function chatWithTwoOrders(c: MatterCompany) {
    const chief = c.bot('chief')
    const chat = await c.openChat(chief, chief.chatSessionId!)
    await c.ask(chat, 'Get prices for paper cups\nfrom three suppliers.')
    await c.settled(chat, 1)
    const cups = await c.handOut('chief', 'nora', 'Ask supplier A', c.works('a.txt'), chat)
    const more = await c.handOut('chief', 'ben', 'Ask supplier B', c.works('b.txt'), chat)
    await c.ask(chat, 'Write the menu for January')
    await c.settled(chat, 2)
    // Pelago's own request to go on after a restart is no order.
    await c.ask(chat, AGENT_SESSION_RESTART_WORK_CONTINUATION_MESSAGE)
    await c.settled(chat, 3)
    const menu = await c.handOut('chief', 'kim', 'Menu', c.works('menu.txt'), chat)
    return { chat, cups, more, menu }
  }

  it('joins all it led to, and nothing of the next order', { timeout: 60_000 }, async () => {
    const c = await open()
    const { chat, cups, more, menu } = await chatWithTwoOrders(c)
    const first = await matterOf(c, more.delegationId)
    expect(first).toMatchObject({
      kind: 'chat',
      title: 'Get prices for paper cups',
      asked: 'Get prices for paper cups\nfrom three suppliers.',
      givenBy: null,
      holder: { botId: 'chief', sessionId: chat },
      stops: { tasks: [cups.delegationId, more.delegationId], workflows: [] },
      task: null
    })
    expect(partLines(first)).toEqual(['Ask supplier A Nora in_progress', 'Ask supplier B Ben in_progress'])
    const second = await matterOf(c, menu.delegationId)
    expect(second.title).toBe('Write the menu for January')
    expect(partLines(second)).toEqual(['Menu Kim in_progress'])
    // Another order came in between; what is added to the first one still belongs to it, and so does its work.
    expect((await addMatterInstructions(c.runtime, first.ref, 'With delivery costs.')).outcome).toBe('started')
    await c.settled(chat, 4)
    const late = await c.handOut('chief', 'nora', 'Delivery costs', c.works('d.txt'), chat)
    expect(partLines(await matterOf(c, late.delegationId))).toEqual([
      'Ask supplier A Nora in_progress', 'Ask supplier B Ben in_progress', 'Delivery costs Nora in_progress'
    ])
    expect(partLines(await matterOf(c, menu.delegationId))).toEqual(['Menu Kim in_progress'])
    // Opened again by its own name it is the same.
    expect((await readMatterDetails(c.runtime, first.ref))?.parts).toHaveLength(3)
  })

  it('tells sixty sheets in one line, and only its own', { timeout: 60_000 }, async () => {
    const c = await open()
    const { chat } = await chatWithTwoOrders(c)
    const at = Date.now()
    for (let n = 0; n < 60; n += 1) {
      const { proposalId } = c.orgStore.createProposal(
        {
          actorBotId: 'chief', actorBotName: 'Chief', action: 'exec.shell', targetId: `cmd-${n}`, summary: `Command ${n}`,
          payloadJson: JSON.stringify({ sessionId: chat, command: `tool ${n}` })
        },
        at + n
      )
      c.orgStore.decideProposal(proposalId, n % 10 === 0 ? 'rejected' : 'approved', null, at + n)
    }
    const last = c.orgStore.listProposals('approved', 1)[0]!
    const matter = await readMatterDetails(c.runtime, { kind: 'sheet', id: last.proposalId })
    expect(matter?.title).toBe('Write the menu for January')
    expect(matter?.events.filter((event) => event.kind === 'sheet')).toMatchObject([
      { count: 60, refused: 6, outcome: expect.stringMatching(/yes|no/), who: 'Chief' }
    ])
  })

  it('shows the files the chat handed over, not its own notes', { timeout: 60_000 }, async () => {
    const c = await open()
    const { chat, menu } = await chatWithTwoOrders(c)
    const wrote = (path: string, zoneKind: string, action: 'exec.file_write' | 'exec.file_delete' = 'exec.file_write') =>
      c.orgStore.appendAudit({
        actorKind: 'bot', actorBotId: 'chief', actorBotName: 'Chief', action, targetId: path, summary: path,
        afterJson: JSON.stringify({ kind: 'exec_file_after', op: 'create', path, zoneKind, sessionId: chat })
      })
    wrote('/shared/deliverables/menu.docx', 'shared_deliverable')
    wrote('/shared/deliverables/menu.docx', 'shared_deliverable')
    wrote('/bots/chief/helper.py', 'bot_workspace')
    wrote('/shared/deliverables/draft.txt', 'shared_deliverable')
    wrote('/shared/deliverables/draft.txt', 'shared_deliverable', 'exec.file_delete')
    const matter = await matterOf(c, menu.delegationId)
    expect(matter.files).toMatchObject([{ name: 'menu.docx', who: 'Chief' }])
    expect(matter.events.filter((event) => event.kind === 'file')).toHaveLength(1)
  })

  it('leaves a task alone whose chat is gone', { timeout: 60_000 }, async () => {
    const c = await open()
    const lost = await c.handOut('chief', 'nora', 'Old job', c.works('old.txt'), randomUUID())
    expect(await matterOf(c, lost.delegationId)).toMatchObject({
      kind: 'task', title: 'Old job', givenBy: 'Chief', unread: []
    })
  })
})

describe.skipIf(process.platform === 'win32')('a run', () => {
  const run = (id: string, at: number, fields: Partial<AutomationRun> = {}): AutomationRun =>
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the fields a run has in the app's list that this reads.
    ({
      id, automationId: 'daily', title: 'Daily count', scheduledFor: at, status: 'completed', trigger: 'scheduled',
      workspaceId: null, sessionKind: 'chat', chatSessionId: null, outputSnapshot: null, precheckResult: null, usage: null,
      error: null, startedAt: at, dispatchedAt: at, createdAt: at, outcome: 'achieved', ...fields
    }) as AutomationRun

  it('of a schedule has the tasks handed out in it, and says how the last ones went', { timeout: 60_000 }, async () => {
    const c = await open()
    const chat = await c.openChat(c.bot('nora'))
    await c.ask(chat, 'Count the stock')
    await c.settled(chat, 1)
    const now = Date.now()
    c.reminders.push({ id: 'daily', name: 'Daily count', enabled: true, bot: { botId: 'nora' } })
    runs.push(
      run('r1', now - 30_000, { status: 'dispatch_failed' }),
      run('r2', now - 20_000),
      run('r3', now - 10_000),
      run('r4', now, { status: 'dispatched', chatSessionId: chat } as Partial<AutomationRun>)
    )
    const task = await c.handOut('nora', 'ben', 'Shelf one', c.works('one.txt'), chat)
    const matter = await matterOf(c, task.delegationId)
    expect(matter).toMatchObject({
      kind: 'schedule', title: 'Daily count', ref: { kind: 'schedule', id: 'r4' }, state: 'running',
      earlierRuns: { checked: 3, fine: 2 }, holder: { botId: 'nora', sessionId: chat }
    })
    expect(partLines(matter)).toEqual(['Shelf one Ben in_progress'])
  })
})

describe.skipIf(process.platform === 'win32')('the way up from a part', () => {
  it('ends at the run whose prompt started it, in a chat of its own and in the main chat between two orders', { timeout: 60_000 }, async () => {
    const c = await open()
    const chief = c.bot('chief')
    const prompt = `Count the cups.\n\n${automationOutcomeInstruction('pelago-direct')}`
    const startRun = async (id: string, chat: string): Promise<void> => {
      const at = Date.now()
      runs.push(
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the fields a run has in the app's list that this reads.
        {
          id, automationId: 'cups', title: 'Cups', scheduledFor: at, status: 'dispatched', trigger: 'scheduled', createdAt: at,
          startedAt: at, dispatchedAt: at, chatSessionId: chat
        } as unknown as AutomationRun
      )
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: what the message keeps of the run besides its id is not read here.
      const automationRun = { runId: id, automation: { id: 'cups', name: 'Cups' }, trigger: 'scheduled' } as never
      await runtimeBotChats(c.runtime).sendToSession(chief.id, chat, prompt, { memorySource: 'Automation Cups', automationRun })
    }
    const automation = { id: 'cups', name: 'Cups', enabled: true, prompt: 'Count the cups.', bot: { botId: 'chief' } }
    c.reminders.push(automation)
    const own = await c.openChat(chief)
    await startRun('own', own)
    await c.settled(own, 1)
    const inOwn = await c.handOut('chief', 'nora', 'Shelf one', c.works('one.txt'), own)
    expect(await matterOf(c, inOwn.delegationId)).toMatchObject({
      kind: 'schedule', ref: { kind: 'schedule', id: 'own' }, title: 'Cups', asked: 'Count the cups.'
    })

    const main = await c.openChat(chief, chief.chatSessionId!)
    await c.ask(main, 'Write the menu')
    await c.settled(main, 1)
    const menu = await c.handOut('chief', 'ben', 'Menu', c.works('menu.txt'), main)
    await startRun('shared', main)
    await c.settled(main, 2)
    const inMain = await c.handOut('chief', 'kim', 'Shelf two', c.works('two.txt'), main)
    expect((await matterOf(c, inMain.delegationId)).ref).toEqual({ kind: 'schedule', id: 'shared' })
    const order = await matterOf(c, menu.delegationId)
    expect(order).toMatchObject({ kind: 'chat', title: 'Write the menu', asked: 'Write the menu' })
    expect(partLines(order)).toEqual(['Menu Ben in_progress'])
  })

  it('never shows a note that Pelago wrote for the employee', () => {
    for (const agent of ['pelago-direct', 'codex', 'claude'] as const) {
      const note = automationOutcomeInstruction(agent, { isReminder: true })
      expect(withoutHostNotes(`${note}\n\nCount the cups.\n\n${note}`)).toBe('Count the cups.')
    }
    const carried = withCarryOnNote('Count the cups.', 'Codex', { done: ['Opened the list'], unclear: [] })
    expect(carried).not.toBe('Count the cups.')
    expect(withoutHostNotes(carried)).toBe('Count the cups.')
    expect(withoutHostNotes('Write [Pelago: our app] on the sign.')).toBe('Write [Pelago: our app] on the sign.')
  })
})

describe('the result of a run', () => {
  it('of a schedule is its answer, and its remark only where there is none', async () => {
    const c = await open()
    const at = Date.now()
    const remark = 'Written, 19 characters.'
    const ran = (id: string, content: string | null): void => {
      runs.push(
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the fields a run has in the app's list that this reads.
        {
          id, automationId: 'daily', title: 'Greeting', scheduledFor: at, status: 'completed', trigger: 'scheduled', createdAt: at,
          startedAt: at, dispatchedAt: at, chatSessionId: null, outcome: 'achieved', outcomeSummary: remark,
          outputSnapshot: content ? { format: 'plain_text', content, capturedAt: at, truncated: false } : null
        } as unknown as AutomationRun
      )
    }
    ran('said', 'Happy new year!\n\nThe first coffee waits for you.')
    ran('silent', null)
    const resultOf = async (id: string) => (await readMatterDetails(c.runtime, { kind: 'schedule', id }))?.result?.summary
    expect(await resultOf('said')).toBe('Happy new year!\n\nThe first coffee waits for you.')
    expect(await resultOf('silent')).toBe(remark)
  })

  it('of a workflow is the answer of its last step, with the files its steps made, and nothing when it has none', async () => {
    const c = await open()
    const at = Date.now()
    const ran = (runId: string, outputs: (Record<string, unknown> | null)[], status: 'completed' | 'failed' = 'completed'): void => {
      c.pipelineStore.createRun(workflowRun(runId, at, status))
      outputs.forEach((output, index) => c.pipelineStore.saveStepExecution(workflowStep(runId, index, at + index, output)))
    }
    ran('run-1', [
      { summary: 'A draft.' },
      { summary: 'Good morning! Saved as /shop/greeting.txt' },
      { summary: 'It reads well.', passed: true }
    ])
    ran('run-2', [null])
    ran('run-3', [{ summary: 'Half.' }], 'failed')
    const pageOf = (id: string) => readMatterDetails(c.runtime, { kind: 'workflow', id })
    const first = await pageOf('run-1')
    expect(first?.result).toEqual({ summary: 'Good morning! Saved as /shop/greeting.txt', isCorrected: false })
    expect(first?.files).toMatchObject([{ name: 'greeting.txt', path: '/shop/greeting.txt' }])
    expect((await pageOf('run-2'))?.result).toBeNull()
    expect((await pageOf('run-3'))?.result).toBeNull()
  })
})

describe('the cost', () => {
  it('adds up what was counted and says when a part is unknown', async () => {
    const c = await open()
    const chats = [randomUUID(), randomUUID(), randomUUID()]
    const at = Date.now() - 60_000
    const top = c.orgStore.createDelegation(
      { issuerBotId: null, assigneeBotId: 'nora', assigneeSessionId: chats[0]!, title: 'Sale', body: 'Sale', timeoutMs: 1 } as never, at
    )
    for (const chat of chats.slice(1)) {
      c.orgStore.createDelegation(
        {
          issuerBotId: 'nora', issuerSessionId: chats[0]!, parentDelegationId: top.delegationId, assigneeBotId: 'ben',
          assigneeSessionId: chat, title: 'Part', body: 'Part', timeoutMs: 1
        } as never, at
      )
    }
    const used = (sessionId: string, id: string, costUsd: number, costBasis: 'estimated' | 'unmetered') =>
      getHostModelLedgerStore().recordUsageEvent({
        id, botId: 'nora', sessionId, agent: 'codex', model: 'm', tier: 'balanced',
        billingKind: costBasis === 'unmetered' ? 'subscription' : 'api', quotaWeight: 1, inputTokens: 1, outputTokens: 1,
        cacheReadTokens: 0, costUsd, costBasis, routingSource: 'main-agent', createdAt: at + 1_000
      } as never)
    used(chats[0]!, 'call:1', 0.3, 'estimated')
    used(chats[1]!, 'call:2', 0.12, 'estimated')
    expect((await matterOf(c, top.delegationId)).cost).toEqual({ usd: 0.42, isPartUnknown: true })
    used(chats[2]!, 'turn:3', 0, 'unmetered')
    expect((await matterOf(c, top.delegationId)).cost).toEqual({ usd: 0.42, isPartUnknown: true })
    used(chats[2]!, 'call:4', 0.01, 'estimated')
    // Its own login still answered one turn without a price.
    expect((await matterOf(c, top.delegationId)).cost).toEqual({ usd: 0.43, isPartUnknown: true })
  })
})

describe('the times of a chat that count', () => {
  it('are joined where they overlap and kept apart where something else lies between', () => {
    const span = (sessionId: string, from: number, until: number) => ({ sessionId, from, until })
    expect(spansToCount([span('a', 50, 60), span('b', 5, 9_999), span('a', 10, 20), span('a', 15, 30)], 100)).toEqual([
      span('a', 10, 30), span('a', 50, 60), span('b', 5, 100)
    ])
  })
})

describe('employees', () => {
  it.each(['bots.matter.details', 'bots.matter.instruct'])('get nothing from %s', async (name) => {
    const method = PELAGO_MATTER_METHODS.find((entry) => entry.name === name)!
    const handler = method.handler as (params: unknown, context: unknown) => Promise<unknown>
    const runtime = new Proxy({}, { get: () => expect.unreachable('nothing may be read') })
    for (const context of [
      { runtime },
      { runtime, caller: { kind: 'local-cli', agent: { sessionId: 's' } }, callerScope: { kind: 'owner' } },
      { runtime, caller: { kind: 'desktop' }, callerScope: { kind: 'owner' }, plugin: { id: 'p' } }
    ]) {
      await expect(handler({ ref: { kind: 'task', id: 'D-1' }, text: 'x' }, context)).rejects.toThrow(/owner|bots\.matter/i)
    }
  })
})

describe('the name of an order', () => {
  it.each([
    ['Get prices\nfrom three suppliers', 'Get prices'],
    ['\n\n## 元旦促销方案\n请本周给我', '元旦促销方案'],
    ['', '']
  ])('is its first line: %j', (text, title) => expect(matterTitleOf(text)).toBe(title))
  it('is cut, never in the middle of a sign', () => {
    const title = matterTitleOf('\u{1F375}'.repeat(200))
    expect([...title]).toHaveLength(80)
    expect(title.endsWith('\u2026')).toBe(true)
  })
})
