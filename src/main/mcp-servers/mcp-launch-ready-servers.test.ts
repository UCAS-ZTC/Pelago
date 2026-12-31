// The employees on Antigravity and Codex: the same slow, unopened and unsorted tools as on Pelago Direct, with the
// same result. The list, what is kept of each tool, the relay and the servers are real.
import { join } from 'node:path'
import { mkdirSync, realpathSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setToolCallerDirectory } from './tool-caller-scope'
import { botToolRelay } from '../bots/tool-relay/bot-tool-relay'
import { companyToolStates, noteToolResult } from '../bots/pelago-company-tools/pelago-company-tool-state'
import { forgetToolServerLooksForTests } from '../bots/pelago-company-tools/pelago-company-tool-watch'
import {
  callToolOverHttp,
  idOf,
  nextRound,
  openToolReachBench,
  startHttpToolServer,
  writeRunner,
  type ToolReachBench
} from '../bots/pelago-company-tools/pelago-tool-reach.test-fixture'
import { forgetLateSignInAnswersForTests } from '../bots/tool-oauth/bot-tool-late-sign-in'
import { mcpServerSignInKey } from './mcp-host-list-sign-in'
import { listMcpServers, mcpServerDetails, updateMcpServer } from './mcp-host-list'
import { readyMcpServersForLaunch } from './mcp-launch-ready-servers'
import { sharedMcpProcesses } from './shared-process/shared-mcp-processes'
import { sessionLaunchToolsChanged, sessionLaunchToolsOutdated, sessionMcpLaunchTools } from './session-mcp-launch'

let bench: ToolReachBench
beforeEach(() => {
  nextRound()
  forgetToolServerLooksForTests()
  forgetLateSignInAnswersForTests()
  bench = openToolReachBench()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: nobody asks for departments here.
  setToolCallerDirectory({ botById: () => bench.bot, listDepartments: async () => [] as never })
})
afterEach(() => {
  setToolCallerDirectory(null)
  sharedMcpProcesses.close()
  botToolRelay.close()
  bench.close()
})

const launch = (provider: string) =>
  sessionMcpLaunchTools(
    bench.bot,
    { sessionId: `chat-${provider}`, provider, location: { workspaceId: 'folder:nora' } },
    bench.bot.folder!
  )

async function rpc(url: string, headers: Record<string, string>, method: string) {
  const send = (body: unknown, session?: string) =>
    fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        ...headers,
        ...(session ? { 'mcp-session-id': session } : {})
      },
      body: JSON.stringify(body)
    })
  const params = { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'agent', version: '1' } }
  const begun = await send({ jsonrpc: '2.0', id: 1, method: 'initialize', params })
  await begun.text()
  const session = begun.headers.get('mcp-session-id') ?? undefined
  await send({ jsonrpc: '2.0', method: 'notifications/initialized' }, session).then((answer) => answer.text())
  return (await send({ jsonrpc: '2.0', id: 2, method }, session)).text()
}

it('a plain program nobody timed yet turns out to be slow: it is started ahead and joins', async () => {
  const slow = writeRunner(bench.dir, 'slow_look', { delayMs: 8_500 })
  await bench.list([{ name: 'slow-node', ...slow.plain }])
  const first = await readyMcpServersForLaunch('codex', { botId: bench.bot.id }, bench.listFolder, undefined, [], { waitMs: 100 })
  expect(first.servers).toEqual([])
  const ready = () => readyMcpServersForLaunch('codex', { botId: bench.bot.id }, bench.listFolder, undefined, [], { waitMs: 100 })
  await vi.waitFor(async () => expect((await ready()).servers).toHaveLength(1), { timeout: 30_000, interval: 500 })
  expect((await ready()).sharedProcesses.get('slow-node')).toBe(idOf('slow-node'))
}, 40_000)

describe.each(['antigravity', 'codex'])('a chat on %s', (engine) => {
  it('begins without a tool that is slow, and takes it in with its next turn', async () => {
    const slow = writeRunner(bench.dir, 'add_block', { delayMs: 4_000 })
    await bench.list([{ name: 'react-bits', command: slow.command, args: ['shadcn', 'mcp'] }])
    noteToolResult({ kind: 'tool_server', id: idOf('react-bits') }, { ok: false, problem: 'timed_out' })
    const began = Date.now()
    const first = await launch(engine)
    expect(Date.now() - began).toBeLessThan(3_900)
    expect(first.tools.servers).toEqual([])
    const reach = async () => (await companyToolStates().reachOf([{ kind: 'tool_server', id: idOf('react-bits') }]))[0]
    expect(await reach()).toMatchObject({ state: 'starting' })

    await vi.waitFor(async () => expect(await reach()).toMatchObject({ state: 'works' }), { timeout: 10_000 })
    await vi.waitFor(() => expect(sessionLaunchToolsOutdated(first.launched!)).toBe(true))
    expect(await sessionLaunchToolsChanged(first.launched!, new Set())).toBe(true)
    expect((await launch(engine)).tools.servers.map(({ name }) => name)).toEqual(['react-bits'])
  }, 20_000)

  it('waits longer for a tool nobody tried yet: a scheduled run has no next turn to get it with', async () => {
    const slow = writeRunner(bench.dir, 'add_block', { delayMs: 4_000 })
    await bench.list([{ name: 'react-bits', command: slow.command, args: ['shadcn', 'mcp'] }])
    expect((await launch(engine)).tools.servers.map(({ name }) => name)).toEqual(['react-bits'])
  }, 20_000)

  it('begins without a plain program that is slow, keeps it running for all, and takes it in', async () => {
    const slow = writeRunner(bench.dir, 'slow_look', { delayMs: 4_000 })
    await bench.list([{ name: 'slow-node', ...slow.plain }])
    const id = idOf('slow-node')
    // As its last start showed: longer than Codex waits for a server of its own.
    noteToolResult({ kind: 'tool_server', id }, { ok: true, startMs: 20_000 })
    const began = Date.now()
    const first = await launch(engine)
    expect(Date.now() - began).toBeLessThan(3_900)
    expect(first.tools.servers).toEqual([])
    const reach = async () => (await companyToolStates().reachOf([{ kind: 'tool_server', id }]))[0]
    expect(await reach()).toMatchObject({ state: 'starting' })

    await vi.waitFor(() => expect(sessionLaunchToolsOutdated(first.launched!)).toBe(true), { timeout: 10_000 })
    expect(await sessionLaunchToolsChanged(first.launched!, new Set())).toBe(true)
    const again = Date.now()
    const [given] = (await launch(engine)).tools.servers
    if (!given || !('url' in given)) {
      throw new Error('Pelago runs it.')
    }
    expect(await callToolOverHttp(given.url, given.headers ?? {}, 'slow_look')).toContain('slow_look done')
    expect(Date.now() - again).toBeLessThan(2_000)
    expect(slow.starts()).toHaveLength(1)
  }, 30_000)

  it('gets a plain program that starts at once by its own command, also when it does not work', async () => {
    const quick = writeRunner(bench.dir, 'look_up')
    const broken = writeRunner(bench.dir, 'nothing', { endsWith: 'Error: no licence' })
    await bench.list([{ name: 'quick', ...quick.plain }, { name: 'broken', ...broken.plain }])
    expect((await launch(engine)).tools.servers).toEqual([
      { name: 'quick', ...quick.plain },
      { name: 'broken', ...broken.plain }
    ])
    // Its start was timed once and is known from now on.
    await launch(engine)
    expect([quick.starts().length, broken.starts().length]).toEqual([1, 1])
  }, 20_000)

  it('keeps a tool that it has when the tool fails once', async () => {
    const quick = writeRunner(bench.dir, 'add_block')
    await bench.list([{ name: 'react-bits', command: quick.command, args: ['shadcn', 'mcp'] }])
    const id = idOf('react-bits')
    noteToolResult({ kind: 'tool_server', id }, { ok: true })
    const chat = await launch(engine)
    expect(chat.tools.servers).toHaveLength(1)
    noteToolResult({ kind: 'tool_server', id }, { ok: false, problem: 'timed_out' })
    const { list } = bench
    await list([
      { name: 'react-bits', command: quick.command, args: ['shadcn', 'mcp'] },
      { name: 'other', command: quick.command, args: ['other'] }
    ])
    noteToolResult({ kind: 'tool_server', id: idOf('other') }, { ok: false, problem: 'does_not_start' })
    expect(await sessionLaunchToolsChanged(chat.launched!, new Set(['react-bits']))).toBe(false)
  }, 20_000)

  it('reaches a tool saved long ago after the owner signed in on the settings page', async () => {
    const notion = await startHttpToolServer('read_page', { wantsSignIn: true })
    try {
      await bench.list([{ name: 'notion', url: notion.url, transport: 'http' }])
      expect((await listMcpServers())[0]?.signIn).toBeUndefined()
      // The button of the page starts here.
      expect(await mcpServerSignInKey(idOf('notion'))).toBeNull()
      expect(await mcpServerSignInKey(idOf('notion'), undefined, {})).toMatchObject({ credentialId: expect.any(String) })
      expect((await listMcpServers())[0]?.signIn).toMatchObject({ state: 'signed-out' })
      await bench.signIn('notion')
      expect((await listMcpServers())[0]?.signIn).toMatchObject({ state: 'signed-in' })
      const [server] = (await launch(engine)).tools.servers
      if (!server || !('url' in server)) {
        throw new Error('The relay carries it.')
      }
      expect(server.url).not.toContain(notion.url)
      expect(await rpc(server.url, server.headers ?? {}, 'tools/list')).toContain('read_page')
    } finally {
      await notion.stop()
    }
  })

  it('gets a tool with a folder of its own from there, through the one process of Pelago', async () => {
    const folder = join(bench.dir, 'registry')
    mkdirSync(folder)
    const quick = writeRunner(bench.dir, 'add_block')
    await bench.list([{ name: 'react-bits', command: quick.command, args: ['shadcn', 'mcp'] }])
    const id = idOf('react-bits')
    const { version, server } = await mcpServerDetails(id)
    const edit = (cwd?: string) => ({ ...server, env: [], ...(cwd ? { cwd } : {}) }) as Parameters<typeof updateMcpServer>[2]
    await expect(updateMcpServer(id, version, edit(join(bench.dir, 'gone')))).rejects.toThrow(/There is no folder/)
    await expect(updateMcpServer(id, version, edit('registry'))).rejects.toThrow(/full path/)
    await updateMcpServer(id, version, edit(folder))
    expect((await mcpServerDetails(id)).server).toMatchObject({ cwd: realpathSync(folder) })

    noteToolResult({ kind: 'tool_server', id }, { ok: true })
    const [given] = (await launch(engine)).tools.servers
    if (!given || !('url' in given)) {
      throw new Error('The relay carries it.')
    }
    expect(await rpc(given.url, given.headers ?? {}, 'tools/list')).toContain('add_block')
    expect(quick.starts().at(-1)).toBe(realpathSync(folder))
  })
})
