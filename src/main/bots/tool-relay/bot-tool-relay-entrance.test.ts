// Pelago's own tools on the relay, over real HTTP: who gets in, and what they are answered.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import { ToolEntrance, type ToolEntrancePorts } from '../../pelago-tools/entrance/tool-entrance'
import { BotToolRelay } from './bot-tool-relay'
import { call, json } from './bot-tool-relay.test-fixtures'

const ada = { id: 'ada', name: 'Ada' } as Bot
const SEARCH = { name: 'web_search', description: 'Search', inputSchema: { type: 'object' } }
const UNDO = {
  name: 'undo_file_change',
  description: 'Undo changes to a file.',
  inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] }
}
let relay: BotToolRelay
let isOn: boolean
let isPaused: boolean
let run: ReturnType<typeof vi.fn<ToolEntrancePorts['run']>>
let hashes: Map<string, { sessionId: string; botId: string }>

function newEntrance(over: Partial<ToolEntrancePorts> = {}): ToolEntrance {
  return new ToolEntrance({
    version: '1.0.0',
    isOn: async () => isOn,
    employeeOf: (sessionId) =>
      sessionId.startsWith('ada-') ? { bot: { ...ada, paused: isPaused }, isIsolatedStep: false } : null,
    toolsOf: async () => [SEARCH, UNDO],
    run,
    keys: {
      save: async ({ keyHash, sessionId, botId }) => void hashes.set(keyHash, { sessionId, botId }),
      find: async (keyHash) => hashes.get(keyHash) ?? null
    },
    tickets: { save: async () => {}, markDelivered: async () => {} },
    hasOpenSheet: () => false,
    onSheetsChanged: () => () => {},
    onDeferredSettled: () => {},
    ...over
  })
}

beforeEach(() => {
  relay = new BotToolRelay(fetch)
  isOn = true
  isPaused = false
  hashes = new Map()
  run = vi.fn<ToolEntrancePorts['run']>(async () => ({ text: 'found', isError: false }))
  relay.toolEntrance = newEntrance()
})
afterEach(() => relay.close())

async function door(owner = 'ada', sessionId = 'ada-1') {
  const { origin, token } = await relay.grant(owner, {})
  const path = await (relay.toolEntrance as ToolEntrance).pathFor({ sessionId, botId: 'ada', engine: 'codex' })
  return { url: `${origin}${path}`, origin, token }
}
const send = async (
  to: { url: string; token: string },
  method: string,
  params: unknown = {},
  headers: Record<string, string> = {}
) => {
  const answer = await call(to.url, {
    headers: { ...json, authorization: `Bearer ${to.token}`, ...headers },
    body: JSON.stringify({ jsonrpc: '2.0', id: 7, method, params })
  })
  return { status: answer.status, body: answer.body ? JSON.parse(answer.body) : null }
}
const search = { name: 'web_search', arguments: { query: '天气 "今天"' } }

describe('the tool entrance on the relay', () => {
  it('introduces itself, lists the tools and runs a call in the chat its address belongs to', async () => {
    const to = await door()
    const hello = await send(to, 'initialize', { protocolVersion: '2025-06-18' })
    expect(hello.body).toMatchObject({
      id: 7,
      result: { protocolVersion: '2025-06-18', serverInfo: { name: 'pelago' }, capabilities: { tools: {} } }
    })
    expect((await send(to, 'tools/list')).body.result.tools).toMatchObject([
      { name: 'web_search' },
      { name: 'find_tools' },
      { name: 'use_tool' }
    ])
    expect((await send(to, 'tools/call', search)).body.result).toEqual({
      content: [{ type: 'text', text: 'found' }],
      isError: false
    })
    expect(run).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: 'ada-1', tool: 'web_search', args: search.arguments })
    )
  })

  it('takes the chat from the address, never from what the employee writes', async () => {
    const to = await door()
    await send(to, 'tools/call', {
      name: 'web_search',
      arguments: { query: 'x', sessionId: 'ada-2' },
      _meta: { sessionId: 'ada-2' },
      sessionId: 'ada-2'
    })
    expect(run.mock.calls[0]![0].sessionId).toBe('ada-1')
  })

  it.each([
    ['a browser page', { origin: 'http://localhost:5173' }, 403],
    ['a name that was pointed at this computer', { host: 'evil.example' }, 403],
    ['no token', { authorization: '' }, 401],
    ['a made-up token', { authorization: 'Bearer nobody' }, 401]
  ])('turns away %s', async (_who, headers, status) => {
    const to = await door()
    expect((await send(to, 'tools/call', search, headers)).status).toBe(status)
    expect(run).not.toHaveBeenCalled()
  })

  it('turns away another employee and an unknown address', async () => {
    const to = await door()
    const { token } = await relay.grant('bob', {})
    expect((await send({ ...to, token }, 'tools/call', search)).status).toBe(404)
    const guessed = `${to.origin}/employee-tools/${'A'.repeat(43)}/mcp`
    expect((await send({ ...to, url: guessed }, 'tools/call', search)).status).toBe(404)
    expect(run).not.toHaveBeenCalled()
  })

  it('knows a chat again after the app was started anew, and gives each chat its own address', async () => {
    const to = await door()
    expect((await door('ada', 'ada-2')).url).not.toBe(to.url)
    expect((await door()).url).toBe(to.url)
    relay.toolEntrance = newEntrance()
    expect((await send(to, 'tools/call', search)).body.result.isError).toBe(false)
  })

  it('runs nothing for a paused employee, a chat of nobody, or when it is switched off', async () => {
    const to = await door()
    const nobody = await door('ada', 'other-1')
    isPaused = true
    expect((await send(to, 'tools/call', search)).body.result.isError).toBe(true)
    isPaused = false
    expect((await send(nobody, 'tools/call', search)).body.result.isError).toBe(true)
    isOn = false
    const off = (await send(to, 'tools/call', search)).body.result
    expect(off).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('pelago bot') }] })
    expect((await send(to, 'tools/list')).body.result.tools).toEqual([])
    expect(run).not.toHaveBeenCalled()
  })

  it('says so for a tool it does not have, a broken message and a stream', async () => {
    const to = await door()
    expect((await send(to, 'tools/call', { name: 'run_shell', arguments: {} })).body.error).toBeDefined()
    expect((await send(to, 'tools/call', { name: 'web_search', arguments: [] })).body.error).toBeDefined()
    const headers = { ...json, authorization: `Bearer ${to.token}` }
    expect((await call(to.url, { headers, body: '{' })).status).toBe(400)
    expect((await call(to.url, { headers, method: 'GET' })).status).toBe(405)
    const note = JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })
    expect((await call(to.url, { headers, body: note })).status).toBe(202)
    expect(run).not.toHaveBeenCalled()
  })

  it('finds a tool that is not in the list and runs it by name, with no key in any answer', async () => {
    const to = await door()
    const found = (await send(to, 'tools/call', { name: 'find_tools', arguments: { query: 'undo' } })).body.result
    expect(found.isError).toBe(false)
    expect(found.content[0].text).toContain('## undo_file_change')
    expect(run).not.toHaveBeenCalled()
    const undo = { name: 'undo_file_change', arguments: { path: 'a.docx' } }
    expect((await send(to, 'tools/call', { name: 'use_tool', arguments: undo })).body.result).toEqual({
      content: [{ type: 'text', text: 'found' }],
      isError: false
    })
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ tool: 'undo_file_change', args: undo.arguments }))
    const key = /employee-tools\/([^/]+)/.exec(to.url)![1]!
    const all = [await send(to, 'initialize'), await send(to, 'tools/list'), found, await send(to, 'tools/call', { name: 'use_tool', arguments: { name: 'nope', arguments: {} } })]
    expect(JSON.stringify(all)).not.toContain(key)
    expect(JSON.stringify(all)).not.toContain(to.token)
  })

  it('does nothing for a use that names no tool of Pelago, or leaves out what the tool needs', async () => {
    const to = await door()
    for (const given of [{}, { name: 'run_shell', arguments: { command: 'dir' } }, { name: 'undo_file_change', arguments: {} }]) {
      const { isError, content } = (await send(to, 'tools/call', { name: 'use_tool', arguments: given })).body.result
      expect(isError).toBe(true)
      expect(content[0].text).toContain('Nothing was done')
    }
    expect(run).not.toHaveBeenCalled()
  })

  it('hands a picture over as a picture', async () => {
    run.mockResolvedValueOnce({
      text: 'photo.png, 20 x 10',
      isError: false,
      images: [{ mediaType: 'image/png', data: 'iVBORw0=' }]
    })
    expect((await send(await door(), 'tools/call', search)).body.result.content).toEqual([
      { type: 'text', text: 'photo.png, 20 x 10' },
      { type: 'image', mimeType: 'image/png', data: 'iVBORw0=' }
    ])
  })

  it('answers a long call in time and tells the employee not to send it again', async () => {
    relay.toolEntrance = newEntrance({ run: () => new Promise(() => {}), answerWithinMs: 20 })
    const { isError, content } = (await send(await door(), 'tools/call', search)).body.result
    expect(isError).toBe(false)
    expect(content[0].text).toContain('Do not send the request again')
  })

  it('has an address only for the engines that need it, and only when it is on', async () => {
    const entrance = newEntrance()
    const chat = { sessionId: 'ada-1', botId: 'ada' }
    expect(await entrance.pathFor({ ...chat, engine: 'antigravity' })).not.toBeNull()
    expect(await entrance.pathFor({ ...chat, engine: 'pelago-direct' })).toBeNull()
    isOn = false
    expect(await entrance.pathFor({ ...chat, engine: 'codex' })).toBeNull()
  })
})
