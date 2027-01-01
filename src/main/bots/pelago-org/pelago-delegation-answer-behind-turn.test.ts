// Seen in the app: the answer came 13 seconds after the question, while the employee still finished its turn. The end
// of that turn ("waiting for your number") was handed to the manager as a report.
import { afterEach, describe, expect, it } from 'vitest'
import { makeTestBot } from '../bot.test-fixture'
import { computeDelegationLiveProgress } from './pelago-delegation-live-progress'
import { PelagoDelegationSupervisor } from './pelago-delegation-supervisor'
import { inProcessPelagoOrg } from './pelago-org-ops'
import { PelagoOrgStore } from './pelago-org-store'

const lead = makeTestBot({ id: 'lead', name: 'Lead', chatSessionId: 'chat-lead', org: { role: 'lead' } })
const member = makeTestBot({
  id: 'member',
  name: 'Member',
  chatSessionId: 'chat-member',
  org: { role: 'member', managerBotId: 'lead' }
})
const stores: PelagoOrgStore[] = []

async function askedTask(running: () => boolean) {
  const store = PelagoOrgStore.open(':memory:')
  stores.push(store)
  const delivered: string[] = []
  const supervisor = new PelagoDelegationSupervisor({
    store: () => inProcessPelagoOrg(() => store),
    listBots: () => [lead, member],
    readPolicy: async () => ({ policy: 'balanced', defaultTimeoutMinutes: 10 }),
    startSubordinateSession: async () => 'task-chat',
    sendToBotSession: async (_bot, _sessionId, prompt) => {
      delivered.push(prompt)
    },
    deliverWorkMessage: async (_bot, sessionId, prompt) => {
      delivered.push(prompt)
      return { sessionId: sessionId ?? 'task-chat', delivered: true }
    },
    hasSession: () => true,
    isTurnRunning: running,
    hasActiveWorkersForSession: () => false,
    emitEvent: async () => {},
    notifyChanged: () => {}
  })
  const { delegationId } = await supervisor.dispatch({
    issuerBot: lead,
    issuerSessionId: 'chat-lead',
    toBot: member.id,
    title: 'Discount',
    body: 'Write the discount'
  })
  const asked = await supervisor.askQuestion({
    callerBot: member,
    callerSessionId: 'task-chat',
    delegationId,
    question: 'What is the discount?'
  })
  const questionId = asked.question?.questionId ?? ''
  const answer = () =>
    supervisor.answerQuestion({ callerBot: lead, callerSessionId: 'chat-lead', questionId, text: '8' })
  const endTurn = (assistantText: string) =>
    supervisor.onSubordinateTurnFinished({
      botId: member.id,
      sessionId: 'task-chat',
      outcome: 'success',
      assistantText
    })
  const now = () => store.getDelegation(delegationId)!
  return { supervisor, delegationId, answer, endTurn, now }
}

describe('an answer that waits behind the turn it was asked in', () => {
  afterEach(() => stores.splice(0).forEach((store) => store.dispose()))

  it('does not take the end of that turn for a report, but the end of the next one', async () => {
    let running = true
    const task = await askedTask(() => running)
    await task.answer()
    await task.endTurn('I asked and wait for the number.')
    expect(task.now().status).toBe('in_progress')

    running = true
    await task.endTurn('Done: the discount is 8.')
    expect(task.now()).toMatchObject({ status: 'submitted', autoCaptured: true })
  })

  it('takes the end of the turn the answer started for a report', async () => {
    let running = true
    const task = await askedTask(() => running)
    await task.endTurn('I asked and wait for the number.')
    running = false
    await task.answer()
    await task.endTurn('Done: the discount is 8.')
    expect(task.now().status).toBe('submitted')
  })

  it('says a task is handed in, not what the employee noted before', async () => {
    const task = await askedTask(() => false)
    await task.endTurn('I asked and wait for the number.')
    await task.answer()
    await task.supervisor.recordProgress({
      callerBot: member,
      callerSessionId: 'task-chat',
      delegationId: task.delegationId,
      note: 'Waiting for the number'
    })
    await task.endTurn('Done')
    const progress = computeDelegationLiveProgress({
      delegation: task.now(),
      botNameById: new Map(),
      now: Date.now()
    })
    expect(progress.source).toBe('status')
    expect(progress.note).not.toContain('Waiting for the number')
  })
})
