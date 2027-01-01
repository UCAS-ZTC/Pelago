import { symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { mcpMatterKey } from '../pelago-direct/pelago-direct-matter-scope'
import type { EmployeeAction, EmployeeActionRequest } from './employee-action'
import { createEngineBench, type EngineBench } from './employee-engines.test-fixture'

let bench: EngineBench
beforeEach(async () => {
  bench = await createEngineBench()
})
afterEach(() => bench.dispose())

const request = (action: EmployeeAction, more: Partial<EmployeeActionRequest> = {}) =>
  bench.desk.answer({
    sessionId: 'chat-1',
    turnId: 'turn-1',
    engine: 'Antigravity',
    generation: 'g1',
    callId: 'c1',
    folder: bench.home,
    permission: 'accept-edits',
    action,
    signal: new AbortController().signal,
    ...more
  })
const LIST: EmployeeAction = { kind: 'command', command: 'pelago bot list' }

it('leaves a turn that does not act for the owner to the chat, also one named by an older turn', async () => {
  expect(await request(LIST)).toEqual({ kind: 'allow' })
  expect(await request(LIST, { turnId: 'turn-0' })).toEqual({ kind: 'ask-in-chat' })
  expect(await request(LIST, { turnId: null })).toEqual({ kind: 'ask-in-chat' })
  bench.setOwner(false)
  expect(await request(LIST)).toEqual({ kind: 'ask-in-chat' })
  expect(bench.sheets).toEqual([])
})

it('leaves other chats and full access as they are', async () => {
  expect(await request(LIST, { sessionId: 'plain-chat' })).toEqual({ kind: 'ask-in-chat' })
  expect(bench.desk.covers('plain-chat')).toBe(false)
  expect(await request(LIST, { permission: 'full-access' })).toEqual({ kind: 'ask-in-chat' })
})

it('refuses a paused employee', async () => {
  bench.bot.paused = true
  expect(await request(LIST)).toMatchObject({ kind: 'refuse' })
})

it('turns a request down when the owner rejects its sheet', async () => {
  bench.setApprove(false)
  const push: EmployeeAction = { kind: 'command', command: 'git push' }
  expect(await request(push)).toMatchObject({ kind: 'refuse' })
  expect(bench.sheets).toEqual([
    { action: 'exec.shell', toolName: 'run_shell', matter: null, command: 'git push' }
  ])
})

it('hands back a harmless name that leads elsewhere through a link', async () => {
  await writeFile(join(bench.root, 'key.txt'), 'secret')
  await symlink(join(bench.root, 'key.txt'), join(bench.home, 'readme.txt'))
  for (const action of [
    { kind: 'read', paths: ['readme.txt'] },
    { kind: 'write', paths: ['readme.txt'] },
    { kind: 'command', command: 'cat readme.txt' }
  ] satisfies EmployeeAction[]) {
    expect((await request(action)).kind, JSON.stringify(action)).toBe('refuse')
  }
  expect(bench.sheets).toEqual([])
  bench.setPolicy('approval')
  for (const action of [{ kind: 'read', paths: ['readme.txt'] }] satisfies EmployeeAction[]) {
    await request(action)
    expect(bench.sheets).toHaveLength(1)
  }
})

it('puts a request it cannot read before the owner once, as it came', async () => {
  await request({ kind: 'unclear', label: 'Do things', detail: '{"a":1}' })
  await request({
    kind: 'several',
    actions: [
      { kind: 'read', paths: ['notes.md'] },
      { kind: 'unclear', label: 'And more', detail: '' }
    ]
  })
  expect(bench.sheets).toEqual([
    { action: 'exec.mcp_tool', toolName: 'Do things', matter: null },
    { action: 'exec.mcp_tool', toolName: 'And more', matter: null }
  ])
})

it('asks about an outside tool as one matter, and about a deleting one each time', async () => {
  const tool = (name: string): EmployeeAction => ({
    kind: 'tool',
    server: 'shop-orders',
    tool: name,
    args: { date: '2026-12-29' }
  })
  await request(tool('list_orders'))
  await request(tool('list_orders'))
  await request(tool('list_orders'), { generation: 'g2' })
  await request(tool('delete_order'))
  const [first, second, afterRestart, deleting] = bench.sheets.map(({ matter }) => matter)
  expect(first).not.toBeNull()
  expect(second).toBe(first)
  expect(afterRestart).not.toBe(first)
  expect(deleting).toBeNull()
})

it('takes no command from another folder as its own', async () => {
  const kinds: string[] = []
  for (const action of [
    { kind: 'command', command: 'cat notes.md', cwd: bench.root },
    { kind: 'command', command: 'rm notes.md', cwd: '..' },
    { kind: 'command', command: 'cd ..; cat notes.md' },
    { kind: 'command', command: 'cat env:TOKEN' },
    { kind: 'command', command: 'Get-Content notes.md,credentials' }
  ] satisfies EmployeeAction[]) {
    const before = bench.sheets.length
    const { kind } = await request(action)
    kinds.push(bench.sheets.length > before ? 'asked' : kind)
  }
  expect(kinds).toEqual(['asked', 'refuse', 'refuse', 'refuse', 'refuse'])
})

it('records what was changed, with the saved content where there is one', async () => {
  const end = (callId: string, action: EmployeeAction, failed = false) =>
    bench.desk.ended({ sessionId: 'chat-1', callId, folder: bench.home, action, failed })
  const write: EmployeeAction = { kind: 'write', paths: [join(bench.home, 'notes.md')] }
  await request(write, { callId: 'asked' })
  end('asked', write)
  end('never-asked', write)
  end('failed', write, true)
  end('look', LIST)
  end('unasked-look', { kind: 'command', command: 'cat notes.md' })
  const run: EmployeeAction = { kind: 'command', command: 'python build.py' }
  await request(run, { callId: 'run' })
  end('run', run)
  end('elsewhere', { kind: 'read', paths: ['notes.md'] })
  await expect.poll(() => bench.audits.length).toBe(3)
  const files = bench.audits.filter(({ target }) => target === 'notes.md')
  expect(files.map(({ before }) => before)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ blobId: 'blob-1' }),
      expect.objectContaining({ irreversible: true, snapshotOmittedReason: 'not_seen_before' })
    ])
  )
  expect(bench.audits.filter(({ kind }) => kind === 'exec.shell')).toHaveLength(1)
})

it('records a deleted file with its saved content, also when a shell deleted it', async () => {
  const remove: EmployeeAction = { kind: 'command', command: 'rm draft.md' }
  expect(await request(remove)).toEqual({ kind: 'allow' })
  bench.desk.ended({
    sessionId: 'chat-1',
    callId: 'c1',
    folder: bench.home,
    action: remove,
    failed: false
  })
  await expect.poll(() => bench.audits).toEqual([
    { kind: 'delete', target: 'draft.md', before: expect.objectContaining({ blobId: 'blob-1' }) }
  ])
  expect(bench.sheets).toEqual([])
})

it('lets a call through that the confirmed plan of a workflow lists, with the same key, and nothing else', async () => {
  const meta = {
    qualifiedName: 'mcp__shop__list_orders',
    serverName: 'shop',
    serverDigest: 'digest-1',
    rawToolName: 'list_orders',
    displayToolName: 'list_orders',
    description: '',
    readOnlyHint: true,
    destructiveHint: false,
    irTool: { name: 'x', description: '', inputSchema: { type: 'object' } }
  }
  const call: EmployeeAction = { kind: 'tool', server: 'shop', tool: 'list_orders', args: {} }
  bench.planned.add(mcpMatterKey(meta))
  const asked = async (action: EmployeeAction = call): Promise<number> => {
    const before = bench.sheets.length
    expect(await request(action)).toEqual({ kind: 'allow' })
    return bench.sheets.length - before
  }
  // Not found among the installed tools: nobody knows which server this is.
  expect(await asked()).toBe(1)
  bench.installed.set('shop/list_orders', meta)
  expect(await asked()).toBe(0)
  expect(await asked({ ...call, isMaybeOther: true })).toBe(1)
  // Configured otherwise since the plan was confirmed.
  bench.installed.set('shop/list_orders', { ...meta, serverDigest: 'digest-2' })
  expect(await asked()).toBe(1)
  // What the server calls destructive is asked about each time.
  bench.installed.set('shop/list_orders', { ...meta, destructiveHint: true })
  expect(await asked()).toBe(1)
  bench.installed.set('shop/list_orders', meta)
  bench.setPolicy('autonomous')
  expect(await asked()).toBe(0)
})
