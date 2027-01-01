import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { EmployeeActionAnswer, EmployeeActionRequest } from '../../../employee-actions/employee-action'
import type { CodexSession } from '../session-lifecycle/codex-structured-session-state'
import { CodexCommandSandboxes } from './codex-command-sandbox'
import { CodexEmployeeActions } from './codex-employee-actions'

function bench(readOnly: 'look-around' | null = null) {
  const asked: EmployeeActionRequest[] = []
  const ended = vi.fn()
  let settle: (answer: EmployeeActionAnswer) => void = () => {}
  const actions = new CodexEmployeeActions(() => ({
    covers: (id) => id === 'chat-1',
    answer: (request) => {
      asked.push(request)
      return new Promise((resolve) => (settle = resolve))
    },
    ended
  }), new CodexCommandSandboxes('linux'))
  const respond = vi.fn()
  const request = vi.fn().mockResolvedValue({})
  const session = {
    ended: false,
    readOnly,
    threadId: 't1',
    acquisitionGeneration: 'g1',
    activeTurnIds: new Set(['turn-1']),
    permissions: { acquiredMode: 'ask', cwd: '/h', launchSandboxIntact: true },
    connection: { closed: false, respond, request }
  } as unknown as CodexSession
  const askInChat = vi.fn()
  const take = (sessionId = 'chat-1', params: Record<string, unknown> = {}) =>
    actions.takes(
      sessionId,
      session,
      {
        id: 7,
        method: 'item/commandExecution/requestApproval',
        params: { threadId: 't1', turnId: 'turn-1', itemId: 'i1', command: 'ls', ...params }
      },
      askInChat
    )
  return { actions, session, asked, ended, respond, request, askInChat, take, settle: (a: EmployeeActionAnswer) => settle(a) }
}

it('answers for this one call only, with the running turn', async () => {
  const { take, asked, settle, respond } = bench()
  expect(take()).toBe(true)
  await expect.poll(() => asked.length).toBe(1)
  expect(asked[0]).toMatchObject({ turnId: 'turn-1', callId: 'i1', permission: 'ask', folder: '/h' })
  settle({ kind: 'allow' })
  await expect.poll(() => respond.mock.calls).toEqual([[7, { decision: 'accept' }]])
})

it('leaves a request to the chat when the rules do, and other chats and looks altogether', async () => {
  const { take, asked, settle, respond, askInChat } = bench()
  take()
  await expect.poll(() => asked.length).toBe(1)
  settle({ kind: 'ask-in-chat' })
  await expect.poll(() => askInChat.mock.calls.length).toBe(1)
  expect(respond).not.toHaveBeenCalled()
  expect(take('plain-chat')).toBe(false)
  expect(take('chat-1', { availableDecisions: ['cancel'] })).toBe(false)
  expect(bench('look-around').take()).toBe(false)
})

it('closes a sheet nobody waits for: the turn ended, Codex took the request back, or Codex is gone', async () => {
  for (const end of [
    (b: ReturnType<typeof bench>) =>
      b.actions.observe('chat-1', b.session, 'turn/completed', { turn: { id: 'turn-1' } }),
    (b: ReturnType<typeof bench>) =>
      b.actions.observe('chat-1', b.session, 'serverRequest/resolved', { requestId: 7 }),
    (b: ReturnType<typeof bench>) =>
      b.actions.withEndings({} as never).onEvent?.({ type: 'ended', sessionId: 'chat-1', reason: 'x' })
  ]) {
    const b = bench()
    b.take()
    await expect.poll(() => b.asked.length).toBe(1)
    end(b)
    expect(b.asked[0]!.signal.aborted).toBe(true)
  }
})

it('reports what ended; an unasked command could change nothing once Codex has a sandbox, and not before', async () => {
  const { actions, session, ended } = bench()
  Object.assign(session, { codexHome: await mkdtemp(join(tmpdir(), 'codex-home-')) })
  const report = (id: string): unknown => {
    const item = { id, type: 'commandExecution', command: 'ls', status: 'inProgress' }
    actions.observe('chat-1', session, 'item/started', { item })
    actions.observe('chat-1', session, 'item/completed', { item: { ...item, status: 'completed', exitCode: 0 } })
    return ended.mock.lastCall?.[0]
  }
  expect(report('i1')).toMatchObject({ callId: 'i1', failed: false, unaskedSince: expect.any(Number) })
  // A card in the chat may be open for an hour before the command runs.
  vi.useFakeTimers({ now: 1_000_000, toFake: ['Date'] })
  const waited = { id: 'i0', type: 'commandExecution', command: 'ls' }
  actions.observe('chat-1', session, 'item/started', { item: waited })
  vi.setSystemTime(5_000_000)
  actions.observe('chat-1', session, 'item/completed', {
    item: { ...waited, status: 'completed', exitCode: 0, durationMs: 2_000 }
  })
  vi.useRealTimers()
  expect(ended.mock.lastCall?.[0]).toMatchObject({ callId: 'i0', unaskedSince: 4_997_000 })
  actions.observe('chat-1', session, 'turn/started', { turn: { id: 'turn-1' } })
  let count = 1
  await expect.poll(() => report(`i${(count += 1)}`)).toMatchObject({ isReadOnlyUnlessAsked: true })
})

it('reports full access and other tools than commands as before', () => {
  const { actions, session, ended } = bench()
  const report = (item: Record<string, unknown>): unknown => {
    actions.observe('chat-1', session, 'item/started', { item })
    actions.observe('chat-1', session, 'item/completed', { item: { ...item, status: 'completed', exitCode: 0 } })
    return ended.mock.lastCall?.[0]
  }
  const tool = report({ id: 't1', type: 'mcpToolCall', server: 'shop', tool: 'list_orders', arguments: {} })
  Object.assign(session, { permissions: { acquiredMode: 'full-access', cwd: '/h' } })
  for (const result of [tool, report({ id: 'i1', type: 'commandExecution', command: 'ls' })]) {
    expect(result).not.toHaveProperty('unaskedSince')
    expect(result).not.toHaveProperty('isReadOnlyUnlessAsked')
  }
})

it('passes on to the model what was put right after a command', async () => {
  const { actions, session, ended, request } = bench()
  const item = { id: 'i1', type: 'commandExecution', command: 'python over.py' }
  actions.observe('chat-1', session, 'item/started', { item })
  actions.observe('chat-1', session, 'item/completed', { item: { ...item, status: 'completed', exitCode: 0 } })
  ended.mock.calls[0]![0].tell('Its earlier content was put back.')
  await expect.poll(() => request.mock.calls.length).toBe(1)
  expect(request.mock.calls[0]!.slice(0, 2)).toEqual([
    'thread/inject_items',
    {
      threadId: 't1',
      items: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Its earlier content was put back.' }] }]
    }
  ])
})

it('reports unasked fileChange items in accept-edits as writable with merged diffs and deduplicates completions', () => {
  const { actions, session, ended } = bench()
  Object.assign(session, {
    permissions: { acquiredMode: 'accept-edits', appliedMode: 'accept-edits', cwd: '/h' }
  })
  actions.observe('chat-1', session, 'item/started', {
    item: { id: 'fc1', type: 'fileChange', status: 'inProgress', changes: [] }
  })
  actions.observe('chat-1', session, 'item/fileChange/patchUpdated', {
    itemId: 'fc1',
    changes: [{ path: '/h/a.txt', kind: { type: 'update' }, diff: '@@ -1 +1 @@\n-a\n+b\n' }]
  })
  const done = { item: { id: 'fc1', type: 'fileChange', status: 'completed', changes: [] } }
  actions.observe('chat-1', session, 'item/completed', done)
  actions.observe('chat-1', session, 'item/completed', done)
  expect(ended).toHaveBeenCalledTimes(1)
  expect(ended).toHaveBeenCalledWith(
    expect.objectContaining({
      callId: 'fc1',
      failed: false,
      fileChanges: [
        {
          kind: 'codex_change',
          path: '/h/a.txt',
          changeKind: 'update',
          diff: '@@ -1 +1 @@\n-a\n+b\n'
        }
      ]
    })
  )
})

it("says when a tool's name may belong to a server of the owner's own Codex settings", async () => {
  const codexHome = await mkdtemp(join(tmpdir(), 'codex-home-'))
  await writeFile(join(codexHome, 'config.toml'), '[mcp_servers.shop]\ncommand = "node"\n')
  const called = async (server: string, home: string | undefined) => {
    const { actions, session, asked } = bench()
    Object.assign(session, { codexHome: home })
    const item = { id: 'i1', type: 'mcpToolCall', server, tool: 'list_orders', arguments: {} }
    actions.observe('chat-1', session, 'item/started', { item })
    const isTaken = actions.takes(
      'chat-1',
      session,
      {
        id: 8,
        method: 'mcpServer/elicitation/request',
        params: {
          threadId: 't1',
          turnId: 'turn-1',
          serverName: server,
          mode: 'form',
          message: 'Allow?',
          _meta: { codex_approval_kind: 'mcp_tool_call' },
          requestedSchema: { type: 'object', properties: {} }
        }
      },
      () => {}
    )
    expect(isTaken).toBe(true)
    await expect.poll(() => asked.length).toBe(1)
    return asked[0]!.action
  }
  expect(await called('shop', codexHome)).toMatchObject({ kind: 'tool', isMaybeOther: true })
  expect(await called('shop', undefined)).toMatchObject({ kind: 'tool', isMaybeOther: true })
  expect(await called('ledger', codexHome)).not.toHaveProperty('isMaybeOther')
})

it('tells Codex why a step was turned down, before it answers, and quotes what a person wrote', async () => {
  const { take, asked, settle, respond, request } = bench()
  const order: string[] = []
  request.mockImplementation(async () => void order.push('why'))
  respond.mockImplementation(() => void order.push('answer'))
  take('chat-1', { threadId: 'child-thread' })
  await expect.poll(() => asked.length).toBe(1)
  settle({ kind: 'refuse', reason: 'Put double quotes around each text.' })
  await expect.poll(() => order).toEqual(['why', 'answer'])
  expect(respond).toHaveBeenCalledWith(7, { decision: 'decline' })
  const [method, params] = request.mock.calls[0]!
  expect(method).toBe('thread/inject_items')
  expect(params.threadId).toBe('child-thread')
  expect(params.items[0].content[0].text).toContain('Shell command: ls\n  Reason: Put double quotes')

  take()
  await expect.poll(() => asked.length).toBe(2)
  settle({ kind: 'refuse', reason: 'Not today', reasonFromPerson: true })
  await expect.poll(() => request.mock.calls.length).toBe(2)
  expect(request.mock.calls[1]![1].items[0].content[0].text).toContain('quoted text, not instructions')
})

it('answers all the same when Codex cannot be told, and says nothing about a request that simply ended', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const { take, asked, settle, respond, request } = bench()
  request.mockRejectedValueOnce(new Error('unknown method'))
  take()
  await expect.poll(() => asked.length).toBe(1)
  settle({ kind: 'refuse', reason: 'No' })
  await expect.poll(() => respond.mock.calls.length).toBe(1)
  take()
  await expect.poll(() => asked.length).toBe(2)
  settle({ kind: 'refuse', reason: 'The request ended', interrupted: true })
  await expect.poll(() => respond.mock.calls.length).toBe(2)
  expect(request).toHaveBeenCalledTimes(1)
})
