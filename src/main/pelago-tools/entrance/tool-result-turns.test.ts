import { beforeEach, describe, expect, it } from 'vitest'
import { ToolResultTurns, type ResultMessage } from './tool-result-turns'

let open: { sessionId: string; createdAt: number }[]
let turns: ToolResultTurns
let ready: () => void
const message = (id: string): ResultMessage => ({ sessionId: 'chat', clientMessageId: id, fingerprint: 'f' })
const isSettled = async (promise: Promise<unknown>): Promise<boolean> =>
  Promise.race([promise.then(() => true), new Promise<false>((end) => setTimeout(() => end(false), 5))])

beforeEach(() => {
  open = [{ sessionId: 'chat', createdAt: 10 }]
  const known = new Promise<void>((resolve) => (ready = resolve))
  turns = new ToolResultTurns({ list: (id) => open.filter((one) => one.sessionId === id), ready: () => known })
})

describe('work whose turn ended while a request waits', () => {
  it('goes on with the message that brings the result', async () => {
    ready()
    const next = turns.next('chat', 5)
    expect(await isSettled(next)).toBe(false)
    turns.messageSent('T-1', open[0]!, message('m-1'))
    expect(await next).toEqual(message('m-1'))
    open = []
    expect(await turns.next('chat', 5)).toBeNull()
  })

  it('hears of a message that was sent before it asked, once', async () => {
    ready()
    turns.messageSent('T-1', open[0]!, message('m-1'))
    open = []
    expect(await turns.next('chat', 5)).toEqual(message('m-1'))
    expect(await turns.next('chat', 5)).toBeNull()
  })

  it('is over when the request is stopped, and never takes an older or another chat’s one', async () => {
    ready()
    expect(await turns.next('chat', 11)).toBeNull()
    expect(await turns.next('other', 5)).toBeNull()
    const next = turns.next('chat', 5)
    open = []
    turns.changed()
    expect(await next).toBeNull()
  })

  it('waits after a restart until it is known what was left open', async () => {
    open = []
    const next = turns.next('chat', 5)
    expect(await isSettled(next)).toBe(false)
    open = [{ sessionId: 'chat', createdAt: 10 }]
    ready()
    expect(await isSettled(next)).toBe(false)
    turns.messageSent('T-1', open[0]!, message('m-1'))
    expect(await next).toEqual(message('m-1'))
  })

  it('marks exactly the turn that ended with it', () => {
    turns.turnEnded('chat', 'turn-1')
    expect(turns.isUnfinished('chat', 'turn-1')).toBe(true)
    expect(turns.isUnfinished('chat', 'turn-2')).toBe(false)
    open = []
    turns.turnEnded('chat', 'turn-2')
    expect(turns.isUnfinished('chat', 'turn-2')).toBe(false)
  })
})
