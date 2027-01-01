import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PelagoEmployeeToolRunResult } from '../../../shared/ztc-bots/pelago-employee-tool-contract'
import { ToolTickets, type ToolTicketCall, type ToolTicketRow } from './tool-tickets'

const LIMIT = 1_000
let saved: ToolTicketRow[]
let deliveredIds: string[]
let settledLate: ToolTicketRow[]
let hasSheet: boolean
let tickets: ToolTickets

type Run = { signal: AbortSignal; end: (result: PelagoEmployeeToolRunResult) => void }
let runs: Run[]

const request = (over: Partial<ToolTicketCall> = {}): ToolTicketCall => ({
  botId: 'ada',
  sessionId: 'chat-1',
  tool: 'server_run',
  args: { server: 'web', command: 'restart nginx' },
  label: 'server_run · web',
  callerGone: new AbortController().signal,
  run: (signal) => new Promise((end) => runs.push({ signal, end })),
  ...over
})
const ok = (text: string): PelagoEmployeeToolRunResult => ({ text, isError: false })
const later = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms)

beforeEach(() => {
  vi.useFakeTimers()
  saved = []
  deliveredIds = []
  settledLate = []
  runs = []
  hasSheet = false
  tickets = new ToolTickets({
    store: {
      save: async (row) => void saved.push(row),
      markDelivered: async (id) => void deliveredIds.push(id)
    },
    hasOpenSheet: () => hasSheet,
    onDeferredSettled: (row) => settledLate.push(row),
    answerWithinMs: LIMIT
  })
})
afterEach(() => vi.useRealTimers())

describe('a request at the tool entrance', () => {
  it('that ends in time is answered with its result and leaves nothing behind', async () => {
    const answer = tickets.call(request())
    runs[0]!.end(ok('restarted'))
    expect(await answer).toEqual({ kind: 'done', result: ok('restarted') })
    expect(saved).toEqual([])
    expect(tickets.hasOpen('chat-1')).toBe(false)
  })

  it('that takes longer is answered in time, goes on, and reports its end once', async () => {
    hasSheet = true
    const answer = tickets.call(request())
    await later(LIMIT)
    expect(await answer).toMatchObject({ kind: 'waiting', phase: 'sheet', joined: false })
    expect(saved.at(-1)).toMatchObject({ phase: 'sheet', resultText: null })
    expect(runs[0]!.signal.aborted).toBe(false)
    expect(tickets.hasOpen('chat-1')).toBe(true)

    runs[0]!.end(ok('restarted'))
    await later(0)
    expect(settledLate).toHaveLength(1)
    expect(saved.at(-1)).toMatchObject({ phase: 'settled', resultText: 'restarted' })
    expect(tickets.undelivered('chat-1')).toHaveLength(1)
    await tickets.delivered(settledLate[0]!.ticketId)
    expect(deliveredIds).toEqual([settledLate[0]!.ticketId])
    expect(tickets.hasOpen('chat-1')).toBe(false)
  })

  it('whose late result has a picture says how to see it', async () => {
    const answer = tickets.call(request())
    await later(LIMIT)
    await answer
    runs[0]!.end({ ...ok('photo.png'), images: [{ mediaType: 'image/png', data: 'AA==' }] })
    await later(0)
    expect(saved.at(-1)?.resultText).toMatch(/^photo\.png\n.*once more/)
  })

  it('sent again while the first is open joins it, whatever the order of its fields', async () => {
    const first = tickets.call(request())
    await later(LIMIT)
    await first
    const again = tickets.call(request({ args: { command: 'restart nginx', server: 'web' } }))
    await later(LIMIT)
    expect(await again).toMatchObject({ kind: 'waiting', joined: true })
    expect(runs).toHaveLength(1)
  })

  it('sent again after its end, before the message went out, gets the result and is not run twice', async () => {
    const first = tickets.call(request())
    await later(LIMIT)
    await first
    runs[0]!.end(ok('restarted'))
    await later(0)
    expect(await tickets.call(request())).toEqual({ kind: 'done', result: ok('restarted') })
    expect(runs).toHaveLength(1)
    expect(tickets.undelivered('chat-1')).toEqual([])
    expect(deliveredIds).toHaveLength(1)
  })

  it('that ends while a repeat waits is answered there, without a message on top', async () => {
    const first = tickets.call(request())
    await later(LIMIT)
    await first
    const again = tickets.call(request())
    runs[0]!.end(ok('restarted'))
    expect(await again).toEqual({ kind: 'done', result: ok('restarted') })
    expect(settledLate).toEqual([])
    expect(tickets.undelivered('chat-1')).toEqual([])
  })

  it('is another one in another chat, with another value, or after it was over', async () => {
    void tickets.call(request())
    void tickets.call(request({ sessionId: 'chat-2' }))
    void tickets.call(request({ args: { server: 'web', command: 'reboot' } }))
    expect(runs).toHaveLength(3)
    runs[0]!.end(ok('done'))
    await later(0)
    void tickets.call(request())
    expect(runs).toHaveLength(4)
  })

  it('whose engine hangs up before an answer is stopped', async () => {
    const gone = new AbortController()
    const answer = tickets.call(request({ callerGone: gone.signal }))
    gone.abort()
    expect(await answer).toMatchObject({ kind: 'done', result: { isError: true } })
    expect(runs[0]!.signal.aborted).toBe(true)
    expect(tickets.hasOpen('chat-1')).toBe(false)
  })

  it('goes on when only a repeat of it hangs up', async () => {
    const first = tickets.call(request())
    await later(LIMIT)
    await first
    const gone = new AbortController()
    const again = tickets.call(request({ callerGone: gone.signal }))
    gone.abort()
    await again
    expect(runs[0]!.signal.aborted).toBe(false)
  })

  it('stopped by the owner ends its work and delivers nothing, however it ends', async () => {
    const first = tickets.call(request())
    await later(LIMIT)
    await first
    expect(tickets.stopWhere((row) => row.sessionId === 'chat-1')).toBe(1)
    expect(runs[0]!.signal.aborted).toBe(true)
    runs[0]!.end(ok('too late'))
    await later(0)
    expect(settledLate).toEqual([])
    expect(tickets.undelivered('chat-1')).toEqual([])
    expect(deliveredIds).toHaveLength(1)
  })

  it('says "nothing was done yet" only when it is certain', async () => {
    hasSheet = true
    void tickets.call(request({ args: { server: 'web', command: 'other' } }))
    const answer = tickets.call(request())
    await later(LIMIT)
    // Two requests of one chat, one sheet: nobody knows here whose it is.
    expect(await answer).toMatchObject({ phase: 'working' })
  })

  it('may have begun once its sheet was answered', async () => {
    hasSheet = true
    const first = tickets.call(request())
    await later(LIMIT)
    await first
    await tickets.sheetClosed('chat-1')
    expect(saved.at(-1)).toMatchObject({ phase: 'working' })
  })

  it('that breaks is answered with the reason', async () => {
    const answer = tickets.call(request({ run: async () => { throw new Error('no route') } }))
    expect(await answer).toEqual({ kind: 'done', result: { text: 'no route', isError: true } })
  })
})
