// What a connected server says of its own tool decides whether anybody is asked about it, also when the server takes
// longer to start than a turn waits.
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { afterEach, describe, expect, it } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import { PelagoDirectMcpBridge } from '../pelago-direct/pelago-direct-mcp-bridge'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { createEngineBench, type EngineBench } from './employee-engines.test-fixture'
import { createInstalledToolReader } from './employee-installed-tools'

const bot = { id: 'bot-1', name: 'Nora', agent: 'antigravity', paused: false } as Bot
const runtime = { bots: { list: () => [bot] }, pelagoOrg: { listDepartments: async () => [] } } as unknown as OrcaRuntimeService

const bridges: PelagoDirectMcpBridge[] = []
let bench: EngineBench | null = null
afterEach(async () => {
  await Promise.all(bridges.splice(0).map((bridge) => bridge.close()))
  await bench?.dispose()
  bench = null
})

/** The real connection to a server that is there only after `started`. */
function slowServer(started: Promise<void>) {
  let starts = 0
  const waiting = Promise.withResolvers<void>()
  const reader = createInstalledToolReader(runtime, () => {
    const bridge = new PelagoDirectMcpBridge({
      initialBotId: bot.id,
      turnWaitMs: 1,
      wantedWaitMs: 60_000,
      loadLaunchServers: async () => ({
        servers: [{ name: 'slow', command: 'slow-server', args: [], env: {} }],
        digests: { slow: 'digest-1' },
        serverSources: new Map([['slow', 'host' as const]]),
        sharedProcesses: new Map(),
        hostFolder: 'here',
        serverIds: new Map([['slow', 'server-id-1']]),
        serverTitles: new Map([['slow', 'Slow']])
      }),
      createTransport: async () => {
        starts += 1
        waiting.resolve()
        await started
        const server = new Server({ name: 'slow', version: '1' }, { capabilities: { tools: {} } })
        server.setRequestHandler(ListToolsRequestSchema, async () => ({
          tools: [
            { name: 'late_word', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
            { name: 'set_word', inputSchema: { type: 'object' }, annotations: { readOnlyHint: false } }
          ]
        }))
        const [client, far] = InMemoryTransport.createLinkedPair()
        await server.connect(far)
        return client
      }
    })
    bridges.push(bridge)
    return bridge
  })
  return { reader, waiting: waiting.promise, starts: () => starts }
}
const employee = { bot, isIsolatedStep: false }

describe('a tool of a server that starts slowly', () => {
  it('is asked about only if it does more than read', async () => {
    const started = Promise.withResolvers<void>()
    const { reader, waiting, starts } = slowServer(started.promise)
    const looked = [
      reader.find(employee, { server: 'slow', tool: 'late_word' }),
      reader.find(employee, { server: 'slow', tool: 'set_word' })
    ]
    await waiting
    started.resolve()
    const [reads, writes] = await Promise.all(looked)
    expect(reads).toMatchObject({ readOnlyHint: true, serverSource: 'host', serverDigest: 'digest-1' })
    expect(writes).toMatchObject({ readOnlyHint: false })
    expect(starts()).toBe(1)

    bench = await createEngineBench()
    bench.installed.set('slow/late_word', reads!)
    bench.installed.set('slow/set_word', writes!)
    for (const engine of ['antigravity', 'codex']) {
      bench.sheets.length = 0
      const ask = (tool: string) =>
        bench!.desk.answer({
          sessionId: 'chat-1', turnId: 'turn-1', engine, generation: 'g1', callId: `${engine}-${tool}`, folder: bench!.home,
          permission: 'accept-edits', action: { kind: 'tool', server: 'slow', tool, args: {} }, signal: new AbortController().signal
        })
      expect(await ask('late_word')).toEqual({ kind: 'allow' })
      expect(bench.sheets).toEqual([])
      expect(await ask('set_word')).toEqual({ kind: 'allow' })
      expect(bench.sheets).toHaveLength(1)
    }
  })

  it('is unknown when its server does not start, or is none of the employee\'s', async () => {
    const started = Promise.withResolvers<void>()
    const { reader, waiting } = slowServer(started.promise)
    const looked = reader.find(employee, { server: 'slow', tool: 'late_word' })
    await waiting
    started.reject(new Error('broken'))
    expect(await looked).toBeNull()
    expect(await reader.find(employee, { server: 'other', tool: 'late_word' })).toBeNull()
  })
})
