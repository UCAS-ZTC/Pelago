// Whichever way a call reaches a tool server, the owner's table shows that it works and which employee used it last.
import { join } from 'node:path'
import { mkdirSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BotToolServer } from '../../../shared/bot-tools'
import { setMcpServerSharedProcess } from '../../mcp-servers/mcp-host-list'
import { sessionMcpLaunchTools } from '../../mcp-servers/session-mcp-launch'
import { sharedMcpProcesses } from '../../mcp-servers/shared-process/shared-mcp-processes'
import { setToolCallerDirectory } from '../../mcp-servers/tool-caller-scope'
import { PelagoDirectMcpBridge } from '../../pelago-direct/pelago-direct-mcp-bridge'
import { botToolRelay } from '../tool-relay/bot-tool-relay'
import { companyToolStates } from './pelago-company-tool-state'
import { saveToolServer } from './pelago-company-tool-server'
import { forgetToolServerLooksForTests, noteEngineToolCall } from './pelago-company-tool-watch'
import { toolServerDraft } from './pelago-company-tool.test-fixture'
import {
  callToolOverHttp,
  idOf,
  nextRound,
  openToolReachBench,
  startHttpToolServer,
  writeRunner,
  type ToolReachBench
} from './pelago-tool-reach.test-fixture'

const host = vi.hoisted(() => ({ store: null as unknown }))
vi.mock('../pelago-vault/pelago-credential-vault-store', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  getHostPelagoCredentialVaultStore: () => host.store
}))

let bench: ToolReachBench
beforeEach(async () => {
  nextRound()
  forgetToolServerLooksForTests()
  bench = openToolReachBench()
  host.store = bench.store
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: nobody asks for departments here.
  setToolCallerDirectory({ botById: () => bench.bot, listDepartments: async () => [] as never })
  await bench.list([])
})
afterEach(() => {
  setToolCallerDirectory(null)
  sharedMcpProcesses.close()
  botToolRelay.close()
  bench.close()
})

/** Puts one server of the kind into the list and says its id. */
const KINDS: Record<string, () => Promise<string>> = {
  'a plain command': async () => {
    await bench.list([{ name: 'shop', ...writeRunner(bench.dir, 'orders').plain }])
    return idOf('shop')
  },
  'a command in a folder of its own': async () => {
    const cwd = join(bench.dir, 'registry')
    mkdirSync(cwd)
    await bench.list([{ name: 'shop', ...writeRunner(bench.dir, 'orders').plain, cwd }])
    return idOf('shop')
  },
  'one process for all': async () => {
    await bench.list([{ name: 'shop', ...writeRunner(bench.dir, 'orders').plain }])
    await setMcpServerSharedProcess(idOf('shop'), true)
    return idOf('shop')
  },
  'a command with a saved key': async () => {
    const key = await bench.keep(['sk', 'fake', '4kQm9Lx7Rt2Bz8Vw'].join('-'))
    const { script } = writeRunner(bench.dir, 'orders')
    const draft = toolServerDraft({ by: 'command', command: process.execPath, args: [script, '--key', key] }, { name: 'shop' })
    return (await saveToolServer(draft as never, bench.context)).id
  }
}

const lastUse = async (id: string) => {
  const [row] = await companyToolStates().statusOf([{ kind: 'tool_server', id }])
  return { state: row!.state, by: row!.lastUse?.employee, ok: row!.lastUse?.ok, uses: row!.recentUses }
}
const once = { state: 'works', by: 'Nora', ok: true, uses: 1 }

async function onDirect(): Promise<void> {
  const bridge = new PelagoDirectMcpBridge({ initialBotId: bench.bot.id, tellChat: async () => {} })
  try {
    await bridge.prepareForTurn({
      sessionId: 'chat-1', bot: bench.bot, readBot: () => bench.bot, actsForOwner: true, worktreeId: null, readOnlyMode: null
    })
    expect(await bridge.callTool('mcp__shop__orders', {})).toMatchObject({ isError: false })
  } finally {
    await bridge.close()
  }
}

async function onAnotherEngine(engine: string): Promise<void> {
  const record = { sessionId: `chat-${engine}`, provider: engine, location: { workspaceId: 'folder:nora' } }
  const { tools } = await sessionMcpLaunchTools(bench.bot, record, bench.bot.folder!)
  const server = tools.servers.find(({ name }) => name === 'shop') as BotToolServer
  if ('url' in server) {
    expect(await callToolOverHttp(server.url, server.headers ?? {}, 'orders')).toContain('orders done')
  }
  // Every engine also says itself that the call ended; one use stays one use.
  await noteEngineToolCall({ botId: bench.bot.id, server: 'shop', failed: false })
}

describe.each(Object.keys(KINDS))('%s', (kind) => {
  it('is noted with the employee on Pelago Direct', async () => {
    const id = await KINDS[kind]!()
    await onDirect()
    await vi.waitFor(async () => expect(await lastUse(id)).toEqual(once))
  }, 30_000)

  it.each(['antigravity', 'codex'])('is noted with the employee on %s', async (engine) => {
    const id = await KINDS[kind]!()
    await onAnotherEngine(engine)
    await vi.waitFor(async () => expect(await lastUse(id)).toEqual(once))
  }, 30_000)
})

describe('an address', () => {
  it.each([false, true])('is noted with the employee on every engine (with a key: %s)', async (hasKey) => {
    const server = await startHttpToolServer('orders')
    try {
      const headers = { 'x-api-key': await bench.keep(['sk', 'fake', '7vQm3Lx9Rt2Bz5Kw'].join('-'), ['127.0.0.1']) }
      const run = { by: 'url', url: server.url, ...(hasKey ? { headers } : {}) }
      const { id } = await saveToolServer(toolServerDraft(run, { name: 'shop' }) as never, bench.context)
      await onDirect()
      await vi.waitFor(async () => expect(await lastUse(id)).toEqual(once))
      await onAnotherEngine('codex')
      await vi.waitFor(async () => expect(await lastUse(id)).toEqual({ ...once, uses: 2 }))
    } finally {
      await server.stop()
    }
  }, 30_000)
})
