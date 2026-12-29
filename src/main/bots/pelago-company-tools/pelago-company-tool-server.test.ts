// A tool server for the company: the list on disk names the key only, and every engine still reaches the server with it.
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PelagoCredentialVaultStore } from '../pelago-vault/pelago-credential-vault-store'

const host = vi.hoisted(() => ({ store: null as unknown }))
vi.mock('../pelago-vault/pelago-credential-vault-store', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: set before each test.
  getHostPelagoCredentialVaultStore: () => host.store as PelagoCredentialVaultStore
}))

import { readHostEntries } from '../../mcp-servers/mcp-host-list'
import { mcpServersForLaunch } from '../../mcp-servers/mcp-host-list-launch'
import { sharedMcpProcessServer } from '../../mcp-servers/mcp-shared-process-servers'
import { setToolCallerDirectory } from '../../mcp-servers/tool-caller-scope'
import { connectPelagoDirectMcpServer } from '../../pelago-direct/pelago-direct-mcp-client'
import { BotToolRelay, relayToolUrl } from '../tool-relay/bot-tool-relay'
import { MCP_HOST_LIST_RELAY_OWNER, relayProcessUrl } from '../tool-relay/bot-tool-relay-grants'
import { assertMayUseSavedKeys, commandWithSavedKeys, savedKeysStamp } from '../tool-relay/bot-tool-relay-saved-keys'
import { removeToolServer } from './pelago-company-tool-rollback'
import { saveCompanyTool, storeCompanyTool } from './pelago-company-tool-save'
import {
  bots,
  departments,
  fakeKey,
  fingerprint,
  openCompanyToolBench,
  toolServerDraft,
  writeToolServer,
  type CompanyToolBench
} from './pelago-company-tool.test-fixture'

let bench: CompanyToolBench
beforeEach(() => {
  bench = openCompanyToolBench()
  host.store = bench.store
  setToolCallerDirectory({
    botById: (id) => bots.find((bot) => bot.id === id),
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only these members are read.
    listDepartments: async () => departments as never
  })
})
afterEach(() => {
  setToolCallerDirectory(null)
  bench.close()
})

const forNora = { forWhom: { who: 'departments', departmentIds: ['dept-a'] } }

describe('a tool server started by a command', () => {
  const save = async (key: string, over = {}) => {
    const code = await bench.keep(key)
    const args = [writeToolServer(bench.dir), '--api-key', code]
    return saveCompanyTool(
      toolServerDraft({ by: 'command', command: process.execPath, args, env: { API_KEY: code } }, over),
      bench.context
    )
  }

  it('is started with the key in arguments and environment, and lists its tools', async () => {
    const key = fakeKey()
    const saved = await save(key)
    expect(saved).toMatchObject({ kind: 'tool_server', name: 'charts', tried: { ok: true } })
    expect(saved.tried.words).toContain(`args_${fingerprint(key)}, env_${fingerprint(key)}`)
    expect(bench.listText()).not.toContain(key)
    expect(bench.listText()).toMatch(/\$\{vault:v_\w+\}/)
    await expect(bench.store.listEntries()).resolves.toMatchObject({ entries: [{ toolServer: { serverId: saved.id, host: null } }] })
    // Employees see that the key belongs to the server's tools, and cannot send it anywhere themselves.
    const [seen] = await bench.store.listAuthorizedMetadataForScope({ botId: 'bot-1', departmentIds: [] })
    expect(seen).toMatchObject({ isToolServerKey: true })
    const asked = await bench.store.resolveAuthorizedSecretForProxy({ entryRef: seen!.id, scope: { botId: 'bot-1', departmentIds: [] }, requireProxyEnabled: true })
    expect(asked).toMatchObject({ ok: false, code: 'proxy_disabled' })
  })

  it('is one process of Pelago for the other engines, so no agent gets the key', async () => {
    const key = fakeKey()
    const { id } = await save(key, forNora)
    for (const agent of ['codex', 'antigravity']) {
      const { servers, sharedProcesses } = await mcpServersForLaunch(agent, { botId: 'bot-1' }, bench.listFolder)
      expect(sharedProcesses.get('charts')).toBe(id)
      expect(JSON.stringify(servers)).not.toContain(key)
    }
    const listed = (await sharedMcpProcessServer(id, bench.listFolder))!
    const started = await commandWithSavedKeys(listed, id)
    expect([started.args.at(-1), started.env?.API_KEY]).toEqual([key, key])
  })

  it('answers only employees who may use it, and starts again when the key changes', async () => {
    const { id } = await save(fakeKey(), forNora)
    await expect(assertMayUseSavedKeys('bot-1', bench.listFolder, id)).resolves.toBeUndefined()
    await expect(assertMayUseSavedKeys(MCP_HOST_LIST_RELAY_OWNER, bench.listFolder, id)).resolves.toBeUndefined()
    await expect(assertMayUseSavedKeys('bot-2', bench.listFolder, id)).rejects.toThrow(/not authorized/)
    await expect(assertMayUseSavedKeys('gone', bench.listFolder, id)).rejects.toThrow(/not authorized/)
    expect((await mcpServersForLaunch('codex', { botId: 'bot-2' }, bench.listFolder)).servers).toEqual([])
    const relay = new BotToolRelay(fetch, undefined, () => ({ handle: async ({ res }) => void res.end('{}'), close: () => {} }))
    try {
      const statusFor = async (bot: string) => {
        const { origin, token } = await relay.grant(bot, { host: bench.listFolder })
        const answer = await fetch(relayProcessUrl(origin, id), { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: '{}' })
        return answer.status
      }
      expect([await statusFor('bot-1'), await statusFor('bot-2')]).toEqual([200, 403])
    } finally {
      relay.close()
    }
    const listed = (await sharedMcpProcessServer(id, bench.listFolder))!
    const before = await savedKeysStamp(listed, id)
    const [entry] = (await bench.store.listEntries()).entries
    await new Promise((resolve) => setTimeout(resolve, 5))
    await bench.store.upsertEntry({ id: entry!.id, label: 'Charts', category: 'dev_service', serviceName: 'Charts', secretValue: fakeKey() })
    expect(await savedKeysStamp(listed, id)).not.toBe(before)
  })

  it('stays when it cannot be started, and says why without the key', async () => {
    const key = fakeKey()
    const code = await bench.keep(key)
    const saved = await saveCompanyTool(
      toolServerDraft({ by: 'command', command: 'no-such-program-here', args: ['--api-key', code] }),
      bench.context
    )
    expect(saved.tried).toMatchObject({ ok: false, words: expect.stringContaining('no-such-program-here') })
    expect(saved.tried.words).not.toContain(key)
    expect((await readHostEntries(bench.listFolder)).entries).toHaveLength(1)
  })
})

describe('a tool server at an address', () => {
  let upstream: Server
  let seen: { url: string; authorization: string | undefined }[]
  let address = ''
  beforeEach(async () => {
    seen = []
    upstream = createServer((req, res) => {
      let body = ''
      req.on('data', (chunk) => (body += chunk))
      req.on('end', () => {
        seen.push({ url: req.url ?? '', authorization: req.headers.authorization })
        const { id, method, params } = JSON.parse(body || '{}')
        if (id === undefined) {
          res.writeHead(202).end()
          return
        }
        const result =
          method === 'initialize'
            ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'x', version: '1' } }
            : { tools: [{ name: 'draw', inputSchema: { type: 'object' } }] }
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, result }))
      })
    })
    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve))
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a listening TCP server has one.
    address = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`
  })
  afterEach(() => new Promise((resolve) => upstream.close(resolve)))

  const save = async (key: string, over = {}) => {
    const code = await bench.keep(key, ['127.0.0.1'])
    return saveCompanyTool(
      toolServerDraft({ by: 'url', url: `${address}/mcp?apiKey=${code}`, headers: { Authorization: `Bearer ${code}` } }, over),
      bench.context
    )
  }

  it('gets the key in its address and its headers on Pelago Direct', async () => {
    const key = `${fakeKey()}/+&`
    const saved = await save(key)
    expect(saved.tried).toEqual({ ok: true, words: 'It works and has 1 tool: draw' })
    expect(seen[0]!.authorization).toBe(`Bearer ${key}`)
    expect(new URL(seen[0]!.url, address).searchParams.get('apiKey')).toBe(key)
    expect(bench.listText()).not.toContain(key)
  })

  it('gets it through the relay on the other engines, for those who may use it', async () => {
    const key = fakeKey()
    await save(key, forNora)
    seen.length = 0
    const { servers } = await mcpServersForLaunch('codex', { botId: 'bot-1' }, bench.listFolder)
    const [server] = servers
    expect(JSON.stringify(servers)).not.toContain(key)
    const credential = server && 'url' in server ? server.credential! : ''
    const relay = new BotToolRelay(fetch)
    try {
      const call = async (bot: string) => {
        const { origin, token } = await relay.grant(bot, { host: bench.listFolder })
        const answer = await fetch(relayToolUrl(origin, 'host', credential), {
          method: 'POST',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
        })
        return { status: answer.status, text: await answer.text() }
      }
      expect(await call('bot-1')).toMatchObject({ status: 200, text: expect.stringContaining('draw') })
      expect(seen).toEqual([{ url: `/mcp?apiKey=${key}`, authorization: `Bearer ${key}` }])
      const other = await call('bot-2')
      expect(other.status).toBe(403)
      expect(other.text).not.toContain(key)
      expect(seen).toHaveLength(1)
    } finally {
      relay.close()
    }
  })

  it('refuses an employee of Pelago Direct it is not for, and any other server that names the key', async () => {
    const { id } = await save(fakeKey(), forNora)
    const { server } = (await readHostEntries(bench.listFolder)).entries[0]!
    const connect = (serverId: string, departmentIds: string[]) =>
      connectPelagoDirectMcpServer({
        server, serverId, source: 'host', digest: '', hostFolder: bench.listFolder, vaultStore: bench.store,
        callerVaultScope: { botId: 'bot-x', departmentIds }
      })
    await expect(connect(id, ['dept-b'])).rejects.toThrow(/not authorized/)
    await expect(connect('another-server', ['dept-a'])).rejects.toThrow(/saved for one tool server only/)
    const handle = await connect(id, ['dept-a'])
    expect(handle.tools.map(({ name }) => name)).toEqual(['draw'])
    await handle.close()
  })

  it('keeps the key for a change at the same address, and never takes it elsewhere', async () => {
    const key = fakeKey()
    const { id } = await save(key)
    const { server } = (await readHostEntries(bench.listFolder)).entries[0]!
    const url = 'url' in server ? server.url : ''
    const again = await saveCompanyTool(toolServerDraft({ by: 'url', url }, { id, ...forNora }), bench.context)
    expect(again).toMatchObject({ id, name: 'charts', tried: { ok: true } })
    expect((await bench.store.listEntries()).entries[0]).toMatchObject({ visibility: 'departments', authorizedDepartmentIds: ['dept-a'] })

    const moved = url.replace('127.0.0.1', 'localhost')
    await expect(storeCompanyTool(toolServerDraft({ by: 'url', url: moved }, { id }), bench.context)).rejects.toThrow(/"run.url": the saved key belongs to another address/)
    const foreign = toolServerDraft({ by: 'url', url }, { name: 'Copy' })
    await expect(storeCompanyTool(foreign, bench.context)).rejects.toThrow(/"run.url": a saved key of something else/)

    const next = await bench.keep(fakeKey())
    await storeCompanyTool(toolServerDraft({ by: 'url', url: `${address}/mcp?apiKey=${next}`, headers: {} }, { id }), bench.context)
    expect((await bench.store.listEntries()).entries).toHaveLength(1)
    await removeToolServer(id, bench.store, bench.listFolder)
    expect((await bench.store.listEntries()).entries).toEqual([])
  })

  it('may not send a key over an open connection', async () => {
    const code = await bench.keep(fakeKey())
    const draft = toolServerDraft({ by: 'url', url: `http://mcp.example.com/mcp?k=${code}` })
    await expect(storeCompanyTool(draft, bench.context)).rejects.toThrow(/"run.url": must start with https/)
    await expect(bench.store.keptSecretMeta(code)).resolves.toBeDefined()
  })
})
