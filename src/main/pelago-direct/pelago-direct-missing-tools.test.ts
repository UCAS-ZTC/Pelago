// The owner of 0.2.22 read "Host MCP server(s) unavailable for this turn" at the start of every turn. Here the same
// four servers stand in this computer's real list, and real servers answer.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ModelFabricIrRequest, ModelFabricIrTool } from '../model-fabric/model-fabric-ir-types'
import type { ModelFabricStreamEvent } from '../model-fabric/model-fabric-stream-ir-types'
import { botToolRelay } from '../bots/tool-relay/bot-tool-relay'
import { companyToolStates } from '../bots/pelago-company-tools/pelago-company-tool-state'
import { setToolNoticeLanguage, tellChatAboutTool } from '../bots/pelago-company-tools/pelago-tool-chat-notice'
import {
  closedAddress,
  idOf,
  nextRound,
  openToolReachBench,
  startHttpToolServer,
  writeRunner,
  type ToolReachBench
} from '../bots/pelago-company-tools/pelago-tool-reach.test-fixture'
import { forgetLateSignInAnswersForTests } from '../bots/tool-oauth/bot-tool-late-sign-in'
import { createCompactToolController } from './pelago-direct-compact-tools'
import { followJoinedTools } from './pelago-direct-joined-tools'
import { PelagoDirectMcpBridge } from './pelago-direct-mcp-bridge'
import { answerMissingToolCall, answerToolSearch } from './pelago-direct-missing-tools'
import { PelagoDirectPromptRegistry } from './pelago-direct-prompt-registry'
import { toolsForDirectMode } from './pelago-direct-tool-policy'
import { runPelagoDirectTurnLoop } from './pelago-direct-turn-loop'

let bench: ToolReachBench
let stops: (() => Promise<void>)[] = []
let bridges: PelagoDirectMcpBridge[] = []

beforeEach(() => {
  nextRound()
  forgetLateSignInAnswersForTests()
  setToolNoticeLanguage(() => 'en')
  bench = openToolReachBench()
})
afterEach(async () => {
  vi.useRealTimers()
  await Promise.all(bridges.map((bridge) => bridge.close()))
  await Promise.all(stops.map((stop) => stop()))
  stops = []
  bridges = []
  botToolRelay.close()
  bench.close()
})

const serve = async (...args: Parameters<typeof startHttpToolServer>) => {
  const server = await startHttpToolServer(...args)
  stops.push(server.stop)
  return server
}

function chatOf(waits: { turnWaitMs?: number; wantedWaitMs?: number } = {}) {
  const rows: { messageId: string; text: string }[] = []
  const tell: typeof tellChatAboutTool = (chat, tool) =>
    tellChatAboutTool(chat, tool, async (_session, entry) => {
      // The journal keeps one row for each message id.
      if ('messageId' in entry && !rows.some((row) => row.messageId === entry.messageId)) {
        rows.push({ messageId: entry.messageId, text: entry.body.text })
      }
      return true
    })
  const bridge = new PelagoDirectMcpBridge({ initialBotId: bench.bot.id, tellChat: tell, ...waits })
  bridges.push(bridge)
  const signal = new AbortController().signal
  const turn = () =>
    bridge.prepareForTurn({
      sessionId: 'chat-1', bot: bench.bot, readBot: () => bench.bot, actsForOwner: true, worktreeId: null, readOnlyMode: null
    })
  const ask = (query: string) => answerToolSearch({ missingTools: bridge.presence, signal }, { query })
  return { bridge, rows, turn, ask, signal }
}

const http = (name: string, url: string) => ({ name, url, transport: 'http' as const, allowPrivateNetwork: true })
const names = (tools: readonly { qualifiedName: string }[]) => tools.map(({ qualifiedName }) => qualifiedName)
const reachOf = async (name: string) =>
  (await companyToolStates().reachOf([{ kind: 'tool_server', id: idOf(name) }]))[0]!

describe('tools that are not there', () => {
  it('start no turn with a line, and say why once they are wanted', async () => {
    const works = await serve('look_up')
    const notion = await serve('read_page', { wantsSignIn: true })
    const browser = await closedAddress()
    await bench.list([http('works', works.url), http('notion', notion.url), http('bitbrowser', browser.url)])
    const chat = chatOf()

    for (let turns = 0; turns < 3; turns += 1) {
      const turn = await chat.turn()
      expect(names(turn.tools)).toEqual(['mcp__works__look_up'])
      expect(turn.failedServers).toEqual(['notion', 'bitbrowser'])
      chat.bridge.endTurn()
    }
    expect(chat.rows).toEqual([])

    await chat.turn()
    expect(await chat.ask('something else entirely')).not.toMatch(/notion|bitbrowser/i)
    const answer = await chat.ask('notion')
    expect(answer).toMatch(/needs a sign-in by the owner/)
    expect(answer).toMatch(/sign-in button in this chat/)
    await chat.ask('notion')
    expect(await answerMissingToolCall({ missingTools: chat.bridge.presence, signal: chat.signal }, 'mcp__bitbrowser__open')).toMatch(
      /not open on this computer/
    )
    expect(chat.rows.map(({ text }) => text)).toEqual([
      'The notion needs you to sign in',
      'The bitbrowser is not open. Open it and it connects by itself'
    ])
  })

  it('one the chat used is told of once when it stops, and again only after it worked in between', async () => {
    let shop = await serve('orders')
    await bench.list([http('shop', shop.url)])
    const chat = chatOf()
    const turn = async () => {
      const ready = await chat.turn()
      const answer = ready.tools.length > 0 ? await chat.bridge.callTool('mcp__shop__orders', {}) : null
      await vi.waitFor(() => expect(chat.bridge.presence.starting).toEqual([]))
      chat.bridge.endTurn()
      return answer?.text ?? null
    }
    const restart = async () => {
      await chat.bridge.closeIdleOrRevokedHandles()
      return turn()
    }
    expect(await turn()).toBe('orders done')
    await shop.stop()
    await restart()
    await restart()
    await vi.waitFor(() => expect(chat.rows).toHaveLength(1))
    shop = await serve('orders', { port: shop.port })
    expect(await restart()).toBe('orders done')
    await shop.stop()
    await restart()
    await vi.waitFor(() => expect(chat.rows).toHaveLength(2))
  })
})

describe('a tool saved long ago that wants a sign-in', () => {
  it('gets its sign-in by itself, and works on every engine after the owner signed in', async () => {
    const notion = await serve('read_page', { wantsSignIn: true })
    await bench.list([http('notion', notion.url)])
    const chat = chatOf()
    await chat.turn()
    chat.bridge.endTurn()

    const [listed] = await bench.listed()
    expect(listed).toMatchObject({ name: 'notion', url: notion.url, credential: expect.any(String) })
    expect(await reachOf('notion')).toMatchObject({ state: 'fails', problem: 'sign_in_needed' })

    await bench.signIn('notion')
    expect(names((await chat.turn()).tools)).toEqual(['mcp__notion__read_page'])
    expect(await chat.bridge.callTool('mcp__notion__read_page', {})).toEqual({ text: 'read_page done', isError: false })
    expect(await reachOf('notion')).toMatchObject({ state: 'works' })
  })

  it('leaves an address alone that answers without one', async () => {
    const open = await serve('look_up')
    await bench.list([http('open', open.url)])
    await chatOf().turn()
    expect((await bench.listed())[0]).not.toHaveProperty('credential')
  })
})

describe('a tool that takes its time to start', () => {
  it('does not hold the turn up, joins while it runs and is not started again', async () => {
    const slow = writeRunner(bench.dir, 'add_block', { delayMs: 2_500 })
    await bench.list([{ name: 'react-bits', command: slow.command, args: ['-y', 'shadcn', 'mcp'] }])
    const chat = chatOf({ turnWaitMs: 300 })
    const began = Date.now()
    const turn = await chat.turn()
    expect(Date.now() - began).toBeLessThan(2_000)
    expect(turn).toMatchObject({ tools: [], failedServers: [], startingServers: ['react-bits'] })
    expect(await reachOf('react-bits')).toMatchObject({ state: 'starting' })

    const authorized: ModelFabricIrTool[] = [{ name: 'read_file', description: '', inputSchema: {} }]
    const controller = createCompactToolController(authorized, undefined, ['react-bits'])
    const metaByName = new Map()
    const takeIn = followJoinedTools({
      mcpTools: turn.tools, mcpSecrets: turn.extraSecrets, metaByName, authorized, secrets: [], controller
    })
    takeIn()
    expect(controller.isAuthorized('mcp__react-bits__add_block')).toBe(false)
    expect(await chat.ask('react bits')).toMatch(/is there now/)
    takeIn()
    expect(controller.getActiveTools().map(({ name }) => name).at(-1)).toBe('mcp__react-bits__add_block')
    expect(metaByName.has('mcp__react-bits__add_block')).toBe(true)
    expect(await chat.bridge.callTool('mcp__react-bits__add_block', {})).toMatchObject({ text: 'add_block done' })
    chat.bridge.endTurn()

    expect((await chat.turn()).tools).toHaveLength(1)
    expect(slow.starts()).toHaveLength(1)
    expect(chat.rows).toEqual([])
  }, 20_000)

  it('reaches the model within the turn that asked for it', async () => {
    const slow = writeRunner(bench.dir, 'add_block', { delayMs: 1_500 })
    await bench.list([{ name: 'react-bits', command: slow.command, args: ['shadcn', 'mcp'] }])
    const chat = chatOf({ turnWaitMs: 100 })
    const { tools, extraSecrets } = await chat.turn()
    const offered: string[][] = []
    const results: string[] = []
    const calls = [
      { name: 'enable_tools', args: { query: 'react bits' } },
      { name: 'mcp__react-bits__add_block', args: {} }
    ]
    const service = {
      streamIr: async (_meta: unknown, request: ModelFabricIrRequest) => {
        offered.push((request.tools ?? []).map(({ name }) => name))
        results.push(...(request.messages.at(-1)?.parts.flatMap((part) => (part.kind === 'tool_result' ? [part.text] : [])) ?? []))
        const call = calls[offered.length - 1]
        const events = async function* (): AsyncGenerator<ModelFabricStreamEvent> {
          if (call) {
            yield { kind: 'block_start', blockKey: '0', blockKind: 'tool_call', callId: `c${offered.length}`, name: call.name }
            yield { kind: 'block_delta', blockKey: '0', deltaType: 'tool_args', text: JSON.stringify(call.args) }
          } else {
            yield { kind: 'block_start', blockKey: '0', blockKind: 'text' }
            yield { kind: 'block_delta', blockKey: '0', deltaType: 'text', text: 'Done.' }
          }
          yield { kind: 'block_stop', blockKey: '0' }
          yield { kind: 'stream_end', stopReason: call ? 'tool_use' : 'end_turn' }
        }
        return {
          providerId: 'mock', modelId: 'mock-model', protocol: 'openai-chat' as const, events: events(),
          getUsage: () => ({ inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0 })
        }
      }
    }
    const sink = {
      appendItem: () => {}, publish: () => {}, setActivity: () => {}, bindLiveText: () => () => {},
      publishLiveText: () => ({ accepted: true })
    }
    const done = await runPelagoDirectTurnLoop({
      sessionId: 'chat-1',
      agent: 'pelago-direct',
      launchDirectory: bench.dir,
      turnScope: { kind: 'turn', turnItemId: 'turn-1' },
      selection: { providerId: 'mock', modelId: 'mock-model' },
      systemPrompts: [],
      history: [],
      userParts: [{ kind: 'text', text: 'Add a block' }],
      permissionMode: 'full-access',
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set(),
      prompts: new PelagoDirectPromptRegistry(),
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the loop reads only these members here.
      sink: sink as never,
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the loop reads only the stream here.
      modelFabricService: service as never,
      signal: chat.signal,
      compactToolController: createCompactToolController(toolsForDirectMode(null, 'default', tools), undefined, ['react-bits']),
      mcpTools: tools,
      mcpSecrets: extraSecrets,
      missingTools: chat.bridge.presence,
      callMcpTool: (name, args, signal) => chat.bridge.callTool(name, args, signal)
    })
    expect(done).toMatchObject({ outcome: 'completed', iterations: 3 })
    expect(offered.map((names) => names.includes('mcp__react-bits__add_block'))).toEqual([false, true, true])
    expect(results[0]).toMatch(/is there now/)
    expect(results[1]).toContain('add_block done')
  }, 20_000)

  it('says that it is still starting when it is wanted before', async () => {
    const slow = writeRunner(bench.dir, 'add_block', { delayMs: 60_000 })
    await bench.list([{ name: 'react-bits', command: slow.command, args: ['shadcn', 'mcp'] }])
    const chat = chatOf({ turnWaitMs: 100, wantedWaitMs: 100 })
    await chat.turn()
    expect(await chat.ask('react-bits')).toMatch(/still starting, joins by itself/)
    chat.bridge.endTurn()
    expect((await chat.turn()).startingServers).toEqual(['react-bits'])
    expect(slow.starts().length).toBeLessThanOrEqual(1)
    expect(chat.rows.map(({ text }) => text)).toEqual(['The react-bits is still starting and connects by itself'])
  })

  it('that does not start says why in its own words', async () => {
    const broken = writeRunner(bench.dir, 'nothing', { endsWith: 'Error: Cannot find module shadcn' })
    await bench.list([{ name: 'broken', command: broken.command, args: ['shadcn'] }])
    const chat = chatOf()
    await chat.turn()
    expect(await chat.ask('broken')).toMatch(/does not start: Error: Cannot find module shadcn/)
    expect(chat.rows[0]?.text).toMatch(/^The broken does not start: Error: Cannot find module shadcn/)
  })
})

describe('a plain program that takes its time', () => {
  it('gets as long as one that a package runner fetches, and no turn waits for it twice', async () => {
    const slow = writeRunner(bench.dir, 'slow_look', { delayMs: 17_000 })
    await bench.list([{ name: 'slow-node', ...slow.plain }])
    const chat = chatOf({ turnWaitMs: 1_500 })
    expect(await chat.turn()).toMatchObject({ startingServers: ['slow-node'] })
    chat.bridge.endTurn()
    const began = Date.now()
    expect(await chat.turn()).toMatchObject({ startingServers: ['slow-node'], failedServers: [] })
    expect(Date.now() - began).toBeLessThan(1_000)
    chat.bridge.endTurn()

    await vi.waitFor(() => expect(chat.bridge.presence.starting).toEqual([]), { timeout: 30_000, interval: 200 })
    expect(await reachOf('slow-node')).toMatchObject({ state: 'works' })
    expect(names((await chat.turn()).tools)).toEqual(['mcp__slow-node__slow_look'])
    expect(slow.starts()).toHaveLength(1)
  }, 60_000)

  it('that fails in the end says so, and is tried again without a turn waiting for it', async () => {
    const slow = writeRunner(bench.dir, 'nothing', { delayMs: 60_000, endsWith: 'Error: no licence', endsAfterMs: 3_000 })
    await bench.list([{ name: 'slow-node', ...slow.plain }])
    const chat = chatOf({ turnWaitMs: 2_000, wantedWaitMs: 100 })
    await chat.turn()
    chat.bridge.endTurn()
    expect(await reachOf('slow-node')).toMatchObject({ state: 'starting' })
    await vi.waitFor(() => expect(chat.bridge.presence.starting).toEqual([]), { timeout: 10_000 })
    expect(await reachOf('slow-node')).toMatchObject({ state: 'fails', problem: 'does_not_start', detail: 'Error: no licence' })

    const began = Date.now()
    const turn = await chat.turn()
    expect(Date.now() - began).toBeLessThan(1_500)
    expect(turn).toMatchObject({ startingServers: [], failedServers: ['slow-node'] })
    // It is on its way again, and what is known of it still holds.
    await vi.waitFor(() => expect(slow.starts()).toHaveLength(2))
    expect(await reachOf('slow-node')).toMatchObject({ state: 'fails', detail: 'Error: no licence' })
    expect(await chat.ask('slow-node')).toMatch(/does not start: Error: no licence/)
  }, 30_000)

  it('an address keeps its short limit', async () => {
    const silent = await serve('look_up', { isSilent: true })
    await bench.list([http('silent', silent.url)])
    const chat = chatOf({ turnWaitMs: 100 })
    await chat.turn()
    chat.bridge.endTurn()
    await vi.waitFor(() => expect(chat.bridge.presence.starting).toEqual([]), { timeout: 20_000, interval: 200 })
    expect(await reachOf('silent')).toMatchObject({ state: 'fails', problem: 'timed_out' })
  }, 30_000)
})

const GONE = process.platform === 'win32' ? 'C:/gone/server.exe' : '/gone/server'

describe('a tool of this computer while such addresses are switched off', () => {
  it('names the switch, for the owner and for the employee', async () => {
    const local = await serve('open_page')
    await bench.list([{ name: 'bit-window', url: local.url, transport: 'http' }])
    setToolNoticeLanguage(() => 'zh')
    const chat = chatOf()
    await chat.turn()
    expect(await chat.ask('bit window')).toMatch(
      /switch "Allow private \/ LAN network access" is off.* Tell the owner: open Settings, Connected tools/
    )
    expect(chat.rows.map(({ text }) => text)).toEqual([
      'The bit-window 的地址在本机或内网里，请在设置里打开「允许访问局域网或内网地址」'
    ])
    expect(await reachOf('bit-window')).toMatchObject({ problem: 'network_blocked' })
    expect(await reachOf('bit-window')).not.toHaveProperty('detail')
  })

  it.each([
    ['a program that is not there', { command: 'no-such-tool-server-98765', args: ['x'] }, 'program_missing', 'no-such-tool-server-98765'],
    ['a path where nothing lies', { command: GONE, args: [] }, 'program_missing', GONE],
    ['a program that ends without a word', { command: process.execPath, args: ['-e', '0'] }, 'does_not_start', undefined]
  ])('%s gives a reason without words of Pelago in it', async (_kind, command, problem, detail) => {
    await bench.list([{ name: 'gone', ...command }])
    await chatOf().turn()
    const reach = await reachOf('gone')
    expect([reach.problem, reach.detail]).toEqual([problem, detail])
  })
})

describe('a tool nobody reached or used for a week', () => {
  const DAY = 24 * 60 * 60_000

  it('is tried once a day and when it is wanted, not at every turn', async () => {
    const browser = await closedAddress()
    await bench.list([http('bitbrowser', browser.url)])
    const chat = chatOf()
    await chat.turn()
    chat.bridge.endTurn()

    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 8 * DAY })
    await chat.turn()
    chat.bridge.endTurn()
    expect(await reachOf('bitbrowser')).toMatchObject({ resting: true, isLeftAlone: true })
    // It is open again, but nobody asks for it: no turn looks.
    const opened = await serve('open_window', { port: browser.port })
    expect((await chat.turn()).tools).toEqual([])
    expect(opened.calls()).toBe(0)

    vi.setSystemTime(Date.now() + 10_000)
    expect(await chat.ask('bitbrowser')).toMatch(/is there now/)
    expect(await reachOf('bitbrowser')).not.toHaveProperty('resting')
    chat.bridge.endTurn()
  })
})
