// What the owner adds while the employee's turn waits for a yes or no. Real are the chat host, its record, the engine
// adapters, the company's database and the hooks that hear of a failure; the engines are processes that answer as the
// real ones do. Antigravity's refusal and its "IDLE while ..." are taken from its own answers and log of 2027-01-02.
import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computeAgentSessionPayloadFingerprint } from '../../../shared/agent-session/lifecycle/operations/agent-session-mutation-envelope'
import { mintAgentSessionOperationId } from '../../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import { unsettledQueuedMessages } from '../../native-chat/agent-session-wire/delivery/structured-agent-session-queued-stop'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { closeHostModelLedgerStore } from '../pelago-model-routing/pelago-model-ledger-singleton'
import { standInRules, type EngineNote } from '../bot-finished-job-engines.test-fixture'
import type { StandInAgent } from '../bot-finished-job-chats.test-fixture'
import { runtimeBotChats } from '../bot-chat-session'
import {
  cancelExecutionApprovalsForSession,
  registerExecutionApprovalWaiter,
  resolveExecutionApprovalWaiter
} from '../pelago-org/pelago-exec-approval-registry'
import { eventually, openMatterCompany, type MatterCompany } from '../pelago-org/pelago-matter-stop.test-fixture'
import {
  forgetToolEntranceForTests,
  installToolEntrance,
  toolEntranceTurnEnded
} from '../../pelago-tools/entrance/tool-entrance-runtime'
import { forgetBackgroundCommands } from '../../pelago-tools/background/background-commands'
import { readMatterDetails } from './matter-details'
import { addMatterInstructions } from './matter-instruct'

const WORDS = 'Count the large cups too.'
const MORE = 'And tell me the price of each.'
const NO = 'Not today, the shop is closed.'

let company: MatterCompany | undefined
let sheets: { id: string; chat: string }[] = []
/** While Pelago itself looks at a request, before anybody is asked. */
let ownLook: Promise<void> | undefined

function sheetFor(chat: string, signal?: AbortSignal) {
  const id = `P-${randomUUID().slice(0, 8)}`
  const waiter = registerExecutionApprovalWaiter({
    proposalId: id, sessionId: chat, botId: 'nora', action: 'exec.shell', fingerprint: id, ...(signal ? { signal } : {})
  })
  sheets.push({ id, chat })
  return waiter.promise
}

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  sheets = []
  ownLook = undefined
  standInRules.current = {
    covers: () => true,
    ended: () => {},
    answer: async ({ sessionId, signal }) => {
      await ownLook
      const decision = await sheetFor(sessionId, signal)
      return decision.approved
        ? { kind: 'allow' }
        : {
            kind: 'refuse',
            reason: decision.note ?? 'The owner said no.',
            ...(decision.interrupted ? { interrupted: true } : { byPerson: true, reasonFromPerson: true })
          }
    }
  }
})
afterEach(async () => {
  standInRules.current = null
  closeHostModelLedgerStore()
  forgetToolEntranceForTests()
  await company?.close()
  forgetBackgroundCommands()
  company = undefined
  vi.restoreAllMocks()
})

async function atWork(agent: StandInAgent, order: string, before?: (folder: string) => void) {
  const c = await openMatterCompany(agent, { endsAsInApp: true })
  company = c
  installToolEntrance(c.runtime)
  // Before the org host hears of it, as `botTurnEnded` does: what the turn left running is known then.
  c.host.subscribeTurnCompletions({
    id: 'commands',
    emit: (event) => {
      if (event.type === 'completion') {
        const { sessionId, turnId, outcome } = event.completion
        toolEntranceTurnEnded(c.runtime, sessionId, turnId, { outcome })
      }
    }
  })
  before?.(c.folder)
  const task = await c.handOut(null, 'nora', 'Cups', `Count the cups. ${order}`)
  const ref = { kind: 'task', id: task.delegationId } as const
  const notes = (...events: string[]): EngineNote[] => c.engineNotes().filter(({ event }) => events.includes(event))
  /** Each time these words came before the model. */
  const readings = (words: string): number =>
    notes('read', 'prompt').reduce((count, { text = '' }) => count + text.split(words).length - 1, 0)
  return {
    c,
    task,
    notes,
    readings,
    add: (text: string) => addMatterInstructions(c.runtime, ref, text),
    sheetOpen: (count = 1) => eventually(() => expect(sheets).toHaveLength(count)),
    decide: (approved: boolean, index = 0) =>
      resolveExecutionApprovalWaiter(sheets[index]!.id, approved ? { approved } : { approved, note: NO }),
    tell: (name: string) => writeFileSync(join(c.folder, `end-${name}`), 'done'),
    isRead: (words: string, ms?: number) => eventually(() => expect(readings(words)).toBe(1), ms),
    added: async () =>
      (await readMatterDetails(c.runtime, ref))!.events
        .filter(({ kind }) => kind === 'instructed')
        .map(({ note, outcome }) => [note, outcome]),
    waiting: async () =>
      (await unsettledQueuedMessages((await getStructuredAgentSessionHost()!.conversation(task.chat)).journal)).map(
        ({ state, body }) => [state, body.blocks.map((block) => (block.type === 'text' ? block.text : '')).join('')]
      ),
    /** The work went on in the one chat, and nobody was given the order again. */
    isOneChat: () => {
      const record = c.orgStore.getDelegation(task.delegationId)!
      expect(record.assigneeSessionId).toBe(task.chat)
      expect(record.lastError ?? null).toBeNull()
      expect(notes('prompt').filter(({ text = '' }) => text.includes('Count the cups.'))).toHaveLength(1)
      expect(c.events.map(({ type }) => type)).not.toContain('delegation.escalated_tier')
    },
    isHandedIn: () => eventually(() => expect(c.status(task.delegationId)).toBe('submitted'), 40_000)
  }
}

const ENGINES: readonly (readonly [string, StandInAgent])[] = [
  ['Antigravity', 'antigravity'],
  ['Codex', 'codex']
]
const LONG = { timeout: 90_000 }
/** The owner decides later than it takes a message to reach the engine. */
const aMoment = () => new Promise((resolve) => setTimeout(resolve, 500))

// The stand-ins are found with `ps`.
describe.skipIf(process.platform === 'win32').each(ENGINES)('what the owner adds while %s waits for a yes', (_name, agent) => {
  it('stays in the queue and is read once, in its order, when the owner says yes', LONG, async () => {
    const t = await atWork(agent, '[[wants cups]]')
    await t.sheetOpen()
    expect(await t.add(WORDS)).toEqual({ outcome: 'waits', name: 'Nora' })
    expect(await t.add(MORE)).toEqual({ outcome: 'waits', name: 'Nora' })
    expect(await t.waiting()).toEqual([['waiting', WORDS], ['waiting', MORE]])
    expect(await t.added()).toEqual([[WORDS, 'open'], [MORE, 'open']])
    expect(t.notes('refused', 'added')).toEqual([])

    t.decide(true)
    await t.isRead(WORDS)
    await t.isRead(MORE)
    const read = t.notes('read', 'prompt').map(({ text = '' }) => text)
    expect(read.findIndex((text) => text.includes(WORDS))).toBeLessThan(read.findIndex((text) => text.includes(MORE)))
    expect(await t.added()).toEqual([[WORDS, null], [MORE, null]])
    t.tell('cups')
    await t.isHandedIn()
    expect([t.readings(WORDS), t.readings(MORE), await t.waiting()]).toEqual([1, 1, []])
    t.isOneChat()
  })

  it('is read once when the owner says no, with the no', LONG, async () => {
    const t = await atWork(agent, '[[wants cups]]')
    await t.sheetOpen()
    expect((await t.add(WORDS)).outcome).toBe('waits')
    await aMoment()
    t.decide(false)
    await t.isRead(WORDS)
    await t.isHandedIn()
    expect([t.readings(WORDS), await t.waiting()]).toEqual([1, []])
    t.isOneChat()
  })

  it('is read once when the sheet is withdrawn', LONG, async () => {
    const t = await atWork(agent, '[[wants cups]]')
    await t.sheetOpen()
    expect((await t.add(WORDS)).outcome).toBe('waits')
    await aMoment()
    cancelExecutionApprovalsForSession(t.task.chat)
    await t.isRead(WORDS)
    expect(await t.waiting()).toEqual([])
    t.isOneChat()
  })

  it('is not read when the owner stops the task first', LONG, async () => {
    const t = await atWork(agent, '[[wants cups]]')
    await t.sheetOpen()
    expect((await t.add(WORDS)).outcome).toBe('waits')
    await aMoment()
    await t.c.stop(t.task.delegationId)
    await new Promise((resolve) => setTimeout(resolve, 1_500))
    expect(t.readings(WORDS)).toBe(0)
    expect(t.c.status(t.task.delegationId)).toBe('canceled')
    expect(t.notes('prompt').filter(({ text = '' }) => text.includes('Count the cups.'))).toHaveLength(1)
  })

  it('outlives a restart of the app', LONG, async () => {
    const t = await atWork(agent, '[[wants cups]]')
    await t.sheetOpen()
    expect((await t.add(WORDS)).outcome).toBe('waits')
    await aMoment()
    await t.c.quit()
    await t.c.startAgain()
    expect(await t.waiting()).toEqual([['waiting', WORDS]])
    // The owner has the work resumed.
    await t.c.ask(t.task.chat, 'Go on.')
    await t.isRead(WORDS)
    expect(await t.waiting()).toEqual([])
    t.isOneChat()
  })

  it('goes into the turn by the small icon as soon as the yes is there', LONG, async () => {
    const t = await atWork(agent, '[[wants cups]]')
    const { c, task } = t
    await t.sheetOpen()
    const nora = c.bot('nora')
    const messageId = mintAgentSessionOperationId(Date.now())
    await runtimeBotChats(c.runtime).sendToSession(nora.id, task.chat, WORDS, { messageId })
    const fence = c.store.getRecord(task.chat)!.lease.runtimeFence
    const fields = { messageId }
    const pressed = await c.host.queuedMessageSend(
      { callerKey: 'owner' },
      {
        envelope: {
          sessionId: task.chat,
          clientOperationId: mintAgentSessionOperationId(Date.now()),
          expectedRuntimeFence: fence,
          payloadFingerprint: computeAgentSessionPayloadFingerprint({ method: 'agentSession.queuedMessageSend', sessionId: task.chat, fields })
        },
        messageId
      }
    )
    expect(pressed).toMatchObject({ ok: true, value: { queued: { state: 'waiting' } } })
    // Shown as what it is: a message that waits, not one on its way.
    const page = await c.host.history({ sessionId: task.chat, direction: 'tail' })
    const [card] = (page.ok && page.page.queuedMessages) || []
    expect(card).toMatchObject({ messageId, state: 'waiting' })
    expect(card).not.toHaveProperty('steers')
    t.decide(true)
    // While the command still runs.
    await t.isRead(WORDS)
    t.tell('cups')
    await t.isHandedIn()
    expect(t.readings(WORDS)).toBe(1)
    t.isOneChat()
  })

  it('is read at once while the model thinks, and not lost when the step after it is refused', LONG, async () => {
    const t = await atWork(agent, '[[thinks first]] [[wants cups]]')
    await t.c.working(t.task.chat)
    await eventually(() => expect(t.notes('prompt')).toHaveLength(1))
    expect(await t.add(WORDS)).toEqual({ outcome: 'now', name: 'Nora' })
    t.tell('first')
    await t.sheetOpen()
    t.decide(false)
    await t.isRead(WORDS, 40_000)
    await t.isHandedIn()
    expect([t.readings(WORDS), await t.waiting()]).toEqual([1, []])
    t.isOneChat()
    if (agent === 'antigravity') {
      expect(t.notes('idle').map(({ text }) => text)).toEqual([
        "IDLE while 1 of the turn's 2 user inputs are still to arrive; waiting for the turn's run"
      ])
      // It went on with the no as well.
      expect(t.notes('prompt').at(-1)!.text).toContain(NO)
    }
  })
})

describe.skipIf(process.platform === 'win32')('Antigravity', () => {
  it('has a message refused that was on its way when its question came, and that is the end of nothing', LONG, async () => {
    const t = await atWork('antigravity', '[[wants cups]] [[late]]')
    await t.c.working(t.task.chat)
    await eventually(() => expect(t.notes('prompt')).toHaveLength(1))
    await new Promise((resolve) => setTimeout(resolve, 300))
    await t.add(WORDS)
    await eventually(() => expect(t.notes('refused').length).toBeGreaterThan(0))
    await eventually(async () => expect(await t.waiting()).toEqual([['waiting', WORDS]]))
    t.isOneChat()
    t.tell('late')
    await t.sheetOpen()
    t.decide(true)
    await t.isRead(WORDS, 40_000)
    t.tell('cups')
    await t.isHandedIn()
    expect(t.readings(WORDS)).toBe(1)
    t.isOneChat()
  })

  it('has a message refused for a reason of its own: the message is given back, and the turn goes on', LONG, async () => {
    const t = await atWork('antigravity', '[[thinks first]] [[wants cups]]')
    await eventually(() => expect(t.notes('prompt')).toHaveLength(1))
    writeFileSync(join(t.c.folder, 'refuses'), '')
    expect((await t.add(WORDS)).outcome).toBe('unreachable')
    expect(await t.waiting()).toEqual([['returned', WORDS]])
    await new Promise((resolve) => setTimeout(resolve, 1_000))
    expect(t.c.status(t.task.delegationId)).toBe('in_progress')
    t.isOneChat()
  })

  it('still fails the task when its order itself is refused', LONG, async () => {
    const t = await atWork('antigravity', '', (folder) => writeFileSync(join(folder, 'refuses'), ''))
    await eventually(() => expect(t.c.status(t.task.delegationId)).toBe('failed'), 40_000)
  })

  it('gets nothing while only Pelago looks at its question', LONG, async () => {
    const look = Promise.withResolvers<void>()
    ownLook = look.promise
    const t = await atWork('antigravity', '[[wants cups]]')
    await t.c.working(t.task.chat)
    await eventually(() => expect(t.c.host.deps.adapter.inputHeld?.(t.task.chat)).toBe(true))
    expect((await t.add(WORDS)).outcome).toBe('waits')
    expect(t.notes('refused')).toEqual([])
    look.resolve()
    await t.sheetOpen()
    t.decide(true)
    await t.isRead(WORDS)
    t.isOneChat()
  })

  it('goes on with both of two messages it had not read, in their order, and waits for a slow model', LONG, async () => {
    const t = await atWork('antigravity', '[[thinks first]] [[wants cups]]')
    await eventually(() => expect(t.notes('prompt')).toHaveLength(1))
    expect((await t.add(WORDS)).outcome).toBe('now')
    expect((await t.add(MORE)).outcome).toBe('now')
    // Longer than the time after a no: nobody takes a model that thinks for one that stands still.
    await new Promise((resolve) => setTimeout(resolve, 8_000))
    expect(t.notes('cancel-unanswered', 'start').filter(({ role }) => role === 'nora')).toHaveLength(1)
    t.tell('first')
    await t.sheetOpen()
    t.decide(false)
    await t.isRead(MORE, 40_000)
    const last = t.notes('prompt').at(-1)!.text!
    expect(last.indexOf(WORDS)).toBeGreaterThan(-1)
    expect(last.indexOf(WORDS)).toBeLessThan(last.indexOf(MORE))
    await t.isHandedIn()
    expect([t.readings(WORDS), t.readings(MORE)]).toEqual([1, 1])
    t.isOneChat()
  })

  it('stays stopped when the owner stops it while it stands still', LONG, async () => {
    const t = await atWork('antigravity', '[[thinks first]] [[wants cups]]')
    await eventually(() => expect(t.notes('prompt')).toHaveLength(1))
    await t.add(WORDS)
    t.tell('first')
    await t.sheetOpen()
    t.decide(false)
    await eventually(() => expect(t.notes('idle')).toHaveLength(1))
    await t.c.stop(t.task.delegationId)
    await new Promise((resolve) => setTimeout(resolve, 12_000))
    expect(t.c.status(t.task.delegationId)).toBe('canceled')
    expect(t.readings(WORDS)).toBe(0)
  })
})

describe.skipIf(process.platform === 'win32')('Pelago Direct', () => {
  it.each([true, false])('keeps what the owner adds in the queue until the sheet is decided (%s)', LONG, async (approved) => {
    const t = await atWork('pelago-direct', '[[writes cups.txt]]')
    await t.c.commandsRun(1)
    void sheetFor(t.task.chat)
    expect(await t.add(WORDS)).toEqual({ outcome: 'waits', name: 'Nora' })
    expect(await t.added()).toEqual([[WORDS, 'open']])
    await aMoment()
    t.decide(approved)
    await eventually(async () => expect(await t.added()).toEqual([[WORDS, null]]))
    expect(await t.waiting()).toEqual([])
    expect((await t.c.texts(t.task.chat)).filter((text) => text === WORDS)).toHaveLength(1)
  })
})
