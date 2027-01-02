// The owner changes who may use a tool server, its name or its text: everything else of it stays, and whoever was taken
// out is refused at the next call. With the real vault file and the real list file.
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { writeFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PelagoCredentialVaultStore } from '../pelago-vault/pelago-credential-vault-store'

const host = vi.hoisted(() => ({ store: null as unknown, listFolder: '' }))
vi.mock('../pelago-vault/pelago-credential-vault-store', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: set before each test.
  getHostPelagoCredentialVaultStore: () => host.store as PelagoCredentialVaultStore
}))
vi.mock('../../mcp-servers/mcp-host-list-folder', () => ({ mcpHostListFolder: () => host.listFolder }))

import { setAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import type { PelagoCompanyToolRow } from '../../../shared/ztc-bots/pelago-company-tool'
import {
  changeHostEntries,
  mcpServerDetails,
  readHostEntries,
  setMcpServerAgentEnabled,
  setMcpServerWorkspaces,
  updateMcpServer
} from '../../mcp-servers/mcp-host-list'
import { mcpServersForLaunch } from '../../mcp-servers/mcp-host-list-launch'
import { setToolCallerDirectory } from '../../mcp-servers/tool-caller-scope'
import { PelagoDirectMcpBridge } from '../../pelago-direct/pelago-direct-mcp-bridge'
import { commitBotToolOAuth, newBotToolCredentialId, readBotToolOAuth } from '../bot-tool-credentials'
import { botToolsPath } from '../bot-tools-path'
import { PelagoOrgStore } from '../pelago-org/pelago-org-store'
import { inProcessPelagoOrg } from '../pelago-org/pelago-org-ops'
import { BotToolRelay, relayToolUrl } from '../tool-relay/bot-tool-relay'
import { setToolServerFacts } from './pelago-company-tool-facts'
import { readCompanyTools } from './pelago-company-tool-list'
import { storeCompanyTool } from './pelago-company-tool-save'
import { CompanyToolStates } from './pelago-company-tool-state'
import {
  bots,
  computerDraft,
  departments,
  fakeKey,
  openCompanyToolBench,
  toolServerDraft,
  type CompanyToolBench
} from './pelago-company-tool.test-fixture'

let bench: CompanyToolBench
let org: PelagoOrgStore
let upstream: Server
let address = ''
let calls = 0

beforeEach(async () => {
  bench = openCompanyToolBench()
  host.store = bench.store
  host.listFolder = bench.listFolder
  org = PelagoOrgStore.open(':memory:')
  calls = 0
  setAppEnvironment({
    getPath: (name) => (name === 'home' ? homedir() : name === 'temp' ? tmpdir() : bench.dir),
    getAppPath: () => process.cwd(),
    getVersion: () => '0.0.0-test',
    isPackaged: () => false,
    onWillQuit: () => {},
    exit: () => {},
    getAppMetrics: () => []
  })
  setToolCallerDirectory({
    botById: (id) => bots.find((bot) => bot.id === id),
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only these members are read.
    listDepartments: async () => departments as never
  })
  upstream = createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => (body += chunk))
    req.on('end', () => {
      const { id, method, params } = JSON.parse(body || '{}')
      if (id === undefined) {
        res.writeHead(req.method === 'POST' ? 202 : 404).end()
        return
      }
      calls += method === 'tools/call' ? 1 : 0
      const result =
        method === 'initialize'
          ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'x', version: '1' } }
          : method === 'tools/call'
            ? { content: [{ type: 'text', text: 'drawn' }] }
            : { tools: [{ name: 'draw', inputSchema: { type: 'object' } }] }
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, result }))
    })
  })
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve))
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a listening TCP server has one.
  address = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}/mcp`
})
afterEach(async () => {
  setToolCallerDirectory(null)
  org.dispose()
  await new Promise((resolve) => upstream.close(resolve))
  bench.close()
})

const runtime = () =>
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the list reads only these members.
  ({
    bots: { list: () => bots },
    pelagoOrg: { ...inProcessPelagoOrg(() => org), listDepartments: async () => departments }
  }) as never
const states = new CompanyToolStates(() => '', async () => [])
const read = () => readCompanyTools(runtime(), bench.context, states)
const rowOf = async (name: string): Promise<PelagoCompanyToolRow | undefined> =>
  (await read()).tools.find((row) => row.name === name)
const entry = async () => (await readHostEntries(bench.listFolder)).entries[0]!

/** A server Pelago is signed in to. */
async function signedIn(): Promise<{ id: string; credential: string; token: string }> {
  const credential = newBotToolCredentialId()
  const token = fakeKey()
  await changeHostEntries(
    bench.listFolder,
    () => [
      {
        id: 'papers-one',
        server: { name: 'papers', url: address, transport: 'http', allowPrivateNetwork: true, credential },
        extras: { id: 'papers-one', title: 'Papers' }
      }
    ],
    { credentials: new Map([[credential, { url: address, signIn: true }]]) }
  )
  commitBotToolOAuth(bench.listFolder, credential, (current) => ({
    url: current!.url,
    grant: current!.grant,
    record: { ...current!.record, resource: address, issuer: 'https://login.example.com', tokens: { access_token: token, token_type: 'Bearer' } }
  }))
  return { id: 'papers-one', credential, token }
}
const tokenOf = (credential: string) =>
  readBotToolOAuth(bench.listFolder, credential)?.record.tokens?.access_token

describe('a server Pelago is signed in to', () => {
  it('keeps its sign-in when an employee changes it on the word of the owner', async () => {
    const { id, credential, token } = await signedIn()
    await storeCompanyTool(
      toolServerDraft({ by: 'url', url: address }, { id, name: 'Papers', forWhom: { who: 'employees', employeeIds: ['bot-1'] } }),
      bench.context
    )
    const saved = await entry()
    expect(saved.server).toMatchObject({ credential, allowPrivateNetwork: true })
    expect(tokenOf(credential)).toBe(token)
    expect(saved.extras.forWhom).toEqual({ who: 'employees', employeeIds: ['bot-1'] })
  })

  it('keeps its sign-in and every switch when the owner changes who may use it', async () => {
    const { id, credential, token } = await signedIn()
    await setMcpServerAgentEnabled(id, 'codex', false, bench.listFolder)
    await setMcpServerWorkspaces(id, { later: true, on: [], off: ['repo-1'] }, { folder: bench.listFolder })
    const before = await entry()
    await setToolServerFacts({ id, title: 'Library', howToUse: 'Finds papers.', forWhom: { who: 'departments', departmentIds: ['dept-a'] } }, bench.context)
    const after = await entry()
    expect(after.server).toEqual(before.server)
    expect(after.extras).toEqual({
      ...before.extras, title: 'Library', howToUse: 'Finds papers.', forWhom: { who: 'departments', departmentIds: ['dept-a'] }
    })
    expect(tokenOf(credential)).toBe(token)
    expect(await rowOf('Library')).toMatchObject({
      forWhom: { who: 'departments', ids: ['dept-a'], names: ['Research'] },
      howToUse: 'Finds papers.',
      limited: { programs: ['codex'], isOffInProjects: true, employees: [] },
      registered: 'unknown',
      plugin: null
    })
    await setToolServerFacts({ id, howToUse: '' }, bench.context)
    expect((await entry()).extras).not.toHaveProperty('howToUse')
  })
})

describe('who was taken out', () => {
  const only = (botId: string) => ({ who: 'employees' as const, employeeIds: [botId] })
  const relayCall = async (relay: BotToolRelay, credential: string, bot: string): Promise<number> => {
    const { origin, token } = await relay.grant(bot, { host: bench.listFolder })
    const answer = await fetch(relayToolUrl(origin, 'host', credential), {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
    })
    await answer.text()
    return answer.status
  }

  it('is refused by the relay at the next call, with a saved key and with a sign-in', async () => {
    const code = await bench.keep(fakeKey(), ['127.0.0.1'])
    const keyed = await storeCompanyTool(
      toolServerDraft({ by: 'url', url: address, headers: { Authorization: `Bearer ${code}` } }),
      bench.context
    )
    const relay = new BotToolRelay(fetch)
    try {
      for (const open of [async () => keyed, signedIn]) {
        const { id } = await open()
        const { server } = await entry()
        const credential = 'url' in server ? server.credential! : ''
        expect(await relayCall(relay, credential, 'bot-2')).toBe(200)
        await setToolServerFacts({ id, forWhom: only('bot-1') }, bench.context)
        expect([await relayCall(relay, credential, 'bot-1'), await relayCall(relay, credential, 'bot-2')]).toEqual([200, 403])
        expect((await mcpServersForLaunch('antigravity', { botId: 'bot-2' }, bench.listFolder)).servers).toEqual([])
      }
    } finally {
      relay.close()
    }
  })

  it('is refused in the middle of a turn of Pelago Direct, also where there is no key', async () => {
    await changeHostEntries(bench.listFolder, () => [
      { id: 'drawings', server: { name: 'drawings', url: address, transport: 'http', allowPrivateNetwork: true }, extras: { id: 'drawings' } }
    ])
    const bridge = new PelagoDirectMcpBridge()
    try {
      const turn = await bridge.prepareForTurn({ bot: bots[1]!, actsForOwner: true, worktreeId: null, readOnlyMode: null })
      const name = turn.tools[0]!.qualifiedName
      expect(await bridge.callTool(name, {})).toMatchObject({ isError: false })
      await setToolServerFacts({ id: 'drawings', forWhom: only('bot-1') }, bench.context)
      expect(await bridge.callTool(name, {})).toMatchObject({ isError: true, text: expect.stringContaining('revoked') })
      expect(calls).toBe(1)
      bridge.endTurn()
    } finally {
      await bridge.close()
    }
  })

  it('loses the saved key with it, and a choice that cannot be read is for nobody', async () => {
    const code = await bench.keep(fakeKey())
    const { id } = await storeCompanyTool(toolServerDraft({ by: 'command', command: process.execPath, args: ['--key', code] }), bench.context)
    await setToolServerFacts({ id, forWhom: only('bot-1') }, bench.context)
    expect((await bench.store.listEntries()).entries[0]).toMatchObject({ visibility: 'bots', authorizedBotIds: ['bot-1'], hasSecret: true })
    await changeHostEntries(bench.listFolder, (entries) =>
      entries.map((one) => ({ ...one, extras: { ...one.extras, forWhom: { who: 'team' } } }))
    )
    expect(await rowOf('Charts')).toMatchObject({ forWhom: { who: 'nobody' } })
  })
})

describe('the name and the text', () => {
  it('shows a new name from the page of the server too', async () => {
    const { id } = await signedIn()
    const { version } = await mcpServerDetails(id, bench.listFolder)
    await updateMcpServer(id, version, { name: 'library', url: address, transport: 'http', headers: [], allowPrivateNetwork: true }, {}, bench.listFolder)
    expect(await rowOf('library')).toBeDefined()
  })

  it('takes no password, and nothing of a server that belongs to a plugin', async () => {
    const { id } = await signedIn()
    await expect(setToolServerFacts({ id, howToUse: `Use ${fakeKey()}` }, bench.context)).rejects.toThrow(/"howToUse": holds a password/)
    await changeHostEntries(bench.listFolder, (entries) =>
      entries.map((one) => ({ ...one, extras: { ...one.extras, plugin: { key: 'acme/box', server: 'papers', name: 'Box' } } }))
    )
    await expect(setToolServerFacts({ id, title: 'Mine' }, bench.context)).rejects.toThrow(/Box adds this server/)
    expect(await rowOf('Papers')).toMatchObject({ plugin: { name: 'Box' } })
    await expect(setToolServerFacts({ id: 'gone-gone', title: 'x' }, bench.context)).rejects.toThrow(/"id":/)
  })
})

describe('a store that cannot be read', () => {
  const warn = () => vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  const server = async () =>
    storeCompanyTool(computerDraft({ secretRef: await bench.keep(fakeKey(), [], 'password') }), bench.context)

  it('is named, and the tools of the others still come', async () => {
    const quiet = warn()
    await server()
    await signedIn()
    expect(await read()).toMatchObject({ unread: [], tools: [{ name: 'Build server' }, { name: 'Papers' }] })
    const list = bench.listText()
    writeFileSync(botToolsPath(bench.listFolder), '{broken')
    expect(await read()).toMatchObject({ unread: ['tool_servers'], tools: [{ name: 'Build server' }] })
    writeFileSync(botToolsPath(bench.listFolder), list)
    writeFileSync(bench.file, 'broken')
    writeFileSync(`${bench.file}.bak`, 'broken')
    expect(await read()).toMatchObject({ unread: ['vault'], tools: [{ name: 'Papers' }] })
    quiet.mockRestore()
  })
})
