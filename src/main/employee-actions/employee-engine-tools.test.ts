// The owner's own tools on the other engines: a small real MCP server is given to an employee, reaches both
// engines, answers a call, and using it is asked about by the same rule.
import { writeFile } from 'node:fs/promises'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { z } from 'zod'
import { _resetSecretStoreForTests, setSecretStore } from '../../shared/secure-storage/secret-store'
import { useBotToolCredentialsRoot } from '../bots/bot-tool-credentials'
import { acpBotMcpServers } from '../bots/bot-tools-acp'
import { codexBotToolsThreadConfig } from '../bots/bot-tools-codex'
import { changeBotToolEntries } from '../bots/bot-tools-file'
import { sessionMcpLaunchTools } from '../mcp-servers/session-mcp-launch'
import { mcpMatterKey } from '../pelago-direct/pelago-direct-matter-scope'
import { PelagoDirectMcpBridge } from '../pelago-direct/pelago-direct-mcp-bridge'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { createEngineBench, type EngineBench } from './employee-engines.test-fixture'
import { createInstalledToolReader } from './employee-installed-tools'
import type { EmployeeSession } from './employee-tool-context'

const SHOP_SERVER = `
let text = ''
process.stdin.on('data', (chunk) => {
  text += chunk
  for (let end = text.indexOf('\\n'); end !== -1; end = text.indexOf('\\n')) {
    const message = JSON.parse(text.slice(0, end))
    text = text.slice(end + 1)
    const result =
      message.method === 'initialize'
        ? { protocolVersion: message.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'shop', version: '1' } }
        : message.method === 'tools/list'
          ? { tools: [{ name: 'list_orders', inputSchema: { type: 'object' } }] }
          : { content: [{ type: 'text', text: '42 cups on ' + message.params?.arguments?.date }] }
    if (message.id !== undefined) process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }) + '\\n')
  }
})
`

const deliveredSchema = z.object({
  name: z.literal('shop'),
  command: z.string(),
  args: z.array(z.string()),
  env: z.array(z.object({ name: z.string(), value: z.string() }))
})

let bench: EngineBench
let folder: string
beforeEach(async () => {
  bench = await createEngineBench()
  folder = mkdtempSync(join(tmpdir(), 'engine-tools-'))
  useBotToolCredentialsRoot(folder)
  setSecretStore({
    isEncryptionAvailable: () => true,
    encryptString: (value) => Buffer.from(value, 'utf8'),
    decryptString: (cipher) => cipher.toString('utf8'),
    describeProtectionGap: () => null
  })
  const script = join(folder, 'shop.mjs')
  await writeFile(script, SHOP_SERVER)
  await changeBotToolEntries(bench.home, () => [
    { server: { name: 'shop', command: process.execPath, args: [script] }, extras: { id: 'id-shop' } }
  ])
})
afterEach(async () => {
  useBotToolCredentialsRoot(null)
  _resetSecretStoreForTests()
  rmSync(folder, { recursive: true, force: true })
  await bench.dispose()
})

const toolsFor = async (provider: string) =>
  (
    await sessionMcpLaunchTools(
      { id: 'bot-1', hostMcpServers: false },
      { provider, location: { workspaceId: 'folder:home' } },
      bench.home,
      {
        relay: { grant: async () => ({ origin: 'http://127.0.0.1:4100', token: 'the-token' }) },
        hostFolder: folder
      }
    )
  ).tools

it('reaches Antigravity and Codex, and answers', async () => {
  expect(JSON.stringify(codexBotToolsThreadConfig(await toolsFor('codex'), new Set()))).toContain('shop')
  const [shop] = acpBotMcpServers(await toolsFor('antigravity'))
  const { command, args, env } = deliveredSchema.parse(shop)
  const client = new Client({ name: 'test', version: '1' })
  await client.connect(
    new StdioClientTransport({
      command,
      args,
      env: Object.fromEntries(env.map(({ name, value }) => [name, value]))
    })
  )
  try {
    expect((await client.listTools()).tools.map(({ name }) => name)).toEqual(['list_orders'])
    const answer = await client.callTool({ name: 'list_orders', arguments: { date: '2026-12-29' } })
    expect(JSON.stringify(answer)).toContain('42 cups on 2026-12-29')
  } finally {
    await client.close()
  }
})

it('is asked about by the same rule on both', async () => {
  const antigravity = () =>
    bench.askAcp({
      kind: 'execute',
      title: 'MCP Tool list_orders',
      rawInput: { ServerName: 'shop', ToolName: 'list_orders', Arguments: { date: '2026-12-29' } }
    })
  const codex = () =>
    bench.askCodex(
      { type: 'mcpToolCall', server: 'shop', tool: 'list_orders', arguments: { date: '2026-12-29' } },
      {
        method: 'mcpServer/elicitation/request',
        params: { serverName: 'shop', _meta: { codex_approval_kind: 'mcp_tool_call' } }
      }
    )
  for (const [policy, saw] of [
    ['balanced', 'sheet'],
    ['approval', 'sheet'],
    ['autonomous', 'chat']
  ] as const) {
    bench.setPolicy(policy)
    expect([policy, await antigravity(), await codex()]).toEqual([policy, saw, saw])
  }
  expect(bench.sheets.every(({ action, matter }) => action === 'exec.mcp_tool' && matter)).toBe(true)
})

it('knows the installed tool by the same key every time, and by another when its server is configured otherwise', async () => {
  const bot = { id: 'bot-1', agent: 'antigravity' } as EmployeeSession['bot']
  const runtime = {
    bots: { list: () => [bot] },
    pelagoOrg: { listDepartments: async () => [] }
  } as unknown as OrcaRuntimeService
  let args = [join(folder, 'shop.mjs')]
  let asked = 0
  const bridges: PelagoDirectMcpBridge[] = []
  const reader = createInstalledToolReader(runtime, (of) => {
    const bridge = new PelagoDirectMcpBridge({
      initialBotId: of.id,
      loadLaunchServers: async () => {
        asked += 1
        return {
          servers: [{ name: 'shop', command: process.execPath, args }],
          sharedProcesses: new Map(),
          digests: { shop: `digest of ${args.join(' ')}` },
          hostFolder: folder
        }
      }
    })
    bridges.push(bridge)
    return bridge
  })
  const find = (tool: string, isIsolatedStep = false) =>
    reader.find({ bot, isIsolatedStep } as EmployeeSession, { server: 'shop', tool })
  try {
    const first = await find('list_orders')
    expect(first).toMatchObject({ serverName: 'shop', rawToolName: 'list_orders' })
    expect(mcpMatterKey((await find('list_orders'))!)).toBe(mcpMatterKey(first!))
    expect(await find('drop_orders')).toBeNull()
    const before = asked
    expect(await find('list_orders', true)).toBeNull()
    expect(asked).toBe(before)
    args = [...args, '--other']
    expect(mcpMatterKey((await find('list_orders'))!)).not.toBe(mcpMatterKey(first!))
    expect(bridges).toHaveLength(1)
  } finally {
    await Promise.all(bridges.map((bridge) => bridge.close()))
  }
})
