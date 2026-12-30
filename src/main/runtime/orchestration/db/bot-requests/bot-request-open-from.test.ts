import { afterEach, beforeEach, expect, it } from 'vitest'
import { OrchestrationDb } from '../orchestration-db'

const LEAD = 'orca_session_id:lead-chat'
let db: OrchestrationDb
beforeEach(() => {
  db = new OrchestrationDb(':memory:')
})
afterEach(() => db.close())

function handOver(purpose: 'handoff' | 'question' | 'status', from = LEAD): string {
  const sent = db.admitBotRequest({
    rootKey: `root-${from}-${purpose}`,
    fromBotId: 'lead',
    toBotId: 'colleague',
    purpose,
    depth: 1,
    record: '{}',
    message: { from, to: 'bot:colleague', subject: 'Price list', body: 'Please make it.' }
  })
  return sent.kind === 'sent' ? sent.message.id : sent.messageId
}

it('knows whether a chat still waits for a colleague', () => {
  const waits = (...handles: string[]) => db.hasOpenBotRequestFrom(handles, 12)
  expect(waits(LEAD)).toBe(false)
  expect(waits()).toBe(false)

  handOver('status')
  expect(waits(LEAD)).toBe(false)

  const id = handOver('handoff')
  expect(waits(LEAD)).toBe(true)
  expect(waits('orca_session_id:other-chat')).toBe(false)
  expect(waits('orca_session_id:other-chat', LEAD)).toBe(true)

  db.recordBotAnswer(id)
  expect(waits(LEAD)).toBe(false)
})
